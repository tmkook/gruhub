import {
  type AdminRow,
  type Resource,
  upstreamPages,
} from "../../services/upstream-admin.service";
import type { BatchProgress } from "../../services/upstream-batch.service";
import {
  ErrorAlert,
  NoticeAlert,
  ListHeader,
  ListPanel,
  TableToolbar,
  SimpleFilterBar,
  FilterInput,
  FilterSelect,
  TableWrap,
  FormDialog,
  OpenDialogButton,
  Pager,
  hrefTemplate,
} from "../shared/ui";
import { fmtTime } from "../shared/orders";

const columns: Record<Resource, Record<string, string>> = {
  clients: {
    username: "登录名",
    nickname: "客户",
    balance: "余额",
    currency: "币种",
    today: "今日支付",
    lifetime: "累计支付",
    devices: "设备",
    accounts: "账号",
    min_amount: "单笔最小",
    max_amount: "单笔最大",
    daily_limit: "每日限额",
  },
  devices: {
    client_id: "客户 ID",
    device_name: "设备",
    device_model: "型号",
    device_uid: "设备标识",
    online_status: "在线",
    ready_status: "就绪",
    ping_ms: "延迟(ms)",
    priority: "优先级",
    accounts: "账号",
    today: "今日支付",
  },
  accounts: {
    client_id: "客户 ID",
    device_id: "设备 ID",
    nickname: "昵称",
    external_id: "外部账号",
    login_status: "授权有效",
    ready_status: "就绪",
    balance: "余额快照",
    priority: "优先级",
    last_check_at: "最近检测",
    today: "今日支付",
  },
  pool: {
    client_id: "客户 ID",
    device_id: "设备 ID",
    account_id: "账号 ID",
    order_id: "订单 ID",
    pay_amount: "金额",
    currency: "币种",
    pay_status: "支付状态",
    pay_expires: "有效期",
    paid_at: "支付时间",
    notify_status: "通知状态",
    notify_count: "通知次数",
    next_notify_at: "下次通知",
  },
};
const paymentStates = ["待支付", "已支付", "确认过期未付", "结果未知"];
function cell(key: string, row: AdminRow) {
  const v = row[key];
  if (key === "order_id")
    return v ? <a href={`/admin/orders/${v}`}>{v}</a> : "未分配";
  if (v == null) return "—";
  if (key === "pay_status") return paymentStates[Number(v)] ?? "未知";
  if (key === "notify_status")
    return (
      (
        { pending: "待通知", success: "已通知", failed: "失败" } as Record<
          string,
          string
        >
      )[String(v)] ?? String(v)
    );
  if (key.endsWith("_at") || key === "pay_expires")
    return fmtTime(v as string | Date);
  if (typeof v === "boolean") return v ? "是" : "否";
  return String(v);
}

function Input({
  name,
  label,
  value,
  type = "number",
  min,
  required = true,
}: {
  name: string;
  label: string;
  value?: string | number;
  type?: string;
  min?: number;
  required?: boolean;
}) {
  return (
    <label class="field">
      {label}
      <input
        class="input"
        name={name}
        type={type}
        value={value}
        min={min}
        required={required}
      />
    </label>
  );
}

function Limits({ row }: { row?: AdminRow }) {
  return (
    <>
      {(["min_amount", "max_amount", "daily_limit"] as const).map((key) => (
        <Input
          name={key}
          label={columns.clients[key]!}
          min={0}
          value={Number(row?.[key] ?? 0)}
        />
      ))}
    </>
  );
}

