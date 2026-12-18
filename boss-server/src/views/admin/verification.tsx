import {
  resources,
  type Row,
  type Resource,
  type pageOf,
  type serviceHealth,
} from "../../modules/verification";
import {
  ListPanel,
  ListHeader,
  TableWrap,
  TextField,
  FormDialog,
  ContentDialog,
  OpenDialogButton,
  Pager,
  RowActions,
  type RowActionItem,
  EmptyRow,
  ErrorAlert,
  NoticeAlert,
  hrefTemplate,
  StatCard,
  SelectField,
} from "../shared/ui";
import { fmtAmount, fmtTime } from "../shared/orders";

const columns: Record<Resource, Record<string, string>> = {
  ledger: {
    username: "用户名",
    order_no: "平台请求号",
    kind: "类型",
    amount: "金额",
    balance_after: "账面余额",
    created_at: "记账时间",
    released_at: "占用结束",
  },
  user: {
    username: "用户名",
    product_name: "产品",
    balance: "余额",
    status: "状态",
    dispatch_enabled: "派单",
    created_at: "创建时间",
  },
  device: {
    name: "名称",
    username: "用户名",
    model: "型号",
    product_name: "产品",
    online: "在线",
    ready: "接单",
    free_slots: "可用槽位",
    pool_count: "可用码",
    fail_count: "失败降权",
    last_seen_at: "最近在线",
  },
  account: {
    nickname: "昵称",
    external_id: "站点账号",
    username: "用户名",
    device_name: "所属设备",
    product_name: "产品",
    weight: "权重",
    fail_count: "失败降权",
    accept_status: "接单",
    account_status: "状态",
    daily_limit: "日限额",
    total_limit: "总限额",
  },
  order: {
    order_no: "平台请求号",
    trade_no: "交易号",
    product_name: "产品",
    amount: "金额",
    ptcode: "渠道",
    status: "支付状态",
    notify_status: "回调",
    notify_count: "回调次数",
    created_at: "创建时间",
  },
};
const filters: Record<string, string> = {
  keyword: "关键词",
  kind: "hold / charge / adjust",
  product_name: "产品",
  order_no: "订单号或交易号",
  online: "在线状态 1 / 0",
  status: "状态",
  account_status: "账号状态",
  accept_status: "接单状态",
};
const labels: Record<string, string> = {
  hold: "占用",
  charge: "扣款",
  adjust: "调账",
  active: "启用",
  disabled: "禁用",
  ready: "接单",
  paused: "暂停",
  normal: "正常",
  abnormal: "异常",
  paid: "已支付",
  expired: "过期",
  pending: "待处理",
  none: "无",
  success: "成功",
  failed: "失败",
};
function cell(key: string, value: Row[string] | undefined) {
  if (value == null || value === "") return "—";
  if (key.endsWith("_at")) return fmtTime(new Date(Number(value)));
  if (["online", "ready", "dispatch_enabled"].includes(key)) return value ? "是" : "否";
  if (key.endsWith("limit") && !value) return "不限";
  if (["balance_after", "amount", "balance", "daily_limit", "total_limit"].includes(key))
    return fmtAmount(Number(value));
  return ["kind", "status", "account_status", "accept_status", "notify_status"].includes(key)
    ? (labels[String(value)] ?? String(value))
    : String(value);
}

function DailyStats({ row, id, label }: { row: Row; id: string; label: string }) {
  return (
    <ContentDialog id={id} label={label} description="北京时间 · 建单按创建时间统计，支付按支付时间统计">
      <div class="grid grid-cols-2 gap-4">
        {(["today", "yesterday"] as const).map((day) => {
          const amount = row[day + "_amount"];
          return (
            <div class="space-y-3">
              <StatCard
                label={day === "today" ? "今日支付金额" : "昨日支付金额"}
                value={typeof amount === "number" ? "¥" + fmtAmount(amount) : "—"}
              />
              <dl class="space-y-2 text-sm tabular-nums">
                <div class="flex justify-between">
                  <dt>建单数</dt>
                  <dd>{row[day + "_order_count"] ?? "—"}</dd>
                </div>
                <div class="flex justify-between">
                  <dt>支付笔数</dt>
                  <dd>{row[day + "_paid_count"] ?? "—"}</dd>
                </div>
              </dl>
            </div>
          );
        })}
      </div>
    </ContentDialog>
  );
}

