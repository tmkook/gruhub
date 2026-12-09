import { StatusBadge, fmtTime } from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ListFooter,
  ListHeader,
  ListPanel,
  TableToolbar,
  TableWrap,
} from "../shared/ui";

export function MerchantCallbacksPage(props: {
  items: Array<{
    id: number;
    order_id: number;
    order_no: string;
    log_type: string;
    result: string;
    response_code: number | null;
    error: string | null;
    created_at: Date;
  }>;
}) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "回调通知" },
        ]}
      />
      <ListPanel>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-callbacks"
              columns={[
                { key: "type", label: "类型" },
                { key: "result", label: "结果" },
                { key: "time", label: "时间" },
              ]}
            />
          }
        />
        <TableWrap plain>
          <table class="table data-table" data-column-scope="merchant-callbacks">
            <thead>
              <tr>
                <th data-column="time">时间</th>
                <th>订单号</th>
                <th data-column="type">类型</th>
                <th data-column="result">结果</th>
                <th class="text-right">HTTP</th>
                <th>错误</th>
              </tr>
            </thead>
            <tbody>
              {props.items.length === 0 ? (
                <EmptyRow colSpan={6} text="暂无通知记录" />
              ) : (
                props.items.map((log) => (
                  <tr>
                    <td data-column="time" class="text-xs text-muted-foreground">
                      {fmtTime(log.created_at)}
                    </td>
                    <td class="font-mono text-xs">
                      <a
                        class="text-primary hover:underline"
                        href={`/merchant/orders/${log.order_id}`}
                      >
                        {log.order_no}
                      </a>
                    </td>
                    <td data-column="type">
                      <span class="badge" data-variant="outline">
                        {log.log_type === "notify" ? "商户通知" : "上游回调"}
                      </span>
                    </td>
                    <td data-column="result">
                      <StatusBadge status={log.result} kind="log" />
                    </td>
                    <td class="text-right tabular-nums">
                      {log.response_code ?? "-"}
                    </td>
                    <td class="max-w-64 truncate text-xs text-red-600">
                      {log.error ?? "-"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.items.length} />
      </ListPanel>
    </>
  );
}
