import type { ChannelRow } from "../../services/catalog.service";
import { DirectionTag, fmtTime } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  FilterInput,
  FormDialog,
  ListFooter,
  ListHeader,
  ListPanel,
  NoticeAlert,
  OpenDialogButton,
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

export function ChannelsPage(props: {
  channels: ChannelRow[];
  gateways: Array<{ id: number; name: string; direction: string; currency: string }>;
  filters: {
    q?: string;
    direction?: string;
    id?: string;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
    enabled?: string;
  };
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
  const directions = ["payin", "payout"] as const;

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "产品" },
          { label: "子通道管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="子通道名称" name="q" value={props.filters.q} />}
          action="/admin/channels"
          resetHref="/admin/channels"
          id={props.filters.id}
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          trash={props.filters.trash}
          extraActive={Boolean(props.filters.enabled || props.filters.direction)}
          extra={<>
            <FilterSelect label="关联方向" name="direction" value={props.filters.direction ?? ""} options={[
              {value: "", label: "全部方向"}, {value: "payin", label: "代收"}, {value: "payout", label: "代付"},
            ]} />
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
          </>}
        />

        <TableToolbar
          left={
            <>
              {props.canWrite ? (
                <BulkActions
                  id="channels"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/channels/bulk-delete",
                      confirm: "确定删除选中通道？",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="channels"
                columns={[
                  { key: "id", label: "ID" },
                  { key: "gateways", label: "已绑定网关" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-channel">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="channels">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="id">ID</th>
                <th>名称</th>
                <th>备注</th>
                <th data-column="gateways">已绑定网关</th>
                <th data-column="status">状态</th>
                <th>创建时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.channels.length === 0 ? (
                <EmptyRow colSpan={8} text="暂无通道" />
              ) : (
                props.channels.map((channel) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={channel.id} />
                    </td>
                    <td data-column="id" class="text-muted-foreground">
                      {channel.id}
                    </td>
                    <td class="font-medium">{channel.name}</td>
                    <td class="text-xs text-muted-foreground">
                      {channel.remark || "-"}
                    </td>
                    <td data-column="gateways">
                      {channel.gateways.length === 0 ? (
                        <span class="text-xs text-muted-foreground">-</span>
                      ) : (
                        <div class="flex flex-wrap gap-1.5">
                          {channel.gateways.map((gw) => (
                            <span
                              class="badge inline-flex items-center gap-1 bg-muted text-muted-foreground"
                              title={`${gw.direction} / ${gw.currency} · 优先级 ${gw.priority} · 权重 ${gw.weight}`}
                            >
                              <DirectionTag direction={gw.direction} /> {gw.name} · {gw.currency}{(!gw.enabled || !gw.gateway_enabled) && "（已停用）"}
                              {props.canWrite && gw.gateway_enabled && (
                                <button type="button" class="underline" aria-label={`编辑 ${gw.name} 关联`}
                                  onclick={`document.getElementById('channel-gateway-${gw.id}').showModal()`}>编辑</button>
                              )}
                              {props.canWrite ? (
                                <form
                                  method="post"
                                  action={`/admin/channels/gateways/${gw.id}/delete`}
                                  class="inline-flex"
                                  onsubmit="return confirm('确定解绑该网关？')"
                                >
                                  <button
                                    type="submit"
                                    class="-me-1 -my-0.5 rounded px-0.5 text-muted-foreground/60 transition-colors hover:text-destructive"
                                    title={`解绑 ${gw.name}`}
                                  >
                                    ×
                                  </button>
                                </form>
                              ) : null}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          channel.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={channel.enabled ? undefined : "secondary"}
                      >
                        {channel.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(channel.created_at)}
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`channel-${channel.id}`}
                          items={[
                            ...directions.map((direction) => ({
                              label: direction === "payin" ? "添加代收网关" : "添加代付网关",
                              dialog: `gateway-channel-${channel.id}-${direction}`,
                            })),
                            {
                              label: "编辑",
                              dialog: `edit-channel-${channel.id}`,
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/channels/${channel.id}/delete`,
                              confirm: "确定删除该子通道？",
                              tone: "danger",
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`channel-${channel.id}`}
                          items={[{ label: "编辑", disabled: true }]}
                        />
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.channels.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-channel"
            label="新建子通道"
            description="通道用于聚合一类网关。"
            action="/admin/channels"
            submitLabel="创建"
          >
            <TextField label="子通道名称" name="name" maxlength={128} required />
            <TextField label="备注" name="remark" maxlength={255} />
          </FormDialog>

          {props.channels.map((channel) => (
            <>
              <FormDialog
                id={`edit-channel-${channel.id}`}
                label="编辑子通道"
                action={`/admin/channels/${channel.id}/update`}
                submitLabel="保存"
              >
                <TextField label="子通道名称" name="name" value={channel.name} required />
                <SelectField
                  label="状态"
                  name="enabled"
                  value={channel.enabled ? "true" : "false"}
                  options={[
                    { value: "true", label: "启用" },
                    { value: "false", label: "停用" },
                  ]}
                />
                <TextField
                  label="备注"
                  name="remark"
                  value={channel.remark ?? ""}
                  class="md:col-span-2"
                />
              </FormDialog>

              {directions.map((direction) => {
                const candidates = props.gateways.filter((gateway) => gateway.direction === direction &&
                  !channel.gateways.some((binding) => binding.gateway_id === gateway.id));
                const id = `gateway-channel-${channel.id}-${direction}`;
                const label = direction === "payin" ? "代收" : "代付";
                return (
                  <FormDialog id={id} label={`添加${label}网关`}
                    action={`/admin/channels/${channel.id}/gateways`} submitLabel="绑定网关"
                    submitDisabled={!candidates.length}>
                    <input type="hidden" name="direction" value={direction} />
                    {candidates.length ? <>
                      <SelectField id={`${id}-select`} label="网关" name="gateway_id" required
                        options={[{ value: "", label: "请选择网关" }, ...candidates.map((gateway) => ({
                          value: String(gateway.id), label: `${gateway.name}（${gateway.currency}）`,
                        }))]} />
                      <GatewayBindingFields />
                    </> : <p class="md:col-span-2">暂无可绑定的{label}网关。请先启用该方向的网关，或编辑已有绑定。</p>}
                  </FormDialog>
                );
              })}
              {channel.gateways.filter((binding) => binding.gateway_enabled).map((binding) => (
                <FormDialog id={`channel-gateway-${binding.id}`} label={`编辑网关关联 · ${binding.name}`}
                  action={`/admin/channels/${channel.id}/gateways`}>
                  <input type="hidden" name="direction" value={binding.direction} />
                  <input type="hidden" name="gateway_id" value={binding.gateway_id} />
                  <GatewayBindingFields binding={binding} />
                </FormDialog>
              ))}
            </>
          ))}
        </>
      ) : null}
    </>
  );
}

function GatewayBindingFields(props: { binding?: ChannelRow["gateways"][number] }) {
  const { binding } = props;
  return (
    <>
      <TextField label="最小金额（分）" name="min_amount" type="number" value={String(binding?.min_amount ?? 0)} />
      <TextField label="最大金额（分，0 不限）" name="max_amount" type="number" value={String(binding?.max_amount ?? 0)} />
      <TextField label="指定金额（分，逗号分隔）" name="allowed_amount" value={binding?.allowed_amount?.join(",") ?? ""} />
      <TextField label="优先级" name="priority" type="number" value={String(binding?.priority ?? 1)} required />
      <TextField label="权重" name="weight" type="number" value={String(binding?.weight ?? 1)} required />
      {binding && (
        <SelectField id={`binding-status-${binding.id}-channels`} label="关联状态" name="enabled"
          value={binding.enabled ? "true" : "false"}
          options={[{ value: "true", label: "启用" }, { value: "false", label: "停用" }]} />
      )}
    </>
  );
}
