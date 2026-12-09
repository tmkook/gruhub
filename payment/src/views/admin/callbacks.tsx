import { DirectionTag, StatusBadge, fmtTime } from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  ListHeader,
  ListPanel,
  NoticeAlert,
  Pager,
  RowActions,
  TableToolbar,
  TableWrap,
  hrefTemplate,
} from "../shared/ui";

export interface CallbackLogRow {
  id: number;
  order_id: number;
  order_no: string;
  log_type: string;
  request_url: string;
  response_code: number | null;
  duration_ms: number | null;
  result: string;
  error: string | null;
  created_at: Date;
  merchant_id: number | null;
  direction: string | null;
}

export interface CallbackListResult {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: CallbackLogRow[];
}

const LOG_TYPE_LABEL: Record<string, string> = {
  callback: "上游回调",
  notify: "商户通知",
};

export function CallbacksPage(props: {
  result: CallbackListResult;
  filters: {
    log_type?: string;
    result?: string;
    order_no?: string;
    created_from?: string;
    created_to?: string;
  };
  error?: string;
  notice?: string;
  canRetry?: boolean;
}) {
  const tpl = hrefTemplate("/admin/callbacks", {
    log_type: props.filters.log_type,
    result: props.filters.result,
    order_no: props.filters.order_no,
    created_from: props.filters.created_from,
    created_to: props.filters.created_to,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "订单" },
          { label: "回调管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/callbacks"
          resetHref="/admin/callbacks"
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          limit={props.result.limit}
          extraActive={Boolean(
            props.filters.log_type || props.filters.result || props.filters.order_no,
          )}
          extra={
            <>
              <div class="flex items-center gap-2">
                <label class="shrink-0 text-sm text-foreground" for="filter-order-no">
                  订单号
                </label>
                <input
                  class="input h-9 w-64"
                  id="filter-order-no"
                  name="order_no"
                  value={props.filters.order_no ?? ""}
                  placeholder="系统订单号"
                />
              </div>
              <FilterSelect
                label="类型"
                name="log_type"
                value={props.filters.log_type ?? ""}
                options={[
                  { value: "", label: "全部类型" },
                  { value: "callback", label: "上游回调" },
                  { value: "notify", label: "商户通知" },
                ]}
              />
              <FilterSelect
                label="结果"
                name="result"
                value={props.filters.result ?? ""}
                options={[
                  { value: "", label: "全部结果" },
                  { value: "success", label: "成功" },
                  { value: "failed", label: "失败" },
                  { value: "duplicate", label: "重复" },
                ]}
              />
            </>
          }
        />

        <TableToolbar
          left={
            <ColumnFilter
              id="callbacks"
              columns={[
                { key: "order", label: "订单" },
                { key: "type", label: "类型" },
                { key: "result", label: "结果" },
                { key: "time", label: "时间" },
              ]}
            />
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="callbacks">
            <thead>
              <tr>
                <th>时间</th>
                <th data-column="order">订单</th>
                <th>商户</th>
                <th>方向</th>
                <th data-column="type">类型</th>
                <th data-column="result">结果</th>
                <th class="text-right">HTTP</th>
                <th class="text-right">耗时(ms)</th>
                <th>错误</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={10} text="暂无回调/通知日志" />
              ) : (
                props.result.items.map((log) => (
                  <tr>
                    <td data-column="time" class="text-xs text-muted-foreground">
                      {fmtTime(log.created_at)}
                    </td>
                    <td data-column="order" class="font-mono text-xs">
                      <a
                        class="text-primary hover:underline"
                        href={`/admin/orders/${log.order_id}`}
                      >
                        {log.order_no}
                      </a>
                    </td>
                    <td>{log.merchant_id ?? "-"}</td>
                    <td>
                      {log.direction ? (
                        <DirectionTag direction={log.direction} />
                      ) : (
                        "-"
                      )}
                    </td>
                    <td data-column="type">
                      <span class="badge" data-variant="outline">
                        {LOG_TYPE_LABEL[log.log_type] ?? log.log_type}
                      </span>
                    </td>
                    <td data-column="result">
                      <StatusBadge status={log.result} kind="log" />
                    </td>
                    <td class="text-right tabular-nums">
                      {log.response_code ?? "-"}
                    </td>
                    <td class="text-right tabular-nums">
                      {log.duration_ms ?? "-"}
                    </td>
                    <td class="max-w-56 truncate text-xs text-red-600" title={log.error ?? ""}>
                      {log.error ?? "-"}
                    </td>
                    <td class="text-right">
                      {props.canRetry &&
                      log.log_type === "notify" &&
                      log.result !== "success" ? (
                        <RowActions
                          id={`callback-${log.id}`}
                          items={[
                            {
                              label: "重试通知",
                              action: `/admin/callbacks/${log.id}/retry`,
                              confirm: "确定重试该商户通知？",
                            },
                          ]}
                        />
                      ) : (
                        <span class="text-xs text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>

        <Pager
          total={props.result.total}
          page={props.result.page}
          limit={props.result.limit}
          hrefTemplate={tpl}
        />
      </ListPanel>
    </>
  );
}
