import { z } from "zod";
import { PAY_STATUS } from "#database/schema";

const PAY_STATUS_VALUES = Object.values(PAY_STATUS) as [string, ...string[]];

const baseOrderFields = {
  merchant_no: z.string().min(1).max(64),
  product_code: z.string().min(1).max(64),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
  /** 指定支付方式时只匹配同 pay_type 的网关；不传则由路由决定 */
  pay_type: z.string().min(1).max(32).optional(),
  notify_url: z.string().url().optional(),
  description: z.string().max(128).optional(),
};

/** 代收建单：payload 不限制结构，原样透传给网关 */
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

/**
 * 查单 / 列表共用查询参数：
 * - 传 merchant_no 或 order_no → 查单（二选一）
 * - 都不传 → 分页列表
 */
export const orderQuerySchema = z
  .object({
    merchant_no: z.string().min(1).max(64).optional(),
    order_no: z.string().min(1).max(64).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    pay_status: z.enum(PAY_STATUS_VALUES).optional(),
    product_code: z.string().min(1).max(64).optional(),
    direction: z.enum(["payin", "payout"]).optional(),
    created_from: z.iso.datetime().optional(),
    created_to: z.iso.datetime().optional(),
  })
  .refine((v) => !(v.merchant_no && v.order_no), {
    message: "merchant_no 与 order_no 只能二选一",
  });

export type OrderQuery = z.infer<typeof orderQuerySchema>;
