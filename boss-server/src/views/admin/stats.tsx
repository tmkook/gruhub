import type { dailyStats } from "../../modules/statistics/analytics";
import { DirectionTag, fmtAmount, fmtPercentBp } from "../shared/orders";
import {
  EmptyRow, SimpleFilterBar, FilterSelect, ListHeader, ListPanel,
  Pager, TableToolbar, TableWrap, hrefTemplate,
} from "../shared/ui";

function dateText(date: number) {
  return String(date).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
}

export function StatsPage(props: {
  filters: Record<string, string | undefined>;
  gateway: boolean;
  cutoff: number;
  canViewBoard: boolean;
  title: string;
  result: Awaited<ReturnType<typeof dailyStats>>;
  currencies: string[];
  options: { id: number; name: string }[];
}) {
  const { gateway, title, filters, result } = props;
  const path = gateway ? "/admin/stats/gateways" : "/admin/stats";
  const label = gateway ? "网关" : "商户";
  const key = gateway ? "gateway_id" : "merchant_id";
  const cutoff = dateText(props.cutoff);
  const board = new URLSearchParams();
  if (filters[key]) board.set("id", filters[key]);
  if (filters.currency) board.set("currency", filters.currency);
  const amounts = ["成功金额", "成功手续费", "成功成本", "结算金额"];
  return (
    <>
      <ListHeader breadcrumbs={[{ label: "首页", href: "/admin" }, { label: "历史统计" }, { label: title }]} />
      <ListPanel>
        <TableToolbar
          left={<span class="text-sm text-muted-foreground">
            历史统计截至昨日（{cutoff}），每日 00:10 汇总前一天的订单。
          </span>}
          right={props.canViewBoard && <a class="text-sm text-primary hover:underline"
            href={`/admin/dashboard/${gateway ? "gateways" : "merchants"}?${board}`}>查看今日{label}看板</a>}
          hideRefresh
        />
        <SimpleFilterBar action={path} resetHref={path}>
          {["from", "to"].map((name) => (
            <div class="flex items-center gap-2 text-sm">
              <label class="shrink-0" for={`stat-${name}`}>{name === "from" ? "开始日期" : "结束日期"}</label>
              <input class="input h-9 w-40 cursor-pointer" type="text" id={`stat-${name}`} name={name}
                value={filters[name]} placeholder="选择日期" autocomplete="off" data-stat-date data-max={cutoff} />
            </div>
          ))}
          <FilterSelect label={label} name={key} value={filters[key] ?? ""}
            options={[{ value: "", label: "全部" + label }, ...props.options.map((o) => ({ value: String(o.id), label: o.name }))]} />
          <FilterSelect label="币种" name="currency" value={filters.currency ?? ""}
            options={[{ value: "", label: "全部币种" }, ...props.currencies.map((c) => ({ value: c, label: c }))]} />
          {!gateway && <FilterSelect label="方向" name="direction" value={filters.direction ?? ""} options={[
            { value: "", label: "全部方向" }, { value: "payin", label: "代收" }, { value: "payout", label: "代付" },
          ]} />}
        </SimpleFilterBar>
        <TableToolbar left={<span class="text-sm">筛选结果共 {result.total} 条汇总，涉及 {result.orders} 笔订单</span>} />
        <TableWrap plain>
          <table class="table data-table">
            <thead><tr>
              <th>统计日期</th><th>{label}</th>{!gateway && <th>方向</th>}<th>币种</th>
              {["订单数", "成功", "失败", "成功率", ...amounts].map((text) => <th class="text-right" title={text === "结算金额" ? "成功订单应结算金额，含待入账订单" : undefined}>{text}</th>)}
            </tr></thead>
            <tbody>
              {!result.rows.length && <EmptyRow colSpan={gateway ? 11 : 12} text="当前条件下暂无历史统计" />}
              {result.rows.map(({ stat, name, settlement }) => (
                <tr>
                  <td>{dateText(stat.stat_date)}</td>
                  <td class="font-medium">{name ?? "已删除"}</td>
                  {"direction" in stat && <td><DirectionTag direction={stat.direction} /></td>}
                  <td>{stat.currency}</td>
                  {[stat.order_count, stat.success_count, stat.failed_count, fmtPercentBp(stat.success_rate),
                    fmtAmount(stat.success_amount), fmtAmount(stat.success_fee_amount), fmtAmount(stat.success_cost_amount),
                    settlement == null ? "—" : fmtAmount(settlement)].map((value) =>
                    <td class="text-right tabular-nums">{value}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <Pager total={result.total} page={result.page} limit={result.limit}
          hrefTemplate={hrefTemplate(path, { ...filters, limit: String(result.limit) })} />
      </ListPanel>
    </>
  );
}
