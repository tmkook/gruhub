import type { Child } from "hono/jsx";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/** 面包屑导航 */
export function Breadcrumbs(props: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="面包屑" class="flex flex-wrap items-center gap-1.5 text-sm">
      {props.items.map((item, index) => {
        const isLast = index === props.items.length - 1;
        return (
          <>
            {index > 0 ? (
              <span class="text-muted-foreground/60">/</span>
            ) : null}
            {item.href ? (
              <a
                href={item.href}
                class="text-muted-foreground transition-colors hover:text-foreground"
              >
                {item.label}
              </a>
            ) : isLast ? (
              <span
                class="font-medium text-foreground"
                aria-current="page"
              >
                {item.label}
              </span>
            ) : (
              <span class="text-muted-foreground">{item.label}</span>
            )}
          </>
        );
      })}
    </nav>
  );
}

/** 统一启用/停用状态徽章 */
export function StatusBadge(props: {
  enabled: boolean;
  activeLabel?: string;
  inactiveLabel?: string;
}) {
  return (
    <span
      class={
        props.enabled
          ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
          : "badge inline-flex items-center gap-1.5"
      }
      data-variant={props.enabled ? undefined : "secondary"}
    >
      <span
        class={`size-1.5 rounded-full ${props.enabled ? "bg-emerald-500" : "bg-neutral-400"}`}
      />
      {props.enabled ? (props.activeLabel ?? "启用") : (props.inactiveLabel ?? "停用")}
    </span>
  );
}

/** 列表页第一行：面包屑 + 右侧主操作 */
export function ListHeader(props: {
  breadcrumbs: BreadcrumbItem[];
  actions?: Child;
}) {
  return (
    <div class="flex min-h-9 flex-wrap items-center justify-between gap-3">
      <Breadcrumbs items={props.breadcrumbs} />
      <div class="flex flex-wrap items-center gap-2">{props.actions}</div>
    </div>
  );
}

