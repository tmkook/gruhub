import type { GatewayListResult } from "../../services/portal.service";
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
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  TableToolbar,
  TableWrap,
  TextareaField,
  TextField,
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
  interfaces: Array<{ uri: string; name: string }>;
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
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
  const interfaceOptions = props.interfaces.map((item) => ({
    value: item.uri,
    label: `${item.name}（${item.uri}）`,
  }));

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "产品" },
          { label: "网关管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="网关名称 / 币种 / 接口" name="q" value={props.filters.q} />}
          action="/admin/gateways"
          resetHref="/admin/gateways"
          id={props.filters.id}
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
                  { key: "id", label: "ID" },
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
            props.canWrite ? (
              <OpenDialogButton dialogId="create-gateway">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="gateways">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="id">ID</th>
                <th data-column="name">名称</th>
                <th data-column="direction">方向</th>
                <th data-column="currency">币种</th>
                <th data-column="adapter">适配器 / 支付方式</th>
                <th data-column="fee" class="text-right">成本费率 / 固定费用</th>
                <th data-column="status">状态</th>
                <th>更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={10} text="暂无网关" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={row.id} />
                    </td>
                    <td data-column="id" class="text-muted-foreground">
                      {row.id}
                    </td>
                    <td data-column="name" class="font-medium">
                      {row.name}<div class="text-xs text-muted-foreground">{row.remark}</div>
                    </td>
                    <td data-column="direction">
                      <DirectionTag direction={row.direction} />
                    </td>
                    <td data-column="currency">{row.currency}</td>
                    <td data-column="adapter" class="font-mono text-xs">
                      {row.adapter_uri}<div>{row.pay_type}</div>
                    </td>
                    <td data-column="fee" class="text-right tabular-nums">
                      <div>{fmtPercentBp(row.fee_rate)}</div><small>{fmtAmount(row.fee_fixed)} {row.currency}</small>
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
                    <td class="text-xs">{fmtTime(row.updated_at)}</td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`gateway-${row.id}`}
                          items={[
                            {
                              label: "适配器配置",
                              dialog: `adapter-gateway-${row.id}`,
                            },
                            {
                              label: row.enabled ? "停用" : "启用",
                              action: `/admin/gateways/${row.id}/toggle`,
                              fields: { enabled: row.enabled ? "false" : "true" },
                            },
                            {
                              label: "编辑",
                              dialog: `edit-gateway-${row.id}`,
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
            description="网关用于支付路由，创建后可继续配置金额范围与关联通道。"
            action="/admin/gateways"
            submitLabel="创建"
          >
            <TextField label="网关名称" name="name" required />
            <TextField label="币种" name="currency" value="USD" maxlength={3} required />
            <SelectField
              label="方向"
              name="direction"
              value="payin"
              options={[
                { value: "payin", label: "代收（payin）" },
                { value: "payout", label: "代付（payout）" },
              ]}
            />
            <TextField label="支付方式" name="pay_type" value="other" required />
            <TextField label="成本费率（bp）" name="fee_rate" type="number" required />
            <TextField label="固定成本（分）" name="fee_fixed" type="number" value="0" />
            <SelectField
              label="适配器"
              name="adapter_uri"
              value={interfaceOptions[0]?.value ?? "mock"}
              options={interfaceOptions}
            />
            <TextField label="图标 URL" name="icon_url" maxlength={128} />
            <TextField label="备注" name="remark" maxlength={255} />
            <TextareaField
              label="adapter_config（JSON）"
              name="adapter_config"
              value="{}"
              rows={3}
              class="md:col-span-2"
            />
          </FormDialog>

          {props.result.items.map((row) => (
            <>
              <FormDialog
                id={`edit-gateway-${row.id}`}
                label="编辑网关"
                action={`/admin/gateways/${row.id}/update`}
                submitLabel="保存"
              >
                <TextField label="网关名称" name="name" value={row.name} required />
                <TextField
                  label="币种"
                  name="currency"
                  value={row.currency}
                  maxlength={3}
                  required
                />
                <SelectField
                  label="方向"
                  name="direction"
                  value={row.direction}
                  options={[
                    { value: "payin", label: "代收（payin）" },
                    { value: "payout", label: "代付（payout）" },
                  ]}
                />
                <TextField
                  label="支付方式"
                  name="pay_type"
                  value={row.pay_type}
                  required
                />
                <TextField
                  label="成本费率（bp）"
                  name="fee_rate"
                  type="number"
                  value={row.fee_rate}
                  required
                />
                <TextField
                  label="固定成本（分）"
                  name="fee_fixed"
                  type="number"
                  value={row.fee_fixed}
                />
                <SelectField
                  label="状态"
                  name="enabled"
                  value={row.enabled ? "true" : "false"}
                  options={[
                    { value: "true", label: "启用" },
                    { value: "false", label: "停用" },
                  ]}
                />
                <TextField
                  label="图标 URL"
                  name="icon_url"
                  value={row.icon_url ?? ""}
                  maxlength={128}
                />
                <TextField
                  label="备注"
                  name="remark"
                  value={row.remark ?? ""}
                  maxlength={255}
                  class="md:col-span-2"
                />
              </FormDialog>

              <FormDialog
                id={`adapter-gateway-${row.id}`}
                label="适配器配置"
                description="修改 adapter_uri 与 JSON 配置，保存后立即生效。"
                action={`/admin/gateways/${row.id}/adapter`}
                submitLabel="保存配置"
              >
                <SelectField
                  label="适配器"
                  name="adapter_uri"
                  value={row.adapter_uri}
                  options={interfaceOptions}
                />
                <TextareaField
                  label="adapter_config（JSON）"
                  name="adapter_config"
                  value={JSON.stringify(row.adapter_config ?? {}, null, 2)}
                  rows={5}
                  class="md:col-span-2"
                />
              </FormDialog>
            </>
          ))}
        </>
      ) : null}
    </>
  );
}
