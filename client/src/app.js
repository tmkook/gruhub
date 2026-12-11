const $ = (id) => document.getElementById(id);
const native = (name, args = {}) => window.__TAURI__?.core?.invoke(name, args)
  ?? Promise.reject(Error("原生模块不可用"));

let login, socket, pending, timer, retry, retryDelay = 1000,
  ready = false, online = false, latest, deviceId, accountId;
const model = navigator.userAgentData?.platform || navigator.platform || "设备";

/* ===== 小工具 ===== */
function setConnection(text, tone = "idle") {
  const el = $("connection");
  el.textContent = text;
  el.dataset.tone = tone;
}
function notice(text = "") {
  // 登录页和主页面各自有一个 notice 位置
  const loginNotice = $("login-view")?.querySelector?.("#notice");
  const bar = $("notice-bar");
  if (loginNotice && !$("app-view").hidden) { loginNotice.hidden = true; loginNotice.textContent = ""; }
  if (!loginNotice || !$("app-view").hidden) {
    bar.textContent = text; bar.hidden = !text;
  } else {
    loginNotice.textContent = text; loginNotice.hidden = !text;
  }
}

/* ===== 页面切换（侧栏 / 底栏同步） ===== */
function page(name) {
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.id !== name;
  for (const button of document.querySelectorAll("[data-page]")) {
    const current = button.dataset.page === name;
    button.classList.toggle("active", current);
    button.setAttribute("aria-selected", String(current));
  }
  const titles = { home: "首页", browser: "浏览器", settings: "设置" };
  $("page-title").textContent = titles[name] || "";
  $("page-sub").textContent = "";
  if (name === "browser" && !$("browser-url").value && latest?.authorization_url) {
    $("browser-url").value = latest.authorization_url;
  }
  if (name === "settings") syncSettingsView();
  updateBrowserTab(name === "browser");
}
for (const b of document.querySelectorAll("[data-page]"))
  b.addEventListener("click", () => page(b.dataset.page));

/* ===== 响应式：宽度 < 640px 用底栏，否则用侧栏 ===== */
function setupResponsiveNav() {
  const cloneNav = () => {
    const bottom = $("bottom-nav");
    if (bottom.children.length) return;
    const src = document.querySelector(".sidebar .nav");
    if (!src) return;
    for (const btn of src.querySelectorAll("button")) {
      const b = document.createElement("button");
      b.dataset.page = btn.dataset.page;
      b.innerHTML = btn.innerHTML;
      b.addEventListener("click", () => page(btn.dataset.page));
      bottom.append(b);
    }
  };
  cloneNav();
  const mq = window.matchMedia("(max-width: 639px)");
  const apply = () => {
    const mobile = mq.matches;
    document.querySelector(".sidebar").style.display = mobile ? "none" : "";
    $("bottom-nav").hidden = !mobile;
  };
  apply();
  mq.addEventListener("change", apply);
}

/* ===== 端点校验 ===== */
function endpoint(value) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local))
    throw Error("请输入 WSS 地址，本机联调可使用 ws://127.0.0.1");
  if (url.username || url.password || url.search || url.hash)
    throw Error("地址中不能包含凭据、查询参数或片段");
  if (url.pathname === "/") url.pathname = "/ws/client";
  return url.href;
}

/* ===== 视图控制 ===== */
function controls() {
  const disabled = !online || !!pending;
  $("toggle").disabled = !online;
  $("add").disabled = disabled;
  for (const b of $("list")?.querySelectorAll("button") || [])
    b.disabled = disabled || b.dataset.blocked === "true";
}
function syncSettingsView() {
  if (!deviceId) return;
  $("set-device-name").textContent = login?.deviceName || "—";
  $("set-device-id").textContent = deviceId;
  $("set-device-model").textContent = model;
  $("set-service-state").textContent = ready ? "运行中" : "已暂停";
  $("toggle").setAttribute("aria-checked", String(ready));
}
function showApp() {
  $("login-view").hidden = true;
  $("app-view").hidden = false;
  setupResponsiveNav();
  page("home");
}
function showLogin() {
  updateBrowserTab(false);
  $("login-view").hidden = false;
  $("app-view").hidden = true;
  $("connection").textContent = "未连接";
  $("connection").dataset.tone = "idle";
}

