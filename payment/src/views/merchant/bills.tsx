import type { LedgerListResult } from "../../services/wallets.service";
import { fmtAmount, fmtTime } from "../shared/orders";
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

const EVENT_LABEL: Record<string, string> = {
  deposit: "充值",
  settlement: "结算入账",
  reversal: "冲正",
  adjustment: "人工调整",
};

export function MerchantBillsPage(props: { result: LedgerListResult }) {
  const tpl = hrefTemplate("/merchant/bills", {
    event_type: "",
    limit: String(props.result.limit),
  });

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "账单" },
        ]}
      />
      <ListPanel>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-bills"
              columns={[
                { key: "event", label: "事件" },
                { key: "amount", label: "变动金额" },
                { key: "balance", label: "余额" },
              ]}
            />
          }
        />
        <TableWrap plain>
          <table class="table data-table" data-column-scope="merchant-bills">
            <thead>
              <tr>
                <th>时间</th>
                <th data-column="event">事件</th>
                <th data-column="amount" class="text-right">变动金额</th>
                <th data-column="balance" class="text-right">变动前</th>
                <th data-column="balance" class="text-right">变动后</th>
                <th>备注</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={6} text="暂无账单" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(row.created_at)}
                    </td>
                    <td data-column="event">
                      <span class="badge" data-variant="outline">
                        {EVENT_LABEL[row.event_type] ?? row.event_type}
                      </span>
                    </td>
                    <td
                      data-column="amount"
                      class={`text-right tabular-nums ${row.event_amount >= 0 ? "text-emerald-600" : "text-red-600"}`}
                    >
                      {fmtAmount(row.event_amount)}
                    </td>
                    <td data-column="balance" class="text-right tabular-nums">
                      {fmtAmount(row.balance_before)}
                    </td>
                    <td data-column="balance" class="text-right tabular-nums">
                      {fmtAmount(row.balance_after)}
                    </td>
                    <td class="text-xs text-muted-foreground">{row.remark || "-"}</td>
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
