import type { ServerWebSocket } from 'bun';
import { randomUUID } from 'node:crypto';
import { resolveProduct } from './config';
import { signOrder, verifyOrderSign } from './crypto';
import { isPtCode, type ClientServerDb, type OrderRow, type PtCode } from './db';
import type { ReleaseStore } from './releases';

export interface WsClientData {
  userId: number;
  username: string;
  productName: string;
  deviceId: string;
  token: string;
  appPlatform?: string;
}

export interface WsEnvelope<T = Record<string, unknown>> {
  id: string;
  type: string;
  ts: number;
  data: T;
}

export interface WsLogRecord {
  id: string;
  ts: number;
  direction: 'IN' | 'OUT';
  deviceId: string;
  type: string;
  payload: unknown;
}

// 上游回调地址与投递状态只供管理端使用。
function clientOrder({ notify_url, notify_status, notify_count, ...order }: OrderRow) {
  return order;
}

interface PendingReq {
  ws: ServerWebSocket<WsClientData>;
  ackType: string;
  resolve: (ack: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class UnsupportedPtcodeError extends Error {}
export class NoAvailableDeviceError extends Error {}

export class WsHub {
  private readonly connections = new Map<string, ServerWebSocket<WsClientData>>();
  private readonly devicePings = new Map<string, number>();
  private readonly pendingRequests = new Map<string, PendingReq>();
  private readonly wsLogs: WsLogRecord[] = [];

  constructor(
    private readonly db: ClientServerDb,
    private readonly callbackSecret: string,
    private readonly releases?: ReleaseStore,
  ) {}

  notifyUpdate(platform: string) {
    const release = this.releases?.get(platform);
    if (!release) return;
    for (const ws of this.connections.values()) {
      if (ws.data.appPlatform === platform) this.sendRaw(ws, 'app.update', { ...release });
    }
  }

  get onlineCount(): number {
    return this.connections.size;
  }

  isDeviceOnline(deviceId: string): boolean {
    return this.connections.has(deviceId);
  }

  getPingMs(deviceId: string): number {
    return this.devicePings.get(deviceId) ?? 0;
  }

  getWsLogs(limit = 100): WsLogRecord[] {
    return this.wsLogs.slice(0, Math.min(limit, 200));
  }

  private pushLog(direction: 'IN' | 'OUT', deviceId: string, type: string, payload: unknown): void {
    this.wsLogs.unshift({
      id: randomUUID().slice(0, 12),
      ts: Date.now(),
      direction,
      deviceId,
      type,
      payload,
    });
    if (this.wsLogs.length > 200) {
      this.wsLogs.length = 200;
    }
  }

  onOpen(ws: ServerWebSocket<WsClientData>): void {
    const { deviceId, userId, username, productName } = ws.data;
    const prev = this.connections.get(deviceId);
    if (prev && prev !== ws) {
      this.onClose(prev);
      this.sendRaw(prev, 'client.kick', { reason: '同设备建立新连接' });
      try {
        prev.close(4001, 'Replaced by new connection');
      } catch {}
    }
    this.connections.set(deviceId, ws);
    this.db.upsertDevice({
      deviceId,
      userId,
      productName,
      name: this.db.getDeviceByDeviceId(deviceId)?.name ?? username,
      online: true,
    });
    this.pushLog('IN', deviceId, 'ws.open', { userId, username, productName });
  }

  onClose(ws: ServerWebSocket<WsClientData>): void {
    const { deviceId } = ws.data;
    if (this.connections.get(deviceId) === ws) {
      this.connections.delete(deviceId);
      for (const [id, pending] of this.pendingRequests) {
        if (pending.ws !== ws) continue;
        clearTimeout(pending.timer);
        this.pendingRequests.delete(id);
        pending.reject(new Error('客户端已断开连接'));
      }
      this.devicePings.delete(deviceId);
      this.db.markDeviceOffline(deviceId);
      this.pushLog('IN', deviceId, 'ws.close', {});
    }
  }

  onMessage(ws: ServerWebSocket<WsClientData>, raw: string | Buffer): void {
    if (this.connections.get(ws.data.deviceId) !== ws) return;
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    let msg: WsEnvelope;
    try {
      msg = JSON.parse(text) as WsEnvelope;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    const data = (msg.data ?? {}) as Record<string, unknown>;
    const { deviceId, userId, productName } = ws.data;
    if (msg.type !== 'client.heartbeat') {
      this.pushLog('IN', deviceId, msg.type, data);
    }

    switch (msg.type) {
      case 'client.hello': {
        const cap = (data.capacity ?? {}) as Record<string, unknown>;
        const device = this.db.getDeviceByDeviceId(deviceId);
        if (!device) return;
        this.db.upsertDevice({
          deviceId,
          userId,
          productName,
          name: device.name,
          model: String(data.device_model ?? ''),
          appVersion: String(data.app_version ?? ''),
          online: true,
          accountCount: Number(cap.account_count ?? 0) || 0,
          readyAccountCount: Number(cap.ready_account_count ?? 0) || 0,
          freeSlots: Number(cap.free_slots ?? 0) || 0,
          poolCount: Number(cap.pool_available_count ?? cap.pool_count ?? 0) || 0,
        });
        this.expire();
        const user = this.db.getUserById(userId);
        const { items: accounts, total } = this.db.queryAccounts({ deviceId, productName, limit: 500 });
        const cached = Array.isArray(data.cached_order_keys)
          ? data.cached_order_keys.filter((key): key is string => typeof key === 'string')
          : [];
        const { orders, removed } = this.db.welcomeOrders(deviceId, productName, cached);
        // 脚本摘要不一致时随欢迎消息下发最新脚本，设备无需重新登录即可生效。
        const product = resolveProduct(productName);
        const stale = !!product && String(data.script_sha256 ?? '') !== product.script_sha256;
        this.sendRaw(ws, 'server.welcome', {
          username: user?.username ?? ws.data.username,
          product_name: productName,
          available_balance: this.db.funds.available(userId),
          name: device.name,
          ready: device.ready === 1,
          accounts,
          accounts_total: total,
          orders: orders.map(clientOrder),
          removed_order_keys: removed,
          ...(stale && product
            ? { scripts: product.scripts, script_sha256: product.script_sha256 }
            : {}),
        });
        // 连接建立后主动下发最新版本，客户端自行比较版本号决定是否提示更新。
        ws.data.appPlatform = String(data.app_platform ?? '');
        const release = this.releases?.get(ws.data.appPlatform);
        if (release) this.sendRaw(ws, 'app.update', { ...release });
        break;
      }

      case 'client.heartbeat': {
        const cap = (data.capacity ?? {}) as Record<string, unknown>;
        const ping = Number(data.ping_ms ?? 0) || 0;
        if (ping > 0) this.devicePings.set(deviceId, ping);

        const existing = this.db.getDeviceByDeviceId(deviceId);
        const nextReady = Boolean(data.device_ready) ? 1 : 0;
        const nextAcc = Number(cap.account_count ?? 0) || 0;
        const nextReadyAcc = Number(cap.ready_account_count ?? 0) || 0;
        const nextFree = Number(cap.free_slots ?? 0) || 0;
        const nextPool = Number(cap.pool_available_count ?? cap.pool_count ?? 0) || 0;
        if (
          !existing ||
          existing.ready !== nextReady ||
          existing.account_count !== nextAcc ||
          existing.ready_account_count !== nextReadyAcc ||
          existing.free_slots !== nextFree ||
          existing.pool_count !== nextPool
        ) {
          this.db.upsertDevice({
            deviceId,
            userId,
            productName,
            name: existing?.name ?? ws.data.username,
            online: true,
            ready: nextReady === 1,
            accountCount: nextAcc,
            readyAccountCount: nextReadyAcc,
            freeSlots: nextFree,
            poolCount: nextPool,
          });
        }
        this.sendRaw(ws, 'server.pong', { echo_id: msg.id }, undefined, false);
        break;
      }

      case 'account.upsert': {
        const key = String(data.account_key ?? '').trim();
        if (!key || !this.db.getDeviceByDeviceId(deviceId)) return;
        const account = this.db.getAccountByKey(key);
        if (account && account.device_id !== deviceId) return;
        this.db.upsertAccount({
          accountKey: key,
          deviceId,
          userId,
          productName,
          externalId: String(data.external_id ?? ''),
          nickname: String(data.nickname ?? '未命名账号'),
          avatarUrl: String(data.avatar_url ?? ''),
          deviceProfileId: String(data.device_profile_id ?? 'builtin_system'),
          deviceProfileName: String(data.device_profile_name ?? '当前系统'),
          screenWidth: Number(data.screen_width ?? 0) || 0,
          screenHeight: Number(data.screen_height ?? 0) || 0,
          dpr: Number(data.dpr ?? 2.0) || 2.0,
          platform: String(data.platform ?? ''),
          maxTouchPoints: Number(data.max_touch_points ?? 0) || 0,
          userAgent: String(data.user_agent ?? ''),
          rechargeTarget: String(data.recharge_target ?? ''),
          weight: typeof data.weight === 'number' ? data.weight : 100,
          balance: Number(data.balance ?? 0) || 0,
          dailyLimit: Number(data.daily_limit ?? 0) || 0,
          totalLimit: Number(data.total_limit ?? 0) || 0,
          todayAmount: Number(data.today_amount ?? 0) || 0,
          yesterdayAmount: Number(data.yesterday_amount ?? 0) || 0,
          totalAmount: Number(data.total_amount ?? 0) || 0,
          todayOrderCount: Number(data.today_order_count ?? 0) || 0,
          todayPaidCount: Number(data.today_paid_count ?? 0) || 0,
          yesterdayOrderCount: Number(data.yesterday_order_count ?? 0) || 0,
          yesterdayPaidCount: Number(data.yesterday_paid_count ?? 0) || 0,
          activeUnpaidCount: Number(data.active_unpaid_count ?? 0) || 0,
          acceptStatus: String(data.accept_status ?? 'paused'),
          accountStatus: String(data.account_status ?? 'normal'),
          abnormalType: String(data.abnormal_type ?? 'none'),
          abnormalReason: String(data.abnormal_reason ?? ''),
          recoverAt: typeof data.recover_at === 'number' ? data.recover_at : null,
          lastOrderAt: typeof data.last_order_at === 'number' ? data.last_order_at : null,
          createdAt: typeof data.created_at === 'number' ? data.created_at : undefined,
        });
        if (!account) this.sendRaw(ws, 'account.saved', { account_key: key });
        break;
      }

      case 'account.delete': {
        const key = String(data.account_key ?? '').trim();
        if (key && this.db.getAccountByKey(key)?.device_id === deviceId) {
          this.db.deleteAccountByKey(key);
          this.syncBalance(userId);
          this.sendRaw(ws, 'account.remove', { account_key: key });
        }
        break;
      }

      case 'order.upsert': {
        const orderKey = String(data.order_key ?? '').trim();
        if (!orderKey || !this.db.getDeviceByDeviceId(deviceId)) return;
        const ptcode = data.ptcode;
        if (!isPtCode(ptcode)) return;
        const existing = this.db.getOrderByKey(orderKey);
        if (existing?.order_no || (data.order_no && !data.trade_no)) return;
        try {
          this.db.upsertClientOrder({
            orderKey,
            orderNo: String(data.order_no ?? ''),
            tradeNo: String(data.trade_no ?? ''),
            productName,
            deviceId,
            userId,
            accountKey: String(data.account_key ?? ''),
            accountNickname: String(data.account_nickname ?? ''),
            accountUid: String(data.account_uid ?? ''),
            amount: Number(data.amount ?? 0) || 0,
            ptcode,
            isTest: Boolean(data.is_test),
            payUrl: String(data.pay_url ?? ''),
            schemaUrl: String(data.schema_url ?? ''),
            status:
              data.status === 'expired'
                ? 'expired'
                : data.status === 'paid' && !data.order_no
                  ? 'paid'
                  : 'pending',
            expiresAt: typeof data.expires_at === 'number' ? data.expires_at : Date.now() + 5 * 60_000,
            createdAt: typeof data.created_at === 'number' ? data.created_at : undefined,
          });
          this.sendRaw(ws, 'order.saved', { order_key: orderKey });
        } catch (error) {
          this.pushLog('IN', deviceId, 'order.rejected', { orderKey, reason: String(error) });
        }
        break;
      }

      case 'order.create.ack':
      case 'account.test.ack':
      case 'order.query.ack': {
        const reqId = String(data.req_id ?? '');
        const pending = this.pendingRequests.get(reqId);
        if (pending?.ws === ws && pending.ackType === msg.type) {
          clearTimeout(pending.timer);
          this.pendingRequests.delete(reqId);
          pending.resolve(data);
        }
        break;
      }

      case 'order.paid.notify': {
        const orderNo = String(data.order_no ?? '').trim();
        const tradeNo = String(data.trade_no ?? '').trim();
        const sign = String(data.sign ?? '').trim();

        if (!orderNo) {
          this.sendRaw(ws, 'order.paid.ack', {
            order_no: orderNo,
            ok: false,
            error: 'missing order_no',
          });
          return;
        }
        if (!verifyOrderSign(orderNo, tradeNo, ws.data.token, sign)) {
          this.sendRaw(ws, 'order.paid.ack', {
            order_no: orderNo,
            ok: false,
            error: 'invalid sign',
          });
          return;
        }
        const existing = this.db.getOrderByNo(orderNo);
        const owned =
          existing?.device_id === deviceId &&
          existing.user_id === userId &&
          !!tradeNo &&
          (!existing.trade_no || tradeNo === existing.trade_no);
        const updated =
          owned && existing.status !== 'paid' ? this.confirmRemotePayment(existing, tradeNo) : null;
        this.sendRaw(ws, 'order.paid.ack', {
          order_no: orderNo,
          ok: owned,
        });
        if (updated && updated.notify_url) {
          void this.notifyUpstream(updated);
        } else if (owned && existing.notify_url && existing.notify_status !== 'success') {
          // 订单已确认支付但上游未通知成功：客户端重试通知时直接重推回调。
          void this.notifyUpstream(existing);
        }
        break;
      }
    }
  }

  syncBalance(userId: number) {
    return this.broadcastToUser(userId, 'server.balance.sync', {
      available_balance: this.db.funds.available(userId),
    });
  }

  expire() {
    this.db.expireOverdueOrders();
    for (const id of new Set(this.db.funds.releaseExpired().map((row) => row.user_id)))
      this.syncBalance(id);
  }

  private readonly delivering = new Set<number>();

  async retry() {
    this.expire();
    const rows = this.db.pendingNotifications();
    let sent = 0,
      failed = 0;
    // 并行上限 10，单次最多四轮，每次请求超时 10 秒。
    for (let i = 0; i < rows.length; i += 10) {
      await Promise.all(
        rows.slice(i, i + 10).map(async (row) => {
          const latest = this.db.getOrderByKey(row.order_key);
          if (
            !latest ||
            latest.id !== row.id ||
            latest.notify_status === 'success' ||
            latest.notify_count !== row.notify_count ||
            this.delivering.has(row.id)
          )
            return;
          if ((await this.notifyUpstream(latest)).ok) sent++;
          else failed++;
        }),
      );
    }
    return { sent, failed };
  }

  async notifyUpstream(
    order: OrderRow,
  ): Promise<{ ok: boolean; status?: number; error?: string; order: OrderRow }> {
    if (!order.notify_url) {
      return { ok: false, error: '订单未配置 notify_url', order };
    }
    if (this.delivering.has(order.id)) return { ok: false, error: '回调进行中', order };
    this.delivering.add(order.id);
    const sign = signOrder(order.order_no, order.trade_no, this.callbackSecret);
    try {
      const resp = await fetch(order.notify_url, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          order_no: order.order_no,
          trade_no: order.trade_no,
          amount: order.amount,
          ptcode: order.ptcode,
          status: 'paid',
          paid_at: order.paid_at,
          sign,
        }),
      });
      await resp.body?.cancel();
      const updated = this.db.updateOrderNotifyResultById(order.id, resp.ok) ?? order;
      return { ok: resp.ok, status: resp.status, order: updated };
    } catch (err) {
      const updated = this.db.updateOrderNotifyResultById(order.id, false) ?? order;
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        order: updated,
      };
    } finally {
      this.delivering.delete(order.id);
    }
  }

  sendRaw(
    ws: ServerWebSocket<WsClientData>,
    type: string,
    data: Record<string, unknown>,
    id?: string,
    recordLog = true,
  ): string {
    const msgId = id ?? `srv_${randomUUID().slice(0, 10)}`;
    const envelope: WsEnvelope = {
      id: msgId,
      type,
      ts: Date.now(),
      data,
    };
    ws.send(JSON.stringify(envelope));
    if (recordLog) {
      this.pushLog('OUT', ws.data.deviceId, type, data);
    }
    return msgId;
  }

  sendToDevice(
    deviceId: string,
    type: string,
    data: Record<string, unknown>,
  ): { sent: boolean; messageId?: string } {
    const ws = this.connections.get(deviceId);
    if (!ws) return { sent: false };
    const messageId = this.sendRaw(ws, type, data);
    return { sent: true, messageId };
  }

  broadcastToUser(userId: number, type: string, data: Record<string, unknown>): number {
    let count = 0;
    for (const ws of this.connections.values()) {
      if (ws.data.userId === userId) {
        this.sendRaw(ws, type, data);
        count++;
      }
    }
    return count;
  }

  kickDevice(deviceId: string, reason = '管理员强制下线'): boolean {
    const ws = this.connections.get(deviceId);
    if (!ws) return false;
    this.sendRaw(ws, 'client.kick', { reason });
    try {
      ws.close(4002, reason);
    } catch {}
    this.onClose(ws);
    return true;
  }

  disconnectForPasswordChange(userId: number, deviceId: string): void {
    const ws = this.connections.get(deviceId);
    if (ws?.data.userId !== userId) return;
    this.onClose(ws);
    ws.close(4003, 'Password changed');
  }

  kickUserDevices(userId: number, reason: string, exceptDeviceId?: string): number {
    const deviceIds: string[] = [];
    for (const [devId, ws] of this.connections.entries()) {
      if (ws.data.userId === userId && devId !== exceptDeviceId) {
        deviceIds.push(devId);
      }
    }
    for (const devId of deviceIds) {
      this.kickDevice(devId, reason);
    }
    return deviceIds.length;
  }

  private requestFromWs(
    ws: ServerWebSocket<WsClientData>,
    type: string,
    payload: Record<string, unknown>,
    timeoutMs = 20_000,
  ): Promise<Record<string, unknown>> {
    const reqId = `req_${randomUUID().slice(0, 10)}`;
    const bounded = Math.min(Math.max(timeoutMs, 1_000), 60_000);
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(reqId);
        reject(new Error(`等待客户端 ${type} 回执超时`));
      }, bounded);
      this.pendingRequests.set(reqId, {
        ws,
        ackType: type.replace(/\.req$/, '.ack'),
        resolve,
        reject,
        timer,
      });
      this.sendRaw(ws, type, { ...payload, req_id: reqId }, reqId);
    });
  }

  async dispatchCreateOrder(input: {
    orderNo: string;
    productName: string;
    amount: number;
    ptcode: PtCode;
    extractSchema: boolean;
    notifyUrl?: string;
    timeoutMs?: number;
    deviceId?: string;
  }): Promise<OrderRow> {
    this.expire();
    const deadline = Date.now() + Math.min(Math.max(input.timeoutMs ?? 15_000, 1_000), 60_000);
    const excluded: string[] = [];
    while (true) {
      const target = this.pickOnlineDevice(input, excluded);
      if (!target) {
        throw new NoAvailableDeviceError(
          input.deviceId
            ? '指定设备不在线、已暂停、所属用户已关闭派单或产品不匹配'
            : `当前无产品 [${input.productName}] 的在线接单设备或可用额度不足`,
        );
      }

      const { ws, accountKey } = target;
      this.syncBalance(ws.data.userId);
      const timeoutMs = deadline - Date.now();
      const defaultExpiresAt = Date.now() + 5 * 60_000;

      const ack = await this.requestFromWs(
        ws,
        'order.create.req',
        {
          account_key: accountKey,
          order_no: input.orderNo,
          product_name: input.productName,
          amount: input.amount,
          ptcode: input.ptcode,
          extract_schema: input.extractSchema,
          timeout_ms: timeoutMs,
        },
        timeoutMs,
      );

      if (ack.ok === false && ack.error_code === 'UNSUPPORTED_PTCODE' && ack.order_no === input.orderNo &&
          this.db.funds.releaseUnstarted(input.orderNo, accountKey)) {
        this.syncBalance(ws.data.userId);
        throw new UnsupportedPtcodeError('当前产品暂不支持该支付方式');
      }
      if (ack.ok === false && ack.error_code === 'NOT_STARTED' && ack.order_no === input.orderNo &&
          this.db.funds.releaseUnstarted(input.orderNo, accountKey)) {
        this.syncBalance(ws.data.userId);
        excluded.push(accountKey);
        if (deadline - Date.now() < 1000) throw new NoAvailableDeviceError('派单等待超时，未执行建单');
        continue;
      }
      if (ack.ok !== true) {
        throw new Error(String(ack.error_message || ack.error_code || '客户端建单失败'));
      }

      if (
        !String(ack.trade_no ?? '').trim() ||
        ack.account_key !== accountKey ||
        (ack.order_no && ack.order_no !== input.orderNo) ||
        (ack.amount !== undefined && ack.amount !== input.amount) ||
        (ack.ptcode && ack.ptcode !== input.ptcode)
      )
        throw new Error('设备回执与派单不匹配');
      const orderKey = String(ack.order_key || input.orderNo).trim();
      return this.db.upsertClientOrder({
        orderKey,
        orderNo: input.orderNo,
        tradeNo: String(ack.trade_no ?? ''),
        productName: input.productName,
        deviceId: ws.data.deviceId,
        userId: ws.data.userId,
        accountKey: String(ack.account_key ?? ''),
        accountNickname: String(ack.account_nickname ?? ''),
        accountUid: String(ack.account_uid ?? ''),
        amount: input.amount,
        ptcode: input.ptcode,
        extractSchema: input.extractSchema,
        fromPool: Boolean(ack.from_pool),
        payUrl: String(ack.pay_url ?? ''),
        schemaUrl: String(ack.schema_url ?? ''),
        notifyUrl: input.notifyUrl,
        expiresAt: typeof ack.expires_at === 'number' ? ack.expires_at : defaultExpiresAt,
      });
    }
  }

  async requestTestAccount(
    deviceId: string,
    accountKey: string,
    timeoutMs = 25_000,
  ): Promise<{ ok: boolean; message?: string }> {
    const ws = this.connections.get(deviceId);
    if (!ws) throw new Error('所属客户端设备不在线');
    const ack = await this.requestFromWs(ws, 'account.test.req', { account_key: accountKey }, timeoutMs);
    return {
      ok: ack.ok === true,
      message: ack.message ? String(ack.message) : undefined,
    };
  }

  confirmRemotePayment(order: OrderRow, tradeNo: string): OrderRow {
    const paid = this.db.markOrderPaid(order, tradeNo);
    this.syncBalance(paid.user_id);
    const account = paid.account_key && this.db.getAccountByKey(paid.account_key);
    if (account) this.sendToDevice(paid.device_id, 'account.sync', { ...account });
    this.sendToDevice(paid.device_id, 'order.sync', clientOrder(paid));
    return paid;
  }

  async requestQueryOrder(
    order: OrderRow,
    timeoutMs = 20_000,
  ): Promise<{ paid: boolean; order: OrderRow }> {
    const ws = this.connections.get(order.device_id);
    if (!ws) throw new Error('所属客户端设备不在线');
    const ack = await this.requestFromWs(
      ws,
      'order.query.req',
      {
        order_key: order.order_key,
        order: clientOrder(order),
        order_no: order.order_no,
        trade_no: order.trade_no,
      },
      timeoutMs,
    );
    if (ack.ok !== true || typeof ack.paid !== 'boolean') {
      throw new Error(String(ack.message || '客户端查单失败'));
    }
    let latest = this.db.getOrderByKey(order.order_key);
    if (!latest || latest.id !== order.id) throw new Error('订单已删除');
    if (ack.paid && latest.status !== 'paid') {
      latest = this.confirmRemotePayment(latest, latest.trade_no);
      if (latest.notify_url) void this.notifyUpstream(latest);
    }
    return { paid: latest.status === 'paid', order: latest };
  }

  private pickOnlineDevice(input: Parameters<WsHub['dispatchCreateOrder']>[0], excluded: string[]) {
    const candidates = this.db
      .listDevices()
      .filter(
        (d) =>
          d.online === 1 &&
          d.ready === 1 &&
          d.product_name === input.productName &&
          // 关闭核销派单的用户不参与平台派单。
          this.db.isDispatchEnabled(d.user_id) &&
          (!input.deviceId || d.device_id === input.deviceId) &&
          this.connections.has(d.device_id),
      );

    candidates.sort((a, b) => {
      if (a.pool_count > 0 !== b.pool_count > 0) {
        return b.pool_count - a.pool_count;
      }
      if (a.free_slots !== b.free_slots) return b.free_slots - a.free_slots;
      return (b.last_seen_at ?? 0) - (a.last_seen_at ?? 0);
    });
    for (const d of candidates) {
      const ws = this.connections.get(d.device_id)!;
      const accountKey = this.db.funds.reserve(ws.data.userId, d.device_id, input, excluded);
      if (accountKey) return { ws, accountKey };
    }
    return null;
  }
}
