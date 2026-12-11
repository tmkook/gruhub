import {
  type AdminRow,
  type Resource,
  upstreamPages,
} from "../../services/upstream-admin.service";
import type { BatchProgress } from "../../services/upstream-batch.service";
import {
  ColumnFilter,
  EmptyRow,
  ErrorAlert,
  FilterInput,
  FilterSelect,
  FormDialog,
  ListHeader,
  ListPanel,
  NoticeAlert,
  OpenDialogButton,
  Pager,
  RowActions,
  type RowActionItem,
  SelectField,
  SimpleFilterBar,
  StatusBadge,
  TableToolbar,
  TableWrap,
  TextField,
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
  if (key === "order_id") {
    return v ? (
      <a href={`/admin/orders/${v}`} class="text-primary hover:underline">
        #{String(v)}
      </a>
    ) : (
      <span class="text-muted-foreground">未分配</span>
    );
  }
  if (v == null) return <span class="text-muted-foreground">-</span>;
  if (key === "pay_status") return paymentStates[Number(v)] ?? "未知";
  if (key === "notify_status") {
    return (
      (
        { pending: "待通知", success: "已通知", failed: "失败" } as Record<
          string,
          string
        >
      )[String(v)] ?? String(v)
    );
  }
  if (key.endsWith("_at") || key === "pay_expires") {
    return (
      <span class="text-xs text-muted-foreground">
        {fmtTime(v as string | Date)}
      </span>
    );
  }
  if (typeof v === "boolean") {
    return <StatusBadge enabled={v} activeLabel="是" inactiveLabel="否" />;
  }
  return String(v);
}

