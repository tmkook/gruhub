import { resolveProduct } from './config';
import { Hono } from 'hono';
import { decryptUserToken, encryptUserToken, verifyPassword } from './crypto';
import { isPtCode, paymentChannels, type ClientServerDb, type DailyStats, type UserRow } from './db';
import { renderDebugPage } from './debug-page';
import { NoAvailableDeviceError, UnsupportedPtcodeError, type WsHub } from './ws-hub';

const DEFAULT_RESET_PASSWORD = '123456';

function sanitizeUser(u: UserRow & Partial<DailyStats>) {
  return {
    id: u.id,
    username: u.username,
    product_name: u.product_name,
    balance: u.balance,
    status: u.status,
    dispatch_enabled: u.dispatch_enabled === 1,
    created_at: u.created_at,
    today_amount: u.today_amount,
    yesterday_amount: u.yesterday_amount,
    today_order_count: u.today_order_count,
    yesterday_order_count: u.yesterday_order_count,
    today_paid_count: u.today_paid_count,
    yesterday_paid_count: u.yesterday_paid_count,
  };
}

export function createApp(opts: {
  db: ClientServerDb;
  hub: WsHub;
  apiKey: string;
}): Hono {
  const { db, hub, apiKey } = opts;
  const app = new Hono();

  const ok = (data: unknown, message = 'ok') => ({ code: 0, message, data });
  const okList = (data: unknown[], total: number) => ({
    code: 0,
    message: 'ok',
    data,
    total,
  });
  const fail = (message: string, code = 400) => ({ code, message, data: null });

  const extractBearer = (authHeader: string | undefined): string => {
    if (!authHeader) return '';
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  };

  const requireApiKey = (authHeader: string | undefined): boolean =>
    extractBearer(authHeader) === apiKey;

  // 健康检查
  app.get('/health', (c) => {
    hub.expire();
    const devices = db.listDevices();
    const online = devices.filter((d) => d.online === 1);
    return c.json(
      ok({
        status: 'up',
        online_devices: online.length,
        total_devices: devices.length,
        total_free_slots: online.reduce((s, d) => s + d.free_slots, 0),
        total_pool_count: online.reduce((s, d) => s + d.pool_count, 0),
      }),
    );
  });

  // 内置 API & WS 调试页面
  app.get('/debug', (c) => c.html(renderDebugPage()));

  // 客户端登录认证：按 users.product_name 自动匹配产品
  app.post('/api/client/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const deviceId = String(body.device_id ?? '').trim();
    const deviceName = String(body.device_name ?? '').trim();
    const deviceModel = String(body.device_model ?? '').trim();

    if (!username || !password) {
      return c.json(fail('请输入用户名和密码', 400), 400);
    }

    const user = db.getUserByUsername(username);
    if (!user || user.status !== 'active') {
      return c.json(fail('账号不存在或已禁用', 401), 401);
    }
    if (!verifyPassword(password, user.password_hash)) {
      return c.json(fail('用户名或密码错误', 401), 401);
    }

    const product = resolveProduct(user.product_name);
    if (!product) {
      return c.json(fail(`用户关联产品不存在或未配置脚本：${user.product_name || '(空)'}`, 400), 400);
    }

    const token = encryptUserToken({ id: user.id, username: user.username }, user.password_hash);

    if (deviceId) {
      const existing = db.getDeviceByDeviceId(deviceId);
      if (existing && existing.user_id !== user.id) {
        return c.json(fail('设备已绑定其他用户', 409), 409);
      }
      db.upsertDevice({
        deviceId,
        userId: user.id,
        productName: user.product_name,
        name: existing?.name ?? (deviceName || username),
        model: deviceModel,
      });
    }

    const reqUrl = new URL(c.req.url);
    const wsProto = reqUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    c.header('Cache-Control', 'no-store');
    return c.json(
      ok({
        token,
        ws_url: `${wsProto}//${reqUrl.host}/ws/client`,
        product_name: user.product_name,
        ...product,
        user: {
          id: user.id,
          username: user.username,
          product_name: user.product_name,
          available_balance: db.funds.available(user.id),
        },
      }),
    );
  });

  // 客户端自助修改密码（校验当前客户端 Token + 原密码，返回新加密 Token）
  app.post('/api/client/password', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawToken = extractBearer(c.req.header('authorization'));
    if (!rawToken) {
      return c.json(fail('未登录或缺少凭证', 401), 401);
    }
    const payload = decryptUserToken(rawToken, (id) => {
      const u = db.getUserById(id);
      return u && u.status === 'active' ? u.password_hash : null;
    });
    if (!payload) {
      return c.json(fail('登录凭证已失效，请重新登录', 401), 401);
    }
    const user = db.getUserById(payload.id);
    if (!user || user.status !== 'active') {
      return c.json(fail('账号不存在或已禁用', 401), 401);
    }

    const oldPassword = String(body.old_password ?? '');
    const newPassword = String(body.new_password ?? '');
    const currentDeviceId = String(body.device_id ?? '').trim();

    if (!oldPassword || !newPassword) {
      return c.json(fail('原密码与新密码不能为空', 400), 400);
    }
    if (newPassword.length < 6) {
      return c.json(fail('新密码长度不能少于 6 位', 400), 400);
    }
    if (!verifyPassword(oldPassword, user.password_hash)) {
      return c.json(fail('原密码不正确', 400), 400);
    }

    const updated = db.updateUserPassword(user.id, newPassword)!;
    const nextToken = encryptUserToken(
      { id: updated.id, username: updated.username },
      updated.password_hash,
    );
    // 踢掉同账号的其他在线设备，要求使用新密码重新登录
    hub.kickUserDevices(user.id, '账号密码已变更，请重新登录', currentDeviceId || undefined);
    if (currentDeviceId) hub.disconnectForPasswordChange(user.id, currentDeviceId);
    return c.json(ok({ token: nextToken }, '密码修改成功'));
  });

  // 以下 /api/* 管理与业务接口统一 API_KEY 鉴权
  app.use('/api/*', async (c, next) => {
    if (!requireApiKey(c.req.header('authorization'))) {
      return c.json(fail('Unauthorized', 401), 401);
    }
    return next();
  });

  app.get('/api/ledger', (c) => {
    hub.expire();
    const { keyword = '', kind = '', limit, offset } = c.req.query();
    const page = db.funds.list(
      keyword,
      kind,
      Math.min(200, Math.max(1, Number.parseInt(limit ?? '') || 20)),
      Math.max(0, Number.parseInt(offset ?? '') || 0),
    );
    return c.json(okList(page.items, page.total));
  });
  app.post('/api/notify/retry', async (c) => c.json(ok(await hub.retry())));

  // ==================== 1. 用户管理 (/api/user) ====================

  app.get('/api/user', (c) => {
    const res = db.queryUsers({
      status: c.req.query('status') || undefined,
      productName: c.req.query('product_name') || undefined,
      keyword: c.req.query('keyword') || undefined,
      limit: Number(c.req.query('limit') ?? 100) || 100,
      offset: Number(c.req.query('offset') ?? 0) || 0,
    });
    return c.json(okList(res.items.map(sanitizeUser), res.total));
  });

  app.post('/api/user', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const productName = String(body.product_name ?? body.product ?? 'douyin').trim();
    if (!username || !password) {
      return c.json(fail('username 与 password 不能为空', 400), 400);
    }
    if (!resolveProduct(productName)) {
      return c.json(fail(`不支持的产品：${productName}`, 400), 400);
    }
    if (db.getUserByUsername(username)) {
      return c.json(fail('username 已存在', 409), 409);
    }
    const initial = Number(body.balance ?? 0);
    if (!Number.isSafeInteger(initial) || initial < 0) return c.json(fail('余额无效', 400), 400);
    const user = db.createUser({
      username,
      password,
      productName,
      balance: initial,
    });
    return c.json(ok(sanitizeUser(user)));
  });

  // 修改用户状态与核销派单开关（关联产品 product_name 创建后不可修改）
  app.put('/api/user/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return c.json(fail('用户 ID 无效', 400), 400);
    const existing = db.getUserById(id);
    if (!existing) return c.json(fail('用户不存在', 404), 404);

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (
      (body.product_name !== undefined && String(body.product_name).trim() !== existing.product_name) ||
      (body.product !== undefined && String(body.product).trim() !== existing.product_name)
    ) {
      return c.json(fail('关联产品在创建后不可修改', 400), 400);
    }

    if (
      body.password !== undefined ||
      body.new_password !== undefined ||
      body.password_hash !== undefined
    ) {
      return c.json(fail('管理端仅支持重置密码', 400), 400);
    }
    let updated = existing;
    if (body.status !== undefined) {
      if (body.status !== 'active' && body.status !== 'disabled') {
        return c.json(fail('status 仅支持 active 或 disabled', 400), 400);
      }
      updated = db.updateUserStatus(id, body.status)!;
      if (body.status === 'disabled') {
        hub.kickUserDevices(id, '账号已被管理员禁用');
      }
    }
    if (body.dispatch_enabled !== undefined) {
      const flag = body.dispatch_enabled;
      const enabled = flag === true || flag === 1 || flag === '1' || flag === 'true';
      const disabled = flag === false || flag === 0 || flag === '0' || flag === 'false';
      if (!enabled && !disabled) {
        return c.json(fail('dispatch_enabled 仅支持 true 或 false', 400), 400);
      }
      updated = db.updateUserDispatch(id, enabled)!;
    }
    return c.json(ok(sanitizeUser(updated)));
  });

  // 服务端重置用户密码为默认 123456
  app.post('/api/user/:id/reset-password', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return c.json(fail('用户 ID 无效', 400), 400);
    const updated = db.updateUserPassword(id, DEFAULT_RESET_PASSWORD);
    if (!updated) return c.json(fail('用户不存在', 404), 404);
    const kicked = hub.kickUserDevices(id, '管理员已重置密码为默认密码，请重新登录');
    return c.json(
      ok({
        id,
        default_password: DEFAULT_RESET_PASSWORD,
        kicked_devices: kicked,
      }),
    );
  });

  app.post('/api/user/:id/balance', async (c) => {
    const id = Number(c.req.param('id'));
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const balance = Number(body.balance);
    if (body.balance == null || String(body.balance).trim() === '')
      return c.json(fail('余额不能为空', 400), 400);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isInteger(balance) || balance < 0) {
      return c.json(fail('参数无效', 400), 400);
    }
    if (!db.getUserById(id)) return c.json(fail('用户不存在', 404), 404);
    if (!db.funds.adjust(id, balance)) return c.json(fail('目标余额不能小于已占用金额', 409), 409);
    const pushed = hub.syncBalance(id);
    return c.json(ok({ id, balance, pushed_devices: pushed }));
  });

  // 删除用户（ON DELETE CASCADE 自动级联删除名下 devices / accounts / orders）
  app.delete('/api/user/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return c.json(fail('用户 ID 无效', 400), 400);
    if (!db.getUserById(id)) return c.json(fail('用户不存在', 404), 404);
    hub.kickUserDevices(id, '账号已被管理员删除');
    const deleted = db.deleteUser(id);
    return c.json(ok({ deleted }));
  });

  // ==================== 2. 设备管理 (/api/device) ====================

  app.get('/api/device', (c) => {
    const rawOnline = c.req.query('online');
    const rawUserId = c.req.query('user_id');
    const res = db.queryDevices({
      userId: rawUserId ? Number.parseInt(rawUserId, 10) : undefined,
      productName: c.req.query('product_name') || undefined,
      online: rawOnline === '1' || rawOnline === '0' ? Number(rawOnline) : undefined,
      limit: Number(c.req.query('limit') ?? 100) || 100,
      offset: Number(c.req.query('offset') ?? 0) || 0,
    });
    return c.json(okList(res.items, res.total));
  });

  app.put('/api/device/:deviceId', async (c) => {
    const deviceId = c.req.param('deviceId').trim();
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (
      (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) ||
      (body.ready !== undefined && typeof body.ready !== 'boolean') ||
      (body.name === undefined && body.ready === undefined)
    ) {
      return c.json(fail('请传入有效设备名称或布尔值 ready'), 400);
    }
    const updated = db.updateDeviceAdmin(deviceId, {
      name: typeof body.name === 'string' ? body.name : undefined,
      ready: typeof body.ready === 'boolean' ? body.ready : undefined,
    });
    if (!updated) return c.json(fail('设备不存在', 404), 404);
    const pushed = hub.sendToDevice(deviceId, 'device.sync', {
      name: updated.name,
      ready: updated.ready === 1,
    });
    return c.json(
      ok({
        device: updated,
        pushed: pushed.sent,
      }),
    );
  });

  app.post('/api/device/:deviceId/kick', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const kicked = hub.kickDevice(c.req.param('deviceId'), String(body.reason ?? '管理员强制下线'));
    return c.json(ok({ kicked }));
  });

  app.post('/api/device/:deviceId/send', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const type = String(body.type ?? '').trim();
    const data = (body.data ?? {}) as Record<string, unknown>;
    if (!type) return c.json(fail('type 不能为空', 400), 400);
    const res = hub.sendToDevice(c.req.param('deviceId'), type, data);
    if (!res.sent) return c.json(fail('设备不在线', 404), 404);
    return c.json(ok(res));
  });

  // 删除设备（ON DELETE CASCADE 自动级联删除名下 accounts / orders）
  app.delete('/api/device/:deviceId', (c) => {
    const deviceId = c.req.param('deviceId').trim();
    const device = db.getDeviceByDeviceId(deviceId);
    if (!device) {
      return c.json(fail('设备不存在', 404), 404);
    }
    hub.kickDevice(deviceId, '设备已被管理员删除');
    const deleted = db.deleteDevice(deviceId);
    hub.syncBalance(device.user_id);
    return c.json(ok({ deleted }));
  });

  // ==================== 3. 核销账号管理 (/api/account) ====================

  app.get('/api/account', (c) => {
    const res = db.queryAccounts({
      deviceId: c.req.query('device_id') || undefined,
      productName: c.req.query('product_name') || undefined,
      acceptStatus: c.req.query('accept_status') || undefined,
      accountStatus: c.req.query('account_status') || undefined,
      keyword: c.req.query('keyword') || undefined,
      limit: Number(c.req.query('limit') ?? 100) || 100,
      offset: Number(c.req.query('offset') ?? 0) || 0,
    });
    return c.json(okList(res.items, res.total));
  });

  app.put('/api/account/:accountKey', async (c) => {
    const accountKey = c.req.param('accountKey').trim();
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const existing = db.getAccountByKey(accountKey);
    if (!existing) {
      return c.json(fail('账号不存在', 404), 404);
    }
    const updated = db.upsertAccount({
      accountKey: existing.account_key,
      deviceId: existing.device_id,
      userId: existing.user_id,
      productName: existing.product_name,
      externalId: existing.external_id,
      nickname: existing.nickname,
      weight:
        typeof body.weight === 'number'
          ? Math.max(0, Math.min(9999, Math.trunc(body.weight)))
          : existing.weight,
      dailyLimit:
        typeof body.daily_limit === 'number'
          ? Math.max(0, Math.trunc(body.daily_limit))
          : existing.daily_limit,
      totalLimit:
        typeof body.total_limit === 'number'
          ? Math.max(0, Math.trunc(body.total_limit))
          : existing.total_limit,
      acceptStatus:
        body.accept_status === 'ready' || body.accept_status === 'paused'
          ? body.accept_status
          : existing.accept_status,
      rechargeTarget:
        typeof body.recharge_target === 'string'
          ? body.recharge_target.trim()
          : existing.recharge_target,
    });
    const pushed = hub.sendToDevice(updated.device_id, 'account.sync', { ...updated });
    return c.json(ok({ account: updated, pushed: pushed.sent }));
  });

  // 远程触发客户端对该账号执行后台无头「测试恢复」建单
  app.post('/api/account/:accountKey/test', async (c) => {
    const accountKey = c.req.param('accountKey').trim();
    const existing = db.getAccountByKey(accountKey);
    if (!existing) return c.json(fail('账号不存在', 404), 404);
    try {
      const result = await hub.requestTestAccount(existing.device_id, accountKey);
      const latest = db.getAccountByKey(accountKey) ?? existing;
      return c.json(ok({ ...result, account: latest }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json(fail(msg, 502), 502);
    }
  });

  // 删除账号（ON DELETE CASCADE 自动级联删除关联 orders，并通知在线客户端移除）
  app.delete('/api/account/:accountKey', (c) => {
    const accountKey = c.req.param('accountKey').trim();
    const existing = db.getAccountByKey(accountKey);
    if (!existing) return c.json(fail('账号不存在', 404), 404);
    const deleted = db.deleteAccountByKey(accountKey);
    hub.syncBalance(existing.user_id);
    const pushed = hub.sendToDevice(existing.device_id, 'account.remove', {
      account_key: accountKey,
    });
    return c.json(ok({ deleted, pushed: pushed.sent }));
  });

  // ==================== 4. 订单管理 (/api/order) ====================

  app.post('/api/order', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const orderNo = String(body.order_no ?? '').trim();
    const productName = String(body.product_name ?? body.product ?? 'douyin').trim();
    const amount = Number(body.amount ?? 0);
    const ptcode = body.ptcode === undefined ? 'wechat' : body.ptcode;
    const extractSchema = ptcode !== 'cashier' && body.extract_schema === true;
    const notifyUrl = String(body.notify_url ?? '').trim();
    const timeoutMs = typeof body.timeout_ms === 'number' ? body.timeout_ms : undefined;
    const deviceId =
      typeof body.device_id === 'string' && body.device_id.trim() ? body.device_id.trim() : undefined;

    if (!orderNo) {
      return c.json(fail('order_no 不能为空', 400), 400);
    }
    if (!resolveProduct(productName)) {
      return c.json(fail(`不支持的产品：${productName}`, 400), 400);
    }
    if (notifyUrl && (!/^https?:\/\//i.test(notifyUrl) || !URL.canParse(notifyUrl)))
      return c.json(fail('回调地址无效', 400), 400);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return c.json(fail('amount 必须为正整数（分）', 400), 400);
    }
    if (!isPtCode(ptcode)) {
      return c.json(fail('ptcode 仅支持 ' + paymentChannels.join(' / '), 400), 400);
    }
    if (db.getOrderByNo(orderNo) || db.funds.hold(orderNo)) {
      return c.json(fail('order_no 已存在', 409), 409);
    }

    try {
      const order = await hub.dispatchCreateOrder({
        orderNo,
        productName,
        amount,
        ptcode,
        extractSchema,
        notifyUrl,
        timeoutMs,
        deviceId,
      });
      return c.json(ok(order));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof UnsupportedPtcodeError) return c.json(fail(msg, 400), 400);
      if (err instanceof NoAvailableDeviceError)
        return c.json({ ...fail(msg, 502), accepted: false }, 502);
      return c.json(fail(msg, 502), 502);
    }
  });

  app.get('/api/order', (c) => {
    hub.expire();
    const res = db.queryOrders({
      status: c.req.query('status') || undefined,
      deviceId: c.req.query('device_id') || undefined,
      productName: c.req.query('product_name') || undefined,
      accountKey: c.req.query('account_key') || undefined,
      orderNo: c.req.query('order_no') || undefined,
      limit: Number(c.req.query('limit') ?? 100) || 100,
      offset: Number(c.req.query('offset') ?? 0) || 0,
    });
    return c.json(okList(res.items, res.total));
  });

  // 上游查单：只返回数据库当前状态
  app.get('/api/order/:orderNo', (c) => {
    hub.expire();
    const order = db.getOrderByKeyOrNo(c.req.param('orderNo'));
    if (!order) {
      const hold = db.funds.hold(c.req.param('orderNo'));
      return c.json(
        {
          ...fail('订单不存在', 404),
          reservation_expired: !!hold && !hold.order_id && hold.expires_at <= Date.now(),
        },
        404,
      );
    }
    return c.json(ok(order));
  });

  // 远程触发客户端立即向站点查单
  app.post('/api/order/:keyOrNo/query', async (c) => {
    const order = db.getOrderByKeyOrNo(c.req.param('keyOrNo'));
    if (!order) return c.json(fail('订单不存在', 404), 404);
    if (order.status === 'paid') {
      return c.json(ok({ paid: true, order }));
    }
    try {
      const res = await hub.requestQueryOrder(order);
      return c.json(ok(res));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json(fail(msg, 502), 502);
    }
  });

  // 后台手动补单（强制标记 paid，同步客户端并触发上游回调）
  app.post('/api/order/:keyOrNo/mark-paid', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const existing = db.getOrderByKeyOrNo(c.req.param('keyOrNo'));
    if (!existing) return c.json(fail('订单不存在', 404), 404);
    if (existing.status === 'paid') {
      return c.json(ok({ order: existing, notified: false }));
    }
    const tradeNo = String(body.trade_no ?? existing.trade_no).trim();
    if (existing.trade_no && tradeNo !== existing.trade_no)
      return c.json(fail('交易号不匹配', 400), 400);
    const updated = hub.confirmRemotePayment(existing, tradeNo);
    let notified = false;
    if (updated.notify_url) {
      const nRes = await hub.notifyUpstream(updated);
      notified = nRes.ok;
    }
    return c.json(
      ok({
        order: db.getOrderByKey(updated.order_key) ?? updated,
        notified,
      }),
    );
  });

  // 手动重推上游 notify_url 回调
  app.post('/api/order/:keyOrNo/notify', async (c) => {
    const order = db.getOrderByKeyOrNo(c.req.param('keyOrNo'));
    if (!order) return c.json(fail('订单不存在', 404), 404);
    if (order.status !== 'paid') {
      return c.json(fail('仅已支付订单可推送回调', 400), 400);
    }
    if (!order.notify_url) {
      return c.json(fail('该订单未配置 notify_url', 400), 400);
    }
    const res = await hub.notifyUpstream(order);
    return c.json(ok(res));
  });

  // 删除订单并通知客户端移除
  app.delete('/api/order/:keyOrNo', (c) => {
    const deleted = db.deleteOrderByKeyOrNo(c.req.param('keyOrNo'));
    if (!deleted) return c.json(fail('订单不存在', 404), 404);
    hub.syncBalance(deleted.user_id);
    const pushed = hub.sendToDevice(deleted.device_id, 'order.remove', {
      order_key: deleted.order_key,
    });
    return c.json(ok({ deleted: true, pushed: pushed.sent }));
  });

  app.get('/api/ws-log', (c) => {
    const limit = Number(c.req.query('limit') ?? 100) || 100;
    return c.json(ok(hub.getWsLogs(limit)));
  });

  return app;
}
