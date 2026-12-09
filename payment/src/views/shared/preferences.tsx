import {
  DEFAULT_STYLE,
  DEFAULT_THEME,
  DEFAULT_TIMEZONE,
  STYLE_OPTIONS,
  THEME_OPTIONS,
  TIMEZONE_OPTIONS,
} from "#library/preferences";

export function PreferencesPage() {
  return (
    <>
      <div class="card">
        <header>
          <h2>偏好设置</h2>
          <p>时区、主题风格与外观模式即时生效，保存在当前浏览器。</p>
        </header>
        <section>
          <div class="space-y-4">
            <div role="group" class="field max-w-sm">
              <label class="label" for="pref-timezone">
                显示时区
              </label>
              <select
                class="select"
                id="pref-timezone"
                data-pref="timezone"
                onchange="applyPref('timezone', this.value)"
              >
                {TIMEZONE_OPTIONS.map((option) => (
                  <option
                    value={option.value}
                    selected={option.value === DEFAULT_TIMEZONE}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div role="group" class="field max-w-sm">
              <label class="label" for="pref-style">
                主题风格
              </label>
              <select
                class="select"
                id="pref-style"
                data-pref="style"
                onchange="applyPref('style', this.value)"
              >
                {STYLE_OPTIONS.map((option) => (
                  <option
                    value={option.value}
                    selected={option.value === DEFAULT_STYLE}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div role="group" class="field max-w-sm">
              <label class="label" for="pref-theme">
                外观模式
              </label>
              <select
                class="select"
                id="pref-theme"
                data-pref="theme"
                onchange="applyPref('theme', this.value)"
              >
                {THEME_OPTIONS.map((option) => (
                  <option
                    value={option.value}
                    selected={option.value === DEFAULT_THEME}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      </div>

      <div class="card">
        <header>
          <h2>时间显示</h2>
          <p>对比浏览器本地时间与所选时区时间，实时刷新。</p>
        </header>
        <section>
          <dl class="grid grid-cols-1 gap-5">
            <div>
              <dt class="text-xs text-muted-foreground">当前时间（浏览器）</dt>
              <dd class="mt-1 font-mono text-sm tabular-nums" data-clock="local">
                -
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground">设置时区时间</dt>
              <dd class="mt-1 font-mono text-sm tabular-nums" data-clock="zone">
                -
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground">两者相差</dt>
              <dd class="mt-1 font-mono text-sm tabular-nums" data-clock="diff">
                -
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  );
}
