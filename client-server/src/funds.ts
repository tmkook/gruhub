import type { Database } from 'bun:sqlite';
import type { OrderRow, PtCode } from './db';

export function shanghaiDayStart(now = Date.now()) {
  const offset = 8 * 60 * 60 * 1000;
  return Math.floor((now + offset) / 86400000) * 86400000 - offset;
}

interface Hold {
  user_id: number;
  account_key: string;
  amount: number;
  order_no: string;
  expires_at: number;
  notify_url: string;
  ptcode: string;
  order_id: number | null;
}

export class Funds {
  constructor(private sql: Database) {}

  hold(no: string) {
    const hold = this.sql
      .query<Hold, [string]>("SELECT * FROM user_ledgers WHERE order_no=? AND kind='hold'")
      .get(no);
    if (hold?.ptcode === 'wx') hold.ptcode = 'wechat';
    return hold;
  }

  available(id: number) {
    return (
      this.sql
        .query<{ n: number }, [number, number]>(
          `SELECT balance - COALESCE((
      SELECT SUM(amount) FROM user_ledgers WHERE user_id=users.id AND kind='hold'
      AND released_at IS NULL AND expires_at>?),0) n FROM users WHERE id=?`,
        )
        .get(Date.now(), id)?.n ?? 0
    );
  }

  adjust(id: number, balance: number) {
    return this.sql
      .transaction(() => {
        const user = this.sql
          .query<{ balance: number }, [number]>('SELECT balance FROM users WHERE id=?')
          .get(id);
        if (!user) return false;
        const delta = balance - user.balance;
        if (!Number.isSafeInteger(balance) || balance < 0 || this.available(id) + delta < 0)
          return false;
        if (delta) {
          this.sql.run('UPDATE users SET balance=? WHERE id=?', [balance, id]);
          this.sql.run(
            "INSERT INTO user_ledgers(user_id,kind,amount,balance_after,created_at) VALUES (?,'adjust',?,?,?)",
            [id, delta, balance, Date.now()],
          );
        }
        return true;
      })
      .immediate();
  }

  releaseUnstarted(no: string, account: string) {
    const now = Date.now();
    return this.sql.run(
      `UPDATE user_ledgers SET released_at=?, expires_at=?
       WHERE kind='hold' AND order_no=? AND account_key=? AND order_id IS NULL AND released_at IS NULL`,
      [now, now, no, account],
    ).changes === 1;
  }

  reserve(
    userId: number,
    deviceId: string,
    input: { orderNo: string; amount: number; ptcode: PtCode; notifyUrl?: string },
    excluded: string[] = [],
  ) {
    return this.sql
      .transaction(() => {
        const now = Date.now(),
          day = shanghaiDayStart(now);
        if (
          !Number.isSafeInteger(input.amount) ||
          input.amount <= 0 ||
          this.available(userId) < input.amount
        )
          return null;
        const account = this.sql
          .query<{ account_key: string }, (number | string)[]>(
            `
        WITH usage AS (
          SELECT account_key,SUM(amount) total,SUM(CASE WHEN paid_at>=? THEN amount ELSE 0 END) today
          FROM orders WHERE user_id=? AND status='paid' GROUP BY account_key
        ), holds AS (
          SELECT account_key,SUM(amount) held FROM user_ledgers WHERE user_id=? AND kind='hold' AND released_at IS NULL AND expires_at>? GROUP BY account_key
        )
        SELECT a.account_key FROM accounts a JOIN users u ON u.id=a.user_id
        LEFT JOIN usage p USING(account_key) LEFT JOIN holds h USING(account_key)
        WHERE a.device_id=? AND a.user_id=? AND u.status='active' AND a.product_name=u.product_name
          AND a.account_key NOT IN (SELECT value FROM json_each(?))
          AND a.accept_status='ready' AND a.account_status='normal'
          AND (a.daily_limit=0 OR COALESCE(p.today,0)+COALESCE(h.held,0)+?<=a.daily_limit)
          AND (a.total_limit=0 OR COALESCE(p.total,0)+COALESCE(h.held,0)+?<=a.total_limit)
        ORDER BY
          EXISTS(SELECT 1 FROM orders o WHERE o.account_key=a.account_key AND o.order_no=''
          AND o.status='pending' AND (o.pay_url!='' OR o.schema_url!='') AND o.expires_at>? AND o.amount=? AND (CASE o.ptcode WHEN 'wx' THEN 'wechat' ELSE o.ptcode END)=?) DESC,
          a.fail_count ASC,
          a.weight DESC,
          COALESCE(h.held,0),a.last_order_at,a.id LIMIT 1`,
          )
          .get(
            day,
            userId,
            userId,
            now,
            deviceId,
            userId,
            JSON.stringify(excluded),
            input.amount,
            input.amount,
            now,
            input.amount,
            input.ptcode,
          );
        if (!account) return null;
        if (excluded.length) {
          const released = this.sql.run(
            `UPDATE user_ledgers SET order_no=NULL WHERE kind='hold' AND order_no=?
             AND account_key=? AND released_at IS NOT NULL AND order_id IS NULL`,
            [input.orderNo, excluded[excluded.length - 1]!],
          );
          if (!released.changes) throw new Error('原派单状态已变化');
        }
        this.sql.run(
          `INSERT INTO user_ledgers(user_id,account_key,order_no,kind,amount,balance_after,created_at,expires_at,ptcode,notify_url)
        SELECT id,?,?,'hold',?,balance,?,?,?,? FROM users WHERE id=?`,
          [
            account.account_key,
            input.orderNo,
            input.amount,
            now,
            now + 300000,
            input.ptcode,
            input.notifyUrl ?? '',
            userId,
          ],
        );
        return account.account_key;
      })
      .immediate();
  }

