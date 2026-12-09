import { ErrorAlert, NoticeAlert } from "./ui";

export function PasswordPage(props: {
  action: string;
  error?: string;
  notice?: string;
}) {
  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <div class="card">
        <header>
          <h2>修改密码</h2>
          <p>修改成功后当前账号的其他会话将失效。</p>
        </header>
        <section>
          <form method="post" action={props.action}>
            <div class="space-y-4">
              <div role="group" class="field max-w-sm">
                <label class="label" for="current_password">
                  当前密码<span class="text-destructive">*</span>
                </label>
                <input
                  class="input"
                  id="current_password"
                  name="current_password"
                  type="password"
                  autocomplete="current-password"
                  required
                />
              </div>
              <div role="group" class="field max-w-sm">
                <label class="label" for="new_password">
                  新密码（≥8 位）<span class="text-destructive">*</span>
                </label>
                <input
                  class="input"
                  id="new_password"
                  name="new_password"
                  type="password"
                  autocomplete="new-password"
                  minlength={8}
                  required
                />
              </div>
              <div role="group" class="field max-w-sm">
                <label class="label" for="confirm_password">
                  确认新密码<span class="text-destructive">*</span>
                </label>
                <input
                  class="input"
                  id="confirm_password"
                  name="confirm_password"
                  type="password"
                  autocomplete="new-password"
                  minlength={8}
                  required
                />
              </div>
            </div>
            <div class="mt-4 flex justify-start">
              <button type="submit" class="btn">
                修改密码
              </button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
