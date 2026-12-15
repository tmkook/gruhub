import { APP_TIMEZONE, formatStatDate, tzDayStart } from "#library/timezone";
import type { BoardFilter, DailyPoint, Metrics } from "../../modules/statistics/analytics";
import { fmtAmount, fmtPercentBp } from "../shared/orders";
import {
  EmptyRow, FilterSelect, ListFooter, ListHeader, ListPanel, SimpleFilterBar,
  StatCard, TableToolbar, TableWrap,
} from "../shared/ui";

const trends = {
  success_amount: ["成功金额", fmtAmount],
  order_count: ["订单数", String],
  success_count: ["成功笔数", String],
  success_rate: ["成功率", fmtPercentBp],
  profit_amount: ["平台利润", fmtAmount],
} as const;

function Trend(props: { series: DailyPoint[]; days: number; metric: keyof typeof trends }) {
  const [label, format] = trends[props.metric];
  const points = new Map(props.series.map((p) => [p.stat_date, p.metrics]));
  const dates = Array.from({ length: props.days }, (_, i) => formatStatDate(tzDayStart(i - props.days)));
  const values = props.series.map((p) => p.metrics[props.metric]);
  const top = props.metric === "success_rate" ? 10000 : Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const range = top - bottom || 1;
  const zero = -bottom / range * 100;
  return (
    <ListPanel>
      <TableToolbar left={<strong>历史趋势 · {label}</strong>}
        right={<span class="text-xs text-muted-foreground">截至昨日 · {props.series.length} / {props.days} 天有汇总</span>} />
      {!values.length ? (
        <p class="p-8 text-center text-sm text-muted-foreground">暂无日汇总数据，每日 00:10 生成前一天的统计。</p>
      ) : (
        <div class="overflow-x-auto p-5">
          <div class="flex gap-3 text-xs tabular-nums" style={`min-width:${props.days * 35}px`}>
            <div class="flex h-44 flex-col justify-between text-right text-muted-foreground">
              <span>{format(top)}</span><span>{format(bottom)}</span>
            </div>
            <div class="relative flex grow gap-1">
              <div class="absolute inset-x-0 top-0 h-44 border-y bg-muted/20">
                <div class="absolute inset-x-0 border-t" style={`bottom:${zero}%`} />
              </div>
              {dates.map((date) => {
                const m = points.get(date);
                const v = m?.[props.metric] ?? 0;
                const short = String(date).slice(4).replace(/(..)(..)/, "$1/$2");
                const info = m ? `${short} · ${label} ${format(v)} · 成功 ${m.success_count}/${m.order_count} 笔 · ${fmtPercentBp(m.success_rate)}`
                  : `${short} 暂无汇总`;
                return (
                  <div class="relative flex-1 text-center hover:bg-muted/50" title={info} aria-label={info}>
                    <div class="relative h-44">
                      {m ? <div class={`absolute inset-x-0 mx-auto max-w-16 rounded-sm ${v < 0 ? "bg-red-500" : "bg-primary"}`}
                        style={`bottom:${zero + Math.min(v, 0) / range * 100}%;height:${Math.abs(v) / range * 100}%;min-height:2px`} /> : null}
                    </div>
                    <div class="mt-2 text-muted-foreground">{short}</div>
                    {props.days === 7 ? <div class="mt-1 font-medium">{m ? format(v) : "—"}</div> : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </ListPanel>
  );
}

export function DashboardPage(props: BoardFilter & {
  title: string;
  metric?: string;
  currencies: string[];
  options: { id: number; name: string }[];
  today: Metrics;
  rows: { name: string; metrics: Metrics }[];
  series: DailyPoint[];
}) {
  const { today, board, title, currency } = props;
  const dimension = board === "gateways" ? "网关" : board === "merchants" ? "商户" : "方向";
  const path = "/admin/dashboard/" + board;
  const metric = props.metric && Object.hasOwn(trends, props.metric)
    ? props.metric as keyof typeof trends : "success_amount";
  return (
    <>
      <ListHeader breadcrumbs={[{ label: "首页", href: "/admin" }, { label: "数据看板" }, { label: title }]} />
      <ListPanel>
        <SimpleFilterBar action={path} resetHref={path}>
          {board !== "system" && <FilterSelect label={dimension} name="id" value={String(props.id ?? "")}
            options={[{ value: "", label: "全部" + dimension }, ...props.options.map((o) => ({ value: String(o.id), label: o.name }))]} />}
          <FilterSelect label="币种" name="currency" value={currency}
            options={props.currencies.map((c) => ({ value: c, label: c }))} />
          <FilterSelect label="历史范围" name="days" value={String(props.days)}
            options={[{ value: "7", label: "近 7 天" }, { value: "30", label: "近 30 天" }]} />
          <FilterSelect label="趋势指标" name="metric" value={metric}
            options={Object.entries(trends).map(([value, [label]]) => ({ value, label }))} />
        </SimpleFilterBar>
      </ListPanel>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="今日订单" value={today.order_count} hint={`成功 ${today.success_count} 笔 · 失败 ${today.failed_count} 笔`} />
        <StatCard label="今日成功率" value={fmtPercentBp(today.success_rate)} hint="成功笔数 / 订单总数" />
        <StatCard label={`今日成功金额 · ${currency}`} value={fmtAmount(today.success_amount)} hint="已支付订单，含待结算" />
        <StatCard label={`今日平台利润 · ${currency}`} value={fmtAmount(today.profit_amount)}
          hint={`手续费 ${fmtAmount(today.success_fee_amount)} · 成本 ${fmtAmount(today.success_cost_amount)}`} />
      </div>
      <ListPanel>
        <TableToolbar left={<strong>今日{dimension}明细</strong>}
          right={<span class="text-xs text-muted-foreground">{APP_TIMEZONE} · {currency}</span>} />
        <TableWrap plain>
          <table class="table data-table">
            <thead><tr><th>{dimension}</th>
              {["订单数", "成功", "失败", "成功率", "成功金额", "手续费", "成本", "平台利润"].map((label) =>
                <th class="text-right">{label}</th>)}
            </tr></thead>
            <tbody>
              {!props.rows.length && <EmptyRow colSpan={9} text="今日暂无交易" />}
              {props.rows.map(({ name, metrics: m }) => (
                <tr><td class="font-medium">{name}</td>
                  {[m.order_count, m.success_count, m.failed_count, fmtPercentBp(m.success_rate), fmtAmount(m.success_amount),
                    fmtAmount(m.success_fee_amount), fmtAmount(m.success_cost_amount), fmtAmount(m.profit_amount)].map((v) =>
                    <td class="text-right tabular-nums">{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.rows.length} />
      </ListPanel>
      <Trend series={props.series} days={props.days} metric={metric} />
    </>
  );
}
