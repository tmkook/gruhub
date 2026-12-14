import type {
  DailyPoint,
  DashboardSummary,
} from "../../modules/statistics/analytics";
import {
  deltaPercent,
  fmtAmount,
  fmtPercentBp,
} from "../shared/orders";
import {
  EmptyRow,
  ListFooter,
  ListHeader,
  ListPanel,
  StatCard,
  TableToolbar,
  TableWrap,
  TrendCard,
} from "../shared/ui";

export function MerchantStatsPage(props: {
  summary: DashboardSummary;
  series: DailyPoint[];
}) {
  const { today, yesterday, last7, last30 } = props.summary;

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "统计" },
        ]}
      />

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
        <StatCard
          label="昨日订单"
          value={String(yesterday.order_count)}
          hint={`成功 ${yesterday.success_count} 笔`}
        />
        <StatCard
          label="近 7 天成功金额"
          value={fmtAmount(last7.success_amount)}
          hint={`${last7.success_count} 笔成功`}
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

      <ListPanel>
        <TableToolbar left={<span class="font-medium">近 30 天每日统计</span>} />
        <TableWrap plain>
          <table class="table data-table">
            <thead>
              <tr>
                <th>日期</th>
                <th class="text-right">订单数</th>
                <th class="text-right">成功</th>
                <th class="text-right">失败</th>
                <th class="text-right">成功金额</th>
                <th class="text-right">手续费</th>
                <th class="text-right">成功率</th>
              </tr>
            </thead>
            <tbody>
              {props.series.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无统计数据" />
              ) : (
                props.series.map((point) => (
                  <tr>
                    <td>{point.stat_date}</td>
                    <td class="text-right tabular-nums">
                      {point.metrics.order_count}
                    </td>
                    <td class="text-right tabular-nums text-emerald-600">
                      {point.metrics.success_count}
                    </td>
                    <td class="text-right tabular-nums text-red-600">
                      {point.metrics.failed_count}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(point.metrics.success_amount)}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(point.metrics.success_fee_amount)}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtPercentBp(point.metrics.success_rate)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.series.length} />
      </ListPanel>
    </>
  );
}
