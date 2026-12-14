import { z } from "zod";

const baseOrderFields = {
  merchant_no: z.string().min(1).max(64),
  product_code: z.string().min(1).max(64),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
  /** 指定支付方式时只匹配同 pay_type 的网关；不传则由路由决定 */
  pay_type: z.string().min(1).max(32).optional(),
  notify_url: z.url({ protocol: /^https?$/ }).optional(),
  /** 透传参数：平台不做业务解析，查单与回调通知原样回传 */
  extra: z.record(z.string(), z.unknown()).optional(),
};

/** 代收建单：payload 为网关下单参数 */
export const payinCreateSchema = z.object({
  ...baseOrderFields,
  payload: z.record(z.string(), z.unknown()).optional(),
});

/** 代付收款方：当前模拟银行转账 */
export const payoutPayloadSchema = z.object({
  bank_code: z.string().min(1).max(32),
  bank_account: z.string().min(1).max(64),
  account_name: z.string().min(1).max(128),
});

/** 代付建单：payload 固定为银行转账收款信息 */
export const payoutCreateSchema = z.object({
  ...baseOrderFields,
  payload: payoutPayloadSchema,
});

export type CreatePayinInput = z.infer<typeof payinCreateSchema>;
export type CreatePayoutInput = z.infer<typeof payoutCreateSchema>;

/** 查单参数：merchant_no 与 order_no 二选一（必传其一） */
export const orderQuerySchema = z
  .object({
    merchant_no: z.string().min(1).max(64).optional(),
    order_no: z.string().min(1).max(64).optional(),
  })
  .refine((v) => Boolean(v.merchant_no) !== Boolean(v.order_no), {
    message: "merchant_no 与 order_no 必须二选一",
  });

export type OrderQuery = z.infer<typeof orderQuerySchema>;
