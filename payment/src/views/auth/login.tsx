export function LoginPage(props: {
  action: string;
  title: string;
  error?: string;
}) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches){document.documentElement.classList.add("dark")}})()',
          }}
        />
        <link rel="stylesheet" href="/static/themes/vega.css" />
      </head>
      <body class="flex min-h-screen items-center justify-center bg-muted/40 p-6">
        <div class="w-full max-w-sm">
          <div class="mb-6 flex flex-col items-center gap-3">
            <div class="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-indigo-500 text-base font-bold text-white">
              PG
            </div>
            <div class="text-center">
              <h1 class="text-lg font-semibold">{props.title}</h1>
              <p class="mt-1 text-sm text-muted-foreground">
                Payment Gateway 运营平台
              </p>
            </div>
          </div>

          <div class="card">
            <section>
              <form method="post" action={props.action} class="space-y-4">
                <div role="group" class="field">
                  <label class="label" for="email">
                    邮箱
                  </label>
                  <input
                    class="input"
                    id="email"
                    name="email"
                    type="email"
                    placeholder="you@example.com"
                    autocomplete="username"
                    required
                  />
                </div>

                <div role="group" class="field">
                  <label class="label" for="password">
                    密码
                  </label>
                  <input
                    class="input"
                    id="password"
                    name="password"
                    type="password"
                    placeholder="••••••••"
                    autocomplete="current-password"
                    required
                  />
                </div>

                {props.error ? (
                  <div class="alert" data-variant="destructive" role="alert">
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
                      <line x1="12" x2="12" y1="8" y2="12" />
                      <line x1="12" x2="12.01" y1="16" y2="16" />
                    </svg>
                    <section>{props.error}</section>
                  </div>
                ) : null}

                <button type="submit" class="btn w-full">
                  登录
                </button>
              </form>
            </section>
          </div>
        </div>
      </body>
    </html>
  );
}

export function OtpLoginPage(props: {
  action: string;
  title: string;
  error?: string;
}) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches){document.documentElement.classList.add("dark")}})()',
          }}
        />
        <link rel="stylesheet" href="/static/themes/vega.css" />
      </head>
      <body class="flex min-h-screen items-center justify-center bg-muted/40 p-6">
        <div class="w-full max-w-sm">
          <div class="mb-6 flex flex-col items-center gap-3">
            <div class="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-indigo-500 text-base font-bold text-white">
              PG
            </div>
            <div class="text-center">
              <h1 class="text-lg font-semibold">{props.title}</h1>
              <p class="mt-1 text-sm text-muted-foreground">
                请输入身份验证器中的 6 位动态验证码
              </p>
            </div>
          </div>

          <div class="card">
            <section>
              <form method="post" action={props.action} class="space-y-4">
                <div role="group" class="field">
                  <label class="label" for="code">
                    验证码
                  </label>
                  <input
                    class="input text-center text-lg tracking-[0.5em]"
                    id="code"
                    name="code"
                    type="text"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    maxlength={6}
                    pattern="[0-9]{6}"
                    placeholder="000000"
                    autofocus
                    required
                  />
                </div>

                {props.error ? (
                  <div class="alert" data-variant="destructive" role="alert">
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
                      <line x1="12" x2="12" y1="8" y2="12" />
                      <line x1="12" x2="12.01" y1="16" y2="16" />
                    </svg>
                    <section>{props.error}</section>
                  </div>
                ) : null}

                <button type="submit" class="btn w-full">
                  验证并登录
                </button>
              </form>
            </section>
          </div>
        </div>
      </body>
    </html>
  );
}
