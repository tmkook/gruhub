import type { Database } from 'bun:sqlite';

const TABLES = `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      product_name TEXT NOT NULL DEFAULT 'douyin',
      balance INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      dispatch_enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_name TEXT NOT NULL DEFAULT 'douyin',
      name TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      app_version TEXT NOT NULL DEFAULT '',
      online INTEGER NOT NULL DEFAULT 0,
      ready INTEGER NOT NULL DEFAULT 0,
      account_count INTEGER NOT NULL DEFAULT 0,
      ready_account_count INTEGER NOT NULL DEFAULT 0,
      free_slots INTEGER NOT NULL DEFAULT 0,
      pool_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_key TEXT NOT NULL UNIQUE,
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_name TEXT NOT NULL DEFAULT 'douyin',
      external_id TEXT NOT NULL,
      nickname TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      device_profile_id TEXT NOT NULL DEFAULT 'builtin_system',
      device_profile_name TEXT NOT NULL DEFAULT '当前系统',
      screen_width INTEGER NOT NULL DEFAULT 0,
      screen_height INTEGER NOT NULL DEFAULT 0,
      dpr REAL NOT NULL DEFAULT 2.0,
      platform TEXT NOT NULL DEFAULT '',
      max_touch_points INTEGER NOT NULL DEFAULT 0,
      user_agent TEXT NOT NULL DEFAULT '',
      recharge_target TEXT NOT NULL DEFAULT '',
      weight INTEGER NOT NULL DEFAULT 100,
      fail_count INTEGER NOT NULL DEFAULT 0,
      balance INTEGER NOT NULL DEFAULT 0,
      daily_limit INTEGER NOT NULL DEFAULT 0,
      total_limit INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL DEFAULT 0,
      active_unpaid_count INTEGER NOT NULL DEFAULT 0,
      accept_status TEXT NOT NULL DEFAULT 'paused',
      account_status TEXT NOT NULL DEFAULT 'normal',
      abnormal_type TEXT NOT NULL DEFAULT 'none',
      abnormal_reason TEXT NOT NULL DEFAULT '',
      recover_at INTEGER,
      last_order_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_key TEXT NOT NULL UNIQUE,
      order_no TEXT NOT NULL DEFAULT '',
      trade_no TEXT NOT NULL DEFAULT '',
      product_name TEXT NOT NULL DEFAULT 'douyin',
      device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_key TEXT DEFAULT NULL REFERENCES accounts(account_key) ON DELETE CASCADE,
      account_nickname TEXT NOT NULL DEFAULT '',
      account_uid TEXT NOT NULL DEFAULT '',
      amount INTEGER NOT NULL,
      ptcode TEXT NOT NULL,
      is_test INTEGER NOT NULL DEFAULT 0,
      extract_schema INTEGER NOT NULL DEFAULT 0,
      from_pool INTEGER NOT NULL DEFAULT 0,
      pay_url TEXT NOT NULL DEFAULT '',
      schema_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      notify_url TEXT NOT NULL DEFAULT '',
      notify_status TEXT NOT NULL DEFAULT 'none',
      notify_count INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      paid_at INTEGER,
      created_at INTEGER NOT NULL
    );
`;

// 在旧列补齐、外键重建完成后建索引，避免旧表上的同名索引遮蔽新索引。
const LEDGER_AND_INDEXES = `
    CREATE TABLE IF NOT EXISTS user_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_key TEXT REFERENCES accounts(account_key) ON DELETE CASCADE,
      order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
      order_no TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('hold','adjust','charge')),
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER, released_at INTEGER,
      ptcode TEXT, notify_url TEXT,
      UNIQUE(order_no,kind)
    );
    CREATE INDEX IF NOT EXISTS ledger_created ON user_ledgers(created_at);
    CREATE INDEX IF NOT EXISTS ledger_user ON user_ledgers(user_id,id);
    CREATE INDEX IF NOT EXISTS ledger_active ON user_ledgers(user_id,expires_at) WHERE kind='hold' AND released_at IS NULL;
    CREATE INDEX IF NOT EXISTS pending_callbacks ON orders(notify_count,paid_at)
      WHERE status='paid' AND notify_url!='' AND notify_status IN ('pending','failed');
    CREATE INDEX IF NOT EXISTS ledger_order ON user_ledgers(order_id);
    CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at);
    CREATE INDEX IF NOT EXISTS orders_user_created ON orders(user_id,created_at);
    CREATE INDEX IF NOT EXISTS orders_account_created ON orders(account_key,created_at);
    CREATE INDEX IF NOT EXISTS orders_user_paid ON orders(user_id,paid_at) WHERE status='paid';
    CREATE INDEX IF NOT EXISTS orders_device_paid ON orders(device_id,paid_at) WHERE status='paid';
    CREATE INDEX IF NOT EXISTS orders_account_paid ON orders(account_key,status,paid_at);
    CREATE INDEX IF NOT EXISTS orders_paid_usage ON orders(user_id,account_key,paid_at,amount) WHERE status='paid';

    CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
    CREATE INDEX IF NOT EXISTS idx_devices_product ON devices(product_name, online, ready);
    CREATE INDEX IF NOT EXISTS idx_accounts_device ON accounts(device_id, product_name);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_device ON orders(device_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_product_created
      ON orders(product_name, created_at DESC) WHERE order_no != '';
    CREATE INDEX IF NOT EXISTS idx_orders_pool_match
      ON orders(product_name, status, amount, ptcode, expires_at) WHERE order_no = '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_no_nonempty
      ON orders(order_no) WHERE order_no != '';
`;

