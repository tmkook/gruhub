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
  NoticeAlert,
  OpenDialogButton,
  Pager,
  RowActions,
  RowCheckbox,
  SelectAllCheckbox,
  SelectField,
  StatusBadge,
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

const ENTITY_TYPE_OPTIONS = [
  { value: "company", label: "企业 (company)" },
  { value: "personal", label: "个人 (personal)" },
  { value: "individual", label: "个体 (individual)" },
];

export function MerchantsPage(props: {
  result: MerchantListResult;
  filters: MerchantFilters;
  currencies: string[];
  error?: string;
  notice?: string;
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
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户管理" },
          { label: "商户列表" },
        ]}
      />
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <ListPanel>
        <FilterBar
          primary={<FilterInput label="商户名称 / 登录名" name="q" value={props.filters.q} />}
          action="/admin/merchants"
          resetHref="/admin/merchants"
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
                  { key: "username", label: "登录名" },
                  { key: "full_name", label: "全称 / 简称" },
                  { key: "balance", label: "账面余额" },
                  { key: "status", label: "状态" },
                  { key: "created_at", label: "创建时间 / 更新时间" },
                ]}
              />
            </>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-merchant">新建</OpenDialogButton>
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
                <th data-column="username">登录名</th>
                <th data-column="full_name">全称 / 简称</th>
                <th data-column="balance" class="text-right">账面余额</th>
                <th data-column="status">状态</th>
                <th data-column="created_at">创建时间 / 更新时间</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.result.items.length === 0 ? (
                <EmptyRow colSpan={7} text="暂无商户" />
              ) : (
                props.result.items.map((row) => (
                  <tr>
                    <td class="w-10 text-center">
                      <RowCheckbox value={row.id} />
                    </td>
                    <td data-column="username" class="font-medium">{row.username}</td>
                    <td data-column="full_name">
                      <div>{row.full_name}</div>
                      <small class="text-muted-foreground">{row.short_name}</small>
                    </td>
                    <td data-column="balance" class="text-right tabular-nums">
                      {fmtAmount(row.balance)} {row.currency}
                    </td>
                    <td data-column="status">
                      <StatusBadge enabled={row.enabled} />
                    </td>
                    <td data-column="created_at" class="text-xs text-muted-foreground">
                      <div>{fmtTime(row.created_at)}</div>
                      <small>{fmtTime(row.updated_at)}</small>
                    </td>
                    <td class="text-right">
                      {props.canWrite ? (
                        <RowActions
                          id={`merchant-${row.id}`}
                          items={[
                            {
                              label: "详情 / 管理",
                              href: `/admin/merchants/${row.id}`,
                            },
                            {
                              label: "编辑资料",
                              dialog: `edit-merchant-${row.id}`,
                            },
                            {
                              label: row.enabled ? "停用" : "启用",
                              action: `/admin/merchants/${row.id}/toggle`,
                              fields: { enabled: row.enabled ? "false" : "true" },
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
        <>
          <FormDialog
            id="create-merchant"
            label="新建商户"
            description="创建后可使用该商户账号登录商户后台。"
            action="/admin/merchants"
            submitLabel="创建"
          >
            <TextField label="登录名" name="username" required />
            <TextField
              label="初始密码（≥6 位）"
              name="password"
              type="password"
              autocomplete="new-password"
              minlength={6}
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
            <SelectField
              label="结算币种"
              name="currency"
              value={props.currencies[0] ?? "CNY"}
              options={props.currencies.map((code) => ({ value: code, label: code }))}
              required
            />
            <TextField label="法人证件号" name="legal_idcard" required />
            <TextField label="法人地址" name="legal_address" required />
            <TextField label="营业执照号" name="legal_license" />
            <TextField label="身份证照片 URL" name="legal_idcard_photo" />
            <TextField label="营业执照照片 URL" name="legal_license_photo" />
            <SelectField
              label="主体类型"
              name="legal_entity_type"
              value="company"
              options={ENTITY_TYPE_OPTIONS}
            />
          </FormDialog>

          {props.result.items.map((row) => (
            <FormDialog
              id={`edit-merchant-${row.id}`}
              label={`编辑商户 · ${row.short_name}`}
              description="修改商户主体与联系方式，登录邮箱与密码在账号管理中维护。"
              action={`/admin/merchants/${row.id}/update`}
              submitLabel="保存"
            >
              <input type="hidden" name="return_to" value="/admin/merchants" />
              <TextField id={`m-${row.id}-full`} label="商户全称" name="full_name" value={row.full_name} required />
              <TextField id={`m-${row.id}-short`} label="商户简称" name="short_name" value={row.short_name} required />
              <TextField id={`m-${row.id}-lname`} label="法人姓名" name="legal_name" value={row.legal_name} required />
              <TextField id={`m-${row.id}-phone`} label="法人手机" name="legal_phone" value={row.legal_phone} required />
              <TextField id={`m-${row.id}-email`} label="法人邮箱" name="legal_email" type="email" value={row.legal_email} required />
              <TextField id={`m-${row.id}-idcard`} label="法人证件号" name="legal_idcard" value={row.legal_idcard} required />
              <TextField id={`m-${row.id}-addr`} label="法人地址" name="legal_address" value={row.legal_address} required />
              <TextField id={`m-${row.id}-lic`} label="营业执照号" name="legal_license" value={row.legal_license ?? ""} />
              <TextField id={`m-${row.id}-idp`} label="身份证照片 URL" name="legal_idcard_photo" value={row.legal_idcard_photo ?? ""} />
              <TextField id={`m-${row.id}-licp`} label="营业执照照片 URL" name="legal_license_photo" value={row.legal_license_photo ?? ""} />
              <SelectField
                id={`m-${row.id}-type`}
                label="主体类型"
                name="legal_entity_type"
                value={row.legal_entity_type}
                options={ENTITY_TYPE_OPTIONS}
              />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}
