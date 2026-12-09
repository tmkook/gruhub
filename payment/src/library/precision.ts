/**
 * 金额与费率计算：全部整数运算，禁止浮点。
 * 金额单位：分；费率单位：bp（1bp = 0.01%）。
 */

/** 四舍五入到整数分 */
export function calcFee(amount: number, rateBp: number, fixed = 0): number {
  assertInt(amount, "amount");
  assertInt(rateBp, "rateBp");
  assertInt(fixed, "fixed");
  return Math.round((amount * rateBp) / 10000) + fixed;
}

/** 代收结算金额：商户实际到账 */
export function payinSettlementAmount(amount: number, feeAmount: number): number {
  return amount - feeAmount;
}

/** 代付结算金额：商户实际扣款 */
export function payoutSettlementAmount(amount: number, feeAmount: number): number {
  return amount + feeAmount;
}

function assertInt(value: number, name: string): void {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${name} 必须为整数（分或 bp），收到 ${value}`);
  }
}