/* ===== 渲染 ===== */
function render(data) {
  latest = data;
  ready = data.ready_status;
  const format = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amount = (n) => format.format(Number(n) / 100);
  $("accounts-count").textContent = data.accounts.length;
  $("today").textContent = amount(data.today);
  $("balance").textContent = amount(data.balance);

  $("list").replaceChildren();
  if (!data.accounts.length) $("list").append(emptyCard("此设备暂无授权账号，点击右上角「添加账号」"));
  for (const a of data.accounts) $("list").append(accountCard(a, amount));
  controls();
  syncSettingsView();
}
function accountCard(a, amount) {
  const el = document.createElement("div");
  el.className = "account-item";
  const state = !a.enabled
    ? { t: "已禁用", tone: "off" }
    : a.login_status
      ? { t: "已授权", tone: "on" }
      : { t: "待授权", tone: "busy" };
  el.innerHTML = `
    <div class="account-head">
      <strong>${escapeHtml(a.nickname)}</strong>
      <span class="status" data-tone="${state.tone}">${state.t}</span>
    </div>
    <div class="account-meta">
      <span>${escapeHtml(a.external_id)}</span>
      <span>${a.ready_status ? "服务已开启" : "服务已暂停"}</span>
      <span>${amount(a.balance)}</span>
    </div>
    <div class="account-actions"></div>`;
  const actions = el.querySelector(".account-actions");
  const mk = (title, fn, blocked, variant = "btn-outline") => {
    const b = document.createElement("button");
    b.className = `btn ${variant} btn-sm`;
    b.textContent = title;
    b.dataset.blocked = String(blocked);
    b.disabled = !online || blocked;
    b.onclick = fn;
    actions.append(b);
  };
  mk(a.ready_status ? "暂停" : "恢复",
    () => perform("account.ready", { id: a.id, ready: !a.ready_status }),
    !a.ready_status && (!a.enabled || !a.login_status));
  mk("重新授权", () => openAuthorization(a.id), !a.enabled);
  mk("撤销授权", () => {
    if (confirm("撤销后需要重新授权，继续吗？")) perform("account.revoke", { id: a.id });
  }, !a.login_status, "btn-danger");
  return el;
}
function emptyCard(text) {
  const div = document.createElement("div");
  div.className = "empty";
  div.textContent = text;
  return div;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function clearView() {
  latest = null;
  $("list").replaceChildren(emptyCard("连接后可查看此设备的账号"));
  $("accounts-count").textContent = "0";
  $("today").textContent = $("balance").textContent = "—";
  $("latency").textContent = "—";
  controls();
}

/* ===== WebSocket ===== */
function clearPending(err) {
  if (pending) { clearTimeout(pending.timeout); pending.reject(err); pending = null; }
}
function disconnect() {
  clearInterval(timer); clearTimeout(retry); retry = null;
  const old = socket; socket = null; old?.close();
  online = false; clearPending(Error("连接已关闭")); clearView();
}
let requestSequence = 0;
function request(type, data = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN || pending)
    return Promise.reject(Error("请等待连接或当前操作完成"));
  const ws = socket, id = String(++requestSequence);
  return new Promise((resolve, reject) => {
    pending = { id, resolve, reject,
      timeout: setTimeout(() => ws.close(4000, "timeout"), 30000) };
    controls();
    ws.send(JSON.stringify({ type, request_id: id, ...data }));
  });
}
async function perform(type, data) {
  try { render(await request(type, data)); notice(); return true; }
  catch (e) { notice(e.message); return false; }
}
function stopForeground() {
  void native("foreground_service", { active: false }).catch(() => {});
}
function connect() {
  disconnect();
  if (!login) return;
  const ws = new WebSocket(login.endpoint);
  socket = ws; setConnection("连接中", "busy");
  ws.onmessage = (event) => {
    if (ws !== socket) return;
    const msg = JSON.parse(event.data);
    if (!pending || msg.request_id !== pending.id) return;
    const p = pending; pending = null;
    clearTimeout(p.timeout); controls();
    msg.ok ? p.resolve(msg.data) : p.reject(Error(msg.error));
  };
  ws.onopen = async () => {
    if (ws !== socket) return;
    try {
      const data = await request("auth", {
        username: login.username, password: login.password,
        device_uid: deviceId, device_name: login.deviceName,
        device_model: model, ready,
      });
      if (ws !== socket) return;
      online = true; retryDelay = 1000; render(data); notice();
      setConnection("已连接", "on"); showApp();
      let latency = 0;
      timer = setInterval(async () => {
        if (pending || ws !== socket) return;
        const start = performance.now();
        if (await perform("heartbeat", { ping_ms: latency })) {
          latency = Math.min(120000, Math.round(performance.now() - start));
          $("latency").textContent = latency + " ms";
        }
      }, 20000);
      try { await native("credentials", { value: JSON.stringify(login) }); }
      catch { notice("系统安全存储不可用，下次启动需重新登录"); }
    } catch (e) {
      if (ws === socket) { notice(e.message); ws.close(); }
    }
  };
  ws.onclose = (e) => {
    if (ws !== socket) return;
    disconnect(); setConnection("未连接", "idle");
    if ([4003, 4009, 1008].includes(e.code)) {
      ready = false; stopForeground();
      notice(e.code === 4009
        ? "此设备已在另一连接登录"
        : "认证或访问被拒绝，请检查设置");
      page("settings");
      return;
    }
    if (login) { setConnection("等待重连", "busy"); retry = setTimeout(connect, retryDelay); retryDelay = Math.min(retryDelay * 2, 30000); }
  };
}

