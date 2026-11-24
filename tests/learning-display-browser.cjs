"use strict";
// Fixed responses exercise the real UI without spending student/model quotas.
const assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path");
const { chromium } = require(process.env.ALICESIM_PLAYWRIGHT_PATH || "playwright");
const base = process.env.ALICESIM_QA_URL || "http://127.0.0.1:4332";
const cloud = process.env.ALICESIM_QA_CLOUD === "1";
const out = path.join(__dirname, cloud ? "../output/qa-learning-display-cloud" : "../output/qa-learning-display-fixed");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await context.addInitScript(() => localStorage.setItem("alicesim-display-preference", "window"));
  const page = await context.newPage(), errors = [], report = {};
  page.on("pageerror", e => errors.push(e.message));
  let scenario = "pins";
  const account = { cloud, authenticated: true, user: { username: "display_fixture" }, dailyLimit: 15, quota: { remaining: 15, used: 0 } };
  await page.route("**/api/account", r => r.fulfill({ json: account }));
  const markdown = '# 定时器对照\n\n| 配置项 | 作用 |\n| --- | --- |\n| PSC | 分频 |\n| ARR | 周期 |\n\n> 先核对时钟配置。\n\n7. 读取输入\n8. 观察输出\n\n```c\nHAL_ADC_Start(&hadc1);\n```\n\n<script>window.injected=true</script>';
  await page.route("**/api/learning/status", r => r.fulfill({ json: { ...account, configured: true, model: "显示回归测试" } }));
  await page.route("**/api/learning/respond", r => {
    const c = r.request().postDataJSON().context;
    let guidance = { message: markdown, annotations: [] };
    if (scenario === "pins") {
      const labels = ["ADC1 在 PA0 上采集第一路模拟输入电压", "ADC2 在 PB0 上采集第二路模拟输入电压", "TIM1_CH1 驱动 PWM 蜂鸣器报警输出", "开关闭合时将 PA1 输入拉低并进入采集状态", "独立绿灯输出引脚 PB12", "独立红灯输出引脚 PB13", "I2C1 时钟线 PB6 连接 OLED SCL", "I2C1 数据线 PB7 连接 OLED SDA"];
      guidance.annotations = ["PA0", "PB0", "PA8", "PA1", "PB12", "PB13", "PB6", "PB7"].map((pin, i) => ({ targetId: c.targets.find(t => t.kind === "pin" && t.pin === pin).id, style: i % 2 ? "arrow" : "circle", label: labels[i] }));
    } else if (scenario === "oled") {
      const oled = c.circuit.components.find(x => x.type === "oled");
      guidance.annotations = [{ targetId: c.targets.find(t => t.kind === "component" && t.componentId === oled.id).id, style: "circle", label: "观察 OLED 中显示的采集数据" }];
    } else if (scenario === "handout") {
      guidance.handout = { title: "双通道 ADC 与 PWM 联动实验讲义：从模拟输入到蜂鸣器输出的完整验证过程", sections: [{ heading: "关键代码与表格", body: markdown }], exercises: ["改变输入电压后输出发生什么变化？"] };
    } else if (scenario === "coach") {
      guidance.lesson = { title: "ADC 与报警实验", goal: "核对采样", steps: [{ title: "查看输入连接", instruction: "先观察 PA0 的输入，再核对程序。", prediction: "输入升高会怎样？", targetIds: [c.targets.find(t => t.kind === "pin" && t.pin === "PA0").id], hints: [], checks: [{ kind: "build", label: "检查构建状态" }], cases: [] }] };
    }
    return r.fulfill({ json: { ok: true, revision: c.revision, guidance } });
  });
  const expand = async () => { if (await page.locator("#learningPeekReturn").isVisible()) await page.locator("#learningPeekReturn").click(); };
  const ask = async name => {
    await expand(); scenario = name;
    await page.locator("#learningQuestion").fill("显示验证：" + name);
    await page.locator("#learningSend").click();
    await page.waitForFunction(() => !document.getElementById("learningSend").disabled && document.getElementById("learningThinking").hidden);
    await page.waitForTimeout(180);
  };
  const inspect = () => page.evaluate(() => {
    const rect = e => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
    const overlap = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
    const panel = document.getElementById("learningPanel"), c = AliceLearningAssistant.capture();
    const labels = [...document.querySelectorAll(".learning-overlay g")].map(g => {
      const t = c.targets.find(t => t.id === g.dataset.learningTarget), target = AliceLearningWorkspace.rectFor(t), text = g.querySelector("text");
      const top = target && document.elementFromPoint(target.left + target.width / 2, target.top + target.height / 2);
      return { text: text?.textContent, badge: text && rect(text.previousElementSibling), ink: text && rect(text), target, covered: !!top?.closest("#learningPanel") };
    });
    const collisions = [];
    labels.forEach((a, i) => labels.slice(i + 1).forEach((b, j) => { if (a.badge && b.badge && overlap(a.badge, b.badge)) collisions.push([i, i + j + 1]); }));
    return { labels, collisions, body: rect(panel.querySelector(".learning-body")), send: rect(document.getElementById("learningSend")), panel: rect(panel) };
  });
  const screenshot = name => page.screenshot({ path: path.join(out, name + ".png") });
  try {
    await fs.mkdir(out, { recursive: true });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator("#bootScreen").waitFor({ state: "hidden" });
    await page.evaluate(() => AliceProjectWorkspace.ready());
    await page.locator("#learningAssistantButton").click();
    await page.waitForFunction(() => !document.getElementById("learningSend").disabled);
    await ask("pins"); report.desktop = await inspect();
    assert.equal(report.desktop.labels.length, 8);
    assert.deepEqual(report.desktop.collisions, []);
    for (const l of report.desktop.labels) {
      assert.ok(l.badge, "Every visible target needs a label or number");
      assert.ok(l.ink.right <= l.badge.right && l.ink.left >= l.badge.left && l.ink.bottom <= l.badge.bottom, JSON.stringify(l));
    }
    await screenshot("desktop-labels");
    await page.locator("#learningClose").click();
    await page.locator("#workspaceFullscreenButton").click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    await page.locator("#learningAssistantButton").click();
    await ask("pins"); report.fullscreen = await inspect();
    assert.equal(report.fullscreen.labels.length, 8); assert.deepEqual(report.fullscreen.collisions, []);
    await page.evaluate(() => document.exitFullscreen());
    for (const [name, width, height] of [["tablet", 1024, 768], ["mobile", 390, 844]]) {
      await page.setViewportSize({ width, height }); await ask("oled");
      report[name] = await inspect();
      assert.ok(report[name].labels[0]?.target);
      assert.equal(report[name].labels[0].covered, false);
      assert.equal(await page.locator("#learningPeekReturn").isVisible(), true);
      await screenshot(name + "-target"); await expand();
      assert.equal(await page.locator("#learningSend").isVisible(), true);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await ask("markdown"); report.landscape = await inspect();
    assert.ok(report.landscape.body.height >= 90, JSON.stringify(report.landscape.body));
    assert.ok(report.landscape.send.bottom <= 390 && report.landscape.send.bottom <= report.landscape.panel.bottom);
    await screenshot("landscape");
    const formatted = page.locator(".learning-message.assistant").last();
    assert.equal(await formatted.locator("table").count(), 1);
    assert.equal(await formatted.locator("blockquote").count(), 1);
    assert.equal(await formatted.locator("ol").getAttribute("start"), "7");
    assert.equal(await formatted.locator("script").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    await page.setViewportSize({ width: 390, height: 844 }); await ask("handout");
    await page.locator("#learningHandout[open]").waitFor();
    await page.waitForTimeout(200);
    report.handout = await page.frameLocator("#learningHandoutFrame").locator("html").evaluate(async e => { await document.fonts.ready; return { clientWidth: e.clientWidth, scrollWidth: e.scrollWidth, tables: e.querySelectorAll(".learning-copy table").length, pre: e.querySelector(".learning-copy pre")?.textContent, script: e.querySelectorAll("script").length }; });
    assert.ok(report.handout.scrollWidth <= report.handout.clientWidth + 1, JSON.stringify(report.handout));
    assert.equal(report.handout.tables, 1); assert.match(report.handout.pre, /HAL_ADC_Start/); assert.equal(report.handout.script, 0);
    await screenshot("mobile-handout");
    await page.locator("#learningHandoutClose").click();
    await page.locator('[data-learning-view="coach"]').click(); scenario = "coach";
    await page.locator("#coachGoal").fill("检查 ADC 输入"); await page.locator(".coach-goal-form button").click();
    await page.locator(".coach-locate").click(); await page.waitForTimeout(180);
    report.coach = await inspect(); assert.ok(report.coach.labels[0]?.target); assert.equal(report.coach.labels[0].covered, false);
    await expand(); assert.equal(await page.locator(".coach-locate").isVisible(), true);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks: "eight labels, measured text, fullscreen, tablet/mobile reveal, landscape send, markdown tables/quotes/numbering, inert HTML, responsive handout, coach locate", landscapeBody: report.landscape.body.height, handout: report.handout }));
  } finally { await fs.writeFile(path.join(out, "report.json"), JSON.stringify({ ...report, errors }, null, 2)); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
