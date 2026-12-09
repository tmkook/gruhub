import type { ChannelRow } from "../../services/catalog.service";
import { fmtTime } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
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
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "产品" },
          { label: "通道管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/channels"
          resetHref="/admin/channels"
          id={props.filters.id}
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          trash={props.filters.trash}
          extraActive={Boolean(props.filters.enabled)}
          extra={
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
          }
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
                              {gw.name}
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
                            {
                              label: "添加网关",
                              dialog: `gateway-channel-${channel.id}`,
                            },
                            {
                              label: "编辑",
                              dialog: `edit-channel-${channel.id}`,
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/channels/${channel.id}/delete`,
                              confirm: "确定删除该通道？",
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
            label="新建通道"
            description="通道用于聚合一类网关。"
            action="/admin/channels"
            submitLabel="创建"
          >
            <TextField label="通道名称" name="name" maxlength={128} required />
            <TextField label="备注" name="remark" maxlength={255} />
          </FormDialog>

          {props.channels.map((channel) => (
            <>
              <FormDialog
                id={`edit-channel-${channel.id}`}
                label="编辑通道"
                action={`/admin/channels/${channel.id}/update`}
                submitLabel="保存"
              >
                <TextField label="通道名称" name="name" value={channel.name} required />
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

              <FormDialog
                id={`gateway-channel-${channel.id}`}
                label="添加网关"
                description="设置金额过滤、优先级与权重；max_amount=0 表示不限。"
                action={`/admin/channels/${channel.id}/gateways`}
                submitLabel="绑定网关"
              >
                <SelectField
                  label="网关"
                  name="gateway_id"
                  options={[
                    { value: "", label: "请选择网关" },
                    ...props.gateways.map((gateway) => ({
                      value: String(gateway.id),
                      label: `${gateway.name}（${gateway.direction} / ${gateway.currency}）`,
                    })),
                  ]}
                />
                <TextField
                  label="最小金额（分）"
                  name="min_amount"
                  type="number"
                  value="0"
                />
                <TextField
                  label="最大金额（分，0 不限）"
                  name="max_amount"
                  type="number"
                  value="0"
                />
                <TextField
                  label="指定金额（分，逗号分隔，可空）"
                  name="allowed_amount"
                  placeholder="10000,20000"
                />
                <TextField label="优先级" name="priority" type="number" value="1" required />
                <TextField label="权重" name="weight" type="number" value="1" />
              </FormDialog>
            </>
          ))}
        </>
      ) : null}
    </>
  );
}
