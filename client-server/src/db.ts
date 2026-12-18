import { migrate } from './migrations';
import { Funds, shanghaiDayStart } from './funds';
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashPassword } from './crypto';

export const paymentChannels = ['bank', 'wechat', 'alipay', 'cashier', 'card', 'unionpay', 'transfer', 'crypto', 'other', 'wallet', 'ecny'] as const;
export type PtCode = (typeof paymentChannels)[number];
export function isPtCode(value: unknown): value is PtCode {
  return paymentChannels.some((code) => code === value);
}

// 旧 SQLite 行按新版接口输出，不改写存量订单。
function readChannel<T extends OrderRow | null>(row: T): T {
  if (row && String(row.ptcode) === 'wx') row.ptcode = 'wechat';
  return row;
}

const DAY_MS = 86_400_000;
export const ORDER_RETENTION_MS = 7 * DAY_MS;
const LEDGER_RETENTION_MS = 30 * DAY_MS;
const CLEANUP_BATCH = 500;
const emptyStats = {
  today_amount: 0, yesterday_amount: 0,
  today_order_count: 0, yesterday_order_count: 0,
  today_paid_count: 0, yesterday_paid_count: 0,
};
export type DailyStats = typeof emptyStats;

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  product_name: string;
  balance: number;
  status: string;
  dispatch_enabled: number;
  created_at: number;
}

export interface DeviceRow {
  id: number;
  device_id: string;
  user_id: number;
  product_name: string;
  name: string;
  model: string;
  app_version: string;
  online: number;
  ready: number;
  account_count: number;
  ready_account_count: number;
  free_slots: number;
  pool_count: number;
  fail_count: number;
  last_seen_at: number | null;
  created_at: number;
}

export interface DeviceListRow extends DeviceRow {
  username: string;
}

interface StoredAccount {
  id: number;
  account_key: string;
  device_id: string;
  user_id: number;
  product_name: string;
  external_id: string;
  nickname: string;
  avatar_url: string;
  device_profile_id: string;
  device_profile_name: string;
  screen_width: number;
  screen_height: number;
  dpr: number;
  platform: string;
  max_touch_points: number;
  user_agent: string;
  recharge_target: string;
  weight: number;
  fail_count: number;
  balance: number;
  daily_limit: number;
  total_limit: number;
  total_amount: number;
  active_unpaid_count: number;
  accept_status: string;
  account_status: string;
  abnormal_type: string;
  abnormal_reason: string;
  recover_at: number | null;
  last_order_at: number | null;
  created_at: number;
}

export type AccountRow = StoredAccount & DailyStats;

export interface AccountListRow extends StoredAccount {
  username: string;
  device_name: string;
}

export interface OrderRow {
  id: number;
  order_key: string;
  order_no: string;
  trade_no: string;
  product_name: string;
  device_id: string;
  user_id: number;
  account_key: string | null;
  account_nickname: string;
  account_uid: string;
  amount: number;
  ptcode: PtCode;
  is_test: number;
  extract_schema: number;
  from_pool: number;
  pay_url: string;
  schema_url: string;
  status: string;
  notify_url: string;
  notify_status: string;
  notify_count: number;
  expires_at: number;
  paid_at: number | null;
  created_at: number;
}

interface OrderInput {
  orderKey: string;
  orderNo?: string;
  tradeNo?: string;
  productName: string;
  deviceId: string;
  userId: number;
  accountKey?: string;
  accountNickname?: string;
  accountUid?: string;
  amount: number;
  ptcode: PtCode;
  isTest?: boolean;
  extractSchema?: boolean;
  fromPool?: boolean;
  payUrl?: string;
  schemaUrl?: string;
  status?: string;
  notifyUrl?: string;
  expiresAt: number;
  createdAt?: number;
}