/* ===== 登录 / 登出 ===== */
$("login").addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const next = {
      endpoint: endpoint($("endpoint").value),
      username: $("username").value.trim(),
      password: $("password").value,
      deviceName: $("device-name").value.trim(),
    };
    if (!deviceId) throw Error("设备信息尚未就绪");
    ready = false; stopForeground(); login = next; retryDelay = 1000; connect();
  } catch (e) { notice(e.message); }
});
$("logout").addEventListener("click", async () => {
  if (androidBrowser) void browserCommand("close");
  login = null; ready = false; stopForeground(); disconnect();
  $("password").value = ""; setConnection("未连接", "idle"); showLogin();
  try { await native("credentials", { value: "" }); notice("已退出登录"); }
  catch { /* 原生不可用也没关系 */ }
});

/* ===== 服务开关 ===== */
$("toggle").addEventListener("click", async () => {
  const start = !ready;
  $("toggle").setAttribute("aria-checked", String(start));
  try {
    if (start) await native("foreground_service", { active: true });
    const changed = await perform("device.ready", { ready: start });
    if ((!changed && start) || (changed && !start)) stopForeground();
  } catch {
    notice("系统未允许开启设备服务");
    $("toggle").setAttribute("aria-checked", String(ready));
  }
});

/* ===== 授权（弹窗 / 内置浏览器） ===== */
const androidBrowser = /Android/i.test(navigator.userAgent);
const browserCommand = (action, args = {}) => native("browser_tab", {args: {action, ...args}});
let browserActive = false, browserTimer, layoutFrame;
for (const id of ["back", "forward", "reload", "ua", "cookies"])
  $("browser-" + id).hidden = !androidBrowser;

function layoutBrowser() {
  if (!androidBrowser) return;
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(() => {
    const rect = $("browser-slot").getBoundingClientRect();
    const bottom = $("bottom-nav").hidden ? innerHeight : $("bottom-nav").getBoundingClientRect().top;
    const height = Math.min(rect.height, bottom - rect.top);
    if (!browserActive || $("authorization").open || $("ua-dialog").open || $("cookie-dialog").open || rect.top < 0 || height <= 0)
      return void browserCommand("hide");
    void browserCommand("layout", {left: rect.left, top: rect.top, width: rect.width, height});
  });
}
$("browser-more").onclick = (e) => {
  e.stopPropagation();
  const menu = $("browser-menu");
  menu.hidden = !menu.hidden;
  $("browser-more").setAttribute("aria-expanded", String(!menu.hidden));
};
// 点击菜单按钮后关闭菜单
$("browser-menu").addEventListener("click", e => {
  if (e.target.closest("[data-action]")) {
    $("browser-menu").hidden = true;
    $("browser-more").setAttribute("aria-expanded", "false");
    layoutBrowser();
  }
});
// 点击外部关闭菜单
document.addEventListener("click", (e) => {
  if (!$("browser-menu").hidden && !e.target.closest(".more-wrap")) {
    $("browser-menu").hidden = true;
    $("browser-more").setAttribute("aria-expanded", "false");
  }
});

