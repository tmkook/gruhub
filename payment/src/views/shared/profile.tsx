import type { AuthUser } from "../../middlewares/auth.middleware";
import { ErrorAlert, NoticeAlert } from "./ui";

export function ProfilePage(props: {
  user?: AuthUser | null;
  updateAction: string;
  error?: string;
  notice?: string;
}) {
  const user = props.user;
  const initial = (user?.name ?? user?.email ?? "?").slice(0, 1).toUpperCase();

  return (
    <>
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} /> : null}

      <div class="card">
        <header>
          <h2>个人信息</h2>
          <p>头像、昵称与简介。</p>
        </header>
        <section>
          <form method="post" action={props.updateAction} class="space-y-4">
            <div>
              <span class="avatar size-16 overflow-hidden rounded-full">
                {user?.image ? (
                  <img src={user.image} alt="头像" />
                ) : (
                  <span>{initial}</span>
                )}
              </span>
            </div>
            <div role="group" class="field max-w-sm">
              <label class="label" for="image">
                头像链接
              </label>
              <input
                class="input"
                id="image"
                name="image"
                type="url"
                placeholder="https://example.com/avatar.png"
                value={user?.image ?? ""}
              />
              <p class="mt-1 text-xs text-muted-foreground">
                直接填写图片链接，留空则使用首字母头像。
              </p>
            </div>

            <div role="group" class="field max-w-sm">
              <label class="label" for="name">
                昵称<span class="text-destructive">*</span>
              </label>
              <input
                class="input"
                id="name"
                name="name"
                type="text"
                maxlength={64}
                value={user?.name ?? ""}
                required
              />
            </div>

            <div role="group" class="field max-w-sm">
              <label class="label" for="bio">
                简介
              </label>
              <textarea
                class="textarea"
                id="bio"
                name="bio"
                rows={3}
                maxlength={255}
                placeholder="介绍一下自己"
              >
                {user?.bio ?? ""}
              </textarea>
            </div>

            <div class="flex justify-start">
              <button type="submit" class="btn">
                保存
              </button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
