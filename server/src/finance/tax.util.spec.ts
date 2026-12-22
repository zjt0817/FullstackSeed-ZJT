import { normalizeTaxRate, splitTax } from './tax.util';

describe('价税拆分', () => {
  it('13% 税率：含税 113 → 不含税 100、税额 13', () => {
    expect(splitTax(113, 13)).toEqual({ amountExTax: 100, taxAmount: 13 });
  });

  it('税率 0 与旧数据完全兼容：不含税 = 含税、税额 0', () => {
    expect(splitTax(12.99, 0)).toEqual({ amountExTax: 12.99, taxAmount: 0 });
  });

  it('金额 0 → 双 0', () => {
    expect(splitTax(0, 13)).toEqual({ amountExTax: 0, taxAmount: 0 });
  });

  it('6% 税率：含税 106 → 不含税 100、税额 6', () => {
    expect(splitTax(106, 6)).toEqual({ amountExTax: 100, taxAmount: 6 });
  });

  it('四舍五入到分，且不含税 + 税额 = 含税', () => {
    const { amountExTax, taxAmount } = splitTax(12.99, 13);
    expect(Math.round((amountExTax + taxAmount) * 100) / 100).toBe(12.99);
  });

  it('normalizeTaxRate：越界夹到 0–100，非法值回落 0', () => {
    expect(normalizeTaxRate(-1)).toBe(0);
    expect(normalizeTaxRate(150)).toBe(100);
    expect(normalizeTaxRate('abc')).toBe(0);
    expect(normalizeTaxRate(13)).toBe(13);
    expect(normalizeTaxRate(13.456)).toBe(13.46);
  });
});
