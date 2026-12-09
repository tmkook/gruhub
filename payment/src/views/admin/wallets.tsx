import type { WalletRow } from "../../services/wallets.service";
import { fmtAmount, fmtTime } from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  FormDialog,
  ListFooter,
  ListHeader,
  ListPanel,
  RowActions,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

export function WalletsPage(props: {
  wallets: WalletRow[];
  merchants: Array<{ id: number; name: string }>;
  filters: {
    merchant_id?: string;
    enabled?: string;
    currency?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
  };
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? (
        <div class="alert text-emerald-700" role="status">
          <section>{props.notice}</section>
        </div>
      ) : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户" },
          { label: "商户钱包" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/wallets"
          resetHref="/admin/wallets"
          trash={props.filters.trash}
          extraActive={Boolean(
            props.filters.merchant_id || props.filters.enabled || props.filters.currency,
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
                label="币种"
                name="currency"
                value={props.filters.currency ?? ""}
                options={[
                  { value: "", label: "全部币种" },
                  { value: "USD", label: "USD" },
                  { value: "CNY", label: "CNY" },
                  { value: "EUR", label: "EUR" },
                  { value: "HKD", label: "HKD" },
                ]}
              />
              <FilterSelect
                label="状态"
                name="enabled"
                value={props.filters.enabled ?? ""}
                options={[
                  { value: "", label: "全部状态" },
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
              />
            </>
          }
        />

        <TableToolbar
          left={
            <ColumnFilter
              id="wallets"
              columns={[
                { key: "merchant", label: "商户" },
                { key: "balance", label: "余额" },
                { key: "status", label: "状态" },
              ]}
            />
          }
          right={
            <span class="text-sm text-muted-foreground">
              共 {props.wallets.length} 个钱包
            </span>
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="wallets">
            <thead>
              <tr>
                <th data-column="merchant">商户</th>
                <th>币种</th>
                <th data-column="balance" class="text-right">可用余额</th>
                <th class="text-right">版本</th>
                <th data-column="status">状态</th>
                <th>更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.wallets.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无钱包" />
              ) : (
                props.wallets.map((wallet) => (
                  <tr>
                    <td data-column="merchant">
                      {wallet.merchant_name ?? "-"}
                      <span class="ms-1 text-xs text-muted-foreground">
                        {wallet.merchant_id}
                      </span>
                    </td>
                    <td class="font-medium">{wallet.currency}</td>
                    <td data-column="balance" class="text-right tabular-nums">
                      {fmtAmount(wallet.balance)}
                    </td>
                    <td class="text-right tabular-nums">{wallet.version}</td>
                    <td data-column="status">
                      <span
                        class={
                          wallet.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={wallet.enabled ? undefined : "secondary"}
                      >
                        {wallet.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(wallet.updated_at)}
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`wallet-${wallet.id}`}
                          items={[
                            { label: "充值", dialog: `recharge-${wallet.id}` },
                            { label: "调账", dialog: `adjust-${wallet.id}` },
                            {
                              label: "流水",
                              href: `/admin/bills?merchant_id=${wallet.merchant_id}`,
                            },
                            {
                              label: wallet.enabled ? "停用" : "启用",
                              action: `/admin/wallets/${wallet.id}/toggle`,
                              fields: { enabled: wallet.enabled ? "false" : "true" },
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`wallet-${wallet.id}`}
                          items={[{ label: "充值", disabled: true }]}
                        />
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.wallets.length} />
      </ListPanel>

      {props.canWrite
        ? props.wallets.map((wallet) => (
            <>
              <FormDialog
                id={`recharge-${wallet.id}`}
                label="钱包充值"
                action={`/admin/wallets/${wallet.id}/recharge`}
                submitLabel="确认充值"
              >
                <TextField
                  label="充值金额（分）"
                  name="amount"
                  type="number"
                  value="0"
                  required
                />
                <TextField label="备注" name="remark" value="后台充值" />
              </FormDialog>
              <FormDialog
                id={`adjust-${wallet.id}`}
                label="钱包调账"
                description="正数增加余额，负数扣减余额。"
                action={`/admin/wallets/${wallet.id}/adjust`}
                submitLabel="确认调账"
              >
                <TextField label="调账金额（分）" name="amount" type="number" required />
                <TextField label="备注" name="remark" value="人工调整" required />
              </FormDialog>
            </>
          ))
        : null}
    </>
  );
}
