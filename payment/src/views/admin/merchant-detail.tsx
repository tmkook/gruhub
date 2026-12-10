import type { Direction, merchant_apps, merchants } from "#database/schema";
import type { WalletAvailableRow } from "../../services/wallets.service";
import { DirectionTag, fmtAmount, fmtTime } from "../shared/orders";
import {
  EmptyRow,
  ErrorAlert,
  FormDialog,
  NoticeAlert,
  RowActions,
  SelectField,
  TableWrap,
  TextField,
} from "../shared/ui";

export type MerchantWalletRow = WalletAvailableRow;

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

export function MerchantDetailPage(props: {
  merchant: typeof merchants.$inferSelect;
  wallets: MerchantWalletRow[];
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

  return (
    <>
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
                {merchant.id} · {merchant.username}
              </p>
              <h2 class="text-lg font-semibold">{merchant.full_name}</h2>
              <p class="mt-1 text-sm text-muted-foreground">
                {merchant.short_name} · {merchant.legal_name} · {merchant.legal_phone}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <span
                class={
                  merchant.enabled
                    ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                    : "badge inline-flex items-center gap-1.5"
                }
                data-variant={merchant.enabled ? undefined : "secondary"}
              >
                {merchant.enabled ? "启用" : "停用"}
              </span>
              <a href="/admin/merchants" class="btn" data-variant="outline" data-size="sm">
                返回列表
              </a>
            </div>
          </div>
        </header>
        <section class="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
          <div>
            <div class="text-xs text-muted-foreground">登录邮箱</div>
            <div class="mt-0.5 font-medium break-all">{merchant.legal_email}</div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">主体类型</div>
            <div class="mt-0.5 font-medium">{merchant.legal_entity_type}</div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">证件号</div>
            <div class="mt-0.5 font-medium">{merchant.legal_idcard}</div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">创建时间</div>
            <div class="mt-0.5 font-medium">{fmtTime(merchant.created_at)}</div>
          </div>
        </section>
      </div>

      {props.canWrite ? (
        <>
          <div class="card">
            <header>
              <h2>商户资料</h2>
              <p>修改商户主体与联系方式，登录邮箱与密码在账号管理中维护。</p>
            </header>
            <section>
              <form method="post" action={`/admin/merchants/${merchant.id}/update`}>
                <div class="form-grid">
                  <TextField label="商户全称" name="full_name" value={merchant.full_name} required />
                  <TextField label="商户简称" name="short_name" value={merchant.short_name} required />
                  <TextField label="法人姓名" name="legal_name" value={merchant.legal_name} required />
                  <TextField label="法人手机" name="legal_phone" value={merchant.legal_phone} required />
                  <TextField label="法人邮箱（登录邮箱不随此修改）" name="legal_email" value={merchant.legal_email} required />                  <TextField label="法人证件号" name="legal_idcard" value={merchant.legal_idcard} required />
                  <TextField label="法人地址" name="legal_address" value={merchant.legal_address} required />
                  <TextField label="营业执照号" name="legal_license" value={merchant.legal_license ?? ""} />
                  <TextField label="身份证照片 URL" name="legal_idcard_photo" value={merchant.legal_idcard_photo ?? ""} />
                  <TextField label="营业执照照片 URL" name="legal_license_photo" value={merchant.legal_license_photo ?? ""} />
                  <SelectField
                    label="主体类型"
                    name="legal_entity_type"
                    value={merchant.legal_entity_type}
                    options={[
                      { value: "company", label: "company" },
                      { value: "personal", label: "personal" },
                      { value: "individual", label: "individual" },
                    ]}
                  />
                </div>
                <div class="mt-4 flex justify-end">
                  <button type="submit" class="btn">
                    保存资料
                  </button>
                </div>
              </form>
            </section>
          </div>

          <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div class="card">
              <header>
                <h2>添加应用</h2>
                <p>创建后 app_key 仅显示一次。</p>
              </header>
              <section>
                <form method="post" action={`/admin/merchants/${merchant.id}/apps`}>
                  <div class="form-grid">
                    <TextField label="应用名称" name="app_name" required />
                    <TextField label="回调地址" name="notify_url" placeholder="https://" />
                    <TextField
                      label="IP 白名单（逗号分隔，可空）"
                      name="allowed_ips"
                      class="md:col-span-2"
                    />
                  </div>
                  <div class="mt-4 flex justify-end">
                    <button type="submit" class="btn">
                      创建应用
                    </button>
                  </div>
                </form>
              </section>
            </div>

            <div class="card">
              <header><h2>授权主通道</h2><p>候选按方向和结算币种 {merchant.currency} 筛选。</p></header>
              <section class="grid gap-4">
                {directions.map((direction) => {
                  const label = direction === "payin" ? "代收" : "代付";
                  const candidates = props.productOptions[direction].filter((option) =>
                    !props.products.some((binding) => binding.product_id === option.id && binding.direction === direction));
                  return (
                    <div>
                      <h3 class="mb-2 font-medium">{label}</h3>
                      {candidates.length ? (
                        <form method="post" action={`/admin/merchants/${merchant.id}/products`}>
                          <input type="hidden" name="direction" value={direction} />
                          <div class="form-grid">
                            <SelectField id={`merchant-channel-${direction}`} label={`${label}主通道`} name="product_id" required
                              options={[{ value: "", label: "请选择主通道" }, ...candidates.map((product) => ({
                                value: String(product.id), label: `${product.code} · ${product.name}`,
                              }))]} />
                            <MerchantRateFields />
                          </div>
                          <div class="mt-2 flex justify-end"><button type="submit" class="btn">授权{label}主通道</button></div>
                        </form>
                      ) : <p class="text-sm text-muted-foreground">暂无可授权的{label}主通道。</p>}
                    </div>
                  );
                })}
              </section>
            </div>
          </div>
        </>
      ) : null}

      <div class="card">
        <header>
          <h2>钱包</h2>
          <p>充值 / 调账由管理员操作，金额单位为分。</p>
        </header>
        <section>
          <TableWrap plain>
            <table class="table data-table">
              <thead>
                <tr>
                  <th>币种</th>
                  <th class="text-right">可用余额</th>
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
                        <span
                          class={
                            wallet.enabled
                              ? "badge bg-emerald-50 text-emerald-700"
                              : "badge"
                          }
                          data-variant={wallet.enabled ? undefined : "secondary"}
                        >
                          {wallet.enabled ? "启用" : "停用"}
                        </span>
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
                              },
                            ]}
                          />
                        ) : (
                          <RowActions
                            id={`merchant-wallet-${wallet.id}`}
                            items={[{ label: "充值", disabled: true }]}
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
            <a
              href={`/admin/apps?merchant_id=${merchant.id}`}
              class="btn"
              data-variant="outline"
              data-size="sm"
            >
              应用管理
            </a>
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
                        <span
                          class={
                            app.enabled
                              ? "badge bg-emerald-50 text-emerald-700"
                              : "badge"
                          }
                          data-variant={app.enabled ? undefined : "secondary"}
                        >
                          {app.enabled ? "启用" : "停用"}
                        </span>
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
              <p>商户费率以本表为准。</p>
            </div>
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
                      <td><DirectionTag direction={product.direction} /></td>
                      <td class="text-right tabular-nums">{product.fee_rate}</td>
                      <td class="text-right tabular-nums">{product.fee_fixed}</td>
                      <td>
                        <span
                          class={
                            product.enabled
                              ? "badge bg-emerald-50 text-emerald-700"
                              : "badge"
                          }
                          data-variant={product.enabled ? undefined : "secondary"}
                        >
                          {product.enabled ? "启用" : "停用"}
                        </span>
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
                                confirm: "确定解绑该产品？",
                                tone: "danger",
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
                  label="充值金额（分）"
                  name="amount"
                  type="number"
                  value="0"
                  required
                />
                <TextField label="备注" name="remark" value="后台充值" />
              </FormDialog>
              <FormDialog
                id={`adjust-wallet-${wallet.id}`}
                label={`调账 · ${wallet.currency}`}
                description="正数增加余额，负数扣减余额。"
                action={`/admin/merchants/${merchant.id}/adjust`}
                submitLabel="确认调账"
              >
                <input type="hidden" name="currency" value={wallet.currency} />
                <TextField label="调账金额（分）" name="amount" type="number" required />
                <TextField label="备注" name="remark" value="人工调整" required />
              </FormDialog>
            </>
          ))}
        </>
      ) : null}
      {props.canWrite && props.products.map((binding) => (
        <FormDialog id={`merchant-product-edit-${binding.id}`}
          label={`编辑${binding.direction === "payin" ? "代收" : "代付"}费率 · ${binding.name ?? binding.code ?? binding.product_id}`}
          action={`/admin/merchants/${merchant.id}/products/${binding.id}/rates`}>
          <MerchantRateFields binding={binding} />
        </FormDialog>
      ))}
    </>
  );
}

function MerchantRateFields(props: { binding?: MerchantProductRow }) {
  return (
    <>
      <TextField label="费率（bp）" name="fee_rate" type="number" value={String(props.binding?.fee_rate ?? 100)} required />
      <TextField label="固定费（分）" name="fee_fixed" type="number" value={String(props.binding?.fee_fixed ?? 0)} required />
    </>
  );
}
