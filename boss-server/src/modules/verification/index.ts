import { z } from "zod";
import { env } from "#env";
import { clientServer, segment } from "../../clients/client-server";

const admin = clientServer(env.CLIENT_SERVER_API_KEY);
export const resources = {
  ledger: { title: "核销流水", key: "id", search: "keyword", filters: ["kind"] },
  user: { title: "核销用户", key: "id", search: "keyword", filters: ["status", "product_name"] },
  device: { title: "核销设备", key: "device_id", search: "product_name", filters: ["online"] },
  account: {
    title: "核销账号",
    key: "account_key",
    search: "keyword",
    filters: ["product_name", "accept_status", "account_status"],
  },
  order: {
    title: "核销订单",
    key: "order_key",
    search: "order_no",
    filters: ["product_name", "status"],
  },
} as const;
export type Resource = keyof typeof resources;
const scalar = z.union([z.string(), z.number(), z.null(), z.boolean()]);
export type Row = Record<string, z.infer<typeof scalar>>;
const list = z.array(z.record(z.string(), scalar));

export async function pageOf(
  kind: Resource,
  query: Record<string, string | undefined>,
  page: number,
  limit: number,
) {
  const { search, filters, key } = resources[kind];
  const params = new URLSearchParams({ limit: String(limit), offset: String((page - 1) * limit) });
  for (const field of [search, ...filters]) if (query[field]) params.set(field, query[field]);
  const result = await admin("/api/" + kind + "?" + params);
  const rows = list.parse(result.data);
  if (rows.some((row) => !row[key])) throw new Error("缺少核销记录标识");
  return { rows, total: z.int().nonnegative().parse(result.total), params: Object.fromEntries(params) };
}

const text = z.string().trim().min(1).max(128);
const amount = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative().max(2147483647));
const actions = {
  ledger: {},
  user: {
    create: z.object({ username: text, password: z.string().min(6).max(128), product_name: text }),
    edit: z
      .object({
        status: z.enum(["active", "disabled"]).optional(),
        dispatch_enabled: z
          .enum(["true", "false"])
          .transform((v) => v === "true")
          .optional(),
      })
      .refine((v) => Object.keys(v).length > 0),
    balance: z.object({ balance: amount }),
    "reset-password": z.object({}),
  },
  device: {
    edit: z
      .object({
        name: text.optional(),
        ready: z
          .enum(["true", "false"])
          .transform((v) => v === "true")
          .optional(),
      })
      .refine((v) => Object.keys(v).length > 0),
    kick: z.object({}),
    send: z.object({
      type: text,
      data: z
        .string()
        .max(16384)
        .transform((value) => JSON.parse(value))
        .pipe(z.record(z.string(), z.unknown())),
    }),
  },
  account: {
    edit: z.object({
      weight: amount.pipe(z.int().max(9999)),
      daily_limit: amount,
      total_limit: amount,
      recharge_target: z.string().trim().max(128),
      accept_status: z.enum(["ready", "paused"]),
    }),
    test: z.object({}),
  },
  order: { notify: z.object({}) },
} satisfies Record<Resource, Record<string, z.ZodType>>;

export async function execute(kind: Resource, action: string, form: Record<string, string>) {
  if (kind === "ledger") throw new Error("流水只读");
  const base = "/api/" + kind;
  const id = action === "create" ? "" : "/" + segment(text.parse(form.key));
  if (action === "delete") {
    await admin(base + id, "DELETE");
    return "已删除";
  }
  const operations: Record<string, z.ZodType> = actions[kind];
  if (!Object.hasOwn(operations, action)) throw new Error("不支持的操作");
  const data = operations[action]!.parse(form);
  const path = base + id + (action === "create" || action === "edit" ? "" : "/" + action);
  const result = await admin(path, action === "edit" ? "PUT" : "POST", data, 35000);
  const outcome = z
    .object({
      ok: z.boolean().optional(),
      paid: z.boolean().optional(),
      kicked: z.boolean().optional(),
      notified: z.boolean().optional(),
    })
    .parse(result.data);
  if (outcome.ok === false || outcome.kicked === false) throw new Error("核销操作未成功");
  return "操作成功";
}

export async function serviceHealth() {
  return z
    .object({
      online_devices: z.number(),
      total_devices: z.number(),
      total_free_slots: z.number(),
      total_pool_count: z.number(),
    })
    .parse((await admin("/health")).data);
}