export class ClientServerDb {
  readonly sqlite: Database;
  readonly funds: Funds;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.sqlite = new Database(dbPath, { create: true });
    if (dbPath !== ':memory:') {
      this.sqlite.run('PRAGMA journal_mode = WAL;');
    }
    const fresh = !this.sqlite
      .query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'")
      .get();
    migrate(this.sqlite);
    this.funds = new Funds(this.sqlite);
    if (fresh) this.seedDefaults();
  }

  private seedDefaults(): void {
    this.createUser({
      username: 'admin',
      password: process.env.DEFAULT_USER_PASSWORD ?? '123456',
      productName: process.env.DEFAULT_PRODUCT ?? 'douyin',
      balance: 0,
    });
  }

  private cleanupTimer?: ReturnType<typeof setTimeout>;

  close(): void {
    clearTimeout(this.cleanupTimer);
    this.sqlite.close();
  }

  // ---- Users (product_name 创建后不可修改) ----

  createUser(input: {
    username: string;
    password: string;
    productName?: string;
    balance?: number;
  }): UserRow {
    const now = Date.now();
    const passwordHash = hashPassword(input.password);
    return this.sqlite
      .transaction(() => {
        const res = this.sqlite
          .query(
            `INSERT INTO users (username, password_hash, product_name, balance, status, created_at)
         VALUES (?, ?, ?, ?, 'active', ?)`,
          )
          .run(input.username.trim(), passwordHash, (input.productName ?? 'douyin').trim(), 0, now);
        const id = Number(res.lastInsertRowid);
        if (input.balance && !this.funds.adjust(id, input.balance)) throw new Error('余额无效');
        return this.getUserById(id)!;
      })
      .immediate();
  }

  getUserById(id: number): UserRow | null {
    return (
      this.sqlite.query<UserRow, [number]>('SELECT * FROM users WHERE id = ? LIMIT 1').get(id) ?? null
    );
  }

  getUserByUsername(username: string): UserRow | null {
    return (
      this.sqlite
        .query<UserRow, [string]>('SELECT * FROM users WHERE username = ? LIMIT 1')
        .get(username.trim()) ?? null
    );
  }

  // 只统计当前页。创建与支付分开走时间索引，跨日支付按各自日期计入。
  private withDailyStats<T>(
    rows: T[],
    column: 'user_id' | 'device_id' | 'account_key',
    key: (row: T) => string | number,
  ): (T & DailyStats)[] {
    if (!rows.length) return [];
    const today = shanghaiDayStart();
    const ids = JSON.stringify(rows.map(key));
    const stats = this.sqlite.query<DailyStats & { owner: string | number }, (number | string)[]>(
      `WITH events AS (
        SELECT ${column} owner, created_at ts, 0 paid, 0 amount FROM orders
        WHERE ${column} IN (SELECT value FROM json_each(?)) AND created_at>=? AND created_at<?
        UNION ALL
        SELECT ${column}, paid_at, 1, amount FROM orders
        WHERE ${column} IN (SELECT value FROM json_each(?)) AND status='paid' AND paid_at>=? AND paid_at<?
      )
      SELECT owner,
        COUNT(*) FILTER(WHERE paid=0 AND ts>=?) today_order_count,
        COUNT(*) FILTER(WHERE paid=0 AND ts<?) yesterday_order_count,
        COUNT(*) FILTER(WHERE paid=1 AND ts>=?) today_paid_count,
        COUNT(*) FILTER(WHERE paid=1 AND ts<?) yesterday_paid_count,
        COALESCE(SUM(amount) FILTER(WHERE ts>=?),0) today_amount,
        COALESCE(SUM(amount) FILTER(WHERE ts<?),0) yesterday_amount
      FROM events GROUP BY owner`,
    ).all(ids, today - DAY_MS, today + DAY_MS, ids, today - DAY_MS, today + DAY_MS,
      today, today, today, today, today, today);
    const byOwner = new Map(stats.map(({ owner, ...values }) => [owner, values]));
    return rows.map(row => ({ ...row, ...(byOwner.get(key(row)) ?? emptyStats) }));
  }

  deviceStats(deviceId: string): DailyStats {
    return this.withDailyStats([{}], 'device_id', () => deviceId)[0]!;
  }

  accountStats(deviceId: string) {
    const rows = this.sqlite.query<Pick<AccountRow, 'account_key' | 'total_amount'>, [string]>(
      'SELECT account_key,total_amount FROM accounts WHERE device_id=?',
    ).all(deviceId);
    return this.withDailyStats(rows, 'account_key', row => row.account_key);
  }

  queryUsers(filter?: {
    status?: string;
    productName?: string;
    keyword?: string;
    limit?: number;
    offset?: number;
  }): { items: (UserRow & DailyStats)[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter?.productName) {
      clauses.push('product_name = ?');
      params.push(filter.productName);
    }
    if (filter?.keyword) {
      clauses.push('username LIKE ?');
      params.push(`%${filter.keyword}%`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total =
      this.sqlite
        .query<{ c: number }, (string | number)[]>(`SELECT COUNT(*) AS c FROM users ${where}`)
        .get(...params)?.c ?? 0;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    const offset = Math.max(filter?.offset ?? 0, 0);
    const items = this.sqlite
      .query<UserRow, (string | number)[]>(
        `SELECT * FROM users ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    return { items: this.withDailyStats(items, 'user_id', row => row.id), total };
  }

  updateUserStatus(id: number, status: 'active' | 'disabled'): UserRow | null {
    this.sqlite.query('UPDATE users SET status = ? WHERE id = ?').run(status, id);
    return this.getUserById(id);
  }

  updateUserPassword(id: number, newPassword: string): UserRow | null {
    const passwordHash = hashPassword(newPassword);
    this.sqlite.query('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    return this.getUserById(id);
  }

  /** 核销派单开关：关闭后该用户名下设备不参与平台派单。 */
  updateUserDispatch(id: number, enabled: boolean): UserRow | null {
    this.sqlite.query('UPDATE users SET dispatch_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return this.getUserById(id);
  }

  /** 用户是否允许平台派单，默认允许。 */
  isDispatchEnabled(userId: number): boolean {
    const row =
      this.sqlite
        .query<{ dispatch_enabled: number }, [number]>(
          'SELECT dispatch_enabled FROM users WHERE id = ? LIMIT 1',
        )
        .get(userId) ?? null;
    return row == null || row.dispatch_enabled === 1;
  }

  deleteUser(id: number): boolean {
    const res = this.sqlite.query('DELETE FROM users WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---- Devices (no ping_ms in SQLite) ----

  upsertDevice(input: {
    deviceId: string;
    userId: number;
    productName?: string;
    name: string;
    model?: string;
    appVersion?: string;
    online?: boolean;
    ready?: boolean;
    accountCount?: number;
    readyAccountCount?: number;
    freeSlots?: number;
    poolCount?: number;
  }): DeviceRow {
    const now = Date.now();
    const existing = this.getDeviceByDeviceId(input.deviceId);
    if (!existing) {
      this.sqlite
        .query(
          `INSERT INTO devices (
            device_id, user_id, product_name, name, model, app_version,
            online, ready, account_count, ready_account_count,
            free_slots, pool_count, last_seen_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.deviceId,
          input.userId,
          input.productName || 'douyin',
          input.name,
          input.model ?? '',
          input.appVersion ?? '',
          input.online ? 1 : 0,
          input.ready ? 1 : 0,
          input.accountCount ?? 0,
          input.readyAccountCount ?? 0,
          input.freeSlots ?? 0,
          input.poolCount ?? 0,
          now,
          now,
        );
    } else {
      this.sqlite
        .query(
          `UPDATE devices SET
            user_id = ?,
            product_name = COALESCE(NULLIF(?, ''), product_name),
            name = ?,
            model = COALESCE(NULLIF(?, ''), model),
            app_version = COALESCE(NULLIF(?, ''), app_version),
            online = ?,
            ready = ?,
            account_count = ?,
            ready_account_count = ?,
            free_slots = ?,
            pool_count = ?,
            last_seen_at = ?
          WHERE device_id = ?`,
        )
        .run(
          input.userId,
          input.productName ?? '',
          input.name || existing.name,
          input.model ?? '',
          input.appVersion ?? '',
          input.online === undefined ? existing.online : input.online ? 1 : 0,
          input.ready === undefined ? existing.ready : input.ready ? 1 : 0,
          input.accountCount ?? existing.account_count,
          input.readyAccountCount ?? existing.ready_account_count,
          input.freeSlots ?? existing.free_slots,
          input.poolCount ?? existing.pool_count,
          now,
          input.deviceId,
        );
    }
    return this.getDeviceByDeviceId(input.deviceId)!;
  }

  updateDeviceAdmin(deviceId: string, patch: { name?: string; ready?: boolean }): DeviceRow | null {
    const existing = this.getDeviceByDeviceId(deviceId);
    if (!existing) return null;
    this.sqlite
      .query('UPDATE devices SET name = ?, ready = ? WHERE device_id = ?')
      .run(
        patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name,
        patch.ready === undefined ? existing.ready : patch.ready ? 1 : 0,
        deviceId,
      );
    return this.getDeviceByDeviceId(deviceId);
  }

  markDeviceOffline(deviceId: string): void {
    this.sqlite
      .query('UPDATE devices SET online = 0, last_seen_at = ? WHERE device_id = ?')
      .run(Date.now(), deviceId);
  }

  markAllDevicesOffline(): void {
    this.sqlite.run('UPDATE devices SET online = 0;');
  }

  /** 建单失败时增加失败计数，用于后续派单降权（可区分账号级与设备级故障）。 */
  recordDispatchFailure(
    deviceId: string,
    accountKey: string,
    opts?: { deviceFailure?: boolean },
  ): void {
    const deviceFailure = opts?.deviceFailure ?? true;
    this.sqlite
      .transaction(() => {
        if (deviceFailure) {
          this.sqlite
            .query('UPDATE devices SET fail_count = fail_count + 1 WHERE device_id = ?')
            .run(deviceId);
        }
        this.sqlite
          .query('UPDATE accounts SET fail_count = fail_count + 1 WHERE account_key = ?')
          .run(accountKey);
      })
      .immediate();
  }

  /** 建单成功后清零设备与账号失败计数。 */
  clearDispatchFailure(deviceId: string, accountKey: string): void {
    this.sqlite
      .transaction(() => {
        this.sqlite
          .query('UPDATE devices SET fail_count = 0 WHERE device_id = ? AND fail_count > 0')
          .run(deviceId);
        this.sqlite
          .query('UPDATE accounts SET fail_count = 0 WHERE account_key = ? AND fail_count > 0')
          .run(accountKey);
      })
      .immediate();
  }

  getDeviceByDeviceId(deviceId: string): DeviceRow | null {
    return (
      this.sqlite
        .query<DeviceRow, [string]>('SELECT * FROM devices WHERE device_id = ? LIMIT 1')
        .get(deviceId) ?? null
    );
  }

  listDevices(): DeviceRow[] {
    return this.sqlite
      .query<DeviceRow, []>('SELECT * FROM devices ORDER BY online DESC, last_seen_at DESC, id DESC')
      .all();
  }

  queryDevices(filter?: {
    userId?: number;
    productName?: string;
    online?: number;
    limit?: number;
    offset?: number;
  }): { items: (DeviceListRow & DailyStats)[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (typeof filter?.userId === 'number' && Number.isFinite(filter.userId)) {
      clauses.push('d.user_id = ?');
      params.push(filter.userId);
    }
    if (filter?.productName) {
      clauses.push('d.product_name = ?');
      params.push(filter.productName);
    }
    if (filter?.online === 0 || filter?.online === 1) {
      clauses.push('d.online = ?');
      params.push(filter.online);
    }
    const from = 'FROM devices d JOIN users u ON u.id = d.user_id';
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total =
      this.sqlite
        .query<{ c: number }, (string | number)[]>(`SELECT COUNT(*) AS c ${from} ${where}`)
        .get(...params)?.c ?? 0;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    const offset = Math.max(filter?.offset ?? 0, 0);
    const items = this.sqlite
      .query<DeviceListRow, (string | number)[]>(
        `SELECT d.*, u.username ${from} ${where} ORDER BY d.online DESC, d.last_seen_at DESC, d.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    return { items: this.withDailyStats(items, 'device_id', row => row.device_id), total };
  }

  deleteDevice(deviceId: string): boolean {
    const res = this.sqlite.query('DELETE FROM devices WHERE device_id = ?').run(deviceId);
    return res.changes > 0;
  }

  // ---- Accounts (Single Source of Truth) ----

  upsertAccount(input: {
    accountKey: string;
    deviceId: string;
    userId: number;
    productName: string;
    externalId: string;
    nickname: string;
    avatarUrl?: string;
    deviceProfileId?: string;
    deviceProfileName?: string;
    screenWidth?: number;
    screenHeight?: number;
    dpr?: number;
    platform?: string;
    maxTouchPoints?: number;
    userAgent?: string;
    rechargeTarget?: string;
    weight?: number;
    balance?: number;
    dailyLimit?: number;
    totalLimit?: number;
    activeUnpaidCount?: number;
    acceptStatus?: string;
    accountStatus?: string;
    abnormalType?: string;
    abnormalReason?: string;
    recoverAt?: number | null;
    lastOrderAt?: number | null;
    createdAt?: number;
  }): AccountRow {
    const now = Date.now();
    const existing = this.storedAccount(input.accountKey);
    if (!existing) {
      this.sqlite
        .query(
          `INSERT INTO accounts (
            account_key, device_id, user_id, product_name, external_id, nickname,
            avatar_url, device_profile_id, device_profile_name, screen_width, screen_height, dpr,
            platform, max_touch_points, user_agent, recharge_target, weight, balance,
            daily_limit, total_limit,
            active_unpaid_count, accept_status, account_status, abnormal_type, abnormal_reason,
            recover_at, last_order_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.accountKey,
          input.deviceId,
          input.userId,
          input.productName,
          input.externalId,
          input.nickname,
          input.avatarUrl ?? '',
          input.deviceProfileId ?? 'builtin_system',
          input.deviceProfileName ?? '当前系统',
          input.screenWidth ?? 0,
          input.screenHeight ?? 0,
          input.dpr ?? 2.0,
          input.platform ?? '',
          input.maxTouchPoints ?? 0,
          input.userAgent ?? '',
          input.rechargeTarget ?? '',
          input.weight ?? 100,
          input.balance ?? 0,
          input.dailyLimit ?? 0,
          input.totalLimit ?? 0,
          input.activeUnpaidCount ?? 0,
          input.acceptStatus ?? 'paused',
          input.accountStatus ?? 'normal',
          input.abnormalType ?? 'none',
          input.abnormalReason ?? '',
          input.recoverAt ?? null,
          input.lastOrderAt ?? null,
          input.createdAt ?? now,
        );
    } else {
      this.sqlite
        .query(
          `UPDATE accounts SET
            external_id = ?, nickname = ?, avatar_url = ?,
            device_profile_id = ?, device_profile_name = ?, screen_width = ?, screen_height = ?, dpr = ?,
            platform = ?, max_touch_points = ?,
            user_agent = ?, recharge_target = ?, weight = ?, balance = ?,
            daily_limit = ?, total_limit = ?,
            active_unpaid_count = ?, accept_status = ?, account_status = ?,
            abnormal_type = ?, abnormal_reason = ?, recover_at = ?, last_order_at = ?
          WHERE account_key = ?`,
        )
        .run(
          input.externalId,
          input.nickname,
          input.avatarUrl ?? existing.avatar_url,
          input.deviceProfileId ?? existing.device_profile_id,
          input.deviceProfileName ?? existing.device_profile_name,
          input.screenWidth ?? existing.screen_width,
          input.screenHeight ?? existing.screen_height,
          input.dpr ?? existing.dpr,
          input.platform ?? existing.platform,
          input.maxTouchPoints ?? existing.max_touch_points,
          input.userAgent ?? existing.user_agent,
          input.rechargeTarget ?? existing.recharge_target,
          input.weight ?? existing.weight,
          input.balance ?? existing.balance,
          input.dailyLimit ?? existing.daily_limit,
          input.totalLimit ?? existing.total_limit,
          input.activeUnpaidCount ?? existing.active_unpaid_count,
          input.acceptStatus ?? existing.accept_status,
          input.accountStatus ?? existing.account_status,
          input.abnormalType ?? existing.abnormal_type,
          input.abnormalReason ?? existing.abnormal_reason,
          input.recoverAt === undefined ? existing.recover_at : input.recoverAt,
          input.lastOrderAt === undefined ? existing.last_order_at : input.lastOrderAt,
          input.accountKey,
        );
    }
    return this.getAccountByKey(input.accountKey)!;
  }

  getAccountByKey(accountKey: string): AccountRow | null {
    const row = this.storedAccount(accountKey);
    return row ? this.withDailyStats([row], 'account_key', a => a.account_key)[0]! : null;
  }

  private storedAccount(accountKey: string): StoredAccount | null {
    return (
      this.sqlite
        .query<StoredAccount, [string]>('SELECT * FROM accounts WHERE account_key = ? LIMIT 1')
        .get(accountKey) ?? null
    );
  }

  deleteAccountByKey(accountKey: string): boolean {
    const res = this.sqlite.query('DELETE FROM accounts WHERE account_key = ?').run(accountKey);
    return res.changes > 0;
  }

  queryAccounts(filter?: {
    deviceId?: string;
    productName?: string;
    acceptStatus?: string;
    accountStatus?: string;
    keyword?: string;
    limit?: number;
    offset?: number;
  }): { items: (AccountListRow & DailyStats)[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.deviceId) {
      clauses.push('a.device_id = ?');
      params.push(filter.deviceId);
    }
    if (filter?.productName) {
      clauses.push('a.product_name = ?');
      params.push(filter.productName);
    }
    if (filter?.acceptStatus) {
      clauses.push('a.accept_status = ?');
      params.push(filter.acceptStatus);
    }
    if (filter?.accountStatus) {
      clauses.push('a.account_status = ?');
      params.push(filter.accountStatus);
    }
    if (filter?.keyword) {
      clauses.push('(a.nickname LIKE ? OR a.external_id LIKE ? OR u.username LIKE ? OR d.name LIKE ?)');
      const pattern = `%${filter.keyword}%`;
      params.push(pattern, pattern, pattern, pattern);
    }
    const from =
      'FROM accounts a JOIN users u ON u.id = a.user_id JOIN devices d ON d.device_id = a.device_id';
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total =
      this.sqlite
        .query<{ c: number }, (string | number)[]>(`SELECT COUNT(*) AS c ${from} ${where}`)
        .get(...params)?.c ?? 0;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    const offset = Math.max(filter?.offset ?? 0, 0);
    const now = Date.now();
    const items = this.sqlite
      .query<AccountListRow, (string | number)[]>(
        `WITH device_metrics AS (
           SELECT
             a2.device_id,
             MAX(a2.weight) AS max_weight,
             COUNT(*) AS ready_count,
             MIN(a2.fail_count) AS min_fail
           FROM accounts a2
           JOIN users u2 ON u2.id = a2.user_id
           WHERE u2.status = 'active'
             AND a2.product_name = u2.product_name
             AND a2.accept_status = 'ready'
             AND a2.account_status = 'normal'
           GROUP BY a2.device_id
         ),
         holds AS (
           SELECT account_key, SUM(amount) AS held
           FROM user_ledgers
           WHERE kind = 'hold' AND released_at IS NULL AND expires_at > ?
           GROUP BY account_key
         )
         SELECT a.*, u.username, d.name AS device_name
         ${from}
         LEFT JOIN device_metrics dm ON dm.device_id = a.device_id
         LEFT JOIN holds h ON h.account_key = a.account_key
         ${where}
         ORDER BY
           CASE
             WHEN u.status = 'active'
               AND u.dispatch_enabled = 1
               AND d.online = 1
               AND d.ready = 1
               AND a.product_name = u.product_name
               AND a.accept_status = 'ready'
               AND a.account_status = 'normal'
             THEN 1 ELSE 0
           END DESC,
           (d.fail_count + COALESCE(dm.min_fail, 0)) ASC,
           COALESCE(dm.max_weight, 0) DESC,
           COALESCE(dm.ready_count, d.ready_account_count) DESC,
           d.free_slots DESC,
           COALESCE(d.last_seen_at, 0) DESC,
           d.device_id ASC,
           a.fail_count ASC,
           a.weight DESC,
           COALESCE(h.held, 0) ASC,
           a.last_order_at ASC,
           a.id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(now, ...params, limit, offset);
    return { items: this.withDailyStats(items, 'account_key', row => row.account_key), total };
  }

  // ---- Orders (Single Source of Truth: pool + upstream) ----

  upsertClientOrder(input: OrderInput): OrderRow {
    return this.sqlite
      .transaction(() => {
        if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('订单金额必须为正整数分');
        const existing = this.getOrderByKey(input.orderKey);
        if (existing && existing.amount !== input.amount) throw new Error('订单金额不匹配');
        if (existing?.order_no && !input.orderNo) throw new Error('已绑定订单不可改回码池');
        if (!input.orderNo) {
          if (input.status !== 'paid') return this.saveOrder(input, existing);
          const order = this.saveOrder({ ...input, status: 'pending' }, existing);
          return this.markOrderPaid(order, order.trade_no);
        }
        if (
          existing &&
          !existing.order_no &&
          (existing.status !== 'pending' || existing.expires_at <= Date.now())
        )
          throw new Error('码池订单已失效');
        const hold = this.funds.hold(input.orderNo);
        if (
          !hold ||
          hold.user_id !== input.userId ||
          hold.amount !== input.amount ||
          hold.ptcode !== input.ptcode ||
          (input.accountKey && input.accountKey !== hold.account_key) ||
          (existing &&
            (existing.account_key !== hold.account_key ||
              existing.amount !== hold.amount ||
              existing.ptcode !== hold.ptcode ||
              (existing.trade_no && input.tradeNo && existing.trade_no !== input.tradeNo))) ||
          (hold.order_id && hold.order_id !== existing?.id)
        )
          throw new Error('派单信息不匹配');
        if (!hold.order_id && hold.expires_at <= Date.now()) throw new Error('派单占用已到期');
        if (existing?.order_no && existing.status !== 'pending') return existing;
        const order = this.saveOrder(
          {
            ...input,
            accountKey: hold.account_key,
            notifyUrl: hold.notify_url,
            status: 'pending',
            expiresAt: existing?.expires_at ?? Math.min(input.expiresAt, hold.expires_at),
          },
          existing,
        );
        this.funds.bind(order);
        return order;
      })
      .immediate();
  }

  private saveOrder(input: OrderInput, existing: OrderRow | null): OrderRow {
    const now = Date.now();
    if (
      (existing && (existing.device_id !== input.deviceId || existing.user_id !== input.userId)) ||
      (existing?.order_no && input.orderNo && existing.order_no !== input.orderNo)
    ) {
      throw new Error('订单归属或编号不匹配');
    }
    const fkAccountKey = input.accountKey?.trim() || null;
    if (fkAccountKey && this.storedAccount(fkAccountKey)?.device_id !== input.deviceId) {
      throw new Error('订单账号不存在或不属于此设备');
    }
    if (existing?.status === 'paid') return existing;

    if (!existing) {
      this.sqlite
        .query(
          `INSERT INTO orders (
            order_key, order_no, trade_no, product_name, device_id, user_id,
            account_key, account_nickname, account_uid, amount, ptcode,
            is_test, extract_schema, from_pool, pay_url, schema_url, status,
            notify_url, notify_status, notify_count, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.orderKey,
          input.orderNo ?? '',
          input.tradeNo ?? '',
          input.productName,
          input.deviceId,
          input.userId,
          fkAccountKey,
          input.accountNickname ?? '',
          input.accountUid ?? '',
          input.amount,
          input.ptcode,
          input.isTest ? 1 : 0,
          input.extractSchema ? 1 : 0,
          input.fromPool ? 1 : 0,
          input.payUrl ?? '',
          input.schemaUrl ?? '',
          input.status ?? 'pending',
          input.notifyUrl ?? '',
          'none',
          0,
          input.expiresAt,
          input.createdAt ?? now,
        );
      return this.getOrderByKey(input.orderKey)!;
    }

    this.sqlite
      .query(
        `UPDATE orders SET
          order_no = COALESCE(NULLIF(?, ''), order_no),
          trade_no = COALESCE(NULLIF(?, ''), trade_no),
          account_key = COALESCE(?, account_key),
          account_nickname = COALESCE(NULLIF(?, ''), account_nickname),
          account_uid = COALESCE(NULLIF(?, ''), account_uid),
          extract_schema = CASE WHEN ? IS NOT NULL THEN ? ELSE extract_schema END,
          from_pool = CASE WHEN ? IS NOT NULL THEN ? ELSE from_pool END,
          pay_url = COALESCE(NULLIF(?, ''), pay_url),
          schema_url = COALESCE(NULLIF(?, ''), schema_url),
          notify_url = COALESCE(NULLIF(?, ''), notify_url),
          status = ?,
          expires_at = ?
        WHERE id = ?`,
      )
      .run(
        input.orderNo ?? '',
        input.tradeNo ?? '',
        fkAccountKey,
        input.accountNickname ?? '',
        input.accountUid ?? '',
        input.extractSchema === undefined ? null : 1,
        input.extractSchema ? 1 : 0,
        input.fromPool === undefined ? null : 1,
        input.fromPool ? 1 : 0,
        input.payUrl ?? '',
        input.schemaUrl ?? '',
        input.notifyUrl ?? '',
        input.status ?? existing.status,
        input.expiresAt || existing.expires_at,
        existing.id,
      );
    return this.getOrderByKey(input.orderKey)!;
  }

  markOrderPaid(order: OrderRow, tradeNo: string, paidAt = Date.now()): OrderRow {
    return this.sqlite
      .transaction(() => {
        const current = this.getOrderByKey(order.order_key);
        if (!current || order.id !== current.id) throw new Error('订单已删除');
        if (current.status === 'paid') return current;
        if (!Number.isSafeInteger(current.amount) || current.amount <= 0) throw new Error('订单金额必须为正整数分');
        const paid = this.sqlite
          .query<OrderRow, [string, number, number]>(
            `UPDATE orders SET status='paid',
        trade_no=COALESCE(NULLIF(?,''),trade_no), paid_at=?,
        notify_status=CASE WHEN notify_url!='' THEN 'pending' ELSE notify_status END
        WHERE id=? AND status!='paid' RETURNING *`,
          )
          .get(tradeNo, paidAt, current.id)!;
        readChannel(paid);
        this.funds.charge(paid);
        if (paid.account_key) {
          this.sqlite.run(
            `UPDATE accounts SET total_amount=total_amount+?,
              active_unpaid_count=(SELECT COUNT(*) FROM orders
                WHERE account_key=accounts.account_key AND status='pending')
            WHERE account_key=?`,
            [paid.amount, paid.account_key],
          );
        }
        return paid;
      })
      .immediate();
  }

  pendingNotifications() {
    return this.sqlite
      .query<OrderRow, []>(
        `SELECT * FROM orders WHERE status='paid' AND notify_url!=''
        AND notify_status IN ('pending','failed') AND notify_count<5
        ORDER BY notify_count,paid_at LIMIT 40`,
      )
      .all()
      .map(readChannel);
  }

  updateOrderNotifyResultById(id: number, success: boolean): OrderRow | null {
    this.sqlite
      .query(
        `UPDATE orders SET
          notify_status = CASE WHEN notify_status='success' THEN 'success' ELSE ? END,
          notify_count = notify_count + 1
        WHERE id = ?`,
      )
      .run(success ? 'success' : 'failed', id);
    return readChannel(
      this.sqlite.query<OrderRow, [number]>('SELECT * FROM orders WHERE id = ? LIMIT 1').get(id) ?? null,
    );
  }

  expireOverdueOrders(): number {
    const res = this.sqlite
      .query("UPDATE orders SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?")
      .run(Date.now());
    return res.changes;
  }

  getOrderByKey(orderKey: string): OrderRow | null {
    return readChannel(
      this.sqlite
        .query<OrderRow, [string]>('SELECT * FROM orders WHERE order_key = ? LIMIT 1')
        .get(orderKey) ?? null,
    );
  }

  getOrderByNo(orderNo: string): OrderRow | null {
    if (!orderNo) return null;
    return readChannel(
      this.sqlite
        .query<OrderRow, [string]>('SELECT * FROM orders WHERE order_no = ? LIMIT 1')
        .get(orderNo) ?? null,
    );
  }

  getOrderByKeyOrNo(keyOrNo: string): OrderRow | null {
    const trimmed = keyOrNo.trim();
    if (!trimmed) return null;
    return this.getOrderByNo(trimmed) ?? this.getOrderByKey(trimmed);
  }

  // 分批清理，先在同一事务解除流水外键，避免级联删除历史扣款。
  pruneOrders(now = Date.now()) {
    return this.sqlite.transaction(() => {
      const rows = this.sqlite.query<Pick<OrderRow, 'id' | 'device_id' | 'order_key' | 'account_key'>, number[]>(
        `SELECT id,device_id,order_key,account_key FROM orders
         WHERE created_at<=? ORDER BY created_at LIMIT ?`,
      ).all(now - ORDER_RETENTION_MS, CLEANUP_BATCH);
      if (!rows.length) return rows;
      const ids = JSON.stringify(rows.map(row => row.id));
      this.sqlite.run(
        `UPDATE user_ledgers SET order_id=NULL,
           released_at=CASE WHEN kind='hold' AND released_at IS NULL THEN ? ELSE released_at END,
           expires_at=CASE WHEN kind='hold' AND expires_at>? THEN ? ELSE expires_at END
         WHERE order_id IN (SELECT value FROM json_each(?))`,
        [now, now, now, ids],
      );
      this.sqlite.run('DELETE FROM orders WHERE id IN (SELECT value FROM json_each(?))', [ids]);
      const accounts = new Set(rows.map(row => row.account_key).filter(Boolean));
      if (accounts.size) {
        this.sqlite.run(
          `UPDATE accounts SET active_unpaid_count=(
             SELECT COUNT(*) FROM orders WHERE account_key=accounts.account_key AND status='pending'
           ) WHERE account_key IN (SELECT value FROM json_each(?))`,
          [JSON.stringify([...accounts])],
        );
      }
      return rows;
    }).immediate();
  }

  pruneLedgers(now = Date.now()) {
    return this.sqlite.run(
      `DELETE FROM user_ledgers WHERE id IN (
         SELECT id FROM user_ledgers WHERE created_at<=? ORDER BY created_at LIMIT ?
       )`,
      [now - LEDGER_RETENTION_MS, CLEANUP_BATCH],
    ).changes;
  }

  startCleanup(onRemove: (deviceId: string, orderKey: string) => void) {
    const run = () => {
      const now = Date.now();
      let delay = shanghaiDayStart(now) + DAY_MS - now;
      try {
        const rows = this.pruneOrders(now);
        for (const row of rows) onRemove(row.device_id, row.order_key);
        const deleted = this.pruneLedgers(now);
        if (rows.length === CLEANUP_BATCH || deleted === CLEANUP_BATCH) delay = 10;
      } catch (err) {
        console.error('订单或流水清理失败', err);
        delay = 60_000;
      }
      this.cleanupTimer = setTimeout(run, delay);
      this.cleanupTimer.unref();
    };
    clearTimeout(this.cleanupTimer);
    run();
  }

  deleteOrderByKeyOrNo(keyOrNo: string): OrderRow | null {
    const existing = this.getOrderByKeyOrNo(keyOrNo);
    if (!existing) return null;
    this.sqlite.query('DELETE FROM orders WHERE id = ?').run(existing.id);
    return existing;
  }

  welcomeOrders(deviceId: string, product: string, cached: string[]) {
    const orders = this.sqlite.query<OrderRow, [string, string, string, string, string, number]>(
      `SELECT * FROM orders WHERE device_id=? AND product_name=? AND (
        id IN (SELECT id FROM orders WHERE device_id=? AND product_name=? ORDER BY id DESC LIMIT 200)
        OR order_key IN (SELECT value FROM json_each(?))
        OR status='pending' OR (status='expired' AND expires_at>=?)
      ) ORDER BY id DESC`,
    ).all(deviceId, product, deviceId, product, JSON.stringify(cached), Date.now() - 300000).map(readChannel);
    const found = new Set(orders.map(o => o.order_key));
    return { orders, removed: cached.filter(key => !found.has(key)) };
  }

  listOrders(filter?: {
    status?: string;
    deviceId?: string;
    productName?: string;
    orderNo?: string;
    limit?: number;
  }): OrderRow[] {
    return this.queryOrders(filter).items;
  }

  queryOrders(filter?: {
    status?: string;
    deviceId?: string;
    productName?: string;
    accountKey?: string;
    orderNo?: string;
    limit?: number;
    offset?: number;
  }): { items: OrderRow[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter?.deviceId) {
      clauses.push('device_id = ?');
      params.push(filter.deviceId);
    }
    if (filter?.productName) {
      clauses.push('product_name = ?');
      params.push(filter.productName);
    }
    if (filter?.accountKey) {
      clauses.push('account_key = ?');
      params.push(filter.accountKey);
    }
    if (filter?.orderNo) {
      clauses.push('(order_no LIKE ? OR trade_no LIKE ? OR order_key LIKE ?)');
      params.push(`%${filter.orderNo}%`, `%${filter.orderNo}%`, `%${filter.orderNo}%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const total =
      this.sqlite
        .query<{ c: number }, (string | number)[]>(`SELECT COUNT(*) AS c FROM orders ${where}`)
        .get(...params)?.c ?? 0;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    const offset = Math.max(filter?.offset ?? 0, 0);
    const items = this.sqlite
      .query<OrderRow, (string | number)[]>(
        `SELECT * FROM orders ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    return { items: items.map(readChannel), total };
  }

  /**
   * 汇总某产品各在线设备的派单排序指标：
   * - hasMatchingPool：是否存在与当前金额/支付方式精准匹配的可用码池单
   * - maxWeight：可用账号最高权重
   * - readyAccountCount：当前可用账号数（ready + normal 且未在本轮排除）
   * - minAccountFailCount：可用账号最小失败次数（避免单号失败误伤同设备其他健康号）
   */
  getDeviceDispatchMetrics(
    productName: string,
    opts?: { amount?: number; ptcode?: PtCode; excludedAccounts?: string[] },
  ): Map<
    string,
    {
      hasMatchingPool: boolean;
      maxWeight: number;
      readyAccountCount: number;
      minAccountFailCount: number;
    }
  > {
    const now = Date.now();
    const excludedJson = JSON.stringify(opts?.excludedAccounts ?? []);
    const hasSpec = typeof opts?.amount === 'number' && opts.amount > 0 && !!opts.ptcode;
    const rows = this.sqlite
      .query<
        {
          device_id: string;
          has_pool: number;
          max_weight: number;
          ready_count: number;
          min_fail: number;
        },
        (string | number)[]
      >(
        `SELECT
           a.device_id,
           MAX(
             CASE WHEN ? = 1 AND EXISTS(
               SELECT 1 FROM orders o
               WHERE o.account_key = a.account_key
                 AND o.order_no = ''
                 AND o.status = 'pending'
                 AND (o.pay_url != '' OR o.schema_url != '')
                 AND o.expires_at > ?
                 AND o.amount = ?
                 AND (CASE o.ptcode WHEN 'wx' THEN 'wechat' ELSE o.ptcode END) = ?
             ) THEN 1 ELSE 0 END
           ) AS has_pool,
           MAX(a.weight) AS max_weight,
           COUNT(*) AS ready_count,
           MIN(a.fail_count) AS min_fail
         FROM accounts a
         JOIN users u ON u.id = a.user_id
         WHERE a.product_name = ?
           AND u.status = 'active'
           AND a.accept_status = 'ready'
           AND a.account_status = 'normal'
           AND a.account_key NOT IN (SELECT value FROM json_each(?))
         GROUP BY a.device_id`,
      )
      .all(
        hasSpec ? 1 : 0,
        now,
        hasSpec ? opts!.amount! : 0,
        hasSpec ? opts!.ptcode! : '',
        productName,
        excludedJson,
      );

    const map = new Map<
      string,
      {
        hasMatchingPool: boolean;
        maxWeight: number;
        readyAccountCount: number;
        minAccountFailCount: number;
      }
    >();
    for (const r of rows) {
      map.set(r.device_id, {
        hasMatchingPool: r.has_pool === 1,
        maxWeight: r.max_weight ?? 0,
        readyAccountCount: r.ready_count ?? 0,
        minAccountFailCount: r.min_fail ?? 0,
      });
    }
    return map;
  }

  /** 仅当每分钟正式订单超过 30 笔时才统计近期金额与支付方式，供服务端下发批量预拉。 */
  queryPoolPrepullTargets(
    productName: string,
    limit = 5,
    rateWindowMs = 60 * 1000,
    minOrdersPerMinute = 30,
    statsWindowMs = 10 * 60 * 1000,
  ): Array<{ amount: number; ptcode: PtCode; order_count: number; target_count: number }> {
    const now = Date.now();
    const recentCount =
      this.sqlite
        .query<{ c: number }, [string, number]>(
          `SELECT COUNT(*) AS c FROM orders
           WHERE product_name = ? AND order_no != '' AND created_at >= ?`,
        )
        .get(productName, now - rateWindowMs)?.c ?? 0;
    if (recentCount <= minOrdersPerMinute) {
      return [];
    }

    const since = now - statsWindowMs;
    const rows = this.sqlite
      .query<{ amount: number; ptcode: string; order_count: number }, [string, number, number]>(
        `SELECT amount, CASE ptcode WHEN 'wx' THEN 'wechat' ELSE ptcode END AS ptcode, COUNT(*) AS order_count
         FROM orders
         WHERE product_name = ? AND order_no != '' AND created_at >= ? AND amount > 0
         GROUP BY amount, CASE ptcode WHEN 'wx' THEN 'wechat' ELSE ptcode END
         ORDER BY order_count DESC, MAX(created_at) DESC
         LIMIT ?`,
      )
      .all(productName, since, Math.min(Math.max(limit, 1), 10));

    const targets: Array<{
      amount: number;
      ptcode: PtCode;
      order_count: number;
      target_count: number;
    }> = [];
    for (const row of rows) {
      if (!isPtCode(row.ptcode)) continue;
      targets.push({
        amount: row.amount,
        ptcode: row.ptcode,
        order_count: row.order_count,
        target_count: Math.min(10, Math.max(1, Math.ceil(row.order_count / 3))),
      });
    }
    return targets;
  }

  /** 统计当前全网各「金额+支付方式」可用码池余量。 */
  countAvailablePoolBySpec(productName: string): Map<string, number> {
    const rows = this.sqlite
      .query<{ amount: number; ptcode: string; c: number }, [string, number]>(
        `SELECT amount, CASE ptcode WHEN 'wx' THEN 'wechat' ELSE ptcode END AS ptcode, COUNT(*) AS c
         FROM orders
         WHERE product_name = ? AND order_no = '' AND status = 'pending'
           AND (pay_url != '' OR schema_url != '') AND expires_at > ?
         GROUP BY amount, CASE ptcode WHEN 'wx' THEN 'wechat' ELSE ptcode END`,
      )
      .all(productName, Date.now());
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!isPtCode(row.ptcode)) continue;
      counts.set(`${row.amount}:${row.ptcode}`, row.c);
    }
    return counts;
  }
}