function Limits(props: { prefix: string; row?: AdminRow }) {
  return (
    <>
      {(["min_amount", "max_amount", "daily_limit"] as const).map((key) => (
        <TextField
          id={`${props.prefix}-${key}`}
          name={key}
          label={columns.clients[key]!}
          type="number"
          min={0}
          value={String(Number(props.row?.[key] ?? 0))}
          required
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
  const columnEntries = Object.entries(columns[kind]);
  const scopeId = `upstream-${kind}`;
  const enabledGateways = props.gateways.filter((g) => g.enabled);

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "上游核销" },
          { label: title },
        ]}
      />
      {query.error ? <ErrorAlert message={query.error} /> : null}
      {query.notice ? <NoticeAlert message={query.notice} /> : null}

      <ListPanel>
        <SimpleFilterBar action={path} resetHref={path}>
          <FilterInput label="ID" name="id" value={query.id} numeric />
          {kind !== "pool" ? (
            <FilterInput
              label={
                {
                  clients: "登录名 / 昵称",
                  devices: "名称 / 型号 / 标识",
                  accounts: "外部账号 / 昵称",
                }[kind]
              }
              name="q"
              value={query.q}
            />
          ) : null}
          {kind !== "clients" ? (
            <FilterInput
              label="客户 ID"
              name="client"
              value={query.client}
              numeric
            />
          ) : null}
          {kind === "accounts" || kind === "pool" ? (
            <FilterInput
              label="设备 ID"
              name="device"
              value={query.device}
              numeric
            />
          ) : null}
          {kind === "pool" ? (
            <>
              <FilterInput
                label="订单 ID"
                name="order"
                value={query.order}
                numeric
              />
              <FilterInput
                label="账号 ID"
                name="account"
                value={query.account}
                numeric
              />
            </>
          ) : null}
          <FilterSelect
            label="网关"
            name="gateway"
            value={query.gateway ?? ""}
            options={[
              { value: "", label: "全部网关" },
              ...props.gateways.map((g) => ({
                value: String(g.id),
                label: `${g.name} · ${g.currency}${g.enabled ? "" : "（停用）"}`,
              })),
            ]}
          />
          {kind === "devices" ? (
            <FilterSelect
              label="连接状态"
              name="online"
              value={query.online ?? ""}
              options={[
                { value: "", label: "全部" },
                { value: "true", label: "在线" },
                { value: "false", label: "离线" },
              ]}
            />
          ) : null}
          {kind === "devices" || kind === "accounts" ? (
            <FilterSelect
              label="就绪状态"
              name="ready"
              value={query.ready ?? ""}
              options={[
                { value: "", label: "全部" },
                { value: "true", label: "就绪" },
                { value: "false", label: "未就绪" },
              ]}
            />
          ) : null}
          <FilterSelect
            label="状态"
            name="enabled"
            value={query.enabled ?? ""}
            options={[
              { value: "", label: "全部状态" },
              { value: "true", label: "启用" },
              { value: "false", label: "停用" },
            ]}
          />
          {kind === "pool" ? (
            <>
              <FilterSelect
                label="支付状态"
                name="status"
                value={query.status ?? ""}
                options={[
                  { value: "", label: "全部" },
                  ...paymentStates.map((s, i) => ({
                    value: String(i),
                    label: s,
                  })),
                ]}
              />
              <FilterSelect
                label="绑定状态"
                name="bound"
                value={query.bound ?? ""}
                options={[
                  { value: "", label: "全部" },
                  { value: "true", label: "已绑定" },
                  { value: "false", label: "未绑定" },
                ]}
              />
              <FilterSelect
                label="通知状态"
                name="notify"
                value={query.notify ?? ""}
                options={[
                  { value: "", label: "全部" },
                  { value: "pending", label: "待通知" },
                  { value: "success", label: "已通知" },
                  { value: "failed", label: "失败" },
                ]}
              />
            </>
          ) : null}
          <FilterSelect
            label="排序"
            name="sort"
            value={query.sort ?? "newest"}
            options={[
              { value: "newest", label: "最新优先" },
              { value: "oldest", label: "最早优先" },
            ]}
          />
        </SimpleFilterBar>

        <TableToolbar
          left={
            <ColumnFilter
              id={scopeId}
              columns={[
                { key: "id", label: "ID" },
                { key: "gateway", label: "网关" },
                ...columnEntries.map(([key, label]) => ({ key, label })),
                { key: "status", label: "状态" },
              ]}
            />
          }
          right={
            props.write && kind === "clients" ? (
              <OpenDialogButton dialogId="create-client">新建</OpenDialogButton>
            ) : props.write && kind === "pool" ? (
              <OpenDialogButton dialogId="create-batch">
                新建批量任务
              </OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table" data-column-scope={scopeId}>
            <thead>
              <tr>
                <th data-column="id">ID</th>
                <th data-column="gateway">网关</th>
                {columnEntries.map(([key, label]) => (
                  <th data-column={key}>{label}</th>
                ))}
                <th data-column="status">状态</th>
                <th class="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.items.length === 0 ? (
                <EmptyRow
                  colSpan={columnEntries.length + 4}
                  text={`暂无${title}记录`}
                />
              ) : (
                props.items.map((row) => {
                  const actions: RowActionItem[] = [];
                  if (props.write && kind !== "pool") {
                    actions.push({ label: "编辑", dialog: `edit-${row.id}` });
                  }
                  if (props.adjust && kind === "clients") {
                    actions.push({
                      label: "调整余额",
                      dialog: `balance-${row.id}`,
                    });
                  }
                  if (
                    props.write &&
                    kind === "pool" &&
                    row.pay_status === 1 &&
                    row.order_id &&
                    row.notify_status !== "success"
                  ) {
                    actions.push({
                      label: "重发通知",
                      action: `${path}/${row.id}/notify`,
                    });
                  }
                  if (props.write) {
                    actions.push({
                      label: row.enabled ? "停用" : "启用",
                      action: `${path}/${row.id}/toggle`,
                      fields: { enabled: String(!row.enabled) },
                      divider: actions.length > 0,
                    });
                  }
                  if (props.write && kind !== "pool") {
                    actions.push({
                      label: "删除",
                      action: `${path}/${row.id}/delete`,
                      confirm: "确认删除该记录并清除相关授权凭证？",
                      tone: "danger",
                    });
                  }

                  return (
                    <tr>
                      <td data-column="id" class="text-muted-foreground">
                        {row.id}
                      </td>
                      <td data-column="gateway" class="font-medium">
                        {row.gateway}
                      </td>
                      {columnEntries.map(([key]) => (
                        <td data-column={key}>{cell(key, row)}</td>
                      ))}
                      <td data-column="status">
                        <StatusBadge enabled={Boolean(row.enabled)} />
                      </td>
                      <td class="text-right">
                        {actions.length > 0 ? (
                          <RowActions
                            id={`${scopeId}-${row.id}`}
                            items={actions}
                          />
                        ) : (
                          <span class="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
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

      {kind === "pool" && props.batches.length > 0 ? (
        <div class="card">
          <header>
            <div class="flex items-center justify-between gap-3">
              <div>
                <h2>本次运行的批量任务</h2>
                <p>实时进度如下，点击刷新查看最新状态。</p>
              </div>
              <a
                href={path}
                class="btn"
                data-variant="outline"
                data-size="sm"
              >
                刷新进度
              </a>
            </div>
          </header>
          <section class="space-y-2 text-sm">
            {props.batches.map((b) => (
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
                <span>
                  设备 #{b.device} · 每笔 {b.amount} · 进度 {b.completed}/
                  {b.quantity}
                </span>
                <span class="badge" data-variant="secondary">
                  {b.failure ?? (b.finished ? "已完成" : "执行中")}
                </span>
              </div>
            ))}
          </section>
        </div>
      ) : null}

      {props.write && kind === "clients" ? (
        <FormDialog
          id="create-client"
          label="新建核销客户"
          action={path}
          submitLabel="创建"
          submitDisabled={enabledGateways.length === 0}
        >
          <SelectField
            id="create-client-gateway"
            label="代收网关"
            name="gateway_id"
            required
            options={
              enabledGateways.length > 0
                ? enabledGateways.map((g) => ({
                    value: String(g.id),
                    label: `${g.name} · ${g.currency}`,
                  }))
                : [{ value: "", label: "暂无可用网关" }]
            }
          />
          <TextField
            id="create-client-username"
            name="username"
            label="登录名"
            required
          />
          <TextField
            id="create-client-nickname"
            name="nickname"
            label="昵称"
            required
          />
          <TextField
            id="create-client-password"
            name="password"
            label="初始密码（≥6 位）"
            type="password"
            minlength={6}
            required
          />
          <Limits prefix="create-client" />
        </FormDialog>
      ) : null}

      {props.items.map((row) => (
        <>
          {props.write && kind !== "pool" ? (
            <FormDialog
              id={`edit-${row.id}`}
              label={`编辑${title} #${row.id}`}
              action={`${path}/${row.id}/edit`}
              submitLabel="保存"
            >
              {kind === "clients" ? (
                <>
                  <TextField
                    id={`edit-${row.id}-nickname`}
                    name="nickname"
                    label="昵称"
                    value={String(row.nickname)}
                    required
                  />
                  <TextField
                    id={`edit-${row.id}-password`}
                    name="password"
                    label="重设密码（留空保留原密码）"
                    type="password"
                  />
                  <Limits prefix={`edit-${row.id}`} row={row} />
                </>
              ) : (
                <TextField
                  id={`edit-${row.id}-priority`}
                  name="priority"
                  label="优先级"
                  type="number"
                  min={0}
                  value={String(Number(row.priority))}
                  required
                />
              )}
            </FormDialog>
          ) : null}
          {props.adjust && kind === "clients" ? (
            <FormDialog
              id={`balance-${row.id}`}
              label={`调整余额 · ${row.nickname}`}
              action={`${path}/${row.id}/balance`}
              submitLabel="确认调整"
            >
              <TextField
                id={`balance-${row.id}-amount`}
                name="amount"
                label={`变动金额（${row.currency} 最小单位，负数扣减）`}
                type="number"
                required
              />
              <TextField
                id={`balance-${row.id}-reason`}
                name="reason"
                label="调整原因"
                required
              />
            </FormDialog>
          ) : null}
        </>
      ))}

      {props.write && kind === "pool" ? (
        <FormDialog
          id="create-batch"
          label="新建一次性预订单任务"
          action={`${path}/batch`}
          submitLabel="开始任务"
          submitDisabled={props.devices.length === 0}
        >
          <SelectField
            id="batch-device"
            label="设备"
            name="device_id"
            required
            options={
              props.devices.length > 0
                ? props.devices.map((d) => ({
                    value: String(d.id),
                    label: `#${d.id} ${d.device_name} · 网关 #${d.gateway_id}`,
                  }))
                : [{ value: "", label: "暂无可用设备" }]
            }
          />
          <TextField
            id="batch-amount"
            name="amount"
            label="每笔金额（最小单位）"
            type="number"
            min={1}
            required
          />
          <TextField
            id="batch-quantity"
            name="quantity"
            label="数量"
            type="number"
            min={1}
            required
          />
        </FormDialog>
      ) : null}
    </>
  );
}
