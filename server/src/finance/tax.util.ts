/**
 * 价税拆分（方向二第 4 项：财税轻量）。
 *
 * 约定：订单/采购金额是**含税金额**，taxRate 是百分比（13 = 13%）。
 * 不含税金额 = 含税金额 ÷ (1 + 税率/100)；税额 = 含税金额 − 不含税金额。
 * 税率 0 时不含税金额等于含税金额、税额为 0 —— 与旧数据完全兼容。
 */

const round2 = (value: number) => Math.round(value * 100) / 100;

export function normalizeTaxRate(value: unknown): number {
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < 0) return 0;
  if (rate > 100) return 100;
  return Math.round(rate * 100) / 100;
}

export function splitTax(
  amountInclTax: number,
  taxRate: number,
): { amountExTax: number; taxAmount: number } {
  const amount = Math.round((Number(amountInclTax) || 0) * 100) / 100;
  const rate = normalizeTaxRate(taxRate);
  if (rate <= 0 || amount === 0) {
    return { amountExTax: amount, taxAmount: 0 };
  }
  const amountExTax = round2(amount / (1 + rate / 100));
  const taxAmount = round2(amount - amountExTax);
  return { amountExTax, taxAmount };
}
