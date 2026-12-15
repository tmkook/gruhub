import type { checkoutOptions } from "../../modules/order/checkout";
import { ErrorAlert, ListHeader, ListPanel, NoticeAlert } from "./ui";

export function ManualOrderPage(props: Awaited<ReturnType<typeof checkoutOptions>> & {
  scope: "admin" | "merchant";
  amount: string;
  product?: string;
  error?: string;
  response?: unknown;
  payUrl?: string | null;
  merchantNo?: string;
  notifyUrl: string;
}) {
  const { scope, apps, app, choices, payUrl } = props;
  const href = `/${scope}/test-orders`;
  return (
    <>
      <ListHeader breadcrumbs={[{ label: "首页", href: "/" + scope }, { label: "手动建单" }]} />
      <ListPanel>
        <div class="grid max-w-2xl grid-cols-1 gap-4 p-4 text-left sm:p-5">
          <h2 class="text-base font-semibold">手动建单 · 代收</h2>
          <p class="text-sm text-muted-foreground break-all">
            使用真实通道，支付后正常结算。测试通知发送至 {props.notifyUrl}。
          </p>
          {props.error && <ErrorAlert message={props.error} />}
          {!app ? <ErrorAlert message="没有可用的商户应用，请先启用应用。" /> : (
            <>
              <form method="get" action={href}>
                <label class="grid grid-cols-1 gap-1.5 text-sm">商户应用
                  <select class="select h-10 w-full" name="app_id" onchange="this.form.requestSubmit()">
                    {apps.map((row) => (
                      <option value={row.app_id} selected={row.app_id === app.app_id}>
                        {row.merchant_name} · {row.app_name} · {row.app_id}
                      </option>
                    ))}
                  </select>
                </label>
                <noscript><button class="btn">切换应用</button></noscript>
              </form>
              <form method="post" action={href} class="grid grid-cols-1 gap-4"
                onsubmit="this.querySelector('button').disabled=true">
                <input type="hidden" name="app_id" value={app.app_id} />
                <input type="hidden" name="request_id" value={crypto.randomUUID()} />
                <label class="grid grid-cols-1 gap-1.5 text-sm">主通道编码
                  <select name="product_code" class="select h-10 w-full" required disabled={!choices.length}>
                    {!choices.length && <option value="">暂无授权的代收主通道</option>}
                    {choices.map((row) => (
                      <option value={row.code} selected={row.code === props.product}>{row.code} · {row.label}</option>
                    ))}
                  </select>
                </label>
                <label class="grid grid-cols-1 gap-1.5 text-sm">金额（分，100 分 = 1 {app.currency}）
                  <input name="amount" class="input h-10 w-full" type="number" min="1" max="2147483647"
                    step="1" value={props.amount} required />
                </label>
                <button class="btn justify-self-start" type="submit" disabled={!choices.length}>提交建单</button>
              </form>
            </>
          )}
          {props.response != null && (
            <section class="grid min-w-0 gap-3 border-t pt-4">
              {!props.error && <NoticeAlert message="建单成功，请核对返回结果。" />}
              <h3 class="font-medium">网关返回结果</h3>
              <div class="break-all text-sm">商户单号 {props.merchantNo}</div>
              {payUrl && /^https?:\/\//i.test(payUrl) &&
                <a class="text-primary underline" target="_blank" rel="noopener noreferrer" href={payUrl}>打开收银台</a>}
              <pre class="overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-4 text-xs">{JSON.stringify(props.response, null, 2)}</pre>
            </section>
          )}
        </div>
      </ListPanel>
    </>
  );
}
