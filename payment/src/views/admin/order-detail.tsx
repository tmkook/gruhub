import type { Child } from "hono/jsx";
import type { Order, order_request_logs } from "#database/schema";
import {
  DirectionTag,
  fmtAmount,
  fmtTime,
  notificationLabel,
  fmtPercentBp,
  StatusBadge,
} from "../shared/orders";
import {
  EmptyRow,
  ErrorAlert,
  PageToolbar,
  TableWrap,
} from "../shared/ui";

export type LogRow = typeof order_request_logs.$inferSelect;

const LOG_TYPE_LABEL: Record<string, string> = {
  callback: "上游回调",
  notify: "商户通知",
};

function Field(props: { label: string; children: Child }) {
  return (
    <div>
      <dt class="text-xs text-muted-foreground">{props.label}</dt>
      <dd class="mt-0.5 font-medium break-all">{props.children}</dd>
    </div>
  );
}

export function OrderDetailPage(props: {
  order: Order;
  logs: LogRow[];
  error?: string;
  canOperate?: boolean;
  merchantView?: boolean;
}) {
  const { order } = props;
  const canOperate = props.canOperate ?? true;
  const canReverse = canOperate && order.pay_status === "paid";
  const canClose = canOperate && ["pending", "processing", "expired", "returned"].includes(order.pay_status);
  const canRetry = canOperate && order.pay_status === "returned";

  const merchantName = (order as Order & { merchant_name?: string | null }).merchant_name;

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <div class="card">
        <header>
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="text-xs text-muted-foreground">平台单号</p>
              <h2 class="font-mono text-lg">{order.order_no}</h2>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <DirectionTag direction={order.direction} />
              <StatusBadge status={order.pay_status} />
              <span class="flex items-center gap-1 text-xs text-muted-foreground">
                结算
                <StatusBadge
                  status={order.settlement_status}
                  kind="settlement"
                />
              </span>
            </div>
          </div>
        </header>

        <section>
          <dl class="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Field label="商户">
              {props.merchantView ? (
                merchantName || "-"
              ) : (
                <a
                  class="text-primary hover:underline"
                  href={`/admin/merchants/${order.merchant_id}`}
                >
                  {merchantName || "-"}
                </a>
              )}
            </Field>
            <Field label="应用">{order.app_id ?? "-"}</Field>
            <Field label="商户单号">{order.merchant_no}</Field>
            <Field label="上游单号">{order.gateway_no ?? "-"}</Field>
            <Field label="订单金额">
              {`${fmtAmount(order.amount)} ${order.currency}`}
            </Field>
            <Field label="支付方式">{order.pay_type}</Field>
            <Field label="商户费率">{`${fmtPercentBp(order.fee_rate)} + ${fmtAmount(order.fee_fixed)} ${order.currency}`}</Field>
            <Field label="手续费">{fmtAmount(order.fee_amount)}</Field>
            <Field label="上游成本">{fmtAmount(order.cost_amount)}</Field>
            <Field label="平台利润">{order.pay_status === "paid" ? fmtAmount(order.profit_amount) : "—"}</Field>
            <Field label="结算金额">{fmtAmount(order.settlement_amount)}</Field>
            <Field label="通知状态">
              {`${notificationLabel(order)}（${order.notify_count} 次）`}
            </Field>
            <Field label="创建时间">{fmtTime(order.created_at)}</Field>
            <Field label="过期时间">{fmtTime(order.expires_at)}</Field>
            <Field label="支付时间">{fmtTime(order.paid_at)}</Field>
            <Field label="失败时间">{fmtTime(order.failed_at)}</Field>
            <Field label="结算时间">{fmtTime(order.settlement_at)}</Field>
            <Field label="支付链接">{order.pay_url ?? "-"}</Field>
          </dl>
          {order.payload || order.extra ? (
            <div class="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <div class="text-xs text-muted-foreground">下单参数</div>
                <pre class="mt-1 overflow-x-auto rounded-md bg-muted/40 p-3 text-xs">
                  {JSON.stringify(order.payload ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <div class="text-xs text-muted-foreground">扩展信息</div>
                <pre class="mt-1 overflow-x-auto rounded-md bg-muted/40 p-3 text-xs">
                  {JSON.stringify(order.extra ?? {}, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}
        </section>

        {canReverse || canClose ? (
          <footer class="flex flex-wrap items-center gap-3">
            {canReverse ? (
              <form method="post" action={`/admin/orders/${order.id}/reverse`}>
                <button
                  type="submit"
                  class="btn"
                  data-variant="outline"
                  data-size="sm"
                >
                  冲正
                </button>
              </form>
            ) : null}
            {canRetry ? (
              <form method="post" action={`/admin/orders/${order.id}/retry`}>
                <button
                  type="submit"
                  class="btn"
                  data-variant="outline"
                  data-size="sm"
                >
                  重试（重新路由）
                </button>
              </form>
            ) : null}
            {canClose ? (
              <form method="post" action={`/admin/orders/${order.id}/close`}>
                <button
                  type="submit"
                  class="btn"
                  data-variant="destructive"
                  data-size="sm"
                >
                  关闭订单
                </button>
              </form>
            ) : null}
          </footer>
        ) : null}
      </div>

      <PageToolbar left={<span class="font-medium">回调 / 通知日志</span>} />

      <TableWrap>
        <table class="table data-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>类型</th>
              <th>结果</th>
              <th class="text-right">HTTP</th>
              <th class="text-right">耗时(ms)</th>
              <th>请求地址</th>
              <th>请求 / 响应</th>
              <th>错误</th>
            </tr>
          </thead>
          <tbody>
            {props.logs.length === 0 ? (
              <EmptyRow colSpan={8} text="暂无日志" />
            ) : (
              props.logs.map((log) => (
                <tr>
                  <td class="text-xs text-muted-foreground">
                    {fmtTime(log.created_at)}
                  </td>
                  <td>
                    <span class="badge" data-variant="outline">
                      {LOG_TYPE_LABEL[log.log_type] ?? log.log_type}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={log.result} kind="log" />
                  </td>
                  <td class="text-right">{log.response_code ?? "-"}</td>
                  <td class="text-right tabular-nums">
                    {log.duration_ms ?? "-"}
                  </td>
                  <td class="max-w-48 truncate text-xs text-muted-foreground" title={log.request_url}>
                    {log.request_url}
                  </td>
                  <td class="max-w-64 text-xs text-muted-foreground">
                    <details>
                      <summary class="cursor-pointer text-primary">查看</summary>
                      <pre class="mt-1 overflow-x-auto whitespace-pre-wrap break-all">
                        {`REQ: ${log.request_body}\nRES: ${log.response_body ?? "-"}`}
                      </pre>
                    </details>
                  </td>
                  <td class="text-xs text-red-600">{log.error ?? "-"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableWrap>
    </>
  );
}