// UA 弹窗
$("browser-ua").onclick = async () => {
  $("ua-value").value = (await browserCommand("ua")).value || "";
  $("ua-dialog").showModal();
};
$("ua-cancel").onclick = () => $("ua-dialog").close();
$("ua-form").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await browserCommand("ua", {value: $("ua-value").value});
    $("ua-dialog").close();
    await browserCommand("reload");
    layoutBrowser();
  } catch (err) { notice(String(err)); }
};
$("ua-dialog").addEventListener("close", layoutBrowser);

// Cookie 弹窗
$("browser-cookies").onclick = async () => {
  const {host, names} = await browserCommand("cookies");
  const info = $("cookie-info");
  info.replaceChildren();
  if (!host) {
    info.textContent = "请先打开网页";
  } else if (!names.length) {
    info.textContent = host + "\n\n当前网址没有 Cookie";
  } else {
    info.textContent = host + " · Cookie (" + names.length + ")";
    const list = document.createElement("ul");
    list.className = "cookie-list";
    for (const n of names) {
      const li = document.createElement("li");
      li.textContent = n;
      list.append(li);
    }
    info.append(list);
  }
  $("cookie-dialog").showModal();
};
$("cookie-close").onclick = () => $("cookie-dialog").close();
$("cookie-dialog").addEventListener("close", layoutBrowser);

async function readBrowser() {
  if (!androidBrowser || !browserActive) return;
  const state = await browserCommand("state");
  if (!browserActive) return;
  $("browser-back").disabled = !state.back;
  $("browser-forward").disabled = !state.forward;
  if (state.url && document.activeElement !== $("browser-url")) $("browser-url").value = state.url;
}
function updateBrowserTab(active) {
  document.body.classList.toggle("browsing", active);
  $("browser-menu").hidden = true;
  $("browser-more").setAttribute("aria-expanded", "false");
  browserActive = active;
  clearInterval(browserTimer);
  if (!androidBrowser) return;
  layoutBrowser();
  if (active) { void readBrowser(); browserTimer = setInterval(readBrowser, 1000); }
}
for (const action of ["back", "forward", "reload"])
  $("browser-" + action).onclick = () => browserCommand(action);
window.addEventListener("resize", layoutBrowser);
window.addEventListener("scroll", layoutBrowser, true);
if (androidBrowser) new ResizeObserver(layoutBrowser).observe($("browser-slot"));
function openAuthorization(id) {
  accountId = id;
  $("open-auth").hidden = !latest?.authorization_url;
  $("grant").value = "";
  grantError();
  $("authorization").showModal();
  layoutBrowser();
}
async function openBrowser(value) {
  const url = new URL(value.includes("://") ? value : "https://" + value);
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password)
    throw Error("请输入有效的 HTTPS 网址");
  await native("open_authorization", { url: url.href });
}
$("browser-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try { $("browser-url").blur(); await openBrowser($("browser-url").value.trim()); notice(); }
  catch (error) { notice(error.message || String(error)); }
});
$("browser-bind").onclick = () => openAuthorization(accountId);
$("add").onclick = () => openAuthorization(undefined);
$("open-auth").onclick = async () => {
  try {
    if (androidBrowser) { $("authorization").close(); page("browser"); }
    await openBrowser(latest.authorization_url);
  }
  catch (error) { grantError(error.message || String(error)); }
};
function grantError(text = "") {
  const el = $("grant-error");
  el.textContent = text; el.hidden = !text;
}
$("cancel").addEventListener("click", () => $("authorization").close());
$("authorization").addEventListener("close", () => { $("grant").value = ""; layoutBrowser(); });
$("grant-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await request("account.authorize", { id: accountId, grant: $("grant").value });
    render(data); accountId = undefined; $("authorization").close();
    page("home");
  } catch (e) { grantError(e.message); }
});

/* ===== 启动：读取设备标识 & 恢复登录 ===== */
(async function boot() {
  try {
    deviceId = await native("device_id");
    $("device-info").textContent = deviceId.slice(0, 12);
  } catch {
    notice("读取设备标识失败，请重新打开应用");
    return;
  }
  try {
    const saved = await native("credentials", { value: null });
    if (saved) {
      const next = JSON.parse(saved);
      $("endpoint").value = next.endpoint;
      $("username").value = next.username;
      $("device-name").value = next.deviceName || "";
      login = next; ready = false; connect();
    }
  } catch { /* 调试环境无存储，忽略 */ }
})();