/** antd pro 表格工具栏：左侧批量操作/列筛选，右侧新建 */
export function TableToolbar(props: {
  left?: Child;
  right?: Child;
  hideRefresh?: boolean;
}) {
  if (!props.left && !props.right && props.hideRefresh) return null;

  return (
    <div class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
      <div class="flex flex-wrap items-center gap-2">{props.left}</div>
      <div class="flex flex-wrap items-center gap-2">
        {props.right}
        {!props.hideRefresh ? (
          <button
            type="button"
            class="btn"
            data-variant="outline"
            data-size="icon"
            title="刷新"
            aria-label="刷新"
            onclick="window.location.reload()"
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
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 列表页一体化卡片：筛选、工具栏、表格、分页 */
export function ListPanel(props: { children: Child }) {
  return (
    <div class="overflow-hidden rounded-xl border bg-card shadow-sm">
      {props.children}
    </div>
  );
}

/** 页面工具条：左侧统计/说明，右侧主操作 */
export function PageToolbar(props: { left?: Child; right?: Child }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3 text-sm text-muted-foreground">
        {props.left}
      </div>
      <div class="flex items-center gap-2">{props.right}</div>
    </div>
  );
}

/** 表格容器：统一圆角、描边与横向滚动 */
export function TableWrap(props: { children: Child; plain?: boolean }) {
  if (props.plain) {
    return <div class="table-container">{props.children}</div>;
  }

  return (
    <div class="overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs ring-1 ring-foreground/10">
      <div class="table-container">{props.children}</div>
    </div>
  );
}

/** 指标卡：看板/概览统一使用 */
export function StatCard(props: { label: string; value: Child; hint?: Child }) {
  return (
    <div class="card" data-size="sm">
      <div>
        <div class="text-xs font-medium text-muted-foreground">
          {props.label}
        </div>
        <div class="mt-2 text-2xl font-semibold tabular-nums">
          {props.value}
        </div>
        {props.hint ? (
          <div class="mt-1 text-xs text-muted-foreground">{props.hint}</div>
        ) : null}
      </div>
    </div>
  );
}

/** 带涨跌的指标卡：今日/昨日等对比 */
export function TrendCard(props: {
  label: string;
  value: Child;
  hint?: Child;
  delta?: number | null;
  deltaLabel?: string;
}) {
  const delta = props.delta;
  const up = delta !== null && delta !== undefined && delta >= 0;
  return (
    <div class="card" data-size="sm">
      <div>
        <div class="text-xs font-medium text-muted-foreground">
          {props.label}
        </div>
        <div class="mt-2 text-2xl font-semibold tabular-nums">
          {props.value}
        </div>
        <div class="mt-1 flex items-center gap-1.5 text-xs">
          {delta === null || delta === undefined ? null : (
            <span
              class={`inline-flex items-center gap-0.5 font-medium ${up ? "text-emerald-600" : "text-red-600"}`}
            >
              <svg
                class={`size-3 ${up ? "" : "rotate-180"}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
              {Math.abs(delta).toFixed(1)}%
            </span>
          )}
          <span class="text-muted-foreground">
            {props.deltaLabel ?? props.hint}
          </span>
        </div>
      </div>
    </div>
  );
}

/** 成功/提示提示条 */
export function NoticeAlert(props: {
  message: string;
  tone?: "success" | "info";
}) {
  const tone = props.tone ?? "success";
  return (
    <div
      class={`alert ${tone === "success" ? "text-emerald-700" : ""}`}
      role="status"
    >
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
        <path
          d={tone === "success" ? "m8 12 3 3 5-6" : "M12 16v-4M12 8h.01"}
        />
      </svg>
      <h2>{tone === "success" ? "操作成功" : "提示"}</h2>
      <section>{props.message}</section>
    </div>
  );
}

/** 商户应用凭证高亮提示卡（创建商户/应用或轮换密钥后展示，支持一键复制） */
export function AppSecretBanner(props: {
  secret: { app_id: string; app_key: string };
}) {
  const { app_id, app_key } = props.secret;
  const copyScript = (value: string) =>
    `navigator.clipboard.writeText(${JSON.stringify(value)}).then(()=>{const t=this.textContent;this.textContent='已复制';setTimeout(()=>{this.textContent=t},1500)})`;
  return (
    <div
      class="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm shadow-sm sm:p-5"
      role="alert"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex items-start gap-2.5">
          <svg
            class="mt-0.5 size-5 shrink-0 text-amber-600"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          <div>
            <h3 class="text-base font-semibold text-amber-700">
              请立即保存应用凭证（app_key 仅显示这一次）
            </h3>
            <p class="mt-0.5 text-xs text-muted-foreground">
              刷新页面或离开后将无法再次查看完整 app_key，如遗忘需在应用操作中重置密钥。
            </p>
          </div>
        </div>
        <button
          type="button"
          class="btn"
          data-variant="outline"
          data-size="sm"
          onclick={copyScript(`app_id=${app_id}\napp_key=${app_key}`)}
        >
          复制全部
        </button>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div class="flex items-center justify-between gap-3 rounded-lg border bg-card px-3.5 py-2.5">
          <div class="min-w-0">
            <div class="text-xs font-medium text-muted-foreground">app_id</div>
            <div class="mt-0.5 break-all font-mono text-sm font-semibold select-all">
              {app_id}
            </div>
          </div>
          <button
            type="button"
            class="btn shrink-0"
            data-variant="outline"
            data-size="sm"
            onclick={copyScript(app_id)}
          >
            复制
          </button>
        </div>
        <div class="flex items-center justify-between gap-3 rounded-lg border bg-card px-3.5 py-2.5">
          <div class="min-w-0">
            <div class="text-xs font-medium text-muted-foreground">app_key</div>
            <div class="mt-0.5 break-all font-mono text-sm font-semibold select-all">
              {app_key}
            </div>
          </div>
          <button
            type="button"
            class="btn shrink-0"
            data-variant="outline"
            data-size="sm"
            onclick={copyScript(app_key)}
          >
            复制
          </button>
        </div>
      </div>
    </div>
  );
}

/** 复选框（表单） */
export function CheckboxField(props: {
  label: string;
  name: string;
  value: string;
  checked?: boolean;
}) {
  return (
    <label class="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-sm transition-colors hover:bg-muted/60">
      <input
        type="checkbox"
        class="input mt-0.5"
        name={props.name}
        value={props.value}
        checked={props.checked}
      />
      <span>{props.label}</span>
    </label>
  );
}

/** 通用条件筛选栏：用于没有 ID / 时间范围条件的列表 */
export function SimpleFilterBar(props: {
  action: string;
  resetHref: string;
  children?: Child;
}) {
  return (
    <form method="get" action={props.action} class="border-b bg-muted/20 px-4 py-3 sm:px-5">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        {props.children}
        <div class="ms-auto flex shrink-0 flex-wrap items-center gap-2">
          <button type="submit" class="btn">
            查询
          </button>
          <a href={props.resetHref} class="btn" data-variant="outline">
            重置
          </a>
        </div>
      </div>
    </form>
  );
}

/** 非分页列表底部：统一展示总条数 */
export function ListFooter(props: { total: number; children?: Child }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground">
      <div class="flex items-center gap-3">
        <span>共 {props.total} 条</span>
        <span data-selected-count class="hidden">
          已选 0 项
        </span>
      </div>
      {props.children}
    </div>
  );
}

/** 统一筛选栏内的日期范围输入 */
export function DateRangeField(props: {
  label: string;
  name: string;
  inputId: string;
  from?: string;
  to?: string;
}) {
  return (
    <div class="flex min-w-0 items-center gap-2">
      <label class="shrink-0 text-sm text-foreground" for={props.inputId}>
        {props.label}
      </label>
      <div class="relative">
        <input
          class="input h-9 w-[200px] cursor-pointer md:w-[220px]"
          id={props.inputId}
          type="text"
          placeholder="开始 ~ 结束"
          readonly
          data-date-range
          data-from={props.from}
          data-to={props.to}
        />
        <input
          type="hidden"
          name={`${props.name}_from`}
          value={props.from ?? ""}
          data-range-from
        />
        <input
          type="hidden"
          name={`${props.name}_to`}
          value={props.to ?? ""}
          data-range-to
        />
      </div>
    </div>
  );
}

/** 统一筛选栏：antd pro 风格，固定行含创建时间 / 回收站，可展开更多条件 */
export function FilterBar(props: {
  action: string;
  resetHref: string;
  primary?: Child;
  hideTrash?: boolean;
  dateLabel?: string;
  createdFrom?: string;
  createdTo?: string;
  trash?: string;
  limit?: number;
  extra?: Child;
  extraActive?: boolean;
}) {
  return (
    <form method="get" action={props.action} class="border-b bg-muted/20 px-4 py-3 sm:px-5">
      {props.limit ? (
        <input type="hidden" name="limit" value={String(props.limit)} />
      ) : null}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        {props.primary}

        <DateRangeField
          label={props.dateLabel ?? "创建时间"}
          name="created"
          inputId="filter-created-range"
          from={props.createdFrom}
          to={props.createdTo}
        />

        {!props.hideTrash && <div class="flex shrink-0 items-center gap-2">
          <label class="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              class="input"
              name="trash"
              value="1"
              checked={props.trash === "1"}
            />
            回收站
          </label>
        </div>}

        <div class="ms-auto flex shrink-0 flex-wrap items-center gap-2">
          <button type="submit" class="btn">
            查询
          </button>
          <a href={props.resetHref} class="btn" data-variant="outline">
            重置
          </a>
          {props.extra ? (
            <button
              type="button"
              class="btn"
              data-variant="ghost"
              data-filter-toggle
              aria-controls="filter-more"
              aria-expanded={props.extraActive ? "true" : "false"}
            >
              <span data-filter-toggle-text>
                {props.extraActive ? "收起" : "展开"}
              </span>
              <svg
                class={`size-4 transition-transform ${props.extraActive ? "rotate-180" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          ) : null}
        </div>
      </div>

      {props.extra ? (
        <div
          id="filter-more"
          class={
            props.extraActive
              ? "mt-5 border-t pt-5"
              : "mt-5 hidden border-t pt-5"
          }
        >
          <div class="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
            {props.extra}
          </div>
        </div>
      ) : null}
    </form>
  );
}

export function FilterInput(props: {label: string; name: string; value?: string; numeric?: boolean}) {
  return <label class="flex items-center gap-2 text-sm">
    <span class="shrink-0">{props.label}</span>
    <input class="input h-9" name={props.name} value={props.value}
      type={props.numeric ? "number" : "search"} min={props.numeric ? "1" : undefined} />
  </label>;
}

/** 筛选栏内的行内下拉：标签在左 */
export function FilterSelect(props: {
  label: string;
  name: string;
  value?: string;
  options: Array<{ value: string; label: string }>;
  class?: string;
}) {
  return (
    <div class="flex items-center gap-2">
      <label class="shrink-0 text-sm text-foreground" for={props.name}>
        {props.label}
      </label>
      <select
        class={`select h-9 ${props.class ?? ""}`}
        id={props.name}
        name={props.name}
      >
        {props.options.map((option) => (
          <option value={option.value} selected={option.value === props.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function EmptyRow(props: { colSpan: number; text?: string }) {
  return (
    <tr>
      <td colSpan={props.colSpan} class="px-4 py-14">
        <div class="flex flex-col items-center gap-2 text-center">
          <div class="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <svg
              class="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7.5 12 3l9 4.5M3 7.5v9L12 21l9-4.5v-9M3 7.5 12 12l9-4.5M12 12v9" />
            </svg>
          </div>
          <div class="text-sm font-medium text-foreground">
            {props.text ?? "暂无数据"}
          </div>
          <div class="text-xs text-muted-foreground">
            调整筛选条件后重试
          </div>
        </div>
      </td>
    </tr>
  );
}

/** 表格全选复选框 */
export function SelectAllCheckbox() {
  return (
    <input
      type="checkbox"
      class="input"
      data-select-all
      aria-label="全选当前页"
    />
  );
}

/** 表格行复选框 */
export function RowCheckbox(props: {
  value: string | number;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      class="input"
      data-row-select
      value={String(props.value)}
      disabled={props.disabled}
      aria-label="选择该行"
    />
  );
}

export interface RowActionItem {
  label: string;
  href?: string;
  action?: string;
  fields?: Record<string, string>;
  dialog?: string;
  confirm?: string;
  disabled?: boolean;
  tone?: "default" | "danger";
  /** 在该项前渲染一条分隔线 */
  divider?: boolean;
}

const ACTION_ITEM_CLASS =
  "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40";

/** 行操作菜单：查看 / 修改 / 删除 */
export function RowActions(props: { id: string; items: RowActionItem[] }) {
  const menuId = `actions-${props.id}`;
  return (
    <>
      <button
        type="button"
        popovertarget={menuId}
        class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-label="更多操作"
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
          <circle cx="12" cy="5" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="12" cy="19" r="1" />
        </svg>
      </button>
      <div
        id={menuId}
        popover="auto"
        class="actions-popover m-0 min-w-36 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {props.items.map((item) => (
          <>
            {item.divider ? (
              <div class="my-1 h-px bg-border" role="separator" />
            ) : null}
            {item.dialog && !item.disabled ? (
              <button
                type="button"
                class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
                onclick={`document.getElementById('${item.dialog}').showModal()`}
              >
                {item.label}
              </button>
            ) : item.href && !item.disabled ? (
              <a
                href={item.href}
                class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
              >
                {item.label}
              </a>
            ) : item.action && !item.disabled ? (
              <form
                method="post"
                action={item.action}
                onsubmit={
                  item.confirm
                    ? `return confirm(${JSON.stringify(item.confirm)})`
                    : undefined
                }
              >
                {Object.entries(item.fields ?? {}).map(([name, value]) => (
                  <input type="hidden" name={name} value={value} />
                ))}
                <button
                  type="submit"
                  class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
                >
                  {item.label}
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled
                class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
                title="暂未开放"
              >
                {item.label}
              </button>
            )}
          </>
        ))}
      </div>
    </>
  );
}

function pageHref(template: string, page: number): string {
  return template.replace("{page}", String(page));
}

function pageWindow(current: number, total: number): Array<number | "…"> {
  const pages = new Set<number>([1, total, current - 1, current, current + 1]);
  if (current <= 3) {
    [2, 3, 4].forEach((page) => pages.add(page));
  }
  if (current >= total - 2) {
    [total - 1, total - 2, total - 3].forEach((page) => pages.add(page));
  }

  const sorted = [...pages]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);

  const result: Array<number | "…"> = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous > 0 && page - previous > 1) result.push("…");
    result.push(page);
    previous = page;
  }
  return result;
}

const PAGE_ITEM_CLASS =
  "inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-2 text-sm transition-colors";

function PageChevron(props: { direction: "left" | "right" }) {
  return (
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
      <path d={props.direction === "left" ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
    </svg>
  );
}

/** 列表底部：antd 风格统计、每页条数与页码 */
export function Pager(props: {
  total: number;
  page: number;
  limit: number;
  hrefTemplate: string;
}) {
  const totalPages = Math.max(1, Math.ceil(props.total / props.limit));
  const current = Math.min(Math.max(props.page, 1), totalPages);
  const previousDisabled = current <= 1;
  const nextDisabled = current >= totalPages;

  return (
    <nav
      class="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm"
      aria-label="分页"
    >
      <div class="flex items-center gap-3 text-muted-foreground">
        <span>共 {props.total} 条</span>
        <span data-selected-count class="hidden">
          已选 0 项
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <select
          class="select w-28"
          data-size="sm"
          aria-label="每页条数"
          onchange='(function(s){var u=new window.URL(window.location.href);u.searchParams.set("limit",s.value);u.searchParams.delete("page");window.location.href=u.toString()})(this)'
        >
          {[10, 20, 50, 100].map((size) => (
            <option value={size} selected={size === props.limit}>
              {size} 条/页
            </option>
          ))}
        </select>

        <div class="flex items-center gap-1">
          {previousDisabled ? (
            <span
              class={`${PAGE_ITEM_CLASS} cursor-not-allowed border-border text-muted-foreground/40`}
              aria-disabled="true"
            >
              <PageChevron direction="left" />
            </span>
          ) : (
            <a
              class={`${PAGE_ITEM_CLASS} border-border bg-background text-foreground hover:border-primary hover:text-primary`}
              href={pageHref(props.hrefTemplate, current - 1)}
              title="上一页"
              aria-label="上一页"
            >
              <PageChevron direction="left" />
            </a>
          )}

          {pageWindow(current, totalPages).map((page) =>
            page === "…" ? (
              <span
                class={`${PAGE_ITEM_CLASS} cursor-default border-transparent text-muted-foreground`}
              >
                …
              </span>
            ) : page === current ? (
              <span
                class={`${PAGE_ITEM_CLASS} border-primary font-medium text-primary`}
                aria-current="page"
              >
                {page}
              </span>
            ) : (
              <a
                class={`${PAGE_ITEM_CLASS} border-border bg-background text-foreground hover:border-primary hover:text-primary`}
                href={pageHref(props.hrefTemplate, page)}
              >
                {page}
              </a>
            ),
          )}

          {nextDisabled ? (
            <span
              class={`${PAGE_ITEM_CLASS} cursor-not-allowed border-border text-muted-foreground/40`}
              aria-disabled="true"
            >
              <PageChevron direction="right" />
            </span>
          ) : (
            <a
              class={`${PAGE_ITEM_CLASS} border-border bg-background text-foreground hover:border-primary hover:text-primary`}
              href={pageHref(props.hrefTemplate, current + 1)}
              title="下一页"
              aria-label="下一页"
            >
              <PageChevron direction="right" />
            </a>
          )}
        </div>
      </div>
    </nav>
  );
}

export interface BulkActionItem {
  label: string;
  action?: string;
  confirm?: string;
  disabled?: boolean;
  tone?: "default" | "danger";
}

/** 批量操作按钮：勾选行后启用 */
export function BulkActions(props: { id: string; items: BulkActionItem[] }) {
  const menuId = `bulk-${props.id}`;
  return (
    <>
      <button
        type="button"
        popovertarget={menuId}
        data-bulk-trigger
        disabled
        class="btn"
        data-variant="outline"
        title="请先勾选数据"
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
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
        批量操作
      </button>
      <div
        id={menuId}
        popover="auto"
        class="actions-popover m-0 w-36 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {props.items.map((item) => {
          if (item.action && !item.disabled) {
            return (
              <button
                type="button"
                data-bulk-action={item.action}
                data-bulk-confirm={item.confirm}
                class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
              >
                {item.label}
              </button>
            );
          }

          return (
            <button
              type="button"
              disabled
              class={`${ACTION_ITEM_CLASS} ${item.tone === "danger" ? "text-destructive" : ""}`}
              title="暂未开放"
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </>
  );
}

export interface ColumnOption {
  key: string;
  label: string;
}

/** 列筛选：控制表格列的显示/隐藏 */
export function ColumnFilter(props: { id: string; columns: ColumnOption[] }) {
  const menuId = `columns-${props.id}`;
  return (
    <>
      <button
        type="button"
        popovertarget={menuId}
        class="btn"
        data-variant="outline"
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
          <rect x="3" y="4" width="5" height="16" rx="1" />
          <rect x="10" y="4" width="4" height="16" rx="1" />
          <rect x="16" y="4" width="5" height="16" rx="1" />
        </svg>
        列筛选
      </button>
      <div
        id={menuId}
        popover="auto"
        data-column-target={props.id}
        class="actions-popover m-0 w-44 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <div class="px-2 py-1.5 text-xs font-medium text-muted-foreground">
          显示列
        </div>
        {props.columns.map((column) => (
          <label class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted">
            <input
              type="checkbox"
              class="input"
              data-column-toggle={column.key}
              checked
            />
            {column.label}
          </label>
        ))}
      </div>
    </>
  );
}

/** 从筛选参数生成保留条件的分页链接模板 */
export function hrefTemplate(
  basePath: string,
  params: Record<string, string | undefined>,
): string {
  const parts = Object.entries(params)
    .filter(([, value]) => Boolean(value))
    .map(([key, value]) => `${key}=${encodeURIComponent(value!)}`);
  return `${basePath}?${parts.length > 0 ? `${parts.join("&")}&` : ""}page={page}`;
}

/** 统一新建/编辑弹窗 */
export function FormDialog(props: {
  id: string;
  label: string;
  description?: string;
  action: string;
  submitLabel?: string;
  submitDisabled?: boolean;
  children: Child;
}) {
  const formId = `${props.id}-form`;
  return (
    <dialog
      id={props.id}
      class="dialog"
      aria-labelledby={`${props.id}-title`}
      onclick="if (event.target === this) this.close()"
    >
      <div>
        <header>
          <h2 id={`${props.id}-title`}>{props.label}</h2>
          {props.description ? <p>{props.description}</p> : null}
        </header>
        <section>
          <form id={formId} method="post" action={props.action}>
            <div class="form-grid">{props.children}</div>
          </form>
        </section>
        <footer>
          <button
            type="button"
            class="btn"
            data-variant="outline"
            onclick="this.closest('dialog').close()"
          >
            取消
          </button>
          <button type="submit" form={formId} class="btn" disabled={props.submitDisabled}>
            {props.submitLabel ?? "保存"}
          </button>
        </footer>
        <button
          type="button"
          class="btn"
          data-variant="ghost"
          data-size="icon-sm"
          aria-label="关闭"
          onclick="this.closest('dialog').close()"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </dialog>
  );
}

/** 通用内容弹窗：用于关联管理、多表单操作等 */
export function ContentDialog(props: {
  id: string;
  label: string;
  description?: string;
  children: Child;
}) {
  return (
    <dialog
      id={props.id}
      class="dialog"
      aria-labelledby={`${props.id}-title`}
      onclick="if (event.target === this) this.close()"
    >
      <div>
        <header>
          <h2 id={`${props.id}-title`}>{props.label}</h2>
          {props.description ? <p>{props.description}</p> : null}
        </header>
        <section class="space-y-4">{props.children}</section>
        <footer>
          <button
            type="button"
            class="btn"
            data-variant="outline"
            onclick="this.closest('dialog').close()"
          >
            关闭
          </button>
        </footer>
        <button
          type="button"
          class="btn"
          data-variant="ghost"
          data-size="icon-sm"
          aria-label="关闭"
          onclick="this.closest('dialog').close()"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </dialog>
  );
}

/** 打开弹窗的主操作按钮 */
export function OpenDialogButton(props: {
  dialogId: string;
  children: Child;
  variant?: "outline" | "ghost";
  size?: "sm";
  hideIcon?: boolean;
}) {
  return (
    <button
      type="button"
      class="btn"
      data-variant={props.variant}
      data-size={props.size}
      onclick={`document.getElementById('${props.dialogId}').showModal()`}
    >
      {!props.hideIcon ? (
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
          <path d="M12 5v14M5 12h14" />
        </svg>
      ) : null}
      {props.children}
    </button>
  );
}

/** 表单字段：文本 / 数字 / 密码 */
export function TextField(props: {
  label: string;
  hint?: string;
  name: string;
  id?: string;
  type?: string;
  value?: string | number;
  placeholder?: string;
  required?: boolean;
  class?: string;
  autocomplete?: string;
  maxlength?: number;
  minlength?: number;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  readonly?: boolean;
}) {
  const inputId = props.id ?? props.name;
  return (
    <div role="group" class={`field ${props.class ?? ""}`}>
      <label class="label" for={inputId}>
        {props.label}
        {props.required ? (
          <span class="text-destructive">*</span>
        ) : null}
      </label>
      <input
        class="input"
        id={inputId}
        aria-describedby={props.hint ? `${inputId}-hint` : undefined}
        name={props.name}
        type={props.type ?? "text"}
        value={props.value}
        placeholder={props.placeholder}
        required={props.required}
        autocomplete={props.autocomplete}
        maxlength={props.maxlength}
        minlength={props.minlength}
        min={props.min}
        max={props.max}
        step={props.step}
        readonly={props.readonly}
      />
      {props.hint && <p id={`${inputId}-hint`} class="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

export function RateField(props: { id: string; label: string; value: number | string }) {
  return (
    <TextField
      id={props.id}
      label={`${props.label}（BP）`}
      name="fee_rate"
      type="number"
      min={0}
      step={1}
      value={props.value}
      hint="填写非负整数，不带 %。0.60% 填 60，1% 填 100。"
      required
    />
  );
}

export function SelectField(props: {
  label: string;
  name: string;
  id?: string;
  required?: boolean;
  value?: string;
  options: Array<{ value: string; label: string }>;
  class?: string;
}) {
  return (
    <div role="group" class={`field ${props.class ?? ""}`}>
      <label class="label" for={props.id ?? props.name}>
        {props.label}
      </label>
      <select class="select" id={props.id ?? props.name} name={props.name} required={props.required}>
        {props.options.map((option) => (
          <option value={option.value} selected={option.value === props.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function TextareaField(props: {
  label: string;
  name: string;
  value?: string;
  rows?: number;
  required?: boolean;
  class?: string;
}) {
  return (
    <div role="group" class={`field ${props.class ?? ""}`}>
      <label class="label" for={props.name}>
        {props.label}
      </label>
      <textarea
        class="textarea"
        id={props.name}
        name={props.name}
        rows={props.rows ?? 3}
        required={props.required}
      >
        {props.value ?? ""}
      </textarea>
    </div>
  );
}

/** 统一错误提示 */
export function ErrorAlert(props: { message: string }) {
  return (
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
      <h2>操作失败</h2>
      <section>{props.message}</section>
    </div>
  );
}
