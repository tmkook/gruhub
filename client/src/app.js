const $ = (id) => document.getElementById(id);
const native = (name, args = {}) => window.__TAURI__.core.invoke(name, args);
let login,
  socket,
  pending,
  timer,
  retry,
  retryDelay = 1000,
  ready = false,
  online = false,
  latest,
  deviceId,
  accountId;
const model = navigator.userAgentData?.platform || navigator.platform || "设备";
function notice(text = "") {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}
function page(name) {
  for (const button of document.querySelectorAll("[data-page]")) {
    const current = button.dataset.page === name;
    $(button.dataset.page).hidden = !current;
    if (current) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}
for (const b of document.querySelectorAll("[data-page]"))
  b.onclick = () => page(b.dataset.page);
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
function controls() {
  $("toggle").disabled = !online || !!pending;
  $("add").disabled = !online || !!pending;
  for (const b of $("list").querySelectorAll("button"))
    b.disabled = !online || !!pending || b.dataset.blocked === "true";
}
function render(data) {
  latest = data;
  ready = data.ready_status;
  $("service").textContent = ready ? "服务已开启" : "服务已暂停";
  $("toggle").textContent = ready ? "暂停服务" : "开始服务";
  // payment amounts are integer minor units, including currencies with zero or three decimals.
  const format = new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: data.currency,
  });
  const amount = (n) =>
    format.format(
      Number(n) / 10 ** format.resolvedOptions().maximumFractionDigits,
    );
  $("balance").textContent = amount(data.balance);
  $("today").textContent = amount(data.today);
  $("list").replaceChildren();
  if (!data.accounts.length) $("list").textContent = "此设备暂无授权账号";
  for (const a of data.accounts) {
    const item = document.createElement("article");
    item.className = "card account";
    const title = document.createElement("strong");
    title.textContent = a.nickname;
    const desc = document.createElement("p");
    desc.textContent = [
      a.external_id,
      a.enabled ? (a.login_status ? "已授权" : "待授权") : "管理员已禁用",
      a.ready_status ? "已开启" : "已暂停",
      amount(a.balance),
    ].join(" · ");
    const actions = document.createElement("div");
    actions.className = "actions";
    function action(title, fn, blocked = false) {
      const btn = document.createElement("button");
      btn.className = "btn-outline";
      btn.textContent = title;
      btn.dataset.blocked = String(blocked);
      btn.onclick = fn;
      actions.append(btn);
    }
    action(
      a.ready_status ? "暂停" : "恢复",
      () => perform("account.ready", { id: a.id, ready: !a.ready_status }),
      !a.ready_status && (!a.enabled || !a.login_status),
    );
    action("重新授权", () => grant(a.id), !a.enabled);
    action(
      "撤销授权",
      () => {
        if (confirm("撤销后需要重新授权，继续吗？"))
          perform("account.revoke", { id: a.id });
      },
      !a.login_status,
    );
    item.append(title, desc, actions);
    $("list").append(item);
  }
  controls();
}
function clearView() {
  latest = null;
  $("list").textContent = "连接后可查看此设备的账号";
  $("balance").textContent = $("today").textContent = "—";
  $("service").textContent = "设备离线";
  $("latency").textContent = "连接延迟 —";
  controls();
}
function clearPending(error) {
  if (pending) {
    clearTimeout(pending.timeout);
    pending.reject(error);
    pending = null;
  }
}
function disconnect() {
  clearInterval(timer);
  clearTimeout(retry);
  retry = null;
  const old = socket;
  socket = null;
  old?.close();
  online = false;
  clearPending(Error("连接已关闭"));
  clearView();
}
function request(type, data = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN || pending)
    return Promise.reject(Error("请等待连接或当前操作完成"));
  const ws = socket,
    id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pending = {
      id,
      resolve,
      reject,
      timeout: setTimeout(() => ws.close(4000, "timeout"), 30000),
    };
    controls();
    ws.send(JSON.stringify({ type, request_id: id, ...data }));
  });
}
async function perform(type, data) {
  try {
    render(await request(type, data));
    notice();
    return true;
  } catch (e) {
    notice(e.message);
    return false;
  }
}
function stopForeground() {
  void native("foreground_service", { active: false }).catch(() => {});
}
function connect() {
  disconnect();
  if (!login) return;
  const ws = new WebSocket(login.endpoint);
  socket = ws;
  $("connection").textContent = "连接中";
  ws.onmessage = (event) => {
    if (ws !== socket) return;
    const msg = JSON.parse(event.data);
    if (!pending || msg.request_id !== pending.id) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timeout);
    controls();
    if (msg.ok) p.resolve(msg.data);
    else p.reject(Error(msg.error));
  };
  ws.onopen = async () => {
    if (ws !== socket) return;
    try {
      const data = await request("auth", {
        username: login.username,
        password: login.password,
        device_uid: deviceId,
        device_name: login.deviceName,
        device_model: model,
        ready,
      });
      if (ws !== socket) return;
      online = true;
      retryDelay = 1000;
      render(data);
      notice();
      $("connection").textContent = "已连接";
      page("home");
      let latency = 0;
      timer = setInterval(async () => {
        if (pending || ws !== socket) return;
        const start = performance.now();
        if (await perform("heartbeat", { ping_ms: latency })) {
          latency = Math.min(120000, Math.round(performance.now() - start));
          $("latency").textContent = "连接延迟 " + latency + " ms";
        }
      }, 20000);
      try {
        await native("credentials", { value: JSON.stringify(login) });
      } catch {
        notice("系统安全存储不可用，下次启动需重新登录");
      }
    } catch (e) {
      if (ws === socket) {
        notice(e.message);
        ws.close();
      }
    }
  };
  ws.onclose = (e) => {
    if (ws !== socket) return;
    disconnect();
    $("connection").textContent = "未连接";
    if ([4003, 4009, 1008].includes(e.code)) {
      ready = false;
      stopForeground();
      notice(
        e.code === 4009
          ? "此设备已在另一连接登录"
          : "认证或访问被拒绝，请检查设置",
      );
      page("settings");
      return;
    }
    if (login) {
      $("connection").textContent = "等待重连";
      retry = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
  };
}
$("login").onsubmit = (e) => {
  e.preventDefault();
  try {
    const next = {
      endpoint: endpoint($("endpoint").value),
      username: $("username").value.trim(),
      password: $("password").value,
      deviceName: $("device-name").value.trim(),
    };
    if (!deviceId) throw Error("设备信息尚未就绪");
    ready = false;
    stopForeground();
    login = next;
    retryDelay = 1000;
    connect();
  } catch (e) {
    notice(e.message);
  }
};
$("logout").onclick = async () => {
  login = null;
  ready = false;
  stopForeground();
  disconnect();
  $("password").value = "";
  $("connection").textContent = "未连接";
  try {
    await native("credentials", { value: "" });
    notice("已退出登录");
  } catch {
    notice("连接已关闭，系统保存的登录信息未能清除");
  }
};
$("toggle").onclick = async () => {
  const start = !ready;
  try {
    if (start) await native("foreground_service", { active: true });
    const changed = await perform("device.ready", { ready: start });
    if ((!changed && start) || (changed && !start)) stopForeground();
  } catch {
    notice("系统未允许开启设备服务");
  }
};
$("open-auth").onclick = async () => {
  try {
    await native("open_authorization", { url: latest.authorization_url });
  } catch {
    $("grant-error").textContent = "打开渠道授权页失败";
  }
};
function grant(id) {
  accountId = id;
  $("open-auth").hidden = !latest?.authorization_url;
  $("grant").value = "";
  $("grant-error").textContent = "";
  $("authorization").showModal();
}
$("add").onclick = () => grant(undefined);
$("cancel").onclick = () => $("authorization").close();
$("authorization").onclose = () => {
  $("grant").value = "";
};
$("grant-form").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const data = await request("account.authorize", {
      id: accountId,
      grant: $("grant").value,
    });
    render(data);
    $("authorization").close();
  } catch (e) {
    $("grant-error").textContent = e.message;
  }
};
$("autostart").onchange = async (e) => {
  const input = e.target;
  try {
    await native("plugin:autostart|" + (input.checked ? "enable" : "disable"));
  } catch {
    input.checked = !input.checked;
    notice("修改开机自启失败");
  }
};
async function init() {
  page("settings");
  $("device-name").value = model;
  try {
    deviceId = await native("device_id");
    $("device-info").textContent = model + " · " + deviceId;
    const saved = await native("credentials", { value: null });
    if (saved) {
      const c = JSON.parse(saved);
      c.endpoint = endpoint(c.endpoint);
      login = c;
      $("endpoint").value = c.endpoint;
      $("username").value = c.username;
      $("password").value = c.password;
      $("device-name").value = c.deviceName;
      connect();
    }
  } catch {
    notice("请检查设备与系统安全存储，并在设置中连接");
  }
  try {
    $("autostart").checked = await native("plugin:autostart|is_enabled");
    $("autostart-row").hidden = false;
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !login) return;
  if (online && !pending) void perform("sync");
  else if (retry && !socket) {
    clearTimeout(retry);
    retry = null;
    connect();
  }
});
init();
