import { gatewayPayTypes, payTypeLabel } from "../../adapters/types";
import type { GatewayListResult } from "../../modules/merchant/portal";
import { DirectionTag, fmtPercentBp, fmtAmount, fmtTime } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  FilterInput,
  FormDialog,
  ListHeader,
  ListPanel,
  NoticeAlert,
  OpenDialogButton,
  Pager,
  RateField,
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  TableToolbar,
  TableWrap,
  TextField,
  TextareaField,
  hrefTemplate,
} from "../shared/ui";

export interface GatewayFilters {
  q?: string;
  id?: string;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  trash?: string;
  enabled?: string;
  direction?: string;
}

export function GatewaysPage(props: {
  result: GatewayListResult;
  filters: GatewayFilters;
  currencies: string[];
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
  const currencyOptions = (current?: string) => {
    const list =
      current && !props.currencies.includes(current) ? [current, ...props.currencies] : props.currencies;
    return list.map((code) => ({ value: code, label: code }));
  };
  const tpl = hrefTemplate("/admin/gateways", {
    q: props.filters.q,
    id: props.filters.id,
    created_from: props.filters.created_from,
    created_to: props.filters.created_to,
    updated_from: props.filters.updated_from,
    updated_to: props.filters.updated_to,
    trash: props.filters.trash,
    enabled: props.filters.enabled,
    direction: props.filters.direction,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[{ label: "首页", href: "/admin" }, { label: "通道管理" }, { label: "网关管理" }]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="网关名称 / 币种 / 接口" name="q" value={props.filters.q} />}
          action="/admin/gateways"
          resetHref="/admin/gateways"
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          trash={props.filters.trash}
          limit={props.result.limit}
          extraActive={Boolean(props.filters.enabled || props.filters.direction)}
          extra={
            <>
              <FilterSelect
                label="状态"
                name="enabled"
                value={props.filters.enabled ?? ""}
                options={[
                  { value: "", label: "全部状态" },
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
                class="w-36"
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
                class="w-36"
              />
            </>
          }
        />

        <TableToolbar
          left={
            <>
              {props.canWrite ? (
                <BulkActions
                  id="gateways"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/gateways/bulk-delete",
                      confirm: "确定删除选中的网关？删除后将不再参与路由。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="gateways"
                columns={[
                  { key: "name", label: "名称" },
                  { key: "direction", label: "方向" },
                  { key: "currency", label: "币种" },
                  { key: "adapter", label: "适配器" },
                  { key: "fee", label: "成本费率 / 固定费用" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? <OpenDialogButton dialogId="create-gateway">新建</OpenDialogButton> : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="gateways">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="name">名称</th>
                <th data-column="direction">方向</th>
                <th data-column="currency">币种</th>
                <th data-column="adapter">适配器 / 支付方式</th>
                <th data-column="fee" class="text-right">
                  成本费率 / 固定费用
                </th>
                <th data-column="status">状态</th>
                <th>创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={9} text="暂无网关" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={row.id} />
                    </td>
                    <td data-column="name" class="font-medium">
                      <div class="flex items-center gap-2">
                        <span class="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground" aria-hidden="true">
                          {Array.from(row.name)[0]}
                          {row.icon_url && (
                            <img
                              src={row.icon_url}
                              alt=""
                              loading="lazy"
                              referrerpolicy="no-referrer"
                              class="absolute inset-0 size-full bg-background object-contain"
                              onerror="this.remove()"
                            />
                          )}
                        </span>
                        <div>
                          {row.name}
                          <div class="text-xs text-muted-foreground">{row.remark}</div>
                        </div>
                      </div>
                    </td>
                    <td data-column="direction">
                      <DirectionTag direction={row.direction} />
                    </td>
                    <td data-column="currency">{row.currency}</td>
                    <td data-column="adapter" class="font-mono text-xs">
                      {row.adapter_uri}
                      <div>{payTypeLabel(row.pay_type)}（{row.pay_type}）</div>
                    </td>
                    <td data-column="fee" class="text-right tabular-nums">
                      <div>{fmtPercentBp(row.fee_rate)}</div>
                      <small>
                        {fmtAmount(row.fee_fixed)} {row.currency}
                      </small>
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          row.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={row.enabled ? undefined : "secondary"}
                      >
                        <span
                          class={`size-1.5 rounded-full ${row.enabled ? "bg-emerald-500" : "bg-neutral-400"}`}
                        />
                        {row.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      <div>{fmtTime(row.created_at)}</div>
                      <small>{fmtTime(row.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`gateway-${row.id}`}
                          items={[
                            {
                              label: "编辑",
                              dialog: `edit-gateway-${row.id}`,
                            },
                            ...(row.canQueryBalance ? [{
                              label: "查询余额",
                              action: `/admin/gateways/${row.id}/balance`,
                            }] : []),
                            {
                              label: row.enabled ? "停用" : "启用",
                              action: `/admin/gateways/${row.id}/toggle`,
                              fields: { enabled: row.enabled ? "false" : "true" },
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/gateways/${row.id}/delete`,
                              confirm: "确定删除该网关？删除后将不再参与路由。",
                              tone: "danger",
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`gateway-${row.id}`}
                          items={[
                            { label: "编辑", disabled: true },
                            { label: "删除", disabled: true, tone: "danger" },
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
          total={props.result.total}
          page={props.result.page}
          limit={props.result.limit}
          hrefTemplate={tpl}
        />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-gateway"
            label="新建网关"
            description="核销服务支持人民币代收。默认使用抖音，建单超时 60 秒。"
            action="/admin/gateways"
            submitLabel="创建"
          >
            <GatewayFormFields
              currencies={currencyOptions()}
              defaultCurrency={props.currencies.includes("CNY") ? "CNY" : props.currencies[0] ?? "CNY"}
            />
          </FormDialog>

          {props.result.items.map((row) => (
            <FormDialog
              id={`edit-gateway-${row.id}`}
              label="编辑网关"
              action={`/admin/gateways/${row.id}/update`}
              submitLabel="保存"
            >
              <GatewayFormFields
                currencies={currencyOptions(row.currency)}
                defaultCurrency={row.currency}
                row={row}
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}

function GatewayFormFields(props: {
  currencies: Array<{ value: string; label: string }>;
  defaultCurrency: string;
  row?: GatewayListResult["items"][number];
}) {
  const { row } = props;
  return (
    <>
      <TextField label="网关名称" name="name" value={row?.name ?? ""} required />
      <SelectField
        label="币种"
        name="currency"
        value={row?.currency ?? props.defaultCurrency}
        options={props.currencies}
        required
      />
      <SelectField
        label="方向"
        name="direction"
        value={row?.direction ?? "payin"}
        options={[
          { value: "payin", label: "代收（payin）" },
          { value: "payout", label: "代付（payout）" },
        ]}
      />
      <SelectField
        label="支付方式"
        name="pay_type"
        value={row?.pay_type ?? "wechat"}
        options={gatewayPayTypes.map((value) => ({
          value,
          label: `${payTypeLabel(value)}（${value}）`,
        }))}
      />
      <RateField
        id={`gateway-${row?.id ?? "new"}-fee-rate`}
        label="成本费率"
        value={row?.fee_rate ?? ""}
      />
      <TextField label="固定成本（分）" name="fee_fixed" type="number" value={row?.fee_fixed ?? 0} />
      <TextField
        label="适配器（adapter_uri）"
        name="adapter_uri"
        value={row?.adapter_uri ?? ""}
        placeholder="填写适配器标识"
        maxlength={256}
        required
      />
      <SelectField
        label="状态"
        name="enabled"
        value={row ? (row.enabled ? "true" : "false") : "true"}
        options={[
          { value: "true", label: "启用" },
          { value: "false", label: "停用" },
        ]}
      />
      <TextField label="图标 URL" name="icon_url" value={row?.icon_url ?? ""} maxlength={128} />
      <TextField label="备注" name="remark" value={row?.remark ?? ""} maxlength={255} />
      <TextareaField
        label="回调 IP 白名单（IP 或 CIDR，逗号或换行分隔，留空不限制）"
        name="allowed_ips"
        value={row?.allowed_ips?.join(", ") ?? ""}
        rows={2}
        class="md:col-span-2"
      />
      <TextareaField
        label="适配器配置（adapter_config，JSON）"
        name="adapter_config"
        value={JSON.stringify(row?.adapter_config ?? {}, null, 2)}
        rows={5}
        class="md:col-span-2"
      />
    </>
  );
}
