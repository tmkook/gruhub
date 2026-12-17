import { payTypeLabel } from "../../adapters/types";
import type { Child } from "hono/jsx";
import type { Order } from "#database/schema";
import { DEFAULT_TIMEZONE } from "#library/preferences";
import type { OrderListResult } from "../../modules/merchant/portal";
import {
  ColumnFilter,
  DateRangeField,
  EmptyRow,
  FilterBar,
  FilterInput,
  FilterSelect,
  ListHeader,
  ListPanel,
  Pager,
  RowActions,
  TableToolbar,
  TableWrap,
  hrefTemplate,
  type BreadcrumbItem,
} from "./ui";

const PAY_STATUSES = [
  "pending",
  "processing",
  "expired",
  "paid",
  "failed",
  "returned",
  "reversed",
  "closed",
];

const PAY_STATUS_LABEL: Record<string, string> = {
  pending: "待支付",
  processing: "处理中",
  expired: "已超时",
  paid: "已支付",
  failed: "失败",
  returned: "已退单",
  reversed: "已冲正",
  closed: "已关闭",
};

const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  processing: "结算中",
  pending: "无需入账",
  success: "已结算",
  failed: "结算失败",
};

const NOTIFY_LABEL: Record<string, string> = { none: "无需通知", pending: "待通知", success: "已通知", failed: "通知失败", hold: "待人工回调" };

export function notificationLabel(order: Order) {
  if (!["paid", "closed"].includes(order.pay_status)) return "无需通知";
  return NOTIFY_LABEL[order.notify_status] ?? order.notify_status;
}

const LOG_RESULT_LABEL: Record<string, string> = {
  success: "成功",
  duplicate: "重复",
  failed: "失败",
};

const PAY_STATUS_TONE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700",
  pending: "bg-amber-50 text-amber-700",
  processing: "bg-amber-50 text-amber-700",
  expired: "bg-orange-50 text-orange-700",
  failed: "bg-red-50 text-red-700",
  returned: "bg-red-50 text-red-700",
  reversed: "bg-red-50 text-red-700",
  closed: "bg-muted text-muted-foreground",
};

const SETTLEMENT_STATUS_TONE: Record<string, string> = {
  success: "bg-emerald-50 text-emerald-700",
  pending: "bg-amber-50 text-amber-700",
  failed: "bg-red-50 text-red-700",
};

const LOG_RESULT_TONE: Record<string, string> = {
  success: "bg-emerald-50 text-emerald-700",
  duplicate: "bg-amber-50 text-amber-700",
  failed: "bg-red-50 text-red-700",
};

const DIRECTION_LABEL: Record<string, string> = {
  payin: "代收",
  payout: "代付",
};

export function fmtAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateTimeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    dateTimeFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** 客户端化时间：输出 <time> 元素，服务端按默认时区渲染 fallback，客户端按用户时区覆盖 */
export function fmtTime(value: Date | string | null): Child {
  if (!value) return "-";
  const d = new Date(value);
  return (
    <time datetime={d.toISOString()}>
      {fmtTimeInZone(value, DEFAULT_TIMEZONE)}
    </time>
  );
}

/** 按指定时区格式化时间（服务端渲染，默认系统时区） */
export function fmtTimeInZone(
  value: Date | string | null,
  timeZone = DEFAULT_TIMEZONE,
): string {
  if (!value) return "-";
  const parts = dateTimeFormatter(timeZone).formatToParts(new Date(value));
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hour = pick("hour") === "24" ? "00" : pick("hour");
  return `${pick("year")}-${pick("month")}-${pick("day")} ${hour}:${pick("minute")}:${pick("second")}`;
}

export function fmtBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "-";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 100 || index === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

export function fmtPercentBp(bp: number): string {
  return `${(bp / 100).toFixed(2)}%`;
}