export function migrate(sql: Database) {
  // 重命名旧表时保留已有流水对 orders 和 accounts 的外键指向。
  sql.run('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  try {
    sql
      .transaction(() => {
        sql.run(TABLES);
        migrateLegacyColumns(sql);
        const accountColumns = tableCols(sql, 'accounts');
        const dailyColumns = [
          'today_amount', 'yesterday_amount', 'today_order_count',
          'today_paid_count', 'yesterday_order_count', 'yesterday_paid_count',
        ].filter(column => accountColumns.has(column));
        for (const column of dailyColumns) sql.run(`ALTER TABLE accounts DROP COLUMN ${column}`);
        ensureForeignKeyCascade(sql);
        sql.run(LEDGER_AND_INDEXES);
        if (dailyColumns.length) {
          sql.run(`UPDATE accounts SET total_amount = MAX(total_amount, COALESCE((
            SELECT SUM(amount) FROM orders WHERE account_key=accounts.account_key AND status='paid'
          ), 0))`);
        }
      })
      .immediate();
  } finally {
    sql.run('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;');
  }
}

function tableCols(sql: Database, table: string): Set<string> {
  return new Set(
    sql
      .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
      .all()
      .map((r) => r.name),
  );
}

function migrateLegacyColumns(sql: Database): void {
  const userCols = tableCols(sql, 'users');
  if (!userCols.has('product_name')) {
    sql.run("ALTER TABLE users ADD COLUMN product_name TEXT NOT NULL DEFAULT 'douyin';");
    if (userCols.has('gateway_name')) {
      sql.run(
        "UPDATE users SET product_name = CASE WHEN gateway_name = '' OR gateway_name = 'GRUPAY 网关' OR gateway_name = '默认网关' THEN 'douyin' ELSE gateway_name END;",
      );
    }
  }
  if (!userCols.has('dispatch_enabled')) {
    sql.run('ALTER TABLE users ADD COLUMN dispatch_enabled INTEGER NOT NULL DEFAULT 1;');
  }

  const accCols = tableCols(sql, 'accounts');
  if (!accCols.has('platform')) {
    sql.run("ALTER TABLE accounts ADD COLUMN platform TEXT NOT NULL DEFAULT '';");
  }
  if (!accCols.has('max_touch_points')) {
    sql.run('ALTER TABLE accounts ADD COLUMN max_touch_points INTEGER NOT NULL DEFAULT 0;');
  }
  if (!accCols.has('fail_count')) {
    sql.run('ALTER TABLE accounts ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;');
  }

  const devCols = tableCols(sql, 'devices');
  if (!devCols.has('product_name')) {
    sql.run("ALTER TABLE devices ADD COLUMN product_name TEXT NOT NULL DEFAULT 'douyin';");
    if (devCols.has('product')) {
      sql.run("UPDATE devices SET product_name = COALESCE(NULLIF(product, ''), 'douyin');");
    }
  }
  if (!devCols.has('fail_count')) {
    sql.run('ALTER TABLE devices ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;');
  }

  const ordCols = tableCols(sql, 'orders');
  if (!ordCols.has('order_key')) {
    sql.run("ALTER TABLE orders ADD COLUMN order_key TEXT NOT NULL DEFAULT '';");
    sql.run(
      "UPDATE orders SET order_key = COALESCE(NULLIF(order_no, ''), 'ord_' || id) WHERE order_key = '';",
    );
  }
  if (!ordCols.has('product_name')) {
    sql.run("ALTER TABLE orders ADD COLUMN product_name TEXT NOT NULL DEFAULT 'douyin';");
  }
  if (!ordCols.has('account_key')) {
    sql.run('ALTER TABLE orders ADD COLUMN account_key TEXT DEFAULT NULL;');
  }
  if (!ordCols.has('account_nickname')) {
    sql.run("ALTER TABLE orders ADD COLUMN account_nickname TEXT NOT NULL DEFAULT '';");
  }
  if (!ordCols.has('account_uid')) {
    sql.run("ALTER TABLE orders ADD COLUMN account_uid TEXT NOT NULL DEFAULT '';");
  }
  if (!ordCols.has('is_test')) {
    sql.run('ALTER TABLE orders ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;');
  }
}

