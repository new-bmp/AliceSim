(function (root) {
  "use strict";
  const doc = root.document;
  const preferenceKey = "alicesim-display-preference";
  const fullscreenElement = () => doc.fullscreenElement || doc.webkitFullscreenElement;
  const request = doc.documentElement.requestFullscreen || doc.documentElement.webkitRequestFullscreen;
  const supported = Boolean(request) && doc.fullscreenEnabled !== false && doc.webkitFullscreenEnabled !== false;
  let dismissed = false, pending = false, prompt, button;
  const remember = value => { try { root.localStorage.setItem(preferenceKey, value); } catch (_) {} };
  const windowPreferred = () => { try { return root.localStorage.getItem(preferenceKey) === "window"; } catch (_) { return false; } };
  const standalone = () => root.navigator.standalone || root.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  function render() {
    const active = Boolean(fullscreenElement());
    if (button) {
      button.hidden = !supported;
      button.disabled = pending;
      button.setAttribute("aria-pressed", String(active));
      button.setAttribute("aria-label", active ? "退出浏览器全屏" : "整个工作台全屏");
      button.title = active ? "退出全屏（Esc）" : "整个工作台全屏";
    }
    if (prompt) {
      prompt.hidden = !supported || active || standalone() || dismissed || windowPreferred();
      doc.getElementById("workspaceEnterFullscreen").disabled = pending;
    }
  }
  function notice(message) {
    const stack = doc.getElementById("toastStack");
    if (!stack) return;
    const toast = doc.createElement("div"); toast.className = "toast"; toast.textContent = message;
    toast.setAttribute("role", "status"); stack.append(toast); root.setTimeout(() => toast.remove(), 6500);
  }
  async function enter() {
    if (!supported || pending || fullscreenElement()) return;
    pending = true; render();
    try {
      // Call synchronously from the click, before any await/network request.
      // The document root also contains the assistant's annotation overlay.
      await request.call(doc.documentElement, { navigationUI: "hide" });
      remember("fullscreen"); dismissed = true;
    } catch (_) {
      notice("浏览器未允许全屏。桌面端也可以按 F11；当前工程可继续使用。");
    } finally { pending = false; render(); }
  }
  async function toggle() {
    if (pending) return;
    if (!fullscreenElement()) return enter();
    dismissed = true;
    try { await (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc); }
    catch (_) { notice("请按 Esc 退出全屏。"); }
    render();
  }
  function changed() {
    if (fullscreenElement()) dismissed = true;
    render(); root.dispatchEvent(new Event("resize"));
  }
  function mount() {
    if (root.AlicePlatform?.kind !== "web") return;
    button = doc.getElementById("workspaceFullscreenButton");
    button?.addEventListener("click", toggle);
    prompt = doc.createElement("section");
    prompt.id = "workspaceDisplayPrompt"; prompt.className = "workspace-display-prompt"; prompt.hidden = true;
    prompt.setAttribute("aria-label", "全屏工作台");
    prompt.innerHTML = `<div class="workspace-display-copy"><strong>给实验多一点空间</strong><span>全屏显示代码、电路和学习助手，按 Esc 退出。</span></div><div class="workspace-display-actions"><button type="button" id="workspaceEnterFullscreen">全屏开始</button><button type="button" id="workspaceKeepWindow">保持窗口</button></div>`;
    doc.body.append(prompt);
    doc.getElementById("workspaceEnterFullscreen").addEventListener("click", enter);
    doc.getElementById("workspaceKeepWindow").addEventListener("click", () => { dismissed = true; remember("window"); render(); });
    doc.addEventListener("fullscreenchange", changed);
    doc.addEventListener("webkitfullscreenchange", changed);
    // Leave the startup animation and account dialog in charge of focus.
    root.setTimeout(render, 1500);
  }
  root.AliceWorkspaceDisplay = Object.freeze({ enter, toggle });
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", mount, { once: true }); else mount();
}(window));
