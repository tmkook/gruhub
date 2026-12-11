import type { PermissionRow } from "../../services/rbac.service";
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
  OpenDialogButton,
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  TableToolbar,
  TableWrap,
  TextareaField,
  TextField,
} from "../shared/ui";

export function PermissionsPage(props: {
  permissions: PermissionRow[];
  filters: { q?: string;
    enabled?: string;
    id?: string;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
  };
  error?: string;
  canWrite?: boolean;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "系统管理" },
          { label: "权限管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="权限名称 / 编码 / 分组" name="q" value={props.filters.q} />}
          action="/admin/permissions"
          resetHref="/admin/permissions"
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
                  id="permissions"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/permissions/bulk-delete",
                      confirm: "确定删除选中权限？内置权限会被跳过。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="permissions"
                columns={[
                  { key: "code", label: "编码" },
                  { key: "group", label: "分组" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-permission">
                新建
              </OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="permissions">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="code">编码</th>
                <th>名称</th>
                <th data-column="group">分组</th>
                <th>说明</th>
                <th data-column="status">状态</th>
                <th>创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.permissions.length === 0 ? (
                <EmptyRow colSpan={8} text="暂无权限点" />
              ) : (
                props.permissions.map((permission) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox
                        value={permission.id}
                        disabled={permission.builtin}
                      />
                    </td>
                    <td data-column="code" class="font-mono text-xs">
                      {permission.code}
                      {permission.builtin ? (
                        <span class="ms-1 badge" data-variant="outline">
                          内置
                        </span>
                      ) : null}
                    </td>
                    <td class="font-medium">{permission.name}</td>
                    <td data-column="group">
                      <span class="badge" data-variant="outline">
                        {permission.group_name}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {permission.description || "-"}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          permission.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={permission.enabled ? undefined : "secondary"}
                      >
                        {permission.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      <div>{fmtTime(permission.created_at)}</div>
                      <small>{fmtTime(permission.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`permission-${permission.id}`}
                          items={[
                            {
                              label: "编辑",
                              dialog: `edit-permission-${permission.id}`,
                            },
                            permission.builtin
                              ? {
                                  label: "删除",
                                  disabled: true,
                                  tone: "danger" as const,
                                }
                              : {
                                  label: "删除",
                                  action: `/admin/permissions/${permission.id}/delete`,
                                  confirm: "确定删除该权限点？将同时移除角色授权。",
                                  tone: "danger" as const,
                                },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`permission-${permission.id}`}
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
        <ListFooter total={props.permissions.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-permission"
            label="新建权限点"
            description="权限编码需与代码中的校验点一致，新增后可在角色管理中分配。"
            action="/admin/permissions"
            submitLabel="创建"
          >
            <TextField
              label="权限编码"
              name="code"
              placeholder="如 report.export.view"
              maxlength={64}
              required
            />
            <TextField label="权限名称" name="name" maxlength={64} required />
            <TextField
              label="分组"
              name="group_name"
              placeholder="系统/看板/商户/产品/订单"
              maxlength={32}
              required
            />
            <TextareaField
              label="说明"
              name="description"
              rows={2}
              class="md:col-span-2"
            />
          </FormDialog>

          {props.permissions.map((permission) => (
            <FormDialog
              id={`edit-permission-${permission.id}`}
              label="编辑权限点"
              action={`/admin/permissions/${permission.id}/update`}
              submitLabel="保存"
            >
              <TextField
                label="权限编码（不可修改）"
                name="code"
                value={permission.code}
                readonly
                class="md:col-span-2"
              />
              <TextField
                label="权限名称"
                name="name"
                value={permission.name}
                required
              />
              <TextField
                label="分组"
                name="group_name"
                value={permission.group_name}
                required
              />
              <SelectField
                label="状态"
                name="enabled"
                value={permission.enabled ? "true" : "false"}
                options={[
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
              />
              <TextareaField
                label="说明"
                name="description"
                value={permission.description}
                rows={2}
                class="md:col-span-2"
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}
