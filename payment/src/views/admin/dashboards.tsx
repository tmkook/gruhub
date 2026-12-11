import type {
  DashboardSummary,
  DimensionMetrics,
  Metrics,
} from "../../services/analytics.service";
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

function SummaryCards(props: { summary: DashboardSummary; unit: string }) {
  const { today, yesterday, last7, last30 } = props.summary;
  return (
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <TrendCard
        label={`今日${props.unit}订单`}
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
      <StatCard
        label="近 7 天成功金额"
        value={fmtAmount(last7.success_amount)}
        hint={`${last7.success_count} 笔成功`}
      />
      <StatCard
        label="近 30 天成功金额"
        value={fmtAmount(last30.success_amount)}
        hint={`${last30.success_count} 笔成功`}
      />
    </div>
  );
}

function MetricsCells(props: { metrics: Metrics }) {
  return (
    <>
      <td class="text-right tabular-nums">{props.metrics.order_count}</td>
      <td class="text-right tabular-nums text-emerald-600">
        {props.metrics.success_count}
      </td>
      <td class="text-right tabular-nums">{fmtAmount(props.metrics.success_amount)}</td>
      <td class="text-right tabular-nums">{fmtPercentBp(props.metrics.success_rate)}</td>
    </>
  );
}

function DimensionTable(props: { rows: DimensionMetrics[]; firstColumn: string }) {
  return (
    <>
      <TableWrap plain>
      <table class="table data-table">
        <thead>
          <tr>
            <th rowSpan={2}>{props.firstColumn}</th>
            <th colSpan={4} class="text-center">今日</th>
            <th colSpan={4} class="text-center">昨日</th>
            <th colSpan={4} class="text-center">近 7 天</th>
            <th colSpan={4} class="text-center">近 30 天</th>
          </tr>
          <tr>
            {["订单", "成功", "金额", "成功率"].map((label) => (
              <th class="text-right">{label}</th>
            ))}
            {["订单", "成功", "金额", "成功率"].map((label) => (
              <th class="text-right">{label}</th>
            ))}
            {["订单", "成功", "金额", "成功率"].map((label) => (
              <th class="text-right">{label}</th>
            ))}
            {["订单", "成功", "金额", "成功率"].map((label) => (
              <th class="text-right">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.length === 0 ? (
            <EmptyRow colSpan={17} text="暂无交易数据" />
          ) : (
            props.rows.map((row) => (
              <tr>
                <td class="font-medium">
                  {row.name}
                  <span class="ms-1 text-xs text-muted-foreground">{row.id}</span>
                </td>
                <MetricsCells metrics={row.today} />
                <MetricsCells metrics={row.yesterday} />
                <MetricsCells metrics={row.last7} />
                <MetricsCells metrics={row.last30} />
              </tr>
            ))
          )}
        </tbody>
      </table>
      </TableWrap>
      <ListFooter total={props.rows.length} />
    </>
  );
}

export function GatewaysDashboardPage(props: {
  summary: DashboardSummary;
  rows: DimensionMetrics[];
}) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "数据看板" },
          { label: "网关看板" },
        ]}
      />
      <SummaryCards summary={props.summary} unit="网关" />
      <ListPanel>
        <TableToolbar
          left={<span class="font-medium">网关交易统计</span>}
          right={
            <span class="badge" data-variant="secondary">
              UTC 口径
            </span>
          }
        />
        <DimensionTable rows={props.rows} firstColumn="网关" />
      </ListPanel>
    </>
  );
}

export function MerchantsDashboardPage(props: {
  summary: DashboardSummary;
  rows: DimensionMetrics[];
}) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "数据看板" },
          { label: "商户看板" },
        ]}
      />
      <SummaryCards summary={props.summary} unit="商户" />
      <ListPanel>
        <TableToolbar
          left={<span class="font-medium">商户交易统计</span>}
          right={
            <span class="badge" data-variant="secondary">
              UTC 口径
            </span>
          }
        />
        <DimensionTable rows={props.rows} firstColumn="商户" />
      </ListPanel>
    </>
  );
}

export function SystemDashboardPage(props: {
  summary: DashboardSummary;
  byDirection: Array<{
    direction: string;
    order_count: number;
    success_count: number;
    success_amount: number;
    profit_amount: number;
  }>;
}) {
  const { today, yesterday, last7, last30 } = props.summary;
  const DIRECTION_LABEL: Record<string, string> = {
    payin: "代收",
    payout: "代付",
  };

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "数据看板" },
          { label: "系统统计" },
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
          label="今日成功率"
          value={fmtPercentBp(today.success_rate)}
          delta={deltaPercent(today.success_rate, yesterday.success_rate)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日成功金额"
          value={fmtAmount(today.success_amount)}
          delta={deltaPercent(today.success_amount, yesterday.success_amount)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日平台利润"
          value={fmtAmount(today.profit_amount)}
          delta={deltaPercent(today.profit_amount, yesterday.profit_amount)}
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
          label="近 7 天订单"
          value={String(last7.order_count)}
          hint={`利润 ${fmtAmount(last7.profit_amount)}`}
        />
        <StatCard
          label="近 30 天订单"
          value={String(last30.order_count)}
          hint={`利润 ${fmtAmount(last30.profit_amount)}`}
        />
        <StatCard
          label="近 30 天成功率"
          value={fmtPercentBp(last30.success_rate)}
          hint={`成功 ${last30.success_count} 笔`}
        />
      </div>

      <ListPanel>
        <TableToolbar left={<span class="font-medium">近 30 天方向分布</span>} />
        <TableWrap plain>
          <table class="table data-table">
            <thead>
              <tr>
                <th>方向</th>
                <th class="text-right">订单数</th>
                <th class="text-right">成功笔数</th>
                <th class="text-right">成功金额</th>
                <th class="text-right">平台利润</th>
              </tr>
            </thead>
            <tbody>
              {props.byDirection.length === 0 ? (
                <EmptyRow colSpan={5} text="暂无交易数据" />
              ) : (
                props.byDirection.map((row) => (
                  <tr>
                    <td>{DIRECTION_LABEL[row.direction] ?? row.direction}</td>
                    <td class="text-right tabular-nums">{row.order_count}</td>
                    <td class="text-right tabular-nums text-emerald-600">
                      {row.success_count}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(row.success_amount)}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(row.profit_amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.byDirection.length} />
      </ListPanel>
    </>
  );
}
