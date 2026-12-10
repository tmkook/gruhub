import type { Order } from "#database/schema";
import type { OrderListResult } from "../../services/portal.service";
import {
  DirectionTag,
  StatusBadge,
  fmtAmount,
  fmtTime,
} from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  ListHeader,
  ListPanel,
  Pager,
  TableToolbar,
  TableWrap,
  hrefTemplate,
} from "../shared/ui";

export function SettlementsPage(props: {
  result: OrderListResult;
  merchants: Array<{ id: number; name: string }>;
  filters: {
    merchant_id?: string;
    settlement_status?: string;
    direction?: string;
    currency?: string;
    created_from?: string;
    created_to?: string;
  };
  error?: string;
  canRetry?: boolean;
}) {
  const tpl = hrefTemplate("/admin/settlements", {
    merchant_id: props.filters.merchant_id,
    settlement_status: props.filters.settlement_status,
    direction: props.filters.direction,
    currency: props.filters.currency,
    created_from: props.filters.created_from,
    created_to: props.filters.created_to,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "订单" },
          { label: "结算管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/settlements"
          resetHref="/admin/settlements"
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          limit={props.result.limit}
          extraActive={Boolean(
            props.filters.merchant_id ||
              props.filters.settlement_status ||
              props.filters.direction ||
              props.filters.currency,
          )}
          extra={
            <>
              <FilterSelect
                label="商户"
                name="merchant_id"
                value={props.filters.merchant_id ?? ""}
                options={[
                  { value: "", label: "全部商户" },
                  ...props.merchants.map((merchant) => ({
                    value: String(merchant.id),
                    label: merchant.name,
                  })),
                ]}
              />
              <FilterSelect
                label="结算状态"
                name="settlement_status"
                value={props.filters.settlement_status ?? ""}
                options={[
                  { value: "", label: "全部状态" },
                  { value: "success", label: "已结算" },
                  { value: "failed", label: "结算失败" },
                ]}
              />
              <FilterSelect
                label="方向"
                name="direction"
                value={props.filters.direction ?? ""}
                options={[
                  { value: "", label: "全部方向" },
                  { value: "payin", label: "代收" },
                  { value: "payout", label: "代付" },
                ]}
              />
              <FilterSelect
                label="币种"
                name="currency"
                value={props.filters.currency ?? ""}
                options={[
                  { value: "", label: "全部币种" },
                  { value: "USD", label: "USD" },
                  { value: "CNY", label: "CNY" },
                  { value: "EUR", label: "EUR" },
                ]}
              />
            </>
          }
        />

        <TableToolbar
          left={
            <ColumnFilter
              id="settlements"
              columns={[
                { key: "merchant", label: "商户" },
                { key: "amount", label: "金额" },
                { key: "settlement", label: "结算" },
                { key: "time", label: "结算时间" },
              ]}
            />
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="settlements">
            <thead>
              <tr>
                <th>订单号</th>
                <th data-column="merchant">商户</th>
                <th>方向</th>
                <th data-column="amount" class="text-right">订单金额</th>
                <th class="text-right">结算金额</th>
                <th>支付状态</th>
                <th data-column="settlement">结算状态</th>
                <th data-column="time">结算时间</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={8} text="暂无结算订单" />
              ) : (
                props.result.items.map((order: Order) => (
                  <tr>
                    <td class="font-mono text-xs">
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`/admin/orders/${order.id}`}
                      >
                        {order.order_no}
                      </a>
                    </td>
                    <td data-column="merchant">
                      {order.merchant_id}
                    </td>
                    <td>
                      <DirectionTag direction={order.direction} />
                    </td>
                    <td data-column="amount" class="text-right tabular-nums">
                      {fmtAmount(order.amount)}
                    </td>
                    <td class="text-right tabular-nums font-medium">
                      {fmtAmount(order.settlement_amount)}
                    </td>
                    <td>
                      <StatusBadge status={order.pay_status} />
                    </td>
                    <td data-column="settlement">
                      <StatusBadge
                        status={order.settlement_status}
                        kind="settlement"
                      />
                      {props.canRetry && order.pay_status === "paid" && order.settlement_status === "failed" &&
                        <form method="post" action={`/admin/settlements/${order.id}/retry`}>
                          <button type="submit" class="btn" data-size="sm">重试结算</button>
                        </form>}

                    </td>
                    <td data-column="time" class="text-xs text-muted-foreground">
                      {fmtTime(order.settlement_at)}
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