  bind(order: OrderRow) {
    this.sql.run(
      `UPDATE user_ledgers SET order_id=?,expires_at=? WHERE kind='hold' AND order_no=? AND order_id IS NULL`,
      [order.id, order.expires_at, order.order_no],
    );
  }

  // 在订单首次支付的写事务内调用；历史单没有占用凭证。
  charge(order: OrderRow) {
    const hold = this.hold(order.order_no);
    if (!hold) return;
    if (
      hold.order_id !== order.id ||
      hold.user_id !== order.user_id ||
      hold.amount !== order.amount ||
      hold.account_key !== order.account_key
    )
      throw new Error('订单与占用信息不一致');
    const now = Date.now();
    this.sql.run(
      "UPDATE user_ledgers SET released_at=COALESCE(released_at,?) WHERE order_no=? AND kind='hold'",
      [now, order.order_no],
    );
    this.sql.run('UPDATE users SET balance=balance-? WHERE id=?', [order.amount, order.user_id]);
    this.sql.run(
      `INSERT INTO user_ledgers(user_id,account_key,order_id,order_no,kind,amount,balance_after,created_at)
      SELECT id,?,?,?,'charge',?,balance,? FROM users WHERE id=?`,
      [order.account_key, order.id, order.order_no, -order.amount, now, order.user_id],
    );
  }

  releaseExpired() {
    return this.sql
      .query<{ user_id: number }, [number]>(
        `UPDATE user_ledgers SET released_at=expires_at
      WHERE kind='hold' AND released_at IS NULL AND expires_at<=? RETURNING user_id`,
      )
      .all(Date.now());
  }

  list(keyword: string, kind: string, limit: number, offset: number) {
    const from = ` FROM user_ledgers l JOIN users u ON u.id=l.user_id
      WHERE (?='' OR l.kind=?) AND (u.username LIKE ? OR l.order_no LIKE ?)`;
    const args = [kind, kind, '%' + keyword + '%', '%' + keyword + '%'];
    const total = this.sql.query<{ n: number }, string[]>('SELECT count(*) n' + from).get(...args)!.n;
    const items = this.sql
      .query(
        `SELECT l.id,u.username,l.order_no,l.kind,l.amount,l.balance_after,l.created_at,l.released_at` +
          from +
          ' ORDER BY l.id DESC LIMIT ? OFFSET ?',
      )
      .all(...args, limit, offset);
    return { items, total };
  }
}
