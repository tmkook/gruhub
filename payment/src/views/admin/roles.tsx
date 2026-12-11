import type { RoleRow, PermissionRow } from "../../services/rbac.service";
import { fmtTime } from "../shared/orders";
import {
  BulkActions,
  CheckboxField,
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

function groupPermissions(permissions: PermissionRow[]) {
  const groups = new Map<string, PermissionRow[]>();
  for (const permission of permissions) {
    const list = groups.get(permission.group_name) ?? [];
    list.push(permission);
    groups.set(permission.group_name, list);
  }
  return [...groups.entries()];
}

function PermissionCheckboxes(props: {
  permissions: PermissionRow[];
  selected: string[];
}) {
  return (
    <div class="field md:col-span-2">
      <span class="label">权限点</span>
      <div class="max-h-72 space-y-3 overflow-y-auto rounded-lg border p-3">
        {groupPermissions(props.permissions).map(([group, list]) => (
          <div>
            <div class="mb-1 text-xs font-medium text-muted-foreground">
              {group}
            </div>
            <div class="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {list.map((permission) => (
                <CheckboxField
                  label={permission.name}
                  name="permission_codes"
                  value={permission.code}
                  checked={props.selected.includes(permission.code)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RolesPage(props: {
  roles: RoleRow[];
  permissions: PermissionRow[];
  matrix: Map<string, string[]>;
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
          { label: "角色管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="角色名称 / 编码" name="q" value={props.filters.q} />}
          action="/admin/roles"
          resetHref="/admin/roles"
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
                  id="roles"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/roles/bulk-delete",
                      confirm: "确定删除选中角色？内置或使用中的角色会被跳过。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="roles"
                columns={[
                  { key: "code", label: "编码" },
                  { key: "name", label: "名称" },
                  { key: "users", label: "账号数" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-role">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="roles">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="code">编码</th>
                <th data-column="name">名称</th>
                <th>说明</th>
                <th>权限数</th>
                <th data-column="users" class="text-right">账号数</th>
                <th data-column="status">状态</th>
                <th>创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.roles.length === 0 ? (
                <EmptyRow colSpan={9} text="暂无角色" />
              ) : (
                props.roles.map((role) => {
                  const granted =
                    role.code === "admin"
                      ? props.permissions.length
                      : (props.matrix.get(role.code) ?? []).length;
                  return (
                    <tr>
                      <td class="w-10 text-center">
                        <RowCheckbox value={role.id} disabled={role.builtin} />
                      </td>
                      <td data-column="code" class="font-mono text-xs">
                        {role.code}
                        {role.builtin ? (
                          <span class="ms-1 badge" data-variant="outline">
                            内置
                          </span>
                        ) : null}
                      </td>
                      <td data-column="name" class="font-medium">
                        {role.name}
                      </td>
                      <td class="text-xs text-muted-foreground">
                        {role.description || "-"}
                      </td>
                      <td class="tabular-nums">{granted}</td>
                      <td data-column="users" class="text-right tabular-nums">
                        {role.user_count}
                      </td>
                      <td data-column="status">
                        <span
                          class={
                            role.enabled
                              ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                              : "badge inline-flex items-center gap-1.5"
                          }
                          data-variant={role.enabled ? undefined : "secondary"}
                        >
                          {role.enabled ? "启用" : "停用"}
                        </span>
                      </td>
                      <td class="text-xs text-muted-foreground">
                        <div>{fmtTime(role.created_at)}</div>
                        <small>{fmtTime(role.updated_at)}</small>
                      </td>
                      <td class="text-right">
                        {props.canWrite ? (
                          <RowActions
                            id={`role-${role.id}`}
                            items={[
                              {
                                label: "权限",
                                dialog: `perm-role-${role.id}`,
                                disabled: role.code === "admin",
                              },
                              {
                                label: "编辑",
                                dialog: `edit-role-${role.id}`,
                                divider: true,
                              },
                              role.builtin
                                ? { label: "删除", disabled: true, tone: "danger" as const }
                                : {
                                    label: "删除",
                                    action: `/admin/roles/${role.id}/delete`,
                                    confirm: "确定删除该角色？",
                                    tone: "danger" as const,
                                  },
                            ]}
                          />
                        ) : (
                          <RowActions
                            id={`role-${role.id}`}
                            items={[{ label: "编辑", disabled: true }]}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.roles.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-role"
            label="新建角色"
            description="角色编码用于账号绑定，创建后可继续调整权限。"
            action="/admin/roles"
            submitLabel="创建"
          >
            <TextField
              label="角色编码"
              name="code"
              placeholder="如 risk"
              maxlength={32}
              required
            />
            <TextField label="角色名称" name="name" maxlength={64} required />
            <TextareaField
              label="说明"
              name="description"
              rows={2}
              class="md:col-span-2"
            />
            <PermissionCheckboxes permissions={props.permissions} selected={[]} />
          </FormDialog>

          {props.roles.map((role) => {
            const selected =
              role.code === "admin"
                ? props.permissions.map((permission) => permission.code)
                : (props.matrix.get(role.code) ?? []);
            return (
              <>
                <FormDialog
                  id={`edit-role-${role.id}`}
                  label={`编辑角色 · ${role.name}`}
                  action={`/admin/roles/${role.id}/update`}
                  submitLabel="保存"
                >
                  <TextField
                    label="角色编码（不可修改）"
                    name="code"
                    value={role.code}
                    readonly
                    class="md:col-span-2"
                  />
                  <TextField label="角色名称" name="name" value={role.name} required />
                  <SelectField
                    label="状态"
                    name="enabled"
                    value={role.enabled ? "true" : "false"}
                    options={[
                      { value: "true", label: "启用" },
                      { value: "false", label: "停用" },
                    ]}
                  />
                  <TextareaField
                    label="说明"
                    name="description"
                    value={role.description}
                    rows={2}
                    class="md:col-span-2"
                  />
                </FormDialog>
                {role.code === "admin" ? null : (
                  <FormDialog
                    id={`perm-role-${role.id}`}
                    label={`分配权限 · ${role.name}`}
                    action={`/admin/roles/${role.id}/permissions`}
                    submitLabel="保存权限"
                  >
                    <PermissionCheckboxes
                      permissions={props.permissions}
                      selected={selected}
                    />
                  </FormDialog>
                )}
              </>
            );
          })}
        </>
      ) : null}
    </>
  );
}