/** 若旧版数据库表未挂载 ON DELETE CASCADE 外键，则无损重建并绑定外键级联 */
function ensureForeignKeyCascade(sql: Database): void {
  const devFks = sql.query<{ on_delete: string }, []>('PRAGMA foreign_key_list(devices)').all();
  const accFks = sql.query<{ on_delete: string }, []>('PRAGMA foreign_key_list(accounts)').all();
  const ordFks = sql.query<{ on_delete: string }, []>('PRAGMA foreign_key_list(orders)').all();
  if (
    devFks.some((f) => f.on_delete === 'CASCADE') &&
    accFks.length >= 2 &&
    accFks.every((f) => f.on_delete === 'CASCADE') &&
    ordFks.length >= 3 &&
    ordFks.every((f) => f.on_delete === 'CASCADE')
  ) {
    return;
  }

  sql.run(`
        ALTER TABLE devices RENAME TO _old_devices;
        ALTER TABLE accounts RENAME TO _old_accounts;
        ALTER TABLE orders RENAME TO _old_orders;
      `);
  sql.run(TABLES);
  sql.run(`
        INSERT INTO devices (
          id, device_id, user_id, product_name, name, model, app_version,
          online, ready, account_count, ready_account_count,
          free_slots, pool_count, fail_count, last_seen_at, created_at
        )
        SELECT
          d.id, d.device_id, d.user_id, d.product_name, d.name, d.model, d.app_version,
          d.online, d.ready, d.account_count, d.ready_account_count,
          d.free_slots, d.pool_count, d.fail_count, d.last_seen_at, d.created_at
        FROM _old_devices d
        WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = d.user_id);

        INSERT INTO accounts (
          id, account_key, device_id, user_id, product_name, external_id, nickname,
          avatar_url, device_profile_id, device_profile_name, screen_width, screen_height, dpr,
          platform, max_touch_points, user_agent, recharge_target, weight, fail_count, balance,
          daily_limit, total_limit,
          total_amount,
          active_unpaid_count, accept_status, account_status, abnormal_type, abnormal_reason,
          recover_at, last_order_at, created_at
        )
        SELECT
          a.id, a.account_key, a.device_id, a.user_id, a.product_name, a.external_id, a.nickname,
          a.avatar_url, a.device_profile_id, a.device_profile_name, a.screen_width, a.screen_height, a.dpr,
          a.platform, a.max_touch_points, a.user_agent, a.recharge_target, a.weight, a.fail_count, a.balance,
          a.daily_limit, a.total_limit,
          a.total_amount,
          a.active_unpaid_count, a.accept_status, a.account_status, a.abnormal_type, a.abnormal_reason,
          a.recover_at, a.last_order_at, a.created_at
        FROM _old_accounts a
        WHERE EXISTS (SELECT 1 FROM devices d WHERE d.device_id = a.device_id)
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = a.user_id);

        INSERT INTO orders (
          id, order_key, order_no, trade_no, product_name, device_id, user_id,
          account_key, account_nickname, account_uid, amount, ptcode,
          is_test, extract_schema, from_pool, pay_url, schema_url, status,
          notify_url, notify_status, notify_count, expires_at, paid_at, created_at
        )
        SELECT
          o.id, o.order_key, o.order_no, o.trade_no, o.product_name, o.device_id, o.user_id,
          CASE WHEN o.account_key IS NOT NULL AND o.account_key != ''
               AND EXISTS (SELECT 1 FROM accounts a WHERE a.account_key = o.account_key)
               THEN o.account_key ELSE NULL END,
          o.account_nickname, o.account_uid, o.amount, o.ptcode,
          o.is_test, o.extract_schema, o.from_pool, o.pay_url, o.schema_url, o.status,
          o.notify_url, o.notify_status, o.notify_count, o.expires_at, o.paid_at, o.created_at
        FROM _old_orders o
        WHERE EXISTS (SELECT 1 FROM devices d WHERE d.device_id = o.device_id)
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = o.user_id);

        DROP TABLE _old_orders;
        DROP TABLE _old_accounts;
        DROP TABLE _old_devices;
  `);
}