type Props = {
  kind: Resource;
  page: number;
  limit: number;
  write: boolean;
  balance: boolean;
  query: Record<string, string | undefined>;
  result: Awaited<ReturnType<typeof pageOf>> | null;
  health: Awaited<ReturnType<typeof serviceHealth>> | null;
};
export function VerificationPage({ kind, page, limit, write, balance, query, result, health }: Props) {
  const base = "/admin/verification/" + kind;
  const { title, search, filters: fields, key } = resources[kind];
  const create = kind === "user" && write;
  const cols = columns[kind];
  const statsName = kind === "user" ? "username" : kind === "device" ? "name" : kind === "account" ? "nickname" : null;
  const rows = result?.rows ?? [];
  function operations(row: Row, i: number) {
    const id = "verify-" + i;
    const items: RowActionItem[] = [];
    const add = (label: string, op: string, data: Record<string, string> = {}, confirm?: string) =>
      items.push({
        label,
        action: base + "/" + op,
        fields: { key: String(row[key]), ...data },
        confirm,
      });
    if (balance) items.push({ label: "设置余额", dialog: id });
    if (write) {
      switch (kind) {
        case "user":
          add(
            row.status === "active" ? "禁用" : "启用",
            "edit",
            { status: row.status === "active" ? "disabled" : "active" },
            "确认更改用户状态？禁用将踢下所有设备。",
          );
          add(
            row.dispatch_enabled ? "关闭派单" : "开启派单",
            "edit",
            { dispatch_enabled: String(!row.dispatch_enabled) },
            row.dispatch_enabled
              ? "确认关闭该用户的核销派单？关闭后其名下设备不再接收平台派单。"
              : "确认开启该用户的核销派单？",
          );
          add("重置密码", "reset-password", {}, "确认重置为 123456 并踢下所有设备？");
          break;
        case "device":
          items.push({ label: "修改名称", dialog: id });
          add(row.ready ? "暂停接单" : "开启接单", "edit", { ready: String(!row.ready) });
          if (row.online) items.push({ label: "发送消息", dialog: id + "-send" });
          if (row.online) add("踢下线", "kick", {}, "确认踢下线？");
          break;
        case "account":
          items.push({ label: "接单设置", dialog: id });
          add("测试恢复", "test", {}, "确认发起测试建单？");
          break;
        case "order":
          if (row.status === "paid" && row.notify_url)
            add("重推回调", "notify", {}, "确认重推支付通知？");
      }
      add("删除", "delete", {}, "确认永久删除记录及所有关联下级数据？");
    }
    return items;
  }
  return (
    <div class="space-y-4">
      <ListHeader
        breadcrumbs={[{ label: "核销管理" }, { label: title }]}
        actions={create ? <OpenDialogButton dialogId="new-user">新增用户</OpenDialogButton> : null}
      />
      {health && (
        <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="设备总数" value={health.total_devices} />
          <StatCard label="在线设备" value={health.online_devices} />
          <StatCard label="空闲槽位" value={health.total_free_slots} />
          <StatCard label="可用码" value={health.total_pool_count} />
        </div>
      )}
      {query.notice && <NoticeAlert message={query.notice} />}
      {query.error && <ErrorAlert message={query.error} />}
      {!result && <ErrorAlert message="核销服务不可用，请检查连接及管理凭证。" />}
      <form method="get" class="flex flex-wrap gap-2">
        {[search, ...fields].map((k) => (
          <input
            class="input w-44"
            name={k}
            aria-label={filters[k]}
            placeholder={filters[k]}
            value={query[k] ?? ""}
          />
        ))}
        <button class="btn">筛选</button>
        <a href={base} class="btn" data-variant="outline">
          重置
        </a>
      </form>
      <ListPanel>
        <TableWrap plain>
          <table class="table">
            <thead>
              <tr>
                {Object.values(cols).map((label) => (
                  <th>{label}</th>
                ))}
                {(write || balance) && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr>
                  {Object.keys(cols).map((k) => (
                    <td>
                      {cell(k, row[k])}
                      {k === statsName && (
                        <OpenDialogButton dialogId={`stats-${i}`} size="sm" variant="ghost" hideIcon>
                          统计
                        </OpenDialogButton>
                      )}
                    </td>
                  ))}
                  {(write || balance) && (
                    <td>
                      <RowActions id={String(i)} items={operations(row, i)} />
                    </td>
                  )}
                </tr>
              ))}
              {!rows.length && (
                <EmptyRow colSpan={Object.keys(cols).length + Number(write || balance)} />
              )}
            </tbody>
          </table>
        </TableWrap>
        <Pager
          page={page}
          limit={limit}
          total={result?.total ?? 0}
          hrefTemplate={hrefTemplate(base, { ...result?.params, offset: undefined, limit: undefined })}
        />
      </ListPanel>
      {statsName && rows.map((row, i) => (
        <DailyStats id={`stats-${i}`} row={row} label={`${title} · ${cell(statsName, row[statsName])}`} />
      ))}
      {create && (
        <FormDialog id="new-user" label="新增核销用户" action={base + "/create"}>
          <TextField name="username" label="用户名" required />
          <TextField
            name="password"
            label="密码"
            type="password"
            minlength={6}
            autocomplete="new-password"
            required
          />
          <TextField name="product_name" label="产品（创建后不可修改）" value="douyin" required />
        </FormDialog>
      )}
      {kind === "device" &&
        write &&
        rows.map((row, i) =>
          row.online ? (
            <FormDialog id={"verify-" + i + "-send"} label="发送设备消息" action={base + "/send"}>
              <input type="hidden" name="key" value={String(row[key])} />
              <TextField id={"message-type-" + i} name="type" label="消息类型" required />
              <TextField id={"message-data-" + i} name="data" label="JSON 对象" value="{}" required />
            </FormDialog>
          ) : null,
        )}
      {rows.map((row, i) => {
        if (!balance && !(write && (kind === "device" || kind === "account"))) return null;
        const id = "verify-" + i;
        return (
          <FormDialog
            id={id}
            label={balance ? "设置核销用户余额" : title + "设置"}
            action={base + (balance ? "/balance" : "/edit")}
          >
            <input type="hidden" name="key" value={String(row[key])} />
            {balance ? (
              <TextField
                name="balance"
                id={id + "-balance"}
                label="目标余额（分）"
                type="number"
                value={Number(row.balance)}
                min={0}
                required
              />
            ) : kind === "device" ? (
              <TextField name="name" id={id + "-name"} label="名称" value={String(row.name)} required />
            ) : (
              <>
                {["weight", "daily_limit", "total_limit"].map((k) => (
                  <TextField
                    id={id + k}
                    name={k}
                    label={cols[k] + (k === "weight" ? "" : "（分，0 不限）")}
                    type="number"
                    value={Number(row[k])}
                    min={0}
                    required
                  />
                ))}
                <TextField
                  id={id + "-target"}
                  name="recharge_target"
                  label="帮充目标"
                  value={String(row.recharge_target ?? "")}
                />
                <SelectField
                  name="accept_status"
                  id={id + "-accept"}
                  label="接单状态"
                  value={String(row.accept_status)}
                  options={[
                    { value: "ready", label: "接单" },
                    { value: "paused", label: "暂停" },
                  ]}
                />
              </>
            )}
          </FormDialog>
        );
      })}
    </div>
  );
}
