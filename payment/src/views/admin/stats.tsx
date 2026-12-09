import { merchant_daily_stats } from "#database/schema";
import { DirectionTag, fmtAmount } from "../shared/orders";
import {
  EmptyRow,
  ListFooter,
  ListHeader,
  ListPanel,
  TableToolbar,
  TableWrap,
} from "../shared/ui";

export type StatsRow = typeof merchant_daily_stats.$inferSelect & {
  merchant_name?: string | null;
};

export function StatsPage(props: { statDate: number | null; rows: StatsRow[] }) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户" },
          { label: "商户统计" },
        ]}
      />

      <ListPanel>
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
                text="暂无统计数据，请先执行 stats-daily 命令"
              />
            ) : (
              props.rows.map((row) => (
                <tr>
                  <td>
                    {row.merchant_name ?? "-"}
                    <span class="ms-1 text-xs text-muted-foreground">
                      {row.merchant_id}
                    </span>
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
