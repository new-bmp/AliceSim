/* Opt-in real browser check; cloud mode creates one QA account, no AI calls. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { chromium } = require(process.env.ALICESIM_PLAYWRIGHT_PATH || "playwright");
const base = process.env.ALICESIM_STARTER_QA_URL;
if (!base) throw new Error("Set ALICESIM_STARTER_QA_URL to explicitly enable browser checks.");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const output = path.join(__dirname, "../output/starter-board");
  await fs.mkdir(output, { recursive: true });
  const report = { url: base, checks: [] }, errors = [];
  page.on("pageerror", error => errors.push(error.message));
  async function run() {
    await page.evaluate(() => AliceLearningEvidence.start(new AbortController().signal));
    await page.waitForFunction(() => { const runtime = AliceLearningEvidence.getSnapshot().runtime; return runtime.timeMs >= 450 || runtime.error; }, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => AliceLearningEvidence.getSnapshot().runtime.error), "");
  }
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => AliceProjectWorkspace.ready());
    await page.locator("#bootScreen").waitFor({ state: "hidden" });
    const account = await page.evaluate(() => fetch("/api/account").then(r => r.json()));
    if (account.cloud) {
      report.username = "qb_" + Date.now().toString(36);
      await page.locator('[data-account-mode="register"]').click();
      await page.locator("#cloudAccountUsername").fill(report.username);
      await page.locator("#cloudAccountPassword").fill(crypto.randomBytes(24).toString("base64url"));
      await page.locator("#cloudAccountSubmit").click();
      await page.locator("#cloudAccountDialog").waitFor({ state: "hidden", timeout: 30000 });
      await page.evaluate(async () => {
        const refreshed = new Promise(resolve => window.addEventListener("alice:account-changed", resolve, { once: true }));
        window.dispatchEvent(new Event("alice:login-required"));
        await refreshed;
      });
      assert.equal(await page.locator("#cloudAccountDialog").isVisible(), false);
      report.checks.push("late-pre-login-response-does-not-reopen-dialog");
    }
    const initial = await page.evaluate(() => ({ name: AliceProjectWorkspace.getState().rootName, circuit: AliceSchematic.exportCircuit(), envelope: AliceEnvelopeAutomation.getState() }));
    assert.equal(initial.name, "AliceSIM_Lab");
    assert.equal(initial.circuit.components.length, 15);
    assert.equal(initial.envelope.mode, "envelope");
    report.checks.push("fresh-visit-comprehensive-board");

    await page.locator("#simulationRunAction").click();
    await page.waitForFunction(() => AliceLearningEvidence.getSnapshot().runtime.timeMs > 1200, null, { timeout: 90000 });
    await page.screenshot({ path: path.join(output, "default-running.png") });
    await page.evaluate(() => { AliceLearningEvidence.pause(); AliceEnvelopeAutomation.setState({ mode: "infinite", lanes: [] }); });
    await page.evaluate(() => { AliceSchematic.setAdcSourceVoltage("adc-a", 1.1); AliceSchematic.setAdcSourceVoltage("adc-b", 2.2); });
    await run();
    await page.waitForFunction(() => AliceHalSimulator.getRuntimeState()?.variables.mv10_a === 11000 && AliceHalSimulator.getRuntimeState()?.variables.mv10_b === 22000, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => AliceSchematic.exportCircuit().components.length), 15);
    report.checks.push("recorder-real-dual-adc-no-extra-parts");
    await page.evaluate(() => AliceSchematic.setAdcSourceVoltage("adc-a", 3.1));
    await page.waitForFunction(() => AliceHalSimulator.getRuntimeState()?.variables.alarm_active === 1, null, { timeout: 30000 });
    const alarm = await page.evaluate(() => ({ gpio: AliceHalSimulator.getRuntimeState().gpio, buzzer: AliceSchematic.getState().components.find(c => c.id === "buzzer").deviceState, oled: AliceSchematic.getState().components.find(c => c.id === "oled").deviceState.visible }));
    assert.equal(alarm.gpio.PB12, 0); assert.equal(alarm.gpio.PB13, 1); assert.equal(alarm.buzzer.active, true); assert.equal(alarm.oled, true);
    report.checks.push("oled-and-independent-leds-and-pwm-alarm");
    await page.evaluate(() => AliceSchematic.setButtonClosed("switch", false));
    await page.waitForFunction(() => AliceHalSimulator.getRuntimeState()?.variables.running === 0, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => AliceSchematic.getState().components.find(c => c.id === "buzzer").deviceState.active), false);
    await page.evaluate(() => AliceLearningEvidence.pause());
    report.checks.push("switch-stops-sampling-and-buzzer");

    await page.locator("#projectMenu").click();
    await page.locator(".ui-action-menu button").filter({ hasText: "新建项目" }).click();
    await page.locator("#newProjectTemplate").selectOption("gpio");
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
    await page.locator("#newProjectTemplate").waitFor({ state: "hidden" });
    await run();
    await page.waitForFunction(() => AliceHalSimulator.getRuntimeState()?.gpio.PB12 === 1, null, { timeout: 10000 });
    await page.evaluate(() => AliceSchematic.setButtonClosed("switch", false));
    await page.waitForFunction(() => AliceHalSimulator.getRuntimeState()?.gpio.PB13 === 1 && AliceHalSimulator.getRuntimeState()?.gpio.PB12 === 0);
    await page.evaluate(() => AliceLearningEvidence.pause());
    report.checks.push("new-project-dialog-gpio-lesson");

    await page.evaluate(() => AliceProjectWorkspace.createStarterProject("adc", "ADC_Lesson"));
    await run();
    await page.waitForFunction(() => { const serial = document.querySelector("#simulationSerialLines")?.textContent || ""; return serial.includes("1100.0") && serial.includes("2200.0"); }, null, { timeout: 15000 });
    await page.evaluate(() => AliceLearningEvidence.pause());
    report.checks.push("adc-lesson-compile-display-and-serial");
    await page.evaluate(() => {
      AliceProjectWorkspace.openFile("Core/Src/main.c");
      const editor = document.getElementById("codeEditor");
      editor.value = "/* SAVED_STUDENT_WORK */\n" + editor.value;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      AliceSchematic.setAdcSourceVoltage("adc-a", 0.8);
    });
    await page.evaluate(() => { window.qaSaved = false; window.addEventListener("alice-project-saved", () => { window.qaSaved = true; }, { once: true }); });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => window.qaSaved, null, { timeout: 30000 });
    await page.route("**/tutorials/projects/Learning05_Logger.alice.json", route => route.abort());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.evaluate(() => AliceProjectWorkspace.ready());
    await page.locator("#bootScreen").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => AliceProjectWorkspace.getState().rootName), "ADC_Lesson");
    assert.match(await page.locator("#codeEditor").inputValue(), /SAVED_STUDENT_WORK/);
    assert.equal(await page.evaluate(() => AliceSchematic.exportCircuit().components.find(c => c.id === "adc-a").adcVoltage), 0.8);
    report.checks.push("saved-project-restores-without-downloading-default");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { AliceWorkspacePages.set("simulation"); AliceSchematic.fit(); });
    await page.screenshot({ path: path.join(output, "mobile-board.png") });
    assert.deepEqual(errors, []);
    report.ok = true;
  } catch (error) {
    report.ok = false; report.error = error.stack; report.pageErrors = errors;
    report.diagnostics = await page.evaluate(() => ({ terminal: document.querySelector("#terminalOutput")?.textContent.slice(-4000), project: window.AliceProjectWorkspace?.getState()?.rootName, runtime: window.AliceLearningEvidence?.getSnapshot() })).catch(() => null);
    await page.screenshot({ path: path.join(output, "error.png") }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
  }
})();
