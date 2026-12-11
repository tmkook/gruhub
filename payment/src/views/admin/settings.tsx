import type { SettingRow } from "../../services/settings.service";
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

export function SettingsPage(props: {
  settings: SettingRow[];
  filters: { q?: string; enabled?: string };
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
          { label: "系统配置" },
        ]}
      />

      <ListPanel>
        <SimpleFilterBar action="/admin/settings" resetHref="/admin/settings">
          <FilterInput label="配置键 / 名称" name="q" value={props.filters.q} />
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
                  id="settings"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/settings/bulk-delete",
                      confirm: "确定删除选中的系统配置？",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="settings"
                columns={[
                  { key: "key", label: "键名" },
                  { key: "value", label: "配置值" },
                  { key: "status", label: "状态" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-setting">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope="settings">
            <thead>
              <tr>
                <th class="w-10 text-center">
                  <SelectAllCheckbox />
                </th>
                <th data-column="key">键名</th>
                <th>名称</th>
                <th data-column="value">配置值</th>
                <th>备注</th>
                <th data-column="status">状态</th>
                <th>创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.settings.length === 0 ? (
                <EmptyRow colSpan={8} text="暂无系统配置" />
              ) : (
                props.settings.map((setting) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={setting.id} />
                    </td>
                    <td data-column="key" class="font-mono text-xs">
                      {setting.key}
                    </td>
                    <td class="font-medium">{setting.name}</td>
                    <td data-column="value" class="font-mono text-xs">
                      {setting.value}
                    </td>
                    <td class="text-xs text-muted-foreground">
                      {setting.remark || "-"}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          setting.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={setting.enabled ? undefined : "secondary"}
                      >
                        {setting.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                    <td class="text-xs text-muted-foreground">
                      <div>{fmtTime(setting.created_at)}</div>
                      <small>{fmtTime(setting.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`setting-${setting.id}`}
                          items={[
                            { label: "编辑", dialog: `edit-setting-${setting.id}` },
                            {
                              label: setting.enabled ? "停用" : "启用",
                              action: `/admin/settings/${setting.id}/toggle`,
                              fields: {
                                enabled: setting.enabled ? "false" : "true",
                              },
                            },
                            {
                              label: "删除",
                              action: `/admin/settings/${setting.id}/delete`,
                              confirm: "确定删除该配置？",
                              tone: "danger",
                            },
                          ]}
                        />
                      ) : (
                        <RowActions
                          id={`setting-${setting.id}`}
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
        <ListFooter total={props.settings.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-setting"
            label="新建配置"
            description="配置修改后立即生效，无需重启服务。"
            action="/admin/settings"
            submitLabel="创建"
          >
            <TextField label="键名" name="key" maxlength={255} required />
            <TextField label="名称" name="name" maxlength={64} required />
            <TextField label="配置值" name="value" maxlength={128} required />
            <TextField label="备注" name="remark" maxlength={64} />
          </FormDialog>

          {props.settings.map((setting) => (
            <FormDialog
              id={`edit-setting-${setting.id}`}
              label="编辑配置"
              action={`/admin/settings/${setting.id}/update`}
              submitLabel="保存"
            >
              <TextField
                label="键名（不可修改）"
                name="key"
                value={setting.key}
                readonly
                class="md:col-span-2"
              />
              <TextField label="名称" name="name" value={setting.name} required />
              <TextField label="配置值" name="value" value={setting.value} required />
              <TextField label="备注" name="remark" value={setting.remark} />
              <SelectField
                label="状态"
                name="enabled"
                value={setting.enabled ? "true" : "false"}
                options={[
                  { value: "true", label: "启用" },
                  { value: "false", label: "停用" },
                ]}
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}
