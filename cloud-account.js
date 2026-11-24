(function (root) {
  "use strict";
  let state = { cloud: false, authenticated: false }, dialog, mode = "login", busy = false;
  let loginCheck = null;
  const $ = id => document.getElementById(id);
  const request = async (path, body) => {
    const response = await fetch(path, { cache: "no-store", credentials: "same-origin",
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || "暂时无法连接账户服务，请重试。");
    return result;
  };
  function render() {
    if (!dialog) return;
    const logged = state.authenticated;
    $("cloudAccountForm").hidden = logged;
    $("cloudAccountSummary").hidden = !logged;
    $("cloudAccountTabs").hidden = logged;
    $("cloudAccountTitle").textContent = logged ? "你好，" + state.user.username : mode === "register" ? "创建学习账户" : "欢迎回来";
    $("cloudAccountSubmit").textContent = busy ? "请稍候…" : mode === "register" ? "注册并开始学习" : "登录";
    $("cloudAccountSubmit").disabled = busy;
    $("cloudAccountUsername").disabled = busy;
    $("cloudAccountPassword").disabled = busy;
    $("cloudAccountPassword").autocomplete = mode === "register" ? "new-password" : "current-password";
    $("cloudAccountPassword").minLength = mode === "register" ? 10 : 1;
    for (const button of dialog.querySelectorAll("[data-account-mode]")) {
      button.classList.toggle("active", button.dataset.accountMode === mode);
      button.disabled = busy;
    }
    const remaining = state.quota?.remaining ?? state.dailyLimit ?? 15;
    $("cloudAccountRemaining").textContent = String(remaining);
    $("cloudAccountUsed").textContent = `今日已用 ${state.quota?.used ?? 0} / ${state.dailyLimit ?? 15} 次`;
    $("cloudAccountMeter").value = remaining;
    $("cloudAccountMeter").max = state.dailyLimit || 15;
    $("cloudAccountButton").textContent = logged ? `${state.user.username} · ${remaining} 次` : "登录 / 注册";
    $("cloudAccountButton").title = logged ? "账户与今日 AI 额度" : "注册后每天可向 AI 助教提问 15 次";
  }
  async function refresh() {
    state = await request("/api/account");
    if (!state.cloud) return state;
    document.documentElement.classList.add("alice-cloud");
    if (!dialog) mount();
    render();
    root.dispatchEvent(new CustomEvent("alice:account-changed", { detail: state }));
    return state;
  }
  function open() {
    if (!state.cloud || !dialog) return;
    $("cloudAccountNotice").textContent = "";
    render();
    if (!dialog.open) dialog.showModal();
    if (!state.authenticated) $("cloudAccountUsername").focus();
  }
  function mount() {
    const avatar = document.querySelector(".user-avatar");
    const button = document.createElement("button"); button.id = "cloudAccountButton"; button.type = "button"; button.className = "cloud-account-button"; button.onclick = open;
    if (avatar) avatar.replaceWith(button); else document.querySelector(".top-actions")?.append(button);
    dialog = document.createElement("dialog"); dialog.className = "cloud-account-dialog"; dialog.id = "cloudAccountDialog"; dialog.setAttribute("aria-labelledby", "cloudAccountTitle");
    dialog.innerHTML = `<button class="cloud-account-close" type="button" id="cloudAccountClose" aria-label="关闭">×</button>
      <div class="cloud-account-brand"><img src="./assets/alicesim-app-icon-v2.svg" width="40" height="40" alt=""><span>AliceSIM<small>嵌入式仿真学习平台</small></span></div>
      <h2 id="cloudAccountTitle">欢迎回来</h2><p class="cloud-account-intro">写程序、连电路，和 AI 助教一起做实验。</p>
      <div class="cloud-account-benefit"><span>✦</span><div><strong>每天 15 次 AI 提问</strong><small>由平台提供模型，无需填写接口或密钥</small></div></div>
      <div id="cloudAccountTabs" class="cloud-account-tabs"><button type="button" data-account-mode="login">登录</button><button type="button" data-account-mode="register">注册新账户</button></div>
      <form id="cloudAccountForm"><label>用户名<input id="cloudAccountUsername" name="username" autocomplete="username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9_]{3,24}" placeholder="3–24 位字母、数字或下划线"></label>
      <label>密码<input id="cloudAccountPassword" name="password" type="password" autocomplete="current-password" required maxlength="128" placeholder="至少 10 位，请设置独立密码"></label>
      <button class="cloud-account-primary" id="cloudAccountSubmit" type="submit">登录</button></form>
      <div id="cloudAccountSummary" hidden><div class="cloud-account-quota"><strong id="cloudAccountRemaining">15</strong><span>次今日剩余</span></div><progress id="cloudAccountMeter" max="15" value="15"></progress><p id="cloudAccountUsed"></p><button type="button" id="cloudAccountLogout">退出登录</button></div>
      <p id="cloudAccountNotice" role="status" aria-live="polite"></p><p class="cloud-account-footnote">北京时间每天 00:00 重置 · 请求失败不扣次数<br>问答、讲义和陪练共用额度。工程仍保存在本机，请及时导出备份。</p>`;
    document.body.append(dialog);
    $("cloudAccountClose").onclick = () => dialog.close();
    for (const tab of dialog.querySelectorAll("[data-account-mode]")) tab.onclick = () => { mode = tab.dataset.accountMode; $("cloudAccountNotice").textContent = ""; render(); };
    $("cloudAccountForm").onsubmit = async event => {
      event.preventDefault(); if (busy) return; busy = true; render(); $("cloudAccountNotice").textContent = "";
      try {
        await request("/api/account/" + mode, { username: $("cloudAccountUsername").value.trim(), password: $("cloudAccountPassword").value });
        $("cloudAccountPassword").value = ""; await refresh(); dialog.close();
      } catch (error) { $("cloudAccountNotice").textContent = error.message; }
      finally { busy = false; render(); }
    };
    $("cloudAccountLogout").onclick = async () => {
      if (busy) return; busy = true;
      try { await request("/api/account/logout", {}); await refresh(); }
      catch (error) { $("cloudAccountNotice").textContent = error.message; }
      finally { busy = false; render(); }
    };
  }
  const ready = refresh().then(() => { if (state.cloud && !state.authenticated) open(); }).catch(() => {});
  root.AliceCloudAccount = { ready, open, refresh, snapshot: () => state,
    async ensure() { await ready; if (!state.cloud) return true; await refresh(); if (!state.authenticated) { open(); return false; } return true; } };
  root.addEventListener("alice:login-required", () => {
    // A pre-login compiler check can return 401 after registration succeeds.
    // Recheck the current cookie before opening a modal over the experiment.
    if (!loginCheck) loginCheck = refresh().then(() => {
      if (state.cloud && !state.authenticated) open();
    }).catch(() => {}).finally(() => { loginCheck = null; });
  });
  root.addEventListener("focus", () => { if (state.cloud) refresh().catch(() => {}); });
}(window));
