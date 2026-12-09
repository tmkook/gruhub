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
  ListHeader,
  ListPanel,
  Pager,
  TableToolbar,
  TableWrap,
  hrefTemplate,
} from "../shared/ui";

export function MerchantSettlementsPage(props: {
  result: OrderListResult;
  direction?: string;
  settlementStatus?: string;
}) {
  const tpl = hrefTemplate("/merchant/settlements", {
    direction: props.direction,
    settlement_status: props.settlementStatus,
    limit: String(props.result.limit),
  });

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "结算" },
        ]}
      />
      <ListPanel>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-settlements"
              columns={[
                { key: "amount", label: "金额" },
                { key: "status", label: "状态" },
                { key: "time", label: "结算时间" },
              ]}
            />
          }
        />
        <TableWrap plain>
          <table class="table data-table" data-column-scope="merchant-settlements">
            <thead>
              <tr>
                <th>订单号</th>
                <th>方向</th>
                <th class="text-right">订单金额</th>
                <th data-column="amount" class="text-right">结算金额</th>
                <th data-column="status">支付状态</th>
                <th data-column="status">结算状态</th>
                <th data-column="time">结算时间</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无结算订单" />
              ) : (
                props.result.items.map((order: Order) => (
                  <tr>
                    <td class="font-mono text-xs">
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`/merchant/orders/${order.id}`}
                      >
                        {order.order_no}
                      </a>
                    </td>
                    <td>
                      <DirectionTag direction={order.direction} />
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(order.amount)}
                    </td>
                    <td data-column="amount" class="text-right tabular-nums font-medium">
                      {fmtAmount(order.settlement_amount)}
                    </td>
                    <td data-column="status">
                      <StatusBadge status={order.pay_status} />
                    </td>
                    <td data-column="status">
                      <StatusBadge
                        status={order.settlement_status}
                        kind="settlement"
                      />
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
