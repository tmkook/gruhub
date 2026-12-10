import type { InterfaceRow } from "../../services/catalog.service";
import { fmtTime } from "../shared/orders";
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

export function InterfacesPage(props: {
  interfaces: InterfaceRow[];
  filters: { q?: string;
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
          { label: "支付接口" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="接口名称 / 标识" name="q" value={props.filters.q} />}
          action="/admin/interfaces"
          resetHref="/admin/interfaces"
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
                  id="interfaces"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/interfaces/bulk-delete",
                      confirm: "确定删除选中适配器？内置适配器会被跳过。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="interfaces"
                columns={[
                  { key: "uri", label: "URI" },
                  { key: "usage", label: "网关引用" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-interface">
                新建
              </OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="interfaces">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="uri">适配器 URI</th>
                <th>名称</th>
                <th>说明</th>
                <th data-column="usage" class="text-right">网关引用</th>
                <th data-column="status">状态</th>
                <th>创建时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.interfaces.length === 0 ? (
                <EmptyRow colSpan={8} text="暂无支付接口" />
              ) : (
                props.interfaces.map((item) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={item.id} disabled={item.builtin} />
                    </td>
                    <td data-column="uri" class="font-mono text-xs">
                      {item.uri}
                      {item.builtin ? (
                        <span class="ms-1 badge" data-variant="outline">
                          内置
                        </span>
                      ) : null}
                    </td>
                    <td class="font-medium">{item.name}</td>
                    <td class="text-xs text-muted-foreground">
                      {item.description || "-"}
                    </td>
                    <td data-column="usage" class="text-right tabular-nums">
                      {item.gateway_count}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          item.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={item.enabled ? undefined : "secondary"}
                      >
                        {item.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {fmtTime(item.created_at)}
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`interface-${item.id}`}
                          items={[
                            { label: "编辑", dialog: `edit-interface-${item.id}` },
                            item.builtin
                              ? {
                                  label: "删除",
                                  disabled: true,
                                  tone: "danger" as const,
                                }
                              : {
                                  label: "删除",
                                  action: `/admin/interfaces/${item.id}/delete`,
                                  confirm: "确定删除该适配器登记？",
                                  tone: "danger" as const,
                                },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`interface-${item.id}`}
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
        <ListFooter total={props.interfaces.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-interface"
            label="新建适配器"
            description="登记后可在网关配置中选择该 adapter_uri；适配器实现需在代码中注册。"
            action="/admin/interfaces"
            submitLabel="登记"
          >
            <TextField
              label="适配器 URI"
              name="uri"
              placeholder="如 stripe-v3"
              maxlength={64}
              required
            />
            <TextField label="名称" name="name" maxlength={128} required />
            <TextField
              label="说明"
              name="description"
              maxlength={255}
              class="md:col-span-2"
            />
          </FormDialog>

          {props.interfaces.map((item) => (
            <FormDialog
              id={`edit-interface-${item.id}`}
              label="编辑适配器"
              action={`/admin/interfaces/${item.id}/update`}
              submitLabel="保存"
            >
              <TextField
                label="适配器 URI（不可修改）"
                name="uri"
                value={item.uri}
                readonly
                class="md:col-span-2"
              />
              <TextField label="名称" name="name" value={item.name} required />
              <SelectField
                label="状态"
                name="enabled"
                value={item.enabled ? "true" : "false"}
                options={[
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
              />
              <TextField
                label="说明"
                name="description"
                value={item.description}
                class="md:col-span-2"
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}
