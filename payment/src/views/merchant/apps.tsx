import type { merchant_apps } from "#database/schema";
import { fmtTime } from "../shared/orders";
import {
  ColumnFilter,
  SimpleFilterBar,
  FilterInput,
  FilterSelect,
  EmptyRow,
  ErrorAlert,
  FormDialog,
  ListFooter,
  ListHeader,
  ListPanel,
  NoticeAlert,
  OpenDialogButton,
  RowActions,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

export function MerchantAppsPage(props: { filters?: { q?: string; enabled?: string; direction?: string };
  apps: Array<typeof merchant_apps.$inferSelect>;
  secret?: { app_id: string; app_key: string } | null;
  error?: string;
  notice?: string;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}
      {props.secret ? (
        <NoticeAlert
          message={`app_id = ${props.secret.app_id}，app_key = ${props.secret.app_key}。密钥仅显示这一次，请立即保存。`}
        />
      ) : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "应用管理" },
        ]}
      />
      <ListPanel>
        <SimpleFilterBar action="/merchant/apps" resetHref="/merchant/apps">
          <FilterInput label="应用名称 / ID" name="q" value={props.filters?.q} />
          <FilterSelect label="状态" name="enabled" value={props.filters?.enabled ?? ""} options={[
            {value: "", label: "全部状态"}, {value: "true", label: "启用"}, {value: "false", label: "停用"},
          ]} />
        </SimpleFilterBar>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-apps"
              columns={[
                { key: "app_id", label: "应用 ID" },
                { key: "notify", label: "回调地址" },
                { key: "status", label: "状态" },
              ]}
            />
          }
          right={
            <OpenDialogButton dialogId="create-merchant-app">
              新建
            </OpenDialogButton>
          }
        />
        <TableWrap plain>
          <table class="table data-table" data-column-scope="merchant-apps">
            <thead>
              <tr>
                <th data-column="app_id">应用 ID</th>
                <th>名称</th>
                <th data-column="notify">回调地址</th>
                <th>IP 白名单</th>
                <th data-column="status">状态</th>
                <th>创建时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.apps.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无应用" />
              ) : (
                props.apps.map((app) => (
                  <tr>
                    <td data-column="app_id" class="font-mono text-xs">
                      {app.app_id}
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
                        {fmtTime(app.created_at)}
                      </td>
                      <td class="text-right">
                        <RowActions
                          id={`merchant-app-${app.id}`}
                          items={[
                            {
                              label: "重置密钥",
                              action: `/merchant/apps/${app.id}/reset`,
                              confirm: "重置后旧密钥立即失效，确定继续？",
                            },
                            {
                              label: app.enabled ? "停用" : "启用",
                              action: `/merchant/apps/${app.id}/toggle`,
                              fields: { enabled: app.enabled ? "false" : "true" },
                            },
                            {
                              label: "编辑",
                              dialog: `edit-merchant-app-${app.id}`,
                              divider: true,
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableWrap>
        <ListFooter total={props.apps.length} />
      </ListPanel>

      <FormDialog
        id="create-merchant-app"
        label="新建应用"
        description="创建后 app_key 仅显示一次。"
        action="/merchant/apps"
        submitLabel="创建"
      >
        <TextField label="应用名称" name="app_name" required />
        <TextField label="回调地址" name="notify_url" placeholder="https://" />
        <TextField
          label="IP 白名单（逗号分隔，可空）"
          name="allowed_ips"
          class="md:col-span-2"
        />
        <TextField label="备注" name="remark" maxlength={255} class="md:col-span-2" />
      </FormDialog>

      {props.apps.map((app) => (
        <FormDialog
          id={`edit-merchant-app-${app.id}`}
          label="编辑应用"
          action={`/merchant/apps/${app.id}/update`}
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
  );
}