export function fmtDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分钟`;
}

/** 环比涨跌幅（%）；上期为 0 时返回 null */
export function deltaPercent(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function DirectionTag(props: { direction: string }) {
  return (
    <span class="badge" data-variant="outline">
      {DIRECTION_LABEL[props.direction] ?? props.direction}
    </span>
  );
}

/** 统一状态徽标：支付 / 结算 / 日志结果 */
export function StatusBadge(props: {
  status: string;
  kind?: "pay" | "settlement" | "log";
}) {
  const kind = props.kind ?? "pay";
  const labels =
    kind === "settlement"
      ? SETTLEMENT_STATUS_LABEL
      : kind === "log"
        ? LOG_RESULT_LABEL
        : PAY_STATUS_LABEL;
  const tones =
    kind === "settlement"
      ? SETTLEMENT_STATUS_TONE
      : kind === "log"
        ? LOG_RESULT_TONE
        : PAY_STATUS_TONE;

  return (
    <span
      class={`badge inline-flex items-center gap-1.5 ${tones[props.status] ?? "bg-muted text-muted-foreground"}`}
    >
      <span
        class={`size-1.5 rounded-full ${
          (tones[props.status] ?? "").includes("emerald")
            ? "bg-emerald-500"
            : (tones[props.status] ?? "").includes("amber")
              ? "bg-amber-500"
              : (tones[props.status] ?? "").includes("red")
                ? "bg-red-500"
                : "bg-neutral-400"
        }`}
      />
      {labels[props.status] ?? props.status}
    </span>
  );
}

export interface OrderFilters {
  id?: string;
  order_no?: string;
  amount?: string;
  channel_id?: string;
  merchant_no?: string;
  app_id?: string;
  product_code?: string;
  currency?: string;
  settlement_status?: string;
  notify_status?: string;
  merchant_id?: string;
  gateway_id?: string;
  gateway_no?: string;

  paid_from?: string;
  paid_to?: string;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  trash?: string;
  pay_status?: string;
  direction?: string;
}

export function OrdersView(props: {
  result: OrderListResult;
  basePath: string;
  breadcrumbs: BreadcrumbItem[];
  filters: OrderFilters;
  currencies: string[];
  merchants?: Array<{ id: number; name: string }>;
  channels?: Array<{ id: number; name: string }>;
  gateways?: Array<{ id: number; name: string }>;
  showMerchant?: boolean;
  detailBase?: string;
  rowActions?: (order: Order) => import("./ui").RowActionItem[];
}) {
  const { result, basePath, filters } = props;
  const extraActive = Object.entries(filters).some(
    ([key, value]) =>
      value &&
      !["id", "created_from", "created_to", "trash", "order_no", "direction"].includes(key),
  );
  const resetHref = filters.direction
    ? `${basePath}?direction=${encodeURIComponent(filters.direction)}`
    : basePath;
  const columnOptions = [
    { key: "order_no", label: "平台单号 / 商户单号" },
    { key: "merchant_product", label: props.showMerchant ? "商户 / 主通道" : "主通道 / 编码" },
    ...(props.showMerchant ? [{ key: "route", label: "子通道 / 网关" }] : []),
    { key: "direction", label: "订单方向 / 支付方式" },
    { key: "amount", label: "订单金额 / 结算金额" },
    ...(props.showMerchant ? [{ key: "margin", label: "成本 / 利润" }] : []),
    { key: "status", label: "支付状态 / 结算状态" },
    { key: "notify", label: "通知状态 / 通知次数" },
    { key: "paid_settled_at", label: "支付时间 / 结算时间" },
    { key: "created_updated_at", label: "创建时间 / 更新时间" },
  ];

  const tpl = hrefTemplate(basePath, {
    ...filters,
    limit: String(result.limit),
  });

  return (
    <>
      <ListHeader breadcrumbs={props.breadcrumbs} />

      <ListPanel>
        <FilterBar
        primary={<FilterInput label="平台单号" name="order_no" value={filters.order_no} />}
        action={basePath}
        resetHref={resetHref}
        createdFrom={filters.created_from}
        createdTo={filters.created_to}
        trash={filters.trash}
        limit={result.limit}
        extraActive={extraActive}
        extra={
          <>
            <DateRangeField label="支付时间" name="paid" inputId="filter-paid-range" from={filters.paid_from} to={filters.paid_to} />
            <DateRangeField label="更新时间" name="updated" inputId="filter-updated-range" from={filters.updated_from} to={filters.updated_to} />
            <FilterInput label="订单金额" name="amount" value={filters.amount} />
            {props.showMerchant && (
              <FilterSelect
                label="子通道"
                name="channel_id"
                value={filters.channel_id ?? ""}
                options={[
                  { value: "", label: "全部子通道" },
                  ...(props.channels ?? []).map((ch) => ({
                    value: String(ch.id),
                    label: ch.name,
                  })),
                ]}
              />
            )}
            <FilterInput label="商户单号" name="merchant_no" value={filters.merchant_no} />
            <FilterInput label="应用 ID" name="app_id" value={filters.app_id} />
            <FilterInput label="主通道编码" name="product_code" value={filters.product_code} />
            <FilterSelect
              label="币种"
              name="currency"
              value={filters.currency ?? ""}
              options={[
                { value: "", label: "全部币种" },
                ...props.currencies.map((code) => ({ value: code, label: code })),
              ]}
            />
            <FilterSelect label="结算状态" name="settlement_status" value={filters.settlement_status ?? ""} options={[{value: "", label: "全部"}, ...Object.entries(SETTLEMENT_STATUS_LABEL).map(([value, label]) => ({value, label}))]} />
            <FilterSelect label="通知状态" name="notify_status" value={filters.notify_status ?? ""} options={[{value: "", label: "全部"}, ...Object.entries(NOTIFY_LABEL).map(([value, label]) => ({value, label}))]} />
            {props.showMerchant && (
              <FilterSelect
                label="商户"
                name="merchant_id"
                value={filters.merchant_id ?? ""}
                options={[
                  { value: "", label: "全部商户" },
                  ...(props.merchants ?? []).map((m) => ({
                    value: String(m.id),
                    label: m.name,
                  })),
                ]}
              />
            )}
            {props.showMerchant && (
              <FilterSelect
                label="网关"
                name="gateway_id"
                value={filters.gateway_id ?? ""}
                options={[
                  { value: "", label: "全部网关" },
                  ...(props.gateways ?? []).map((g) => ({
                    value: String(g.id),
                    label: g.name,
                  })),
                ]}
              />
            )}
            {props.showMerchant && <FilterInput label="上游单号 / 请求号" name="gateway_no" value={filters.gateway_no} />}
            <FilterSelect
              label="支付状态"
              name="pay_status"
              value={filters.pay_status ?? ""}
              options={[
                { value: "", label: "全部状态" },
                ...PAY_STATUSES.map((status) => ({
                  value: status,
                  label: PAY_STATUS_LABEL[status] ?? status,
                })),
              ]}
              class="w-40"
            />
            <FilterSelect
              label="方向"
              name="direction"
              value={filters.direction ?? ""}
              options={[
                { value: "", label: "全部方向" },
                { value: "payin", label: "代收" },
                { value: "payout", label: "代付" },
              ]}
              class="w-36"
            />
          </>
        }
      />

        <TableToolbar
          left={<ColumnFilter id="orders" columns={columnOptions} />}
        />

        <TableWrap plain>
        <table class="table data-table" data-column-scope="orders">
          <thead>
            <tr>
              {columnOptions.map(col => <th data-column={col.key}>{col.label}</th>)}
              <th class="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {result.items.length === 0 ? (
              <EmptyRow colSpan={columnOptions.length + 1} text="暂无订单" />
            ) : (
              result.items.map((order) => (
                <tr>
                  <td data-column="order_no">
                    <div class="font-mono text-xs">{props.detailBase
                      ? <a class="text-primary hover:underline" href={`${props.detailBase}/${order.id}`}>{order.order_no}</a>
                      : order.order_no}</div>
                    <div class="text-xs text-muted-foreground">{order.merchant_no}</div>

                  </td>
                  <td data-column="merchant_product">
                    {props.showMerchant ? (
                      <>
                        <div>{order.merchant_name || "—"}</div>
                        <small>{order.product_name ?? "—"}</small>
                      </>
                    ) : (
                      <>
                        <div>{order.product_name ?? "—"}</div>
                        <small>{order.product_code ?? "—"}</small>
                      </>
                    )}
                  </td>
                  {props.showMerchant && <td data-column="route">
                    <div>{order.channel_name ?? "—"}</div>
                    <small>{order.gateway_name ?? "—"}</small>
                  </td>}
                  <td data-column="direction">
                    <DirectionTag direction={order.direction} /><div>{payTypeLabel(order.pay_type)}</div>
                  </td>
                  <td data-column="amount" class="tabular-nums">
                    <div>{fmtAmount(order.amount)} {order.currency}</div>
                    <small>{fmtAmount(order.settlement_amount)} {order.currency}</small>
                  </td>
                  {props.showMerchant && <td data-column="margin" class="tabular-nums">
                    <div>{fmtAmount(order.cost_amount)}</div><small>{fmtAmount(order.profit_amount)}</small>
                  </td>}
                  <td data-column="status">
                    <StatusBadge status={order.pay_status} />
                    <div class="mt-1"><StatusBadge status={order.settlement_status} kind="settlement" /></div>
                    {props.showMerchant && order.fail_reason ? (
                      <div
                        class="mt-1 max-w-48 truncate text-xs text-red-600"
                        title={order.fail_reason}
                      >
                        {order.fail_reason}
                      </div>
                    ) : null}
                  </td>
                  <td data-column="notify">
                    <div>{notificationLabel(order)}</div>
                    <small class="tabular-nums">{order.notify_count} 次</small>
                  </td>
                  <td data-column="paid_settled_at" class="text-xs">
                    <div>{fmtTime(order.paid_at)}</div><div>{fmtTime(order.settlement_at)}</div>
                  </td>
                  <td data-column="created_updated_at" class="text-xs">
                    <div>{fmtTime(order.created_at)}</div><div>{fmtTime(order.updated_at)}</div>
                  </td>
                  <td class="text-right">
                    {props.rowActions ? (
                      <RowActions
                        id={`order-${order.id}`}
                        items={props.rowActions(order)}
                      />
                    ) : (
                      <RowActions
                        id={`order-${order.id}`}
                        items={[
                          {
                            label: "查看",
                            href: props.detailBase
                              ? `${props.detailBase}/${order.id}`
                              : undefined,
                            disabled: !props.detailBase,
                          },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableWrap>

      <Pager
        total={result.total}
        page={result.page}
        limit={result.limit}
        hrefTemplate={tpl}
      />
      </ListPanel>
    </>
  );
}
