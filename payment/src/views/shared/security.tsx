import type { Child } from "hono/jsx";
import { OtpInput } from "./otp";
import { ErrorAlert, NoticeAlert } from "./ui";

export type TotpSetup = {
  qrDataUrl: string;
  secret: string;
  backupCodes: string[];
};

function StatusBadge({ enabled }: { enabled?: boolean }) {
  if (enabled) {
    return (
      <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
        <span class="size-1.5 rounded-full bg-emerald-500" />
        已启用
      </span>
    );
  }
  return (
    <span class="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
      <span class="size-1.5 rounded-full bg-muted-foreground/50" />
      未启用
    </span>
  );
}

function HintAlert({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning";
  children: Child;
}) {
  if (tone === "warning") {
    return (
      <div class="alert border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </svg>
        <section>{children}</section>
      </div>
    );
  }
  return (
    <div class="alert">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
      <section>{children}</section>
    </div>
  );
}

export function SecurityPage(props: {
  totpEnabled?: boolean;
  totpEnableAction: string;
  totpDisableAction: string;
  totpVerifyAction: string;
  totpSetup?: TotpSetup;
  error?: string;
  notice?: string;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <div class="card">
        <header>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="flex-1">两步验证</h2>
            {props.totpSetup ? (
              <span class="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                <span class="size-1.5 rounded-full bg-amber-500" />
                绑定进行中
              </span>
            ) : (
              <StatusBadge enabled={props.totpEnabled} />
            )}
          </div>
          <p>
            绑定身份验证器后，登录时需输入动态验证码，防止密码泄露导致的未授权访问。
          </p>
        </header>

        <section class="space-y-6">
          {props.totpSetup ? (
            <>
              {/* 步骤 1：绑定身份验证器 */}
              <div class="space-y-3">
                <h3 class="text-sm font-medium">步骤 1：绑定身份验证器</h3>
                <p class="text-xs text-muted-foreground">
                  使用 Google Authenticator、Authy、1Password 等应用扫描二维码，或手动输入密钥。
                </p>

                <div class="flex flex-col gap-5 sm:flex-row sm:items-start">
                  <img
                    class="h-40 w-40 shrink-0 rounded-lg border bg-white p-2 dark:bg-white"
                    src={props.totpSetup.qrDataUrl}
                    alt="TOTP 二维码"
                  />
                  <div class="min-w-0 flex-1 space-y-4">
                    <div>
                      <p class="text-xs font-medium text-muted-foreground">
                        密钥（手动输入）
                      </p>
                      <code class="mt-1 block rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs break-all">
                        {props.totpSetup.secret}
                      </code>
                    </div>

                    {props.totpSetup.backupCodes.length > 0 ? (
                      <div class="max-w-sm space-y-3">
                        <HintAlert tone="warning">
                          共 {props.totpSetup.backupCodes.length} 个一次性备用验证码，
                          身份验证器不可用时使用。下载后请妥善保管，此页面关闭后不再显示。
                        </HintAlert>
                        <button
                          type="button"
                          class="btn"
                          data-variant="outline"
                          data-backup-codes={JSON.stringify(
                            props.totpSetup.backupCodes,
                          )}
                          onclick={
                            "var codes=JSON.parse(this.getAttribute('data-backup-codes')||'[]');" +
                            "var blob=new Blob(['两步验证备用验证码\\n下载时间: '+new Date().toLocaleString()+'\\n\\n'+codes.join('\\n')],{type:'text/plain'});" +
                            "var a=document.createElement('a');" +
                            "a.href=URL.createObjectURL(blob);" +
                            "a.download='backup-codes-'+new Date().toISOString().slice(0,10)+'.txt';" +
                            "document.body.appendChild(a);a.click();document.body.removeChild(a);" +
                            "URL.revokeObjectURL(a.href);"
                          }
                        >
                          <svg
                            class="size-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="7 10 12 15 17 10" />
                            <line x1="12" x2="12" y1="15" y2="3" />
                          </svg>
                          下载备用验证码
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* 步骤 2：验证 */}
              <div class="space-y-4 border-t pt-6">
                <h3 class="text-sm font-medium">步骤 2：输入验证码</h3>
                <p class="text-xs text-muted-foreground">
                  打开身份验证器，输入 6 位动态验证码完成绑定。
                </p>
                <form
                  method="post"
                  action={props.totpVerifyAction}
                  class="space-y-4"
                >
                  <OtpInput name="code" id="code" />
                  <div class="flex justify-start">
                    <button type="submit" class="btn">
                      验证并启用
                    </button>
                  </div>
                </form>
              </div>
            </>
          ) : props.totpEnabled ? (
            <div class="space-y-4">
              <div class="max-w-sm">
                <HintAlert>
                  两步验证已启用。每次登录时会要求输入 6 位动态验证码。关闭后登录将退回纯密码模式。
                </HintAlert>
              </div>
              <form
                method="post"
                action={props.totpDisableAction}
                class="space-y-4"
              >
                <div role="group" class="field max-w-sm">
                  <label class="label" for="totp_password">
                    当前密码<span class="text-destructive">*</span>
                  </label>
                  <input
                    class="input"
                    id="totp_password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    required
                  />
                </div>
                <div class="flex justify-start">
                  <button type="submit" class="btn" data-variant="destructive">
                    关闭两步验证
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div class="space-y-4">
              <div class="max-w-sm">
                <HintAlert>
                  两步验证尚未启用。开启后需先验证当前密码，再扫码绑定身份验证器应用。
                </HintAlert>
              </div>
              <form
                method="post"
                action={props.totpEnableAction}
                class="space-y-4"
              >
                <div role="group" class="field max-w-sm">
                  <label class="label" for="totp_password">
                    当前密码<span class="text-destructive">*</span>
                  </label>
                  <input
                    class="input"
                    id="totp_password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    required
                  />
                </div>
                <div class="flex justify-start">
                  <button type="submit" class="btn">
                    开启两步验证
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
