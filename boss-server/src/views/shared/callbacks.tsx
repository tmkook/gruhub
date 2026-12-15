import { DirectionTag, StatusBadge, fmtTime } from "./orders";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterInput,
  FilterSelect,
  FormDialog,
  OpenDialogButton,
  SelectField,
  TextField,
  ListHeader,
  ListPanel,
  NoticeAlert,
  Pager,
  RowActions,
  TableToolbar,
  TableWrap,
  hrefTemplate,
} from "./ui";

export interface CallbackLogRow {
  id: number;
  order_id: number;
  order_no: string;
  merchant_no: string | null;
  log_type: string;
  request_url: string;
  response_code: number | null;
  duration_ms: number | null;
  result: string;
  error: string | null;
  created_at: Date;
  updated_at?: Date;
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
  merchantView?: boolean;
  filters: {
    log_type?: string;
    result?: string;
    order_no?: string;
    merchant_no?: string;
    created_from?: string;
    created_to?: string;
  };
  error?: string;
  notice?: string;
  canRetry?: boolean;
}) {
  const canCreate = !props.merchantView && props.canRetry;
  const prefix = props.merchantView ? "/merchant" : "/admin";
  const path = `${prefix}/callbacks`;
  const tpl = hrefTemplate(path, {
    ...props.filters,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: prefix },
          { label: "订单" },
          { label: "回调管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action={path}
          resetHref={path}
          hideTrash
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          limit={props.result.limit}
          extraActive={Boolean(props.filters.merchant_no ||
            props.filters.log_type || props.filters.result || props.filters.order_no,
          )}
          extra={
            <>
              <FilterInput label="商户单号" name="merchant_no" value={props.filters.merchant_no} />
              <div class="flex items-center gap-2">
                <label class="shrink-0 text-sm text-foreground" for="filter-order-no">
                  平台单号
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
          right={canCreate && <OpenDialogButton dialogId="manual-notify">新建</OpenDialogButton>}
          left={
            <ColumnFilter
              id="callbacks"
              columns={[
                { key: "order", label: "平台单号 / 商户单号" },
                { key: "type", label: "类型 / 方向" },
                { key: "result", label: "结果" },
                { key: "http", label: "HTTP / 耗时" },
                { key: "error", label: "错误" },
                { key: "time", label: "创建时间 / 更新时间" },
              ]}
            />
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="callbacks">
            <thead>
              <tr>
                <th data-column="order">平台单号 / 商户单号</th>
                <th data-column="type">类型 / 方向</th>
                <th data-column="result">结果</th>
                <th data-column="http" class="text-right">HTTP / 耗时</th>
                <th data-column="error">错误</th>
                <th data-column="time">创建时间 / 更新时间</th>
                {props.canRetry && <th class="text-right">操作</th>}
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={6 + Number(Boolean(props.canRetry))} text="暂无回调/通知日志" />
              ) : (
                props.result.items.map((log) => (
                  <tr>
                    <td data-column="order" class="font-mono text-xs">
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`${prefix}/orders/${log.order_id}`}
                      >
                        {log.order_no}
                      </a>
                      <div class="text-muted-foreground">{log.merchant_no ?? "—"}</div>
                    </td>
                    <td data-column="type">
                      <span class="badge" data-variant="outline">
                        {LOG_TYPE_LABEL[log.log_type] ?? log.log_type}
                      </span>
                      <div class="mt-1">
                        {log.direction ? (
                          <DirectionTag direction={log.direction} />
                        ) : (
                          <span class="text-xs text-muted-foreground">—</span>
                        )}
                      </div>
                    </td>
                    <td data-column="result">
                      <StatusBadge status={log.result} kind="log" />
                    </td>
                    <td data-column="http" class="text-right tabular-nums">
                      <div>{log.response_code ?? "—"}</div>
                      <small>{log.duration_ms != null ? `${log.duration_ms} ms` : "—"}</small>
                    </td>
                    <td data-column="error" class="max-w-56 truncate text-xs text-red-600" title={log.error ?? ""}>
                      {log.error ?? "—"}
                    </td>
                    <td data-column="time" class="text-xs text-muted-foreground">
                      <div>{fmtTime(log.created_at)}</div>
                      <small>{fmtTime(log.updated_at ?? log.created_at)}</small>
                    </td>
                    {props.canRetry && <td class="text-right">
                      {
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
                    </td>}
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
      {canCreate && (
        <FormDialog id="manual-notify" label="人工回调" action="/admin/callbacks/manual"
          description="向订单通知地址发送签名通知。所选状态须与订单一致，已通知成功的订单会再次发送。"
          submitLabel="发送回调">
          <TextField class="col-span-full" label="平台订单号" name="order_no" id="manual-order-no"
            value={props.filters.order_no} autocomplete="off" maxlength={64} required />
          <SelectField class="col-span-full" label="回调状态" name="status" id="manual-status" required
            options={[
              { value: "", label: "请选择回调状态" },
              { value: "paid", label: "支付成功（paid）" },
              { value: "closed", label: "已关闭（closed）" },
            ]} />
        </FormDialog>
      )}
    </>
  );
}
