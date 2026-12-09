import type { LedgerListResult } from "../../services/wallets.service";
import { fmtAmount, fmtTime } from "../shared/orders";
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

const EVENT_LABEL: Record<string, string> = {
  deposit: "充值",
  settlement: "结算入账",
  reversal: "冲正",
  adjustment: "人工调整",
};

export function BillsPage(props: {
  result: LedgerListResult;
  merchants: Array<{ id: number; name: string }>;
  filters: {
    merchant_id?: string;
    event_type?: string;
    created_from?: string;
    created_to?: string;
  };
  error?: string;
}) {
  const tpl = hrefTemplate("/admin/bills", {
    merchant_id: props.filters.merchant_id,
    event_type: props.filters.event_type,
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
          { label: "商户" },
          { label: "商户账单" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/bills"
          resetHref="/admin/bills"
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          limit={props.result.limit}
          extraActive={Boolean(props.filters.merchant_id || props.filters.event_type)}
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
                label="事件"
                name="event_type"
                value={props.filters.event_type ?? ""}
                options={[
                  { value: "", label: "全部事件" },
                  { value: "deposit", label: "充值" },
                  { value: "settlement", label: "结算入账" },
                  { value: "reversal", label: "冲正" },
                  { value: "adjustment", label: "人工调整" },
                ]}
              />
            </>
          }
        />

        <TableToolbar
          left={
            <ColumnFilter
              id="bills"
              columns={[
                { key: "merchant", label: "商户" },
                { key: "event", label: "事件" },
                { key: "amount", label: "金额" },
                { key: "balance", label: "余额" },
              ]}
            />
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="bills">
            <thead>
              <tr>
                <th>时间</th>
                <th data-column="merchant">商户</th>
                <th data-column="event">事件</th>
                <th data-column="amount" class="text-right">变动金额</th>
                <th data-column="balance" class="text-right">变动前</th>
                <th data-column="balance" class="text-right">变动后</th>
                <th>备注</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无账单" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(row.created_at)}
                    </td>
                    <td data-column="merchant">
                      {row.merchant_name ?? "-"}
                      <span class="ms-1 text-xs text-muted-foreground">
                        {row.merchant_id}
                      </span>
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
