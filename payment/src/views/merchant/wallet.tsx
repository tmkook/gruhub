import { merchant_wallet_ledgers } from "#database/schema";
import type { WalletAvailableRow } from "../../services/wallets.service";
import { fmtAmount, fmtTime } from "../shared/orders";
import { EmptyRow, ListHeader, PageToolbar, StatCard, TableWrap } from "../shared/ui";

export type WalletRow = WalletAvailableRow;
export type LedgerRow = typeof merchant_wallet_ledgers.$inferSelect;

const EVENT_TYPE_LABEL: Record<string, string> = {
  deposit: "充值",
  settlement: "结算入账",
  reversal: "冲正",
  adjustment: "人工调整",
};

export function WalletPage(props: {
  wallets: WalletRow[];
  ledgers: LedgerRow[];
}) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "钱包" },
        ]}
      />
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {props.wallets.length === 0 ? (
          <StatCard label="钱包余额" value="0.00" hint="暂无钱包" />
        ) : (
          props.wallets.map((wallet) => (
            <StatCard
              label={`可用余额 · ${wallet.currency}`}
              value={fmtAmount(wallet.balance)}
              hint={`可用额度 ${fmtAmount(wallet.available)}`}
            />
          ))
        )}
      </div>

      <div class="card">
        <header>
          <h2>额度明细</h2>
          <p>可用额度 = 钱包余额 + 未结算代收 − 未结算代付</p>
        </header>
        <section>
          <TableWrap plain>
            <table class="table data-table">
              <thead>
                <tr>
                  <th>币种</th>
                  <th class="text-right">可用余额</th>
                  <th class="text-right">未结算代收</th>
                  <th class="text-right">未结算代付</th>
                  <th class="text-right">可用额度</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {props.wallets.length === 0 ? (
                  <EmptyRow colSpan={6} text="暂无钱包" />
                ) : (
                  props.wallets.map((wallet) => (
                    <tr>
                      <td class="font-medium">{wallet.currency}</td>
                      <td class="text-right tabular-nums">{fmtAmount(wallet.balance)}</td>
                      <td class="text-right tabular-nums">
                        {fmtAmount(wallet.unsettled_payin)}
                      </td>
                      <td class="text-right tabular-nums">
                        {fmtAmount(wallet.unsettled_payout)}
                      </td>
                      <td class="text-right tabular-nums font-medium">
                        {fmtAmount(wallet.available)}
                      </td>
                      <td>
                        <span
                          class={
                            wallet.enabled
                              ? "badge bg-emerald-50 text-emerald-700"
                              : "badge"
                          }
                          data-variant={wallet.enabled ? undefined : "secondary"}
                        >
                          {wallet.enabled ? "启用" : "停用"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableWrap>
        </section>
      </div>

      <PageToolbar
        left={<span class="font-medium">钱包流水（最近 50 条）</span>}
      />

      <TableWrap>
        <table class="table data-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>类型</th>
              <th class="text-right">金额</th>
              <th class="text-right">变动前</th>
              <th class="text-right">变动后</th>
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            {props.ledgers.length === 0 ? (
              <EmptyRow colSpan={6} text="暂无流水" />
            ) : (
              props.ledgers.map((row) => (
                <tr>
                  <td class="text-xs text-muted-foreground">
                    {fmtTime(row.created_at)}
                  </td>
                  <td>
                    <span class="badge" data-variant="outline">
                      {EVENT_TYPE_LABEL[row.event_type] ?? row.event_type}
                    </span>
                  </td>
                  <td
                    class={`text-right tabular-nums ${row.event_amount >= 0 ? "text-emerald-600" : "text-red-600"}`}
                  >
                    {fmtAmount(row.event_amount)}
                  </td>
                  <td class="text-right tabular-nums">
                    {fmtAmount(row.balance_before)}
                  </td>
                  <td class="text-right tabular-nums">
                    {fmtAmount(row.balance_after)}
                  </td>
                  <td class="text-xs text-muted-foreground">
                    {row.remark ?? "-"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableWrap>
    </>
  );
}
