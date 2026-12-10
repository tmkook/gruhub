import type { MerchantListResult } from "../../services/portal.service";
import { fmtTime, fmtAmount } from "../shared/orders";
import {
  BulkActions,
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterBar,
  FilterSelect,
  FilterInput,
  FormDialog,
  ListHeader,
  ListPanel,
  OpenDialogButton,
  Pager,
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  TableToolbar,
  TableWrap,
  TextField,
  hrefTemplate,
} from "../shared/ui";

export interface MerchantFilters {
  q?: string;
  id?: string;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  trash?: string;
  enabled?: string;
}

export function MerchantsPage(props: {
  result: MerchantListResult;
  filters: MerchantFilters;
  error?: string;
  canWrite?: boolean;
}) {
  const tpl = hrefTemplate("/admin/merchants", {
    q: props.filters.q,
    id: props.filters.id,
    created_from: props.filters.created_from,
    created_to: props.filters.created_to,
    updated_from: props.filters.updated_from,
    updated_to: props.filters.updated_to,
    trash: props.filters.trash,
    enabled: props.filters.enabled,
    limit: String(props.result.limit),
  });

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}

      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户" },
          { label: "商户管理" },
        ]}
      />

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="商户名称 / 登录名" name="q" value={props.filters.q} />}
          action="/admin/merchants"
          resetHref="/admin/merchants"
          id={props.filters.id}
          createdFrom={props.filters.created_from}
          createdTo={props.filters.created_to}
          trash={props.filters.trash}
          limit={props.result.limit}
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
                  id="merchants"
                  items={[
                    {
                      label: "批量删除",
                      action: "/admin/merchants/bulk-delete",
                      confirm: "确定删除选中的商户？删除后将无法登录。",
                      tone: "danger",
                    },
                  ]}
                />
              ) : null}
              <ColumnFilter
                id="merchants"
                columns={[
                  { key: "id", label: "ID" },
                  { key: "username", label: "登录名" },
                  { key: "full_name", label: "全称 / 简称" },
                  { key: "balance", label: "账面余额" },
                  { key: "status", label: "状态" },
                  { key: "created_at", label: "创建时间" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-merchant">
                新建
              </OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
        <table class="table data-table" data-column-scope="merchants">
          <thead>
            <tr>
              <th class="w-10 text-center">
                <SelectAllCheckbox />
              </th>
              <th data-column="id">ID</th>
              <th data-column="username">登录名</th>
              <th data-column="full_name">全称 / 简称</th>
              <th data-column="balance" class="text-right">账面余额</th>
              <th data-column="status">状态</th>
              <th data-column="created_at">创建时间</th>
              <th class="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {props.result.items.length === 0 ? (
              <EmptyRow colSpan={8} text="暂无商户" />
            ) : (
              props.result.items.map((row) => (
                <tr>
                  <td class="w-10 text-center">
                    <RowCheckbox value={row.id} />
                  </td>
                  <td data-column="id" class="text-muted-foreground">{row.id}</td>
                  <td data-column="username" class="font-medium">{row.username}</td>
                  <td data-column="full_name"><div>{row.full_name}</div><small>{row.short_name}</small></td>
                  <td data-column="balance" class="text-right tabular-nums">{fmtAmount(row.balance)} {row.currency}</td>
                  <td data-column="status">
                    <span
                      class={
                        row.enabled
                          ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                          : "badge inline-flex items-center gap-1.5"
                      }
                      data-variant={row.enabled ? undefined : "secondary"}
                    >
                      <span
                        class={`size-1.5 rounded-full ${row.enabled ? "bg-emerald-500" : "bg-neutral-400"}`}
                      />
                      {row.enabled ? "启用" : "停用"}
                    </span>
                  </td>
                  <td data-column="created_at" class="text-xs text-muted-foreground">
                    {fmtTime(row.created_at)}
                  </td>
                  <td class="text-right">
                    {props.canWrite ? (
                      <RowActions
                        id={`merchant-${row.id}`}
                        items={[
                          {
                            label: row.enabled ? "停用" : "启用",
                            action: `/admin/merchants/${row.id}/toggle`,
                            fields: { enabled: row.enabled ? "false" : "true" },
                          },
                          {
                            label: "详情 / 管理",
                            href: `/admin/merchants/${row.id}`,
                            divider: true,
                          },
                          {
                            label: "删除",
                            action: `/admin/merchants/${row.id}/delete`,
                            confirm: "确定删除该商户？删除后将无法登录。",
                            tone: "danger",
                          },
                        ]}
                      />
                    ) : (
                      <RowActions
                        id={`merchant-${row.id}`}
                        items={[
                          { label: "详情 / 管理", href: `/admin/merchants/${row.id}` },
                          { label: "删除", disabled: true, tone: "danger" },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableWrap>

      <Pager
        total={props.result.total}
        page={props.result.page}
        limit={props.result.limit}
        hrefTemplate={tpl}
      />
      </ListPanel>

      {props.canWrite ? (
        <FormDialog
          id="create-merchant"
          label="新建商户"
          description="创建后可使用该商户账号登录商户后台。"
          action="/admin/merchants"
          submitLabel="创建"
        >
          <TextField label="登录名" name="username" required />
          <TextField
            label="初始密码（≥8 位）"
            name="password"
            type="password"
            autocomplete="new-password"
            minlength={8}
            required
          />
          <TextField label="商户全称" name="full_name" required />
          <TextField label="简称" name="short_name" required />
          <TextField label="法人姓名" name="legal_name" required />
          <TextField label="法人手机" name="legal_phone" required />
          <TextField
            label="登录邮箱 / 法人邮箱"
            name="legal_email"
            type="email"
            required
          />
          <TextField label="结算币种" name="currency" value="USD" required />
          <TextField label="法人证件号" name="legal_idcard" required />
          <TextField label="法人地址" name="legal_address" required />
          <TextField label="营业执照号" name="legal_license" />
          <TextField label="身份证照片 URL" name="legal_idcard_photo" />
          <TextField label="营业执照照片 URL" name="legal_license_photo" />
          <SelectField
            label="主体类型"
            name="legal_entity_type"
            value="company"
            options={[
              { value: "company", label: "company" },
              { value: "personal", label: "personal" },
              { value: "individual", label: "individual" },
            ]}
          />
        </FormDialog>
      ) : null}
    </>
  );
}
