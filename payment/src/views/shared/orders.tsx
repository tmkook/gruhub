import type { Child } from "hono/jsx";
import type { Order } from "#database/schema";
import { DEFAULT_TIMEZONE } from "#library/preferences";
import type { OrderListResult } from "../../services/portal.service";
import {
  ColumnFilter,
  EmptyRow,
  FilterBar,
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
  "paid",
  "failed",
  "returned",
  "refunded",
  "reversed",
  "expired",
];

const PAY_STATUS_LABEL: Record<string, string> = {
  pending: "待支付",
  processing: "处理中",
  paid: "已支付",
  failed: "失败",
  returned: "已退单",
  refunded: "已退款",
  reversed: "已冲正",
  expired: "已过期",
};

const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  pending: "待结算",
  success: "已结算",
  failed: "结算失败",
};

const LOG_RESULT_LABEL: Record<string, string> = {
  success: "成功",
  duplicate: "重复",
  failed: "失败",
};

const PAY_STATUS_TONE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700",
  pending: "bg-amber-50 text-amber-700",
  processing: "bg-amber-50 text-amber-700",
  failed: "bg-red-50 text-red-700",
  returned: "bg-red-50 text-red-700",
  refunded: "bg-red-50 text-red-700",
  reversed: "bg-red-50 text-red-700",
  expired: "bg-muted text-muted-foreground",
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
  payin: "收款",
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

/** 按指定时区格式化时间（服务端渲染，默认 Asia/Shanghai） */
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
  showMerchant?: boolean;
  detailBase?: string;
  rowActions?: (order: Order) => import("./ui").RowActionItem[];
}) {
  const { result, basePath, filters } = props;
  const extraActive = Boolean(filters.pay_status);
  const resetHref = filters.direction
    ? `${basePath}?direction=${encodeURIComponent(filters.direction)}`
    : basePath;
  const columns = props.showMerchant ? 10 : 9;
  const columnOptions = [
    { key: "id", label: "ID" },
    { key: "order_no", label: "订单号" },
    ...(props.showMerchant ? [{ key: "merchant", label: "商户" }] : []),
    { key: "merchant_no", label: "商户单号" },
    { key: "direction", label: "方向" },
    { key: "amount", label: "金额" },
    { key: "status", label: "状态" },
    { key: "settlement", label: "结算" },
    { key: "created_at", label: "创建时间" },
  ];

  const tpl = hrefTemplate(basePath, {
    id: filters.id,
    created_from: filters.created_from,
    created_to: filters.created_to,
    updated_from: filters.updated_from,
    updated_to: filters.updated_to,
    trash: filters.trash,
    pay_status: filters.pay_status,
    direction: filters.direction,
    limit: String(result.limit),
  });

  return (
    <>
      <ListHeader breadcrumbs={props.breadcrumbs} />

      <ListPanel>
        <FilterBar
        action={basePath}
        resetHref={resetHref}
        id={filters.id}
        createdFrom={filters.created_from}
        createdTo={filters.created_to}
        trash={filters.trash}
        limit={result.limit}
        extraActive={extraActive}
        extra={
          <>
            <FilterSelect
              label="状态"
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
                { value: "payin", label: "收款" },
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
              <th data-column="id">ID</th>
              <th data-column="order_no">订单号</th>
              {props.showMerchant ? <th data-column="merchant">商户</th> : null}
              <th data-column="merchant_no">商户单号</th>
              <th data-column="direction">方向</th>
              <th data-column="amount" class="text-right">金额</th>
              <th data-column="status">状态</th>
              <th data-column="settlement">结算</th>
              <th data-column="created_at">创建时间</th>
              <th class="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {result.items.length === 0 ? (
              <EmptyRow colSpan={columns} text="暂无订单" />
            ) : (
              result.items.map((order: Order) => (
                <tr>
                  <td data-column="id" class="text-muted-foreground">{order.id}</td>
                  <td data-column="order_no" class="font-mono text-xs">
                    {props.detailBase ? (
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`${props.detailBase}/${order.id}`}
                      >
                        {order.order_no}
                      </a>
                    ) : (
                      order.order_no
                    )}
                  </td>
                  {props.showMerchant ? <td data-column="merchant">{order.merchant_id}</td> : null}
                  <td data-column="merchant_no" class="text-xs text-muted-foreground">
                    {order.merchant_no}
                  </td>
                  <td data-column="direction">
                    <DirectionTag direction={order.direction} />
                  </td>
                  <td data-column="amount" class="text-right tabular-nums">
                    {fmtAmount(order.amount)}{" "}
                    <span class="text-xs text-muted-foreground">
                      {order.currency}
                    </span>
                  </td>
                  <td data-column="status">
                    <StatusBadge status={order.pay_status} />
                  </td>
                  <td data-column="settlement">
                    <StatusBadge
                      status={order.settlement_status}
                      kind="settlement"
                    />
                  </td>
                  <td data-column="created_at" class="text-xs text-muted-foreground">
                    {fmtTime(order.created_at)}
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
