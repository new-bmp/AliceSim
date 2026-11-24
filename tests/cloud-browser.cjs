/* Opt-in live deployment verification. Creates one isolated QA account. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { chromium } = require(process.env.ALICESIM_PLAYWRIGHT_PATH || "playwright");
const base = process.env.ALICESIM_CLOUD_QA_URL;
if (!base) throw new Error("Set ALICESIM_CLOUD_QA_URL to explicitly authorize live checks.");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const username = "qa_" + Date.now().toString(36);
  const password = crypto.randomBytes(24).toString("base64url");
  const output = path.join(__dirname, "../output/deploy");
  const report = { url: base, username, checks: [] };
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator("#bootScreen").waitFor({ state: "hidden", timeout: 30000 });
    await page.locator("#cloudAccountDialog").waitFor({ state: "visible" });
    await page.locator('[data-account-mode="register"]').click();
    await page.screenshot({ path: path.join(output, "registration-desktop.png") });
    await page.locator("#cloudAccountUsername").fill(username);
    await page.locator("#cloudAccountPassword").fill(password);
    await page.locator("#cloudAccountSubmit").click();
    await page.locator("#cloudAccountDialog").waitFor({ state: "hidden" });
    let account = await page.evaluate(() => fetch("/api/account").then(r => r.json()));
    assert.equal(account.authenticated, true);
    assert.equal(account.quota.remaining, 15);
    report.checks.push("registered-with-15-questions");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#bootScreen").waitFor({ state: "hidden" });
    await page.waitForFunction(() => window.AliceCloudAccount?.snapshot().authenticated);
    assert.equal(await page.locator("#modelSettingsButton").isVisible(), false);
    report.checks.push("session-survives-refresh-model-settings-hidden");

    const project = JSON.parse(await fs.readFile(path.join(__dirname, "../tutorials/projects/Learning07_Blink.alice.json"), "utf8"));
    await page.evaluate(async p => {
      await AliceProjectWorkspace.loadFiles(p.files, p.project.name);
      if (p.circuit) AliceSchematic.importCircuit(p.circuit);
    }, project);
    await page.evaluate(async () => { await AliceLearningEvidence.start(new AbortController().signal); });
    await page.waitForFunction(() => AliceLearningEvidence.getSnapshot().runtime.timeMs > 200, null, { timeout: 45000 });
    const evidence = await page.evaluate(() => { const result = AliceLearningEvidence.getSnapshot(); AliceLearningEvidence.pause(); return result; });
    report.runtime = evidence.runtime;
    report.checks.push("blink-example-compiled-and-running");
    const cpp = await page.evaluate(async () => {
      const r = await fetch("/api/clang-check", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: { "main.cpp": "#include <vector>\nint main(){std::vector<int> v{1,2};return (int)v.size();}" } }) });
      return { status: r.status, body: await r.json() };
    });
    assert.equal(cpp.status, 200, JSON.stringify(cpp));
    assert.ok(!cpp.body.diagnostics?.some(d => d.severity === "error"), JSON.stringify(cpp));
    report.checks.push("arm-cpp-standard-library-check");
    await page.locator("#learningAssistantButton").click();
    await page.waitForFunction(() => document.getElementById("learningProvider").textContent.includes("15 / 15"));
    await page.locator("#learningQuestion").fill("请结合这个闪灯工程，用两句话解释 HAL_Delay 为什么会改变闪烁周期。");
    const answerPromise = page.waitForResponse(r => r.url().endsWith("/api/learning/respond") && r.request().method() === "POST", { timeout: 90000 });
    await page.locator("#learningSend").click();
    const response = await answerPromise;
    const answer = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(answer));
    assert.equal(answer.ok, true);
    assert.ok(answer.guidance.message.length > 5);
    report.answerExcerpt = answer.guidance.message.slice(0, 180);
    await page.waitForFunction(() => document.getElementById("learningProvider").textContent.includes("14 / 15"));
    account = await page.evaluate(() => fetch("/api/account").then(r => r.json()));
    assert.equal(account.quota.remaining, 14);
    report.checks.push("live-model-response-charged-once");
    await page.screenshot({ path: path.join(output, "assistant-desktop.png") });
    await page.locator("#cloudAccountButton").click();
    await page.locator("#cloudAccountLogout").click();
    await page.waitForFunction(() => !AliceCloudAccount.snapshot().authenticated);
    await page.locator("#cloudAccountUsername").fill(username);
    await page.locator("#cloudAccountPassword").fill(password);
    await page.locator("#cloudAccountSubmit").click();
    await page.locator("#cloudAccountDialog").waitFor({ state: "hidden" });
    account = await page.evaluate(() => fetch("/api/account").then(r => r.json()));
    assert.equal(account.quota.remaining, 14);
    report.checks.push("logout-login-preserves-quota");
    await page.locator("#learningClose").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#cloudAccountButton").click();
    await page.screenshot({ path: path.join(output, "account-mobile.png") });
    const bounds = await page.locator("#cloudAccountDialog").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    report.checks.push("mobile-account-dialog-fits");
    assert.deepEqual(errors, []);
    report.ok = true;
  } catch (error) {
    report.ok = false; report.error = error.message; report.pageErrors = errors;
    await page.screenshot({ path: path.join(output, "cloud-qa-error.png") }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(output, "cloud-qa-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
  }
})();
