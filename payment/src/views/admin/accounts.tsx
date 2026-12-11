import type { StaffAccountRow } from "../../services/accounts.service";
import { fmtTime } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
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
  SimpleFilterBar,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

export function AccountsPage(props: {
  accounts: StaffAccountRow[];
  roles: Array<{ code: string; name: string }>;
  currentUserId: string;
  filters: { q?: string; role?: string; enabled?: string };
  error?: string;
  canWrite?: boolean;
}) {
  const roleLabel = new Map(props.roles.map((role) => [role.code, role.name]));
  const roleOptions = props.roles
    .filter((role) => role.code !== "merchant")
    .map((role) => ({ value: role.code, label: `${role.name}（${role.code}）` }));

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "系统管理" },
          { label: "账号管理" },
        ]}
      />

      <ListPanel>
        <SimpleFilterBar action="/admin/users" resetHref="/admin/users">
          <FilterInput label="邮箱 / 昵称" name="q" value={props.filters.q} />
          <FilterSelect
            label="角色"
            name="role"
            value={props.filters.role ?? ""}
            options={[
              { value: "", label: "全部角色" },
              ...roleOptions,
            ]}
            class="w-40"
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
            class="w-36"
          />
        </SimpleFilterBar>

        <TableToolbar
          left={
            <>
              {props.canWrite ? (
                <BulkActions
                  id="accounts"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/users/bulk-delete",
                      confirm: "确定删除选中账号？当前账号与商户账号会被跳过。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="accounts"
                columns={[
                  { key: "email", label: "邮箱" },
                  { key: "role", label: "角色" },
                  { key: "status", label: "状态" },
                  { key: "created_at", label: "创建时间" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-account">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="accounts">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="email">邮箱</th>
                <th>昵称</th>
                <th data-column="role">角色</th>
                <th data-column="status">状态</th>
                <th data-column="created_at">创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.accounts.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无管理员账号" />
              ) : (
                props.accounts.map((account) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox
                        value={account.id}
                        disabled={account.id === props.currentUserId}
                      />
                    </td>
                    <td data-column="email" class="font-medium">
                      {account.email}
                      {account.id === props.currentUserId ? (
                        <span class="ms-1 badge" data-variant="outline">
                          当前
                        </span>
                      ) : null}
                    </td>
                    <td>{account.name}</td>
                    <td data-column="role">
                      <span class="badge" data-variant="outline">
                        {roleLabel.get(account.role ?? "") ?? account.role ?? "-"}
                      </span>
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          account.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={account.enabled ? undefined : "secondary"}
                      >
                        <span
                          class={`size-1.5 rounded-full ${account.enabled ? "bg-emerald-500" : "bg-neutral-400"}`}
                        />
                        {account.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td data-column="created_at" class="text-xs text-muted-foreground">
                      <div>{fmtTime(account.created_at)}</div>
                      <small>{fmtTime(account.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`account-${account.id}`}
                          items={[
                            {
                              label: "重置密码",
                              dialog: `password-account-${account.id}`,
                            },
                            {
                              label: account.enabled ? "停用" : "启用",
                              action: `/admin/users/${account.id}/toggle`,
                              fields: { enabled: account.enabled ? "false" : "true" },
                            },
                            {
                              label: "编辑",
                              dialog: `edit-account-${account.id}`,
                              divider: true,
                            },
                            ...(account.id === props.currentUserId
                              ? [{ label: "删除", disabled: true, tone: "danger" as const }]
                              : [
                                  {
                                    label: "删除",
                                    action: `/admin/users/${account.id}/delete`,
                                    confirm: "确定删除该账号？会话将立即失效。",
                                    tone: "danger" as const,
                                  },
                                ]),
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`account-${account.id}`}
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
        <ListFooter total={props.accounts.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-account"
            label="新建账号"
            description="创建管理后台账号；商户账号请在商户管理中创建。"
            action="/admin/users"
            submitLabel="创建"
          >
            <TextField label="昵称" name="name" required />
            <TextField label="邮箱" name="email" type="email" required />
            <TextField
              label="初始密码（≥6 位）"
              name="password"
              type="password"
              autocomplete="new-password"
              minlength={6}
              required
            />
            <SelectField label="角色" name="role" options={roleOptions} />
          </FormDialog>

          {props.accounts.map((account) => (
            <>
              <FormDialog
                id={`edit-account-${account.id}`}
                label="编辑账号"
                action={`/admin/users/${account.id}/update`}
                submitLabel="保存"
              >
                <TextField label="昵称" name="name" value={account.name} required />
                <SelectField
                  label="角色"
                  name="role"
                  value={account.role ?? ""}
                  options={roleOptions}
                />
                <SelectField
                  label="状态"
                  name="enabled"
                  value={account.enabled ? "true" : "false"}
                  options={[
                    { value: "true", label: "启用" },
                    { value: "false", label: "停用" },
                  ]}
                />
              </FormDialog>
              <FormDialog
                id={`password-account-${account.id}`}
                label="重置密码"
                description="重置后该账号所有会话将失效。"
                action={`/admin/users/${account.id}/password`}
                submitLabel="重置密码"
              >
                <TextField
                  label="新密码（≥6 位）"
                  name="password"
                  type="password"
                  autocomplete="new-password"
                  minlength={6}
                  required
                />
              </FormDialog>
            </>
          ))}
        </>
      ) : null}
    </>
  );
}
