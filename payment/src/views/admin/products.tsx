import type { ChannelRow, ProductRow } from "../../services/catalog.service";
import { DirectionTag, fmtTime } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  ContentDialog,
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
  StatusBadge,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

const STRATEGY_OPTIONS = [
  { value: "quality", label: "quality · 成功率" },
  { value: "speed", label: "speed · 响应速度" },
  { value: "fee", label: "fee · 低成本" },
  { value: "idle", label: "idle · 负载最低" },
  { value: "even", label: "even · 均衡轮询" },
];

export function ProductsPage(props: {
  products: ProductRow[];
  channels: ChannelRow[];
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
  const channelDirections = new Map(props.channels.map((channel) => [
    channel.id,
    directions.filter((direction) => channel.gateways.some((gateway) =>
      gateway.direction === direction && gateway.enabled && gateway.gateway_enabled)),
  ]));

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "通道管理" },
          { label: "主通道管理" },
        ]}
      />
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="主通道名称 / 编码" name="q" value={props.filters.q} />}
          action="/admin/products"
          resetHref="/admin/products"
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
                  id="products"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/products/bulk-delete",
                      confirm: "确定删除选中产品？",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="products"
                columns={[
                  { key: "id", label: "ID" },
                  { key: "code", label: "编码" },
                  { key: "channels", label: "已绑定子通道" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-product">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="products">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="id">ID</th>
                <th data-column="code">编码</th>
                <th>名称</th>
                <th>备注</th>
                <th data-column="channels">已绑定子通道</th>
                <th data-column="status">状态</th>
                <th>创建时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.products.length === 0 ? (
                <EmptyRow colSpan={9} text="暂无主通道" />
              ) : (
                props.products.map((product) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={product.id} />
                    </td>
                    <td data-column="id" class="text-muted-foreground">
                      {product.id}
                    </td>
                    <td data-column="code" class="font-mono text-xs">
                      {product.code}
                    </td>
                    <td class="font-medium">{product.name}</td>
                    <td class="text-xs text-muted-foreground">
                      {product.remark || "-"}
                    </td>
                    <td data-column="channels">
                      {product.channels.length === 0 ? (
                        <span class="text-xs text-muted-foreground">-</span>
                      ) : (
                        <div class="flex flex-wrap gap-1.5">
                          {product.channels.map((ch) => (
                            <span
                              class="badge inline-flex items-center gap-1 bg-muted text-muted-foreground"
                              title={`策略 ${ch.strategy} · 优先级 ${ch.priority} · 权重 ${ch.weight}`}
                            >
                              {ch.name}{!ch.enabled && "（已停用）"}
                              {(channelDirections.get(ch.channel_id) ?? []).map((direction) => (
                                <DirectionTag direction={direction} />
                              ))}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td data-column="status">
                      <StatusBadge enabled={product.enabled} />
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(product.created_at)}
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`product-${product.id}`}
                          items={[
                            {
                              label: "管理子通道",
                              dialog: `manage-product-channels-${product.id}`,
                            },
                            {
                              label: "编辑",
                              dialog: `edit-product-${product.id}`,
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/products/${product.id}/delete`,
                              confirm: "确定删除该主通道？",
                              tone: "danger",
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`product-${product.id}`}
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
        <ListFooter total={props.products.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-product"
            label="新建主通道"
            description="产品是商户发起支付的业务入口。"
            action="/admin/products"
            submitLabel="创建"
          >
            <TextField label="主通道编码" name="code" maxlength={64} required />
            <TextField label="主通道名称" name="name" maxlength={128} required />
            <TextField label="备注" name="remark" maxlength={255} class="md:col-span-2" />
          </FormDialog>

          {props.products.map((product) => (
            <>
              <FormDialog
                id={`edit-product-${product.id}`}
                label="编辑主通道"
                action={`/admin/products/${product.id}/update`}
                submitLabel="保存"
              >
                <TextField
                  label="主通道编码（不可修改）"
                  name="code"
                  value={product.code}
                  readonly
                  class="md:col-span-2"
                />
                <TextField label="主通道名称" name="name" value={product.name} required />
                <SelectField
                  label="状态"
                  name="enabled"
                  value={product.enabled ? "true" : "false"}
                  options={[
                    { value: "true", label: "启用" },
                    { value: "false", label: "停用" },
                  ]}
                />
                <TextField
                  label="备注"
                  name="remark"
                  value={product.remark ?? ""}
                  class="md:col-span-2"
                />
              </FormDialog>

              <ContentDialog
                id={`manage-product-channels-${product.id}`}
                label={`管理子通道 · ${product.name}`}
                description="管理当前主通道绑定的子通道、策略权重与解绑操作。"
              >
                <div class="flex flex-wrap items-center justify-end gap-2">
                  {directions.map((direction) => (
                    <button
                      type="button"
                      class="btn"
                      data-size="sm"
                      data-variant={direction === "payin" ? undefined : "outline"}
                      onclick={`this.closest('dialog').close();document.getElementById('channel-product-${product.id}-${direction}').showModal()`}
                    >
                      {direction === "payin" ? "添加代收子通道" : "添加代付子通道"}
                    </button>
                  ))}
                </div>
                {product.channels.length === 0 ? (
                  <p class="py-4 text-center text-sm text-muted-foreground">
                    暂无已绑定子通道
                  </p>
                ) : (
                  <div class="space-y-2">
                    {product.channels.map((ch) => (
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                        <div class="space-y-1">
                          <div class="flex flex-wrap items-center gap-1.5 font-medium">
                            <span>{ch.name}</span>
                            {(channelDirections.get(ch.channel_id) ?? []).map((direction) => (
                              <DirectionTag direction={direction} />
                            ))}
                            {!ch.enabled ? (
                              <span class="badge" data-variant="secondary">已停用</span>
                            ) : null}
                          </div>
                          <div class="text-xs text-muted-foreground">
                            策略 {ch.strategy} · 优先级 {ch.priority} · 权重 {ch.weight}
                          </div>
                        </div>
                        <div class="flex items-center gap-2">
                          {(channelDirections.get(ch.channel_id)?.length ?? 0) > 0 ? (
                            <button
                              type="button"
                              class="btn"
                              data-variant="outline"
                              data-size="sm"
                              onclick={`this.closest('dialog').close();document.getElementById('product-channel-${ch.id}').showModal()`}
                            >
                              编辑
                            </button>
                          ) : null}
                          <form
                            method="post"
                            action={`/admin/products/channels/${ch.id}/delete`}
                            onsubmit="return confirm('确定解绑该子通道？')"
                          >
                            <button
                              type="submit"
                              class="btn text-destructive"
                              data-variant="ghost"
                              data-size="sm"
                            >
                              解绑
                            </button>
                          </form>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </ContentDialog>

              {directions.map((direction) => {
                const candidates = props.channels.filter((channel) =>
                  channelDirections.get(channel.id)?.includes(direction) &&
                  !product.channels.some((binding) => binding.channel_id === channel.id));
                const id = `channel-product-${product.id}-${direction}`;
                const label = direction === "payin" ? "代收" : "代付";
                return (
                  <FormDialog id={id} label={`添加${label}子通道`}
                    action={`/admin/products/${product.id}/channels`} submitLabel="绑定子通道"
                    submitDisabled={!candidates.length}>
                    <input type="hidden" name="direction" value={direction} />
                    {candidates.length ? <>
                      <SelectField id={`${id}-select`} label="子通道" name="channel_id" required
                        options={[{ value: "", label: "请选择子通道" }, ...candidates.map((channel) => ({
                          value: String(channel.id), label: `${channel.name}（${channelDirections.get(channel.id)?.length === 2 ? "代收/代付 · " : ""}#${channel.id}）`,
                        }))]} />
                      <ChannelBindingFields id={id} />
                    </> : <p class="md:col-span-2">暂无可绑定的{label}子通道。请先配置该方向的网关，或编辑已有绑定。</p>}
                  </FormDialog>
                );
              })}
              {product.channels.map((binding) => {
                const [direction] = channelDirections.get(binding.channel_id) ?? [];
                if (!direction) return null;
                const id = `product-channel-${binding.id}`;
                return (
                  <FormDialog id={id} label={`编辑子通道关联 · ${binding.name}`}
                    description={channelDirections.get(binding.channel_id)?.length === 2 ? "该关联用于代收和代付，修改会同时生效。" : undefined}
                    action={`/admin/products/${product.id}/channels`}>
                    <input type="hidden" name="direction" value={direction} />
                    <input type="hidden" name="channel_id" value={binding.channel_id} />
                    <ChannelBindingFields id={id} binding={binding} />
                  </FormDialog>
                );
              })}
            </>
          ))}
        </>
      ) : null}
    </>
  );
}

function ChannelBindingFields(props: { id: string; binding?: ProductRow["channels"][number] }) {
  return (
    <>
      <SelectField id={`${props.id}-strategy`} label="网关排序策略" name="strategy"
        value={props.binding?.strategy ?? "quality"} options={STRATEGY_OPTIONS} />
      <TextField label="优先级" name="priority" type="number" value={String(props.binding?.priority ?? 1)} required />
      <TextField label="权重" name="weight" type="number" value={String(props.binding?.weight ?? 1)} required />
      {props.binding && (
        <SelectField id={`binding-status-${props.binding.id}-products`} label="关联状态" name="enabled"
          value={props.binding.enabled ? "true" : "false"}
          options={[{ value: "true", label: "启用" }, { value: "false", label: "停用" }]} />
      )}
    </>
  );
}
