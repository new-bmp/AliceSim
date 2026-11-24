/* Explicit opt-in: creates one QA account and makes three paid AI requests. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { chromium } = require(process.env.ALICESIM_PLAYWRIGHT_PATH || "playwright");
const base = process.env.ALICESIM_CLOUD_QA_URL;
if (!base) throw new Error("Set ALICESIM_CLOUD_QA_URL to authorize live checks.");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const report = { url: base, username: "qa_" + Date.now().toString(36), checks: [], calls: [] }, errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.goto(base);
    await page.locator("#bootScreen").waitFor({ state: "hidden" });
    await page.evaluate(() => AliceProjectWorkspace.ready());
    await page.locator('#cloudAccountDialog [data-account-mode="register"]').click();
    await page.locator("#cloudAccountUsername").fill(report.username);
    await page.locator("#cloudAccountPassword").fill(crypto.randomBytes(24).toString("base64url"));
    await page.locator("#cloudAccountSubmit").click();
    await page.locator("#cloudAccountDialog").waitFor({ state: "hidden" });
    await page.locator("#workspaceEnterFullscreen").click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    report.checks.push("registered-and-opened-entire-workspace-fullscreen");
    await page.locator("#learningAssistantButton").click();
    await page.waitForFunction(() => !document.getElementById("learningSend").disabled);
    const requests = [
      ["ask", "介绍一下默认实验板，应该从哪里开始学习？"],
      ["ask", "讲讲 ADC 采样和 PWM 蜂鸣器之间的关系，并在图上标注相关元件。"],
      ["handout", "请为这个实验板生成一份入门讲义，分四小节介绍操作和观察方法。"],
    ];
    for (const [mode, question] of requests) {
      await page.locator("#learningQuestion").fill(question);
      const start = Date.now();
      const responseReady = page.waitForResponse(r => r.url().endsWith("/api/learning/respond") && r.request().method() === "POST", { timeout: 80000 });
      await page.locator(mode === "ask" ? "#learningSend" : '[data-learning-mode="handout"]').click();
      const response = await responseReady, result = await response.json();
      report.calls.push({ mode, status: response.status(), ms: Date.now() - start, code: result.code, detail: result.detail, message: result.guidance?.message?.slice(0, 240), annotations: result.guidance?.annotations?.length, handout: Boolean(result.guidance?.handout) });
      assert.equal(response.status(), 200, JSON.stringify(result));
      assert.equal(result.ok, true);
      await page.waitForFunction(() => !document.getElementById("learningSend").disabled);
      assert.ok(await page.locator(".learning-message.assistant").count());
      if (mode === "handout") {
        assert.ok(result.guidance.handout?.sections?.length);
        await page.locator("#learningHandout").waitFor({ state: "visible" });
        await page.screenshot({ path: "output/deploy/learning-handout-live.png" });
        await page.locator("#learningHandoutClose").click();
      }
    }
    await page.waitForFunction(() => document.getElementById("learningProvider").textContent.includes("12 / 15"));
    report.account = await page.evaluate(() => fetch("/api/account").then(r => r.json()));
    assert.equal(report.account.quota.remaining, 12);
    report.checks.push("full-default-project-question-followup-and-handout", "three-successful-answers-charged-exactly-three-times");
    await page.screenshot({ path: "output/deploy/learning-live-fullscreen.png" });
    await page.locator("#learningClose").click();
    await page.locator("#workspaceFullscreenButton").click();
    await page.waitForFunction(() => !document.fullscreenElement);
    report.checks.push("whole-workspace-fullscreen-exits-cleanly");
    assert.deepEqual(errors, []);
    report.ok = true;
  } catch (error) {
    report.ok = false; report.error = error.message; report.pageErrors = errors;
    await page.screenshot({ path: "output/deploy/learning-cloud-error.png" }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await fs.writeFile("output/deploy/learning-cloud-report.json", JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    await browser.close();
  }
})();
