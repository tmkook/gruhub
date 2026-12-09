import type { ProductRow } from "../../services/catalog.service";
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

const STRATEGY_OPTIONS = [
  { value: "quality", label: "quality · 成功率" },
  { value: "speed", label: "speed · 响应速度" },
  { value: "fee", label: "fee · 低成本" },
  { value: "idle", label: "idle · 负载最低" },
  { value: "even", label: "even · 均衡轮询" },
];

export function ProductsPage(props: {
  products: ProductRow[];
  channels: Array<{ id: number; name: string }>;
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
          { label: "产品管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          action="/admin/products"
          resetHref="/admin/products"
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
                  { key: "channels", label: "已绑定通道" },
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
                <th data-column="channels">已绑定通道</th>
                <th data-column="status">状态</th>
                <th>创建时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.products.length === 0 ? (
                <EmptyRow colSpan={9} text="暂无产品" />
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
                              {ch.name}
                              {props.canWrite ? (
                                <form
                                  method="post"
                                  action={`/admin/products/channels/${ch.id}/delete`}
                                  class="inline-flex"
                                  onsubmit="return confirm('确定解绑该通道？')"
                                >
                                  <button
                                    type="submit"
                                    class="-me-1 -my-0.5 rounded px-0.5 text-muted-foreground/60 transition-colors hover:text-destructive"
                                    title={`解绑 ${ch.name}`}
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
                          product.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={product.enabled ? undefined : "secondary"}
                      >
                        {product.enabled ? "启用" : "停用"}
                      </span>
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
                              label: "添加通道",
                              dialog: `channel-product-${product.id}`,
                            },
                            {
                              label: "编辑",
                              dialog: `edit-product-${product.id}`,
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/products/${product.id}/delete`,
                              confirm: "确定删除该产品？",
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
            label="新建产品"
            description="产品是商户发起支付的业务入口。"
            action="/admin/products"
            submitLabel="创建"
          >
            <TextField label="产品编码" name="code" maxlength={64} required />
            <TextField label="产品名称" name="name" maxlength={128} required />
            <TextField label="备注" name="remark" maxlength={255} class="md:col-span-2" />
          </FormDialog>

          {props.products.map((product) => (
            <>
              <FormDialog
                id={`edit-product-${product.id}`}
                label="编辑产品"
                action={`/admin/products/${product.id}/update`}
                submitLabel="保存"
              >
                <TextField
                  label="产品编码（不可修改）"
                  name="code"
                  value={product.code}
                  readonly
                  class="md:col-span-2"
                />
                <TextField label="产品名称" name="name" value={product.name} required />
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

              <FormDialog
                id={`channel-product-${product.id}`}
                label="添加通道"
                description="为产品绑定通道并设置网关排序策略。"
                action={`/admin/products/${product.id}/channels`}
                submitLabel="绑定通道"
              >
                <SelectField
                  label="通道"
                  name="channel_id"
                  options={[
                    { value: "", label: "请选择通道" },
                    ...props.channels.map((channel) => ({
                      value: String(channel.id),
                      label: `${channel.name}（#${channel.id}）`,
                    })),
                  ]}
                />
                <SelectField
                  label="网关排序策略"
                  name="strategy"
                  value="quality"
                  options={STRATEGY_OPTIONS}
                />
                <TextField
                  label="通道优先级"
                  name="priority"
                  type="number"
                  value="1"
                  required
                />
                <TextField label="通道权重" name="weight" type="number" value="1" />
              </FormDialog>
            </>
          ))}
        </>
      ) : null}
    </>
  );
}
