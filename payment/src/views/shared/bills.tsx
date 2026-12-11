import type { LedgerListResult } from "../../services/wallets.service";
import { fmtAmount, fmtTime } from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterInput,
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
  settlement: "订单结算",
  reversal: "冲正",
  adjustment: "人工调整",
};

export function BillsPage(props: {
  result: LedgerListResult;
  merchants: Array<{ id: number; name: string }>;
  merchantView?: boolean;
  filters: {
    merchant_id?: string;
    order_no?: string;
    merchant_no?: string;
    event_type?: string;
    created_from?: string;
    created_to?: string;
  };
  error?: string;
}) {
  const prefix = props.merchantView ? "/merchant" : "/admin";
  const path = `${prefix}/bills`;
  const tpl = hrefTemplate(path, {
    ...props.filters,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: prefix },
          { label: "商户" },
          { label: "商户账单" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action={path}
          resetHref={path}
          hideTrash
          primary={<FilterInput label="平台单号" name="order_no" value={props.filters.order_no} />}
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          limit={props.result.limit}
          extraActive={Boolean(props.filters.merchant_no || props.filters.merchant_id || props.filters.event_type)}
          extra={
            <>
              <FilterInput label="商户单号" name="merchant_no" value={props.filters.merchant_no} />
              {!props.merchantView && <FilterSelect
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
              />}
              <FilterSelect
                label="事件"
                name="event_type"
                value={props.filters.event_type ?? ""}
                options={[
                  { value: "", label: "全部事件" },
                  { value: "deposit", label: "充值" },
                  { value: "settlement", label: "订单结算" },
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
                ...(props.merchantView ? [] : [{ key: "merchant", label: "商户" }]),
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
                <th>平台单号 / 商户单号</th>
                <th>币种</th>
                {!props.merchantView && <th data-column="merchant">商户</th>}
                <th data-column="event">事件</th>
                <th data-column="amount" class="text-right">变动金额</th>
                <th data-column="balance" class="text-right">变动前</th>
                <th data-column="balance" class="text-right">变动后</th>
                <th>备注</th>
                <th>创建时间 / 更新时间</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={props.merchantView ? 8 : 9} text="暂无账单" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td><div>{row.order_no ?? "—"}</div><small>{row.merchant_no ?? "—"}</small></td>
                    <td>{row.currency}</td>
                    {!props.merchantView && <td data-column="merchant">
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`/admin/merchants/${row.merchant_id}`}
                      >
                        {row.merchant_name ?? "-"}
                      </a>
                    </td>}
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
                    <td class="text-xs text-muted-foreground">
                      <div>{fmtTime(row.created_at)}</div>
                      <small>{fmtTime(row.updated_at)}</small>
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
