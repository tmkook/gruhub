import { z } from "zod";
import { parseIpList } from "./utils";
import { gatewayPayTypes } from "../../adapters/types";

const enabledField = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

export const merchantCreateSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
  username: z.string().min(3).max(64),
  password: z.string().min(6).max(72),
  full_name: z.string().min(1).max(128),
  short_name: z.string().min(1).max(64),
  legal_name: z.string().min(1).max(64),
  legal_phone: z.string().min(5).max(32),
  legal_email: z.email(),
  legal_idcard: z.string().min(6).max(255),
  legal_address: z.string().min(1).max(255),
  legal_entity_type: z.enum(["company", "individual", "personal"]),
  legal_license: z.string().max(128).optional().default(""),
  legal_idcard_photo: z.string().max(512).optional().default(""),
  legal_license_photo: z.string().max(512).optional().default(""),
});


export const merchantUpdateSchema = z.object({
  full_name: z.string().min(1).max(128),
  short_name: z.string().min(1).max(64),
  legal_name: z.string().min(1).max(64),
  legal_phone: z.string().min(5).max(32),
  legal_email: z.email(),
  legal_idcard: z.string().min(6).max(255),
  legal_address: z.string().min(1).max(255),
  legal_entity_type: z.enum(["company", "individual", "personal"]),
  legal_license: z.string().max(128).optional().default(""),
  legal_idcard_photo: z.string().max(512).optional().default(""),
  legal_license_photo: z.string().max(512).optional().default(""),
});

export const gatewayAdapterSchema = z.strictObject({
  adapter_uri: z.string().trim().min(1, "请填写适配器标识").max(256),
  adapter_config: z.string().trim().default("").transform((text, ctx) => {
    try {
      const value: unknown = JSON.parse(text || "{}");
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // 格式错误与非对象值统一提示。
    }
    ctx.addIssue({ code: "custom", message: "适配器配置必须是有效的 JSON 对象，例如 {}" });
    return z.NEVER;
  }),
});

const ipRule = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);

export const gatewayCreateSchema = gatewayAdapterSchema.extend({
  allowed_ips: z.string().max(1024).transform(parseIpList)
    .refine(rules => rules.every(rule => ipRule.safeParse(rule).success), "请填写有效的回调 IP 地址或 CIDR 网段")
    .optional(),
  name: z.string().min(1).max(128),
  currency: z.string().length(3),
  direction: z.enum(["payin", "payout"]),
  pay_type: z.enum(gatewayPayTypes),
  fee_rate: z.coerce.number().int().min(0),
  fee_fixed: z.coerce.number().int().min(0),
  icon_url: z.string().trim().max(128).refine(
    (url) => !url || /^\/(?![\/\\])/.test(url) || z.url({ protocol: /^https?$/ }).safeParse(url).success,
    "图标请使用 HTTP(S) 地址或本站绝对路径",
  ).optional().default(""),
  remark: z.string().max(255).optional().default(""),
  enabled: enabledField.optional().default(true),
});

export const gatewayUpdateSchema = gatewayCreateSchema.extend({ enabled: enabledField });

export const accountCreateSchema = z.object({
  name: z.string().min(1).max(64),
  email: z.email(),
  password: z.string().min(6).max(72),
  role: z.string().min(2).max(32),
});

export const accountUpdateSchema = z.object({
  name: z.string().min(1).max(64),
  role: z.string().min(2).max(32),
  enabled: enabledField,
});

export const passwordSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(6).max(72),
  confirm_password: z.string().min(6).max(72),
});

export const roleCreateSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(1).max(64),
  description: z.string().max(255).optional().default(""),
});

export const roleUpdateSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(255).optional().default(""),
  enabled: enabledField,
});

export const permissionCreateSchema = z.object({
  code: z.string().min(3).max(64),
  name: z.string().min(1).max(64),
  group_name: z.string().min(1).max(32),
  description: z.string().max(255).optional().default(""),
});

export const permissionUpdateSchema = z.object({
  name: z.string().min(1).max(64),
  group_name: z.string().min(1).max(32),
  description: z.string().max(255).optional().default(""),
  enabled: enabledField,
});

export const settingCreateSchema = z.object({
  key: z.string().min(1).max(255),
  name: z.string().min(1).max(64),
  value: z.string().min(1).max(128),
  remark: z.string().max(64).optional().default(""),
});

export const settingUpdateSchema = z.object({
  name: z.string().min(1).max(64),
  value: z.string().min(1).max(128),
  remark: z.string().max(64).optional().default(""),
  enabled: enabledField,
});

export const appCreateSchema = z.object({
  merchant_id: z.coerce.number().int().positive(),
  app_name: z.string().min(1).max(64),
  notify_url: z.string().max(512).optional().default(""),
  allowed_ips: z.string().max(1024).optional().default(""),
  remark: z.string().max(255).optional().default(""),
});

export const appUpdateSchema = z.object({
  app_name: z.string().min(1).max(64),
  notify_url: z.string().max(512).optional().default(""),
  allowed_ips: z.string().max(1024).optional().default(""),
  remark: z.string().max(255).optional().default(""),
});

export const walletChangeSchema = z.object({
  amount: z.coerce.number().int().refine((value) => value !== 0, "金额不能为 0"),
  remark: z.string().max(255).optional().default(""),
});

export const productCreateSchema = z.object({
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(128),
  remark: z.string().max(255).optional().default(""),
});

export const productUpdateSchema = z.object({
  name: z.string().min(1).max(128),
  remark: z.string().max(255).optional().default(""),
  enabled: enabledField,
});

export const bindChannelSchema = z.object({
  direction: z.enum(["payin", "payout"]),
  channel_id: z.coerce.number().int().positive(),
  strategy: z.enum(["quality", "speed", "fee", "idle", "even"]),
  priority: z.coerce.number().int().min(1),
  weight: z.coerce.number().int().min(1),
  enabled: enabledField.default(true),
});

export const channelCreateSchema = z.object({
  name: z.string().min(1).max(128),
  remark: z.string().max(255).optional().default(""),
});

export const channelUpdateSchema = channelCreateSchema.extend({
  enabled: enabledField,
});

export const bindGatewaySchema = z.object({
  direction: z.enum(["payin", "payout"]),
  gateway_id: z.coerce.number().int().positive(),
  min_amount: z.coerce.number().int().min(0),
  max_amount: z.coerce.number().int().min(0),
  allowed_amount: z.string().max(512).optional().default(""),
  priority: z.coerce.number().int().min(1),
  weight: z.coerce.number().int().min(1),
  enabled: enabledField.default(true),
});

export const merchantProductRatesSchema = z.object({
  fee_rate: z.coerce.number().int().min(0),
  fee_fixed: z.coerce.number().int().min(0),
});

export const bindMerchantProductSchema = merchantProductRatesSchema.extend({
  product_id: z.coerce.number().int().positive(),
  direction: z.enum(["payin", "payout"]),
});

/** 表单校验失败时取第一条错误，用于页面提示 */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "参数不合法";
  return `${issue.path.join(".") || "参数"}: ${issue.message}`;
}
