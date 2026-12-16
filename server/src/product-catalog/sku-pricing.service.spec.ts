import {
  computeSkuMargin,
  type SkuPricingInput,
} from './sku-pricing.service';

/**
 * 毛利计算是「算错不报错、只会让人少赚钱」的那类逻辑，
 * 用固定输入把边界钉死。
 */
describe('computeSkuMargin', () => {
  it('毛利 = 售价 − 采购价 − 头程 − 平台费', () => {
    const result = computeSkuMargin({
      costPrice: 100,
      headFee: 1.2,
      salePrice: 177.83,
      platformFee: 0,
    });
    expect(result.grossProfit).toBe(76.63);
    expect(result.marginRate).toBe(0.4309);
  });

  it('亏损时毛利为负数，不被截成 0', () => {
    const result = computeSkuMargin({
      costPrice: 100,
      headFee: 1.2,
      salePrice: 50,
      platformFee: 0,
    });
    expect(result.grossProfit).toBe(-51.2);
    expect(result.marginRate).toBe(-1.024);
  });

  it('售价为 0 时毛利率返回 0，不产生 NaN/Infinity', () => {
    const result = computeSkuMargin({ costPrice: 50, salePrice: 0 });
    expect(result.marginRate).toBe(0);
    expect(Number.isFinite(result.marginRate)).toBe(true);
    expect(result.grossProfit).toBe(-50);
  });

  it('成本项为负时按 0 处理（负数采购价没有业务含义）', () => {
    const result = computeSkuMargin({
      costPrice: -10,
      headFee: -1,
      platformFee: -5,
      salePrice: 20,
    });
    expect(result.costPrice).toBe(0);
    expect(result.headFee).toBe(0);
    expect(result.platformFee).toBe(0);
    expect(result.grossProfit).toBe(20);
  });

  it('空值按 0 处理，不产生 NaN', () => {
    const result = computeSkuMargin({} as SkuPricingInput);
    expect(result.costPrice).toBe(0);
    expect(result.salePrice).toBe(0);
    expect(result.marginRate).toBe(0);
    expect(Number.isFinite(result.grossProfit)).toBe(true);
  });

  it('字符串数字也能解析（表单传来的是字符串）', () => {
    const result = computeSkuMargin({
      costPrice: '88.5' as unknown as number,
      salePrice: '150' as unknown as number,
    });
    expect(result.costPrice).toBe(88.5);
    expect(result.grossProfit).toBe(61.5);
  });

  it('毛利率保留 4 位小数，37.5% 不被截成 37%', () => {
    const result = computeSkuMargin({
      costPrice: 37.5,
      salePrice: 60,
    });
    expect(result.marginRate).toBe(0.375);
  });

  it('全部成本项都参与计算（头程与平台费不能漏）', () => {
    const withFee = computeSkuMargin({
      costPrice: 10,
      headFee: 3,
      platformFee: 2,
      salePrice: 30,
    });
    const withoutFee = computeSkuMargin({ costPrice: 10, salePrice: 30 });
    expect(withFee.grossProfit).toBe(15);
    expect(withoutFee.grossProfit).toBe(20);
  });
});
