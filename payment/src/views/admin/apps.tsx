import type { AppRow } from "../../services/merchants.service";
import { fmtTime } from "../shared/orders";
import {
  AppSecretBanner,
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

export function AppsPage(props: {
  apps: AppRow[];
  merchants: Array<{ id: number; name: string }>;
  filters: { q?: string; id?: string;
    merchant_id?: string;
    app_id?: string;
    enabled?: string;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
  };
  secret?: { app_id: string; app_key: string } | null;
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}
      {props.secret ? <AppSecretBanner secret={props.secret} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户管理" },
          { label: "商户应用" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="应用名称 / ID" name="q" value={props.filters.q} />}
          action="/admin/apps"
          resetHref="/admin/apps"
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          trash={props.filters.trash}
          extraActive={Boolean(props.filters.merchant_id || props.filters.enabled || props.filters.app_id)}
          extra={
            <>
              <FilterSelect
                label="商户"
                name="merchant_id"
                value={props.filters.merchant_id ?? ""}
                options={[
                  { value: "", label: "全部商户" },
                  ...props.merchants.map((merchant) => ({
                    value: String(merchant.id),
                    label: merchant.name,
                  })),
                ]}
              />
              <div class="flex items-center gap-2">
                <label class="shrink-0 text-sm text-foreground" for="filter-app-id">
                  应用 ID
                </label>
                <input
                  class="input h-9 w-56"
                  id="filter-app-id"
                  name="app_id"
                  value={props.filters.app_id ?? ""}
                  placeholder="app_..."
                />
              </div>
              <FilterSelect
                label="状态"
                name="enabled"
                value={props.filters.enabled ?? ""}
                options={[
                  { value: "", label: "全部状态" },
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
              />
            </>
          }
        />

        <TableToolbar
          left={
            <>
              {props.canWrite ? (
                <BulkActions
                  id="apps"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/apps/bulk-delete",
                      confirm: "确定删除选中应用？旧密钥将立即失效。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="apps"
                columns={[
                  { key: "app_id", label: "应用 ID" },
                  { key: "merchant", label: "商户" },
                  { key: "notify", label: "回调地址" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-app">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="apps">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="app_id">应用 ID</th>
                <th data-column="merchant">商户</th>
                <th>应用名称</th>
                <th data-column="notify">回调地址</th>
                <th>IP 白名单</th>
                <th data-column="status">状态</th>
                <th>创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.apps.length === 0 ? (
                <EmptyRow colSpan={9} text="暂无应用" />
              ) : (
                props.apps.map((app) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={app.id} />
                    </td>
                    <td data-column="app_id" class="font-mono text-xs">
                      {app.app_id}
                    </td>
                    <td data-column="merchant">
                      <a
                        class="font-medium text-primary hover:underline"
                        href={`/admin/merchants/${app.merchant_id}`}
                      >
                        {app.merchant_name ?? "-"}
                      </a>
                    </td>
                    <td class="font-medium">{app.app_name}</td>
                    <td data-column="notify" class="max-w-64 truncate text-xs text-muted-foreground">
                      {app.notify_url ?? "-"}
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {app.allowed_ips?.join(", ") || "不限制"}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          app.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={app.enabled ? undefined : "secondary"}
                      >
                        {app.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      <div>{fmtTime(app.created_at)}</div>
                      <small>{fmtTime(app.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`app-${app.id}`}
                          items={[
                            {
                              label: "重置密钥",
                              action: `/admin/apps/${app.id}/reset`,
                              confirm: "重置后旧密钥立即失效，确定继续？",
                            },
                            {
                              label: app.enabled ? "停用" : "启用",
                              action: `/admin/apps/${app.id}/toggle`,
                              fields: { enabled: app.enabled ? "false" : "true" },
                            },
                            {
                              label: "编辑",
                              dialog: `edit-app-${app.id}`,
                              divider: true,
                            },
                            {
                              label: "删除",
                              action: `/admin/apps/${app.id}/delete`,
                              confirm: "确定删除该应用？",
                              tone: "danger",
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`app-${app.id}`}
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
        <ListFooter total={props.apps.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-app"
            label="新建应用"
            description="创建后 app_key 仅显示一次。"
            action="/admin/apps"
            submitLabel="创建"
          >
            <SelectField
              label="商户"
              name="merchant_id"
              options={[
                { value: "", label: "请选择商户" },
                ...props.merchants.map((merchant) => ({
                  value: String(merchant.id),
                  label: `${merchant.name}（#${merchant.id}）`,
                })),
              ]}
            />
            <TextField label="应用名称" name="app_name" required />
            <TextField label="回调地址" name="notify_url" placeholder="https://" />
            <TextField label="IP 白名单（逗号分隔）" name="allowed_ips" />
            <TextField label="备注" name="remark" maxlength={255} class="md:col-span-2" />
          </FormDialog>

          {props.apps.map((app) => (
            <FormDialog
              id={`edit-app-${app.id}`}
              label="编辑应用"
              action={`/admin/apps/${app.id}/update`}
              submitLabel="保存"
            >
              <TextField label="应用名称" name="app_name" value={app.app_name} required />
              <TextField label="回调地址" name="notify_url" value={app.notify_url ?? ""} />
              <TextField
                label="IP 白名单（逗号分隔）"
                name="allowed_ips"
                value={app.allowed_ips?.join(", ") ?? ""}
              />
              <TextField
                label="备注"
                name="remark"
                value={app.remark ?? ""}
                class="md:col-span-2"
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}