export function UpstreamPage(props: {
  kind: Resource;
  items: AdminRow[];
  total: number;
  page: number;
  limit: number;
  query: Record<string, string | undefined>;
  write: boolean;
  adjust: boolean;
  gateways: { id: number; name: string; currency: string; enabled: boolean }[];
  devices: { id: number; device_name: string; gateway_id: number }[];
  batches: BatchProgress[];
}) {
  const { kind, query } = props;
  const title = upstreamPages[kind].title;
  const path = `/admin/upstream/${kind}`;
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "上游管理" },
          { label: title },
        ]}
      />
      {query.error && <ErrorAlert message={query.error} />}
      {query.notice && <NoticeAlert message={query.notice} />}
      <ListPanel>
        <SimpleFilterBar action={path} resetHref={path}>
          <FilterInput label="ID" name="id" value={query.id} numeric />
          {kind !== "pool" && <FilterInput label={{clients: "登录名 / 昵称", devices: "名称 / 型号 / 标识", accounts: "外部账号 / 昵称"}[kind]} name="q" value={query.q} />}
          {(kind === "accounts" || kind === "pool") && <FilterInput label="设备 ID" name="device" value={query.device} numeric />}
          {kind === "pool" && <>
            <FilterInput label="订单 ID" name="order" value={query.order} numeric />
            <FilterInput label="账号 ID" name="account" value={query.account} numeric />
          </>}
          {kind === "devices" && <FilterSelect label="连接状态" name="online" value={query.online ?? ""} options={[
            {value: "", label: "全部"}, {value: "true", label: "在线"}, {value: "false", label: "离线"}
          ]} />}
          {(kind === "devices" || kind === "accounts") && <FilterSelect label="就绪状态" name="ready" value={query.ready ?? ""} options={[
            {value: "", label: "全部"}, {value: "true", label: "就绪"}, {value: "false", label: "未就绪"}
          ]} />}
          <label class="flex items-center gap-2 text-sm">
            网关
            <select class="select h-9" name="gateway">
              <option value="">全部</option>
              {props.gateways.map((gateway) => (
                <option value={gateway.id} selected={query.gateway === String(gateway.id)}>
                  {gateway.name} · {gateway.currency}{gateway.enabled ? "" : "（停用）"}
                </option>
              ))}
            </select>
          </label>
          {kind !== "clients" && (
            <Input
              name="client"
              label="客户 ID"
              min={1}
              value={query.client}
              required={false}
            />
          )}
          <label class="flex items-center gap-2 text-sm">
            启用状态
            <select class="select h-9" name="enabled">
              {[
                ["", "全部"],
                ["true", "启用"],
                ["false", "禁用"],
              ].map(([v, l]) => (
                <option value={v} selected={v === (query.enabled ?? "")}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          {kind === "pool" && (
            <>
              <label class="flex items-center gap-2 text-sm">
                支付状态
                <select class="select h-9" name="status">
                  <option value="">全部</option>
                  {paymentStates.map((s, i) => (
                    <option value={i} selected={query.status === String(i)}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label class="flex items-center gap-2 text-sm">
                绑定状态
                <select class="select h-9" name="bound">
                  <option value="">全部</option>
                  <option value="true" selected={query.bound === "true"}>
                    已绑定
                  </option>
                  <option value="false" selected={query.bound === "false"}>
                    未绑定
                  </option>
                </select>
              </label>
              <label class="flex items-center gap-2 text-sm">
                通知状态
                <select class="select h-9" name="notify">
                  <option value="">全部</option>
                  {Object.entries({
                    pending: "待通知",
                    success: "已通知",
                    failed: "失败",
                  }).map(([v, l]) => (
                    <option value={v} selected={v === query.notify}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label class="flex items-center gap-2 text-sm">
            顺序
            <select class="select h-9" name="sort">
              <option value="newest">最新优先</option>
              <option value="oldest" selected={query.sort === "oldest"}>
                最早优先
              </option>
            </select>
          </label>
        </SimpleFilterBar>
        <TableToolbar right={
          props.write && kind === "clients" ? <OpenDialogButton dialogId="create-client">新增核销客户</OpenDialogButton>
            : props.write && kind === "pool" ? <OpenDialogButton dialogId="create-batch">新建批量任务</OpenDialogButton>
            : undefined
        } />
        <TableWrap plain>
          <table class="table data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>网关</th>
                {Object.values(columns[kind]).map((label) => (
                  <th>{label}</th>
                ))}
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {!props.items.length && (
                <tr>
                  <td colSpan={Object.keys(columns[kind]).length + 4}>
                    暂无记录
                  </td>
                </tr>
              )}
              {props.items.map((row) => (
                <tr>
                  <td>{row.id}</td>
                  <td>{row.gateway}</td>
                  {Object.keys(columns[kind]).map((key) => (
                    <td>{cell(key, row)}</td>
                  ))}
                  <td>{row.enabled ? "启用" : "禁用"}</td>
                  <td>
                    <div class="flex gap-2">
                      {props.write && kind !== "pool" && (
                        <button
                          class="btn"
                          onclick={`document.getElementById('edit-${row.id}').showModal()`}
                        >
                          编辑
                        </button>
                      )}
                      {props.adjust && kind === "clients" && (
                        <button
                          class="btn"
                          onclick={`document.getElementById('balance-${row.id}').showModal()`}
                        >
                          调账
                        </button>
                      )}
                      {props.write && (
                        <form action={`${path}/${row.id}/toggle`} method="post">
                          <input
                            type="hidden"
                            name="enabled"
                            value={String(!row.enabled)}
                          />
                          <button class="btn">
                            {row.enabled ? "禁用" : "启用"}
                          </button>
                        </form>
                      )}
                      {props.write && kind !== "pool" && (
                        <form
                          action={`${path}/${row.id}/delete`}
                          method="post"
                          onsubmit="return confirm('确认删除该记录并清除相关授权凭证？')"
                        >
                          <button class="btn">删除</button>
                        </form>
                      )}
                      {props.write &&
                      kind === "pool" &&
                      row.pay_status === 1 &&
                      row.order_id &&
                      row.notify_status !== "success" ? (
                        <form action={`${path}/${row.id}/notify`} method="post">
                          <button class="btn">重发通知</button>
                        </form>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <Pager
          total={props.total}
          page={props.page}
          limit={props.limit}
          hrefTemplate={hrefTemplate(path, { ...query, page: undefined })}
        />
      </ListPanel>
      {props.write && kind === "clients" && (
        <FormDialog
          id="create-client"
          label="新增核销客户"
          action={path}
          submitDisabled={!props.gateways.some((gateway) => gateway.enabled)}
        >
          <label class="flex items-center gap-2 text-sm">
            代收网关
            <select class="select h-9" name="gateway_id" required>
              {props.gateways.filter((g) => g.enabled).map((g) => (
                <option value={g.id}>
                  {g.name} · {g.currency}
                </option>
              ))}
            </select>
          </label>
          <Input name="username" label="登录名" type="text" />
          <Input name="nickname" label="昵称" type="text" />
          <Input
            name="password"
            label="初始密码（至少 8 位）"
            type="password"
          />
          <Limits />
        </FormDialog>
      )}
      {props.items.map((row) => (
        <>
          {props.write && kind !== "pool" && (
            <FormDialog
              id={`edit-${row.id}`}
              label={`编辑${title} #${row.id}`}
              action={`${path}/${row.id}/edit`}
            >
              {kind === "clients" ? (
                <>
                  <Input
                    name="nickname"
                    label="昵称"
                    type="text"
                    value={String(row.nickname)}
                  />
                  <Input name="password" label="重设密码（留空保留原密码）" type="password" required={false} />
                  <Limits row={row} />
                </>
              ) : (
                <Input
                  name="priority"
                  label="优先级"
                  min={0}
                  value={Number(row.priority)}
                />
              )}
            </FormDialog>
          )}
          {props.adjust && kind === "clients" && (
            <FormDialog
              id={`balance-${row.id}`}
              label={`调整余额 · ${row.nickname}`}
              action={`${path}/${row.id}/balance`}
            >
              <Input
                name="amount"
                label={`变动金额（${row.currency} 最小单位，负数扣减）`}
              />
              <Input name="reason" label="调整原因" type="text" />
            </FormDialog>
          )}
        </>
      ))}
      {props.write && kind === "pool" && (
        <FormDialog
          id="create-batch"
          label="新建一次性预订单任务"
          action={`${path}/batch`}
          submitDisabled={!props.devices.length}
        >
          <label class="flex items-center gap-2 text-sm">
            设备
            <select class="select h-9" name="device_id" required>
              {props.devices.map((d) => (
                <option value={d.id}>
                  #{d.id} {d.device_name} · 网关 #{d.gateway_id}
                </option>
              ))}
            </select>
          </label>
          <Input name="amount" label="每笔金额（最小单位）" min={1} />
          <Input name="quantity" label="数量" min={1} />
        </FormDialog>
      )}
      {kind === "pool" && props.batches.length > 0 && (
        <section class="card p-4">
          <h2>本次运行的批量任务</h2>
          {props.batches.map((b) => (
            <p>
              设备 #{b.device} · 每笔 {b.amount} · {b.completed}/{b.quantity} ·{" "}
              {b.failure ?? (b.finished ? "已完成" : "执行中")}
            </p>
          ))}
          <a href={path}>刷新进度</a>
        </section>
      )}
    </>
  );
}
