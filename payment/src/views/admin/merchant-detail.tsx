import type { Direction, merchant_apps, merchants } from "#database/schema";
import type { WalletAvailableRow } from "../../services/wallets.service";
import { DirectionTag, fmtAmount, fmtTime } from "../shared/orders";
import {
  EmptyRow,
  ErrorAlert,
  FormDialog,
  ListHeader,
  NoticeAlert,
  OpenDialogButton,
  RowActions,
  SelectField,
  StatusBadge,
  TableWrap,
  TextField,
} from "../shared/ui";

export interface MerchantProductRow {
  id: number;
  product_id: number;
  code: string | null;
  name: string | null;
  direction: string;
  fee_rate: number;
  fee_fixed: number;
  enabled: boolean;
}

const ENTITY_TYPE_OPTIONS = [
  { value: "company", label: "企业 (company)" },
  { value: "personal", label: "个人 (personal)" },
  { value: "individual", label: "个体 (individual)" },
];

export function MerchantDetailPage(props: {
  merchant: typeof merchants.$inferSelect;
  wallets: WalletAvailableRow[];
  apps: Array<typeof merchant_apps.$inferSelect>;
  products: MerchantProductRow[];
  productOptions: Record<Direction, Array<{ id: number; code: string; name: string }>>;
  secret?: { app_id: string; app_key: string } | null;
  error?: string;
  notice?: string;
  canWrite?: boolean;
}) {
  const { merchant } = props;
  const directions = ["payin", "payout"] as const;
  const availableOptions = {
    payin: props.productOptions.payin.filter(
      (option) => !props.products.some((b) => b.product_id === option.id && b.direction === "payin"),
    ),
    payout: props.productOptions.payout.filter(
      (option) => !props.products.some((b) => b.product_id === option.id && b.direction === "payout"),
    ),
  };

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "商户管理" },
          { label: "商户列表", href: "/admin/merchants" },
          { label: merchant.short_name },
        ]}
        actions={
          <div class="flex items-center gap-2">
            {props.canWrite ? (
              <OpenDialogButton
                dialogId="edit-merchant-profile"
                variant="outline"
                size="sm"
                hideIcon
              >
                编辑资料
              </OpenDialogButton>
            ) : null}
            <a href="/admin/merchants" class="btn" data-variant="outline" data-size="sm">
              返回列表
            </a>
          </div>
        }
      />

      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}
      {props.secret ? (
        <NoticeAlert
          message={`应用已生成：app_id = ${props.secret.app_id}，app_key = ${props.secret.app_key}。密钥仅显示这一次，请立即保存。`}
        />
      ) : null}

      <div class="card">
        <header>
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="text-xs text-muted-foreground">
                #{merchant.id} · {merchant.username}
              </p>
              <h2 class="text-lg font-semibold">{merchant.full_name}</h2>
              <p class="mt-1 text-sm text-muted-foreground">
                {merchant.short_name} · {merchant.legal_name} · {merchant.legal_phone}
              </p>
            </div>
            <StatusBadge enabled={merchant.enabled} />
          </div>
        </header>
        <section class="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
          <div>
            <div class="text-xs text-muted-foreground">登录邮箱</div>
            <div class="mt-0.5 font-medium break-all">{merchant.legal_email}</div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">结算币种 / 主体类型</div>
            <div class="mt-0.5 font-medium">
              {merchant.currency} · {merchant.legal_entity_type}
            </div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">证件号</div>
            <div class="mt-0.5 font-medium">{merchant.legal_idcard}</div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">创建时间</div>
            <div class="mt-0.5 font-medium">{fmtTime(merchant.created_at)}</div>
          </div>
          <div class="col-span-2">
            <div class="text-xs text-muted-foreground">法人地址</div>
            <div class="mt-0.5 font-medium">{merchant.legal_address}</div>
          </div>
          <div class="col-span-2">
            <div class="text-xs text-muted-foreground">营业执照号</div>
            <div class="mt-0.5 font-medium">{merchant.legal_license || "-"}</div>
          </div>
        </section>
      </div>

      <div id="wallet" class="card scroll-mt-20">
        <header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>钱包</h2>
              <p>查看账面余额、未结算金额和可用额度。</p>
            </div>
            <a
              href={`/admin/bills?merchant_id=${merchant.id}`}
              class="btn"
              data-variant="outline"
              data-size="sm"
            >
              账单流水
            </a>
          </div>
        </header>
        <section>
          <TableWrap plain>
            <table class="table data-table">
              <thead>
                <tr>
                  <th>币种</th>
                  <th class="text-right">账面余额</th>
                  <th class="text-right">未结算代收</th>
                  <th class="text-right">未结算代付</th>
                  <th class="text-right">可用额度</th>
                  <th>状态</th>
                  <th class="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.wallets.length === 0 ? (
                  <EmptyRow colSpan={7} text="暂无钱包" />
                ) : (
                  props.wallets.map((wallet) => (
                    <tr>
                      <td class="font-medium">{wallet.currency}</td>
                      <td class="text-right tabular-nums">{fmtAmount(wallet.balance)}</td>
                      <td class="text-right tabular-nums">
                        {fmtAmount(wallet.unsettled_payin)}
                      </td>
                      <td class="text-right tabular-nums">
                        {fmtAmount(wallet.unsettled_payout)}
                      </td>
                      <td class="text-right tabular-nums font-medium">
                        {fmtAmount(wallet.available)}
                      </td>
                      <td>
                        <StatusBadge enabled={wallet.enabled} />
                      </td>
                      <td class="text-right">
                        {props.canWrite ? (
                          <RowActions
                            id={`merchant-wallet-${wallet.id}`}
                            items={[
                              { label: "充值", dialog: `recharge-wallet-${wallet.id}` },
                              { label: "调账", dialog: `adjust-wallet-${wallet.id}` },
                              {
                                label: "流水",
                                href: `/admin/bills?merchant_id=${merchant.id}`,
                                divider: true,
                              },
                            ]}
                          />
                        ) : (
                          <RowActions
                            id={`merchant-wallet-${wallet.id}`}
                            items={[{ label: "流水", href: `/admin/bills?merchant_id=${merchant.id}` }]}
                          />
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableWrap>
        </section>
      </div>

      <div class="card">
        <header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>应用</h2>
              <p>共 {props.apps.length} 个应用</p>
            </div>
            <div class="flex items-center gap-2">
              {props.canWrite ? (
                <OpenDialogButton dialogId="create-merchant-app" size="sm">
                  新建应用
                </OpenDialogButton>
              ) : null}
              <a
                href={`/admin/apps?merchant_id=${merchant.id}`}
                class="btn"
                data-variant="outline"
                data-size="sm"
              >
                应用管理
              </a>
            </div>
          </div>
        </header>
        <section>
          <TableWrap plain>
            <table class="table data-table">
              <thead>
                <tr>
                  <th>应用 ID</th>
                  <th>名称</th>
                  <th>回调地址</th>
                  <th>IP 白名单</th>
                  <th>状态</th>
                  <th>创建时间</th>
                </tr>
              </thead>
              <tbody>
                {props.apps.length === 0 ? (
                  <EmptyRow colSpan={6} text="暂无应用" />
                ) : (
                  props.apps.map((app) => (
                    <tr>
                      <td class="font-mono text-xs">{app.app_id}</td>
                      <td class="font-medium">{app.app_name}</td>
                      <td class="max-w-64 truncate text-xs text-muted-foreground">
                        {app.notify_url ?? "-"}
                      </td>
                      <td class="text-xs text-muted-foreground">
                        {app.allowed_ips?.join(", ") || "不限制"}
                      </td>
                      <td>
                        <StatusBadge enabled={app.enabled} />
                      </td>
                      <td class="text-xs text-muted-foreground">
                        {fmtTime(app.created_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableWrap>
        </section>
      </div>

      <div class="card">
        <header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>已授权主通道</h2>
              <p>商户费率以本表为准，候选按方向与结算币种 {merchant.currency} 筛选。</p>
            </div>
            {props.canWrite ? (
              <div class="flex flex-wrap items-center gap-2">
                <OpenDialogButton dialogId="bind-merchant-payin" size="sm">
                  授权代收
                </OpenDialogButton>
                <OpenDialogButton dialogId="bind-merchant-payout" variant="outline" size="sm">
                  授权代付
                </OpenDialogButton>
              </div>
            ) : null}
          </div>
        </header>
        <section>
          <TableWrap plain>
            <table class="table data-table">
              <thead>
                <tr>
                  <th>主通道</th>
                  <th>方向</th>
                  <th class="text-right">费率(bp)</th>
                  <th class="text-right">固定费(分)</th>
                  <th>状态</th>
                  <th class="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.products.length === 0 ? (
                  <EmptyRow colSpan={6} text="暂无授权主通道" />
                ) : (
                  props.products.map((product) => (
                    <tr>
                      <td class="font-medium">
                        {product.code ?? "-"} · {product.name ?? "-"}
                      </td>
                      <td>
                        <DirectionTag direction={product.direction} />
                      </td>
                      <td class="text-right tabular-nums">{product.fee_rate}</td>
                      <td class="text-right tabular-nums">{product.fee_fixed}</td>
                      <td>
                        <StatusBadge enabled={product.enabled} />
                      </td>
                      <td class="text-right">
                        {props.canWrite ? (
                          <RowActions
                            id={`merchant-product-${product.id}`}
                            items={[
                              { label: "编辑费率", dialog: `merchant-product-edit-${product.id}` },
                              {
                                label: "解绑",
                                action: `/admin/merchants/${merchant.id}/products/${product.id}/delete`,
                                confirm: "确定解绑该主通道？",
                                tone: "danger",
                                divider: true,
                              },
                            ]}
                          />
                        ) : (
                          <span class="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableWrap>
        </section>
      </div>

      {props.canWrite ? (
        <>
          <FormDialog
            id="edit-merchant-profile"
            label="编辑商户资料"
            description="修改商户主体与联系方式，登录邮箱与密码在账号管理中维护。"
            action={`/admin/merchants/${merchant.id}/update`}
            submitLabel="保存资料"
          >
            <TextField id="detail-full-name" label="商户全称" name="full_name" value={merchant.full_name} required />
            <TextField id="detail-short-name" label="商户简称" name="short_name" value={merchant.short_name} required />
            <TextField id="detail-legal-name" label="法人姓名" name="legal_name" value={merchant.legal_name} required />
            <TextField id="detail-legal-phone" label="法人手机" name="legal_phone" value={merchant.legal_phone} required />
            <TextField id="detail-legal-email" label="法人邮箱" name="legal_email" type="email" value={merchant.legal_email} required />
            <TextField id="detail-legal-idcard" label="法人证件号" name="legal_idcard" value={merchant.legal_idcard} required />
            <TextField id="detail-legal-address" label="法人地址" name="legal_address" value={merchant.legal_address} required />
            <TextField id="detail-legal-license" label="营业执照号" name="legal_license" value={merchant.legal_license ?? ""} />
            <TextField id="detail-idcard-photo" label="身份证照片 URL" name="legal_idcard_photo" value={merchant.legal_idcard_photo ?? ""} />
            <TextField id="detail-license-photo" label="营业执照照片 URL" name="legal_license_photo" value={merchant.legal_license_photo ?? ""} />
            <SelectField
              id="detail-entity-type"
              label="主体类型"
              name="legal_entity_type"
              value={merchant.legal_entity_type}
              options={ENTITY_TYPE_OPTIONS}
            />
          </FormDialog>

          <FormDialog
            id="create-merchant-app"
            label="新建商户应用"
            description="创建后 app_key 仅显示一次，请妥善保存。"
            action={`/admin/merchants/${merchant.id}/apps`}
            submitLabel="创建应用"
          >
            <TextField id="detail-app-name" label="应用名称" name="app_name" required />
            <TextField id="detail-app-notify" label="回调地址" name="notify_url" placeholder="https://" />
            <TextField
              id="detail-app-ips"
              label="IP 白名单（逗号分隔，可空）"
              name="allowed_ips"
              class="md:col-span-2"
            />
          </FormDialog>

          {directions.map((direction) => {
            const label = direction === "payin" ? "代收" : "代付";
            const candidates = availableOptions[direction];
            return (
              <FormDialog
                id={`bind-merchant-${direction}`}
                label={`授权${label}主通道`}
                description={
                  candidates.length > 0
                    ? `仅列出支持 ${merchant.currency} ${label}的可用主通道。`
                    : `暂无可授权的${label}主通道。`
                }
                action={`/admin/merchants/${merchant.id}/products`}
                submitLabel={`授权${label}主通道`}
                submitDisabled={candidates.length === 0}
              >
                <input type="hidden" name="direction" value={direction} />
                <SelectField
                  id={`merchant-channel-${direction}`}
                  label={`${label}主通道`}
                  name="product_id"
                  required
                  options={
                    candidates.length > 0
                      ? [
                          { value: "", label: "请选择主通道" },
                          ...candidates.map((product) => ({
                            value: String(product.id),
                            label: `${product.code} · ${product.name}`,
                          })),
                        ]
                      : [{ value: "", label: `无可授权${label}主通道` }]
                  }
                />
                <MerchantRateFields prefix={`bind-${direction}`} />
              </FormDialog>
            );
          })}

          {props.wallets.map((wallet) => (
            <>
              <FormDialog
                id={`recharge-wallet-${wallet.id}`}
                label={`充值 · ${wallet.currency}`}
                description="按分入账，生成充值流水。"
                action={`/admin/merchants/${merchant.id}/recharge`}
                submitLabel="确认充值"
              >
                <input type="hidden" name="currency" value={wallet.currency} />
                <TextField
                  id={`recharge-amount-${wallet.id}`}
                  label="充值金额（分）"
                  name="amount"
                  type="number"
                  value="0"
                  required
                />
                <TextField
                  id={`recharge-remark-${wallet.id}`}
                  label="备注"
                  name="remark"
                  value="后台充值"
                />
              </FormDialog>
              <FormDialog
                id={`adjust-wallet-${wallet.id}`}
                label={`调账 · ${wallet.currency}`}
                description="正数增加余额，负数扣减余额。"
                action={`/admin/merchants/${merchant.id}/adjust`}
                submitLabel="确认调账"
              >
                <input type="hidden" name="currency" value={wallet.currency} />
                <TextField
                  id={`adjust-amount-${wallet.id}`}
                  label="调账金额（分）"
                  name="amount"
                  type="number"
                  required
                />
                <TextField
                  id={`adjust-remark-${wallet.id}`}
                  label="备注"
                  name="remark"
                  value="人工调整"
                  required
                />
              </FormDialog>
            </>
          ))}

          {props.products.map((binding) => (
            <FormDialog
              id={`merchant-product-edit-${binding.id}`}
              label={`编辑${binding.direction === "payin" ? "代收" : "代付"}费率 · ${binding.name ?? binding.code ?? binding.product_id}`}
              action={`/admin/merchants/${merchant.id}/products/${binding.id}/rates`}
              submitLabel="保存"
            >
              <MerchantRateFields prefix={`edit-${binding.id}`} binding={binding} />
            </FormDialog>
          ))}
        </>
      ) : null}
    </>
  );
}

function MerchantRateFields(props: { prefix: string; binding?: MerchantProductRow }) {
  return (
    <>
      <TextField
        id={`${props.prefix}-fee-rate`}
        label="费率（bp）"
        name="fee_rate"
        type="number"
        value={String(props.binding?.fee_rate ?? 100)}
        required
      />
      <TextField
        id={`${props.prefix}-fee-fixed`}
        label="固定费（分）"
        name="fee_fixed"
        type="number"
        value={String(props.binding?.fee_fixed ?? 0)}
        required
      />
    </>
  );
}
