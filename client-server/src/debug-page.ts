import { paymentChannels } from './db';

export function renderDebugPage(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>GRUPAY Client Server · API & WS 调试台</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f4f6f9; color: #111827; font-size: 13px; }
  header { background: #fff; border-bottom: 1px solid #e5e7eb; padding: 12px 20px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  header h1 { margin: 0; font-size: 16px; }
  .wrap { max-width: 1280px; margin: 16px auto; padding: 0 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  @media (max-width: 960px) { .wrap { grid-template-columns: 1fr; } }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px; }
  .card h2 { margin: 0 0 10px; font-size: 14px; display: flex; align-items: center; justify-content: space-between; }
  .row { display: flex; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; align-items: center; }
  input, select, textarea { border: 1px solid #d1d5db; border-radius: 8px; padding: 7px 10px; font-size: 13px; background: #fff; }
  input:focus, select:focus, textarea:focus { outline: none; border-color: #1e88e5; }
  textarea { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  button { background: #1e88e5; color: #fff; border: none; border-radius: 8px; padding: 7px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  button.sec { background: #f3f4f6; color: #374151; border: 1px solid #d1d5db; }
  button.danger { background: #ef4444; }
  button:hover { opacity: 0.92; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #f1f5f9; }
  th { color: #6b7280; font-weight: 600; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .on { background: #dcfce7; color: #15803d; }
  .off { background: #f3f4f6; color: #6b7280; }
  .out { background: #dbeafe; color: #1d4ed8; }
  .in { background: #fef3c7; color: #b45309; }
  pre { background: #0f172a; color: #e2e8f0; border-radius: 8px; padding: 10px; max-height: 240px; overflow: auto; font-size: 12px; margin: 8px 0 0; }
  .full { grid-column: 1 / -1; }
  .muted { color: #6b7280; font-size: 12px; }
</style>
</head>
<body>
<header>
  <h1>GRUPAY Client Server · API &amp; WS 调试台</h1>
  <div class="row" style="margin:0">
    <span class="muted">API_KEY:</span>
    <input id="apiKey" type="password" placeholder="输入 API_KEY" style="width:180px" />
    <button class="sec" onclick="refreshAll()">刷新全部</button>
  </div>
</header>

<div class="wrap">
  <div class="card">
    <h2>在线设备 <span id="devSummary" class="muted"></span></h2>
    <table>
      <thead><tr><th>Device ID</th><th>产品</th><th>名称 / 用户</th><th>状态</th><th>容量(总/就/空/池)</th><th>失败降权</th><th>操作</th></tr></thead>
      <tbody id="devBody"></tbody>
    </table>
  </div>

  <div class="card">
    <h2>向指定 WS 设备发消息</h2>
    <div class="row">
      <select id="wsDevice" style="min-width:170px"></select>
      <select id="wsPreset" onchange="applyPreset()">
        <option value="order.create.req">order.create.req (建单请求)</option>
        <option value="server.balance.sync">server.balance.sync (同步余额)</option>
        <option value="client.kick">client.kick (踢下线)</option>
      </select>
    </div>
    <div class="row">
      <input id="wsType" value="order.create.req" style="flex:1" placeholder="消息 type" />
      <button onclick="sendWs()">发送 WS 消息</button>
    </div>
    <textarea id="wsPayload" rows="6"></textarea>
    <pre id="wsResult">等待发送...</pre>
  </div>

  <div class="card">
    <h2>HTTP 建单测试 (POST /api/order)</h2>
    <div class="row">
      <input id="ordProd" value="douyin" style="width:90px" placeholder="product" />
      <input id="ordNo" placeholder="平台订单号（留空自动生成）" style="flex:1" />
      <input id="ordAmt" value="100" type="number" style="width:90px" placeholder="金额(分)" />
      <select id="ordPt">
        ${paymentChannels.map((code) => `<option value="${code}"${code === 'wechat' ? ' selected' : ''}>${code}</option>`).join('')}
      </select>
    </div>
    <div class="row">
      <label><input id="ordSchema" type="checkbox" /> 提取 Schema</label>
      <input id="ordNotify" placeholder="notify_url（可选）" style="flex:1" />
      <button onclick="createOrder()">发起建单</button>
    </div>
    <pre id="ordResult">等待请求...</pre>
  </div>

  <div class="card">
    <h2>已同步账号 (GET /api/account) <span id="accSummary" class="muted"></span></h2>
    <table>
      <thead><tr><th>昵称 / UID</th><th>产品 / 设备</th><th>权重</th><th>失败降权</th><th>状态</th><th>操作</th></tr></thead>
      <tbody id="accBody"></tbody>
    </table>
  </div>

  <div class="card full">
    <h2>最近 WS 收发日志 <button class="sec" onclick="loadLogs()">刷新日志</button></h2>
    <table>
      <thead><tr><th>时间</th><th>方向</th><th>设备</th><th>Type</th><th>Payload</th></tr></thead>
      <tbody id="logBody"></tbody>
    </table>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);
function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function headers() {
  return { 'content-type': 'application/json', 'authorization': 'Bearer ' + $('apiKey').value.trim() };
}
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { ...headers(), ...(opts.headers || {}) } });
  return res.json();
}
function applyPreset() {
  const t = $('wsPreset').value;
  $('wsType').value = t;
  const presets = {
    'order.create.req': { req_id: 'dbg_' + Date.now(), order_no: 'P' + Date.now(), product_name: 'douyin', amount: 100, ptcode: 'wechat', extract_schema: false, timeout_ms: 45000 },
    'server.balance.sync': { available_balance: 12345 },
    'client.kick': { reason: '调试页面手动踢下线' }
  };
  $('wsPayload').value = JSON.stringify(presets[t] || {}, null, 2);
}
async function loadDevices() {
  const res = await api('/api/device');
  const list = res.data || [];
  const online = list.filter(d => d.online === 1).length;
  $('devSummary').textContent = '共 ' + list.length + ' · 在线 ' + online;
  $('devBody').innerHTML = list.map(d => '<tr>' +
    '<td><code>' + escapeHtml(d.device_id) + '</code></td>' +
    '<td><code>' + escapeHtml((d.product_name || 'douyin')) + '</code></td>' +
    '<td>' + escapeHtml(d.name) + '<div class="muted">' + escapeHtml(d.username || '') + '</div></td>' +
    '<td><span class="pill ' + (d.online ? 'on' : 'off') + '">' + (d.online ? '在线' : '离线') + '</span></td>' +
    '<td>' + d.account_count + '/' + d.ready_account_count + '/' + d.free_slots + '/' + d.pool_count + '</td>' +
    '<td>' + (d.fail_count || 0) + '</td>' +
    '<td>' + (d.online ? '<button class="danger" data-id="' + escapeHtml(d.device_id) + '" onclick="kick(this.dataset.id)">踢下线</button>' : '-') + '</td>' +
    '</tr>').join('') || '<tr><td colspan="7" class="muted">暂无设备</td></tr>';
  const prev = $('wsDevice').value;
  $('wsDevice').innerHTML = list.filter(d => d.online === 1).map(d =>
    '<option value="' + escapeHtml(d.device_id) + '">[' + escapeHtml((d.product_name || 'douyin')) + '] ' + escapeHtml(d.username || '') + ' / ' + escapeHtml(d.name) + ' (' + escapeHtml(d.device_id) + ')</option>'
  ).join('') || '<option value="">无在线设备</option>';
  if (prev) $('wsDevice').value = prev;
}
async function kick(deviceId) {
  await api('/api/device/' + encodeURIComponent(deviceId) + '/kick', { method: 'POST', body: '{}' });
  await refreshAll();
}
async function sendWs() {
  const deviceId = $('wsDevice').value;
  if (!deviceId) { $('wsResult').textContent = '请先连接在线设备'; return; }
  let data = {};
  try { data = JSON.parse($('wsPayload').value || '{}'); } catch (e) { $('wsResult').textContent = 'JSON 格式错误: ' + e; return; }
  const res = await api('/api/device/' + encodeURIComponent(deviceId) + '/send', {
    method: 'POST',
    body: JSON.stringify({ type: $('wsType').value.trim(), data })
  });
  $('wsResult').textContent = JSON.stringify(res, null, 2);
  setTimeout(loadLogs, 300);
}
async function createOrder() {
  const orderNo = $('ordNo').value.trim() || ('P' + Date.now());
  const res = await api('/api/order', {
    method: 'POST',
    body: JSON.stringify({
      order_no: orderNo,
      product_name: $('ordProd').value.trim() || 'douyin',
      amount: Number($('ordAmt').value) || 100,
      ptcode: $('ordPt').value,
      extract_schema: $('ordSchema').checked,
      notify_url: $('ordNotify').value.trim(),
      device_id: $('wsDevice').value || undefined
    })
  });
  $('ordResult').textContent = JSON.stringify(res, null, 2);
  setTimeout(loadLogs, 300);
}
async function loadAccounts() {
  const res = await api('/api/account');
  const list = res.data || [];
  $('accSummary').textContent = '共 ' + list.length;
  $('accBody').innerHTML = list.map(a => '<tr>' +
    '<td>' + escapeHtml(a.nickname) + '<div class="muted">' + escapeHtml(a.external_id) + '</div></td>' +
    '<td><code>' + escapeHtml(a.product_name) + '</code><div class="muted">' + escapeHtml(a.username || '') + ' · ' + escapeHtml(a.device_name || a.device_id) + '</div></td>' +
    '<td><strong>' + a.weight + '</strong></td>' +
    '<td>' + (a.fail_count || 0) + '</td>' +
    '<td><span class="pill ' + (a.accept_status === 'ready' && a.account_status === 'normal' ? 'on' : 'off') + '">' + escapeHtml(a.accept_status) + '/' + escapeHtml(a.account_status) + '</span></td>' +
    '<td><button class="sec" data-id="' + escapeHtml(a.account_key) + '" onclick="setWeight(this.dataset.id,' + a.weight + ')">改权重</button></td>' +
    '</tr>').join('') || '<tr><td colspan="6" class="muted">暂无账号</td></tr>';
}
async function setWeight(accountKey, cur) {
  const raw = prompt('输入新权重（数值越大越优先，0~9999）', String(cur));
  if (raw === null) return;
  const w = Number.parseInt(raw, 10);
  if (!Number.isFinite(w) || w < 0) return;
  await api('/api/account/' + encodeURIComponent(accountKey), {
    method: 'PUT',
    body: JSON.stringify({ weight: w })
  });
  await loadAccounts();
}
async function loadLogs() {
  const res = await api('/api/ws-log?limit=60');
  const list = res.data || [];
  $('logBody').innerHTML = list.map(l => '<tr>' +
    '<td>' + new Date(l.ts).toLocaleTimeString() + '</td>' +
    '<td><span class="pill ' + (l.direction === 'OUT' ? 'out' : 'in') + '">' + l.direction + '</span></td>' +
    '<td><code>' + escapeHtml(l.deviceId) + '</code></td>' +
    '<td><code>' + escapeHtml(l.type) + '</code></td>' +
    '<td><code style="word-break:break-all">' + escapeHtml(JSON.stringify(l.payload)) + '</code></td>' +
    '</tr>').join('') || '<tr><td colspan="5" class="muted">暂无日志</td></tr>';
}
async function refreshAll() {
  await Promise.all([loadDevices(), loadAccounts(), loadLogs()]);
}
applyPreset();
refreshAll();
setInterval(refreshAll, 5000);
</script>
</body>
</html>`;
}
