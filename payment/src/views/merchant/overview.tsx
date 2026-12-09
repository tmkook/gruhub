import type { Order } from "#database/schema";
import type { DashboardSummary } from "../../services/analytics.service";
import type { WalletAvailableRow } from "../../services/wallets.service";
import {
  DirectionTag,
  StatusBadge,
  deltaPercent,
  fmtAmount,
  fmtPercentBp,
  fmtTime,
} from "../shared/orders";
import {
  EmptyRow,
  PageToolbar,
  StatCard,
  TableWrap,
  TrendCard,
} from "../shared/ui";

export function OverviewPage(props: {
  summary: DashboardSummary;
  wallets: WalletAvailableRow[];
  recentOrders: Order[];
}) {
  const { today, yesterday, last7, last30 } = props.summary;

  return (
    <>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <TrendCard
          label="今日订单"
          value={String(today.order_count)}
          delta={deltaPercent(today.order_count, yesterday.order_count)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日成功金额"
          value={fmtAmount(today.success_amount)}
          delta={deltaPercent(today.success_amount, yesterday.success_amount)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日成功率"
          value={fmtPercentBp(today.success_rate)}
          delta={deltaPercent(today.success_rate, yesterday.success_rate)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日手续费"
          value={fmtAmount(today.success_fee_amount)}
          delta={deltaPercent(today.success_fee_amount, yesterday.success_fee_amount)}
          deltaLabel="较昨日"
        />
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {props.wallets.length === 0 ? (
          <StatCard label="可用余额" value="0.00" hint="暂无钱包" />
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

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="近 7 天订单"
          value={String(last7.order_count)}
          hint={`成功 ${last7.success_count} 笔`}
        />
        <StatCard
          label="近 7 天成功金额"
          value={fmtAmount(last7.success_amount)}
          hint="UTC 最近 7 天"
        />
        <StatCard
          label="近 30 天订单"
          value={String(last30.order_count)}
          hint={`成功 ${last30.success_count} 笔`}
        />
        <StatCard
          label="近 30 天手续费"
          value={fmtAmount(last30.success_fee_amount)}
          hint="已支付订单手续费"
        />
      </div>

      <PageToolbar left={<span class="font-medium">最近订单</span>} />

      <TableWrap>
        <table class="table data-table">
          <thead>
            <tr>
              <th>订单号</th>
              <th>方向</th>
              <th class="text-right">金额</th>
              <th>状态</th>
              <th>结算</th>
              <th>创建时间</th>
            </tr>
          </thead>
          <tbody>
            {props.recentOrders.length === 0 ? (
              <EmptyRow colSpan={6} text="暂无订单" />
            ) : (
              props.recentOrders.map((order) => (
                <tr>
                  <td class="font-mono text-xs">
                    <a
                      class="font-medium text-primary hover:underline"
                      href={`/merchant/orders/${order.id}`}
                    >
                      {order.order_no}
                    </a>
                  </td>
                  <td>
                    <DirectionTag direction={order.direction} />
                  </td>
                  <td class="text-right tabular-nums">
                    {fmtAmount(order.amount)}{" "}
                    <span class="text-xs text-muted-foreground">
                      {order.currency}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={order.pay_status} />
                  </td>
                  <td>
                    <StatusBadge
                      status={order.settlement_status}
                      kind="settlement"
                    />
                  </td>
                  <td class="text-xs text-muted-foreground">
                    {fmtTime(order.created_at)}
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
