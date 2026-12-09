import type { AuthUser } from "../../middlewares/auth.middleware";
import type { DashboardSummary } from "../../services/analytics.service";
import type { SystemHealth } from "../../services/health.service";
import {
  deltaPercent,
  fmtAmount,
  fmtBytes,
  fmtDuration,
  fmtPercentBp,
  fmtTime,
  fmtTimeInZone,
} from "../shared/orders";
import { DEFAULT_TIMEZONE } from "#library/preferences";
import { NoticeAlert, StatCard, TrendCard } from "../shared/ui";

const ROLE_LABEL: Record<string, string> = {
  admin: "管理员",
  operator: "运营",
  finance: "财务",
  merchant: "商户",
};

function usagePercent(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((used / total) * 100);
}

function UsageBar(props: { percent: number }) {
  const value = Math.min(100, Math.max(0, props.percent));
  const tone =
    value >= 90 ? "bg-red-500" : value >= 75 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div class={`h-full rounded-full ${tone}`} style={`width:${value}%`} />
    </div>
  );
}

export function DashboardPage(props: {
  user?: AuthUser | null;
  health: SystemHealth;
  summary: DashboardSummary;
  now: Date;
}) {
  const { health, summary, user } = props;
  const role = user?.role ?? "";
  const roleLabel = ROLE_LABEL[role] ?? role;
  const timezone = DEFAULT_TIMEZONE;
  const today = summary.today;
  const yesterday = summary.yesterday;

  const memoryPercent = usagePercent(health.memory_used, health.memory_total);
  const diskPercent = health.disk
    ? usagePercent(health.disk.used, health.disk.total)
    : 0;

  return (
    <>
      <div class="card">
        <section class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p class="text-sm text-muted-foreground">欢迎回来</p>
            <h2 class="mt-1 text-xl font-semibold">
              {user?.name ?? user?.email ?? "管理员"}
              <span class="ms-2 align-middle text-sm font-normal text-muted-foreground">
                {roleLabel}
              </span>
            </h2>
            <p class="mt-1 text-sm text-muted-foreground">
              {user?.email ?? "-"}
            </p>
          </div>
          <div class="text-right text-sm">
            <div class="text-xs text-muted-foreground" data-tz-label>
              当前时区（{timezone}）
            </div>
            <div class="mt-0.5 font-medium tabular-nums">
              <time datetime={props.now.toISOString()}>
                {fmtTimeInZone(props.now, timezone)}
              </time>
            </div>
            <div class="mt-1 text-xs text-muted-foreground">
              UTC {fmtTimeInZone(props.now, "UTC")}
            </div>
          </div>
        </section>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <TrendCard
          label="今日订单"
          value={String(today.order_count)}
          delta={deltaPercent(today.order_count, yesterday.order_count)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日成功金额"
          value={fmtAmount(today.success_amount)}
          delta={deltaPercent(today.success_amount, yesterday.success_amount)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日成功率"
          value={fmtPercentBp(today.success_rate)}
          delta={deltaPercent(today.success_rate, yesterday.success_rate)}
          deltaLabel="较昨日"
        />
        <TrendCard
          label="今日平台利润"
          value={fmtAmount(today.profit_amount)}
          delta={deltaPercent(today.profit_amount, yesterday.profit_amount)}
          deltaLabel="较昨日"
        />
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="近 7 天订单"
          value={String(summary.last7.order_count)}
          hint={`成功 ${summary.last7.success_count} 笔`}
        />
        <StatCard
          label="近 7 天成功金额"
          value={fmtAmount(summary.last7.success_amount)}
          hint="UTC 最近 7 天"
        />
        <StatCard
          label="近 30 天订单"
          value={String(summary.last30.order_count)}
          hint={`成功 ${summary.last30.success_count} 笔`}
        />
        <StatCard
          label="近 30 天平台利润"
          value={fmtAmount(summary.last30.profit_amount)}
          hint="已支付订单利润合计"
        />
      </div>

      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div class="card">
          <header>
            <div class="flex items-center justify-between gap-3">
              <h2>系统健康</h2>
              <span
                class={
                  health.database.ok
                    ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                    : "badge inline-flex items-center gap-1.5 bg-red-50 text-red-700"
                }
              >
                <span
                  class={`size-1.5 rounded-full ${health.database.ok ? "bg-emerald-500" : "bg-red-500"}`}
                />
                {health.database.ok ? "运行正常" : "数据库异常"}
              </span>
            </div>
            <p>主机与运行时状态，检查时间 {fmtTime(health.checked_at)}</p>
          </header>
          <section>
            <dl class="grid grid-cols-2 gap-4 text-sm">
              <div>
                <dt class="text-xs text-muted-foreground">主机</dt>
                <dd class="mt-0.5 font-medium break-all">{health.hostname}</dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">平台</dt>
                <dd class="mt-0.5 font-medium">
                  {health.platform} ({health.arch})
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">CPU 核心</dt>
                <dd class="mt-0.5 font-medium">{health.cpu_count}</dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">运行时长</dt>
                <dd class="mt-0.5 font-medium">
                  {fmtDuration(health.uptime_seconds)}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">负载（1/5/15 分钟）</dt>
                <dd class="mt-0.5 font-medium tabular-nums">
                  {health.load.map((value) => value.toFixed(2)).join(" / ")}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">数据库延迟</dt>
                <dd class="mt-0.5 font-medium tabular-nums">
                  {health.database.latency_ms === null
                    ? "-"
                    : `${health.database.latency_ms} ms`}
                </dd>
              </div>
            </dl>
          </section>
        </div>

        <div class="card">
          <header>
            <h2>资源使用</h2>
            <p>内存、磁盘与数据库连接</p>
          </header>
          <section class="space-y-5 text-sm">
            <div>
              <div class="flex items-center justify-between">
                <span class="text-muted-foreground">内存</span>
                <span class="font-medium tabular-nums">
                  {fmtBytes(health.memory_used)} / {fmtBytes(health.memory_total)}（
                  {memoryPercent}%）
                </span>
              </div>
              <UsageBar percent={memoryPercent} />
            </div>
            <div>
              <div class="flex items-center justify-between">
                <span class="text-muted-foreground">磁盘（/）</span>
                <span class="font-medium tabular-nums">
                  {health.disk
                    ? `${fmtBytes(health.disk.used)} / ${fmtBytes(health.disk.total)}（${diskPercent}%）`
                    : "不可用"}
                </span>
              </div>
              <UsageBar percent={diskPercent} />
            </div>
            <div>
              <div class="flex items-center justify-between">
                <span class="text-muted-foreground">数据库</span>
                <span class="font-medium tabular-nums">
                  {health.database.ok ? "连接正常" : "连接失败"}
                </span>
              </div>
              <div class="mt-1 text-xs text-muted-foreground">
                版本 {health.database.version ?? "-"} · 当前连接{" "}
                {health.database.connections ?? "-"}
              </div>
              {health.database.error ? (
                <div class="mt-1 text-xs text-red-600">
                  {health.database.error}
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {!health.database.ok ? (
        <NoticeAlert
          tone="info"
          message="数据库连接异常，交易与后台操作可能不可用，请检查 DATABASE_URL 与 PostgreSQL 服务。"
        />
      ) : null}
    </>
  );
}
