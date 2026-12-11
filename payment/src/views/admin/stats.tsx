import { merchant_daily_stats } from "#database/schema";
import { DirectionTag, fmtAmount } from "../shared/orders";
import {
  EmptyRow,
  SimpleFilterBar,
  FilterSelect,
  ListFooter,
  ListHeader,
  ListPanel,
  TableToolbar,
  TableWrap,
} from "../shared/ui";

export type StatsRow = typeof merchant_daily_stats.$inferSelect & {
  merchant_name?: string | null;
};

export function StatsPage(props: {
  filters: Record<string, string | undefined>;
  statDate: number | null;
  rows: StatsRow[];
  currencies: string[];
  merchants: Array<{ id: number; name: string }>;
}) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户管理" },
          { label: "商户统计" },
        ]}
      />

      <ListPanel>
        <SimpleFilterBar action="/admin/stats" resetHref="/admin/stats">
          <label class="flex items-center gap-2 text-sm">
            <span class="shrink-0">统计日期</span>
            <input class="input h-9" type="date" name="date" value={props.filters.date} />
          </label>
          <FilterSelect
            label="商户"
            name="merchant_id"
            value={props.filters.merchant_id ?? ""}
            options={[
              { value: "", label: "全部商户" },
              ...props.merchants.map((m) => ({ value: String(m.id), label: m.name })),
            ]}
          />
          <FilterSelect
            label="币种"
            name="currency"
            value={props.filters.currency ?? ""}
            options={[
              { value: "", label: "全部币种" },
              ...props.currencies.map((code) => ({ value: code, label: code })),
            ]}
          />
          <FilterSelect label="方向" name="direction" value={props.filters.direction ?? ""} options={[
            {value: "", label: "全部方向"}, {value: "payin", label: "代收"}, {value: "payout", label: "代付"},
          ]} />
        </SimpleFilterBar>
        <TableToolbar
          left={
            <span class="badge" data-variant="secondary">
              统计日期：{props.statDate ?? "暂无"}
            </span>
          }
        />

        <TableWrap plain>
          <table class="table data-table">
          <thead>
            <tr>
              <th>商户</th>
              <th>方向</th>
              <th>币种</th>
              <th class="text-right">订单数</th>
              <th class="text-right">成功</th>
              <th class="text-right">失败</th>
              <th class="text-right">成功金额</th>
              <th class="text-right">成功率</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.length === 0 ? (
              <EmptyRow
                colSpan={8}
                text="当前条件下暂无统计数据"
              />
            ) : (
              props.rows.map((row) => (
                <tr>
                  <td>
                    <a
                      class="font-medium text-primary hover:underline"
                      href={`/admin/merchants/${row.merchant_id}`}
                    >
                      {row.merchant_name ?? "-"}
                    </a>
                  </td>
                  <td>
                    <DirectionTag direction={row.direction} />
                  </td>
                  <td>{row.currency}</td>
                  <td class="text-right tabular-nums">{row.order_count}</td>
                  <td class="text-right tabular-nums text-emerald-600">
                    {row.success_count}
                  </td>
                  <td class="text-right tabular-nums text-red-600">
                    {row.failed_count}
                  </td>
                  <td class="text-right tabular-nums">
                    {fmtAmount(row.success_amount)}
                  </td>
                  <td class="text-right tabular-nums">
                    {(row.success_rate / 100).toFixed(2)}%
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </TableWrap>
        <ListFooter total={props.rows.length} />
      </ListPanel>
    </>
  );
}
