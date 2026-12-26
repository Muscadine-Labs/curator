import { describe, expect, it } from 'vitest';
import {
  borrowToTargetUsd,
  collateralAtRiskCurve,
  collateralAtRiskFromMorpho,
  isCollateralAtRiskKnown,
  healthTone,
  rawAmountString,
  shareOf,
} from '@/lib/morpho/market-activity-math';
import { irmCurveFromRateAtTarget, mergeSuppliers, positionLtv } from '@/lib/morpho/market-activity.server';

describe('rawAmountString', () => {
  it('keeps integer strings and safe numbers', () => {
    expect(rawAmountString('123')).toBe('123');
    expect(rawAmountString(31055591657)).toBe('31055591657');
  });
  it('turns large floats into integer strings, not exponent form', () => {
    expect(rawAmountString(1.2e21)).toBe('1200000000000000000000');
  });
  it('returns null for empty input', () => {
    expect(rawAmountString(null)).toBeNull();
    expect(rawAmountString('')).toBeNull();
  });
});

describe('collateralAtRiskCurve', () => {
  const positions = [
    { collateralUsd: 100, priceVariationToLiquidationPrice: -0.07 },
    { collateralUsd: 50, priceVariationToLiquidationPrice: -0.25 },
    { collateralUsd: 10, priceVariationToLiquidationPrice: 0.01 }, // already liquidatable
    { collateralUsd: 999, priceVariationToLiquidationPrice: null }, // no borrow
  ];
  it('accumulates collateral as the drop deepens', () => {
    const curve = collateralAtRiskCurve(positions, [0, -0.05, -0.1, -0.25, -0.3]);
    expect(curve.map((p) => p.collateralUsd)).toEqual([10, 10, 110, 160, 160]);
    expect(curve.map((p) => p.positions)).toEqual([1, 1, 2, 3, 3]);
  });
  it('defaults to 0% … −99% in 1% steps', () => {
    const curve = collateralAtRiskCurve([]);
    expect(curve).toHaveLength(100);
    expect(curve[1].priceChange).toBeCloseTo(-0.01);
    expect(curve[99].priceChange).toBeCloseTo(-0.99);
  });
});

describe('IRM helpers', () => {
  it('computes borrow (or repay) to reach target', () => {
    expect(borrowToTargetUsd(1000, 800, 0.9)).toBeCloseTo(100);
    expect(borrowToTargetUsd(1000, 950, 0.9)).toBeCloseTo(-50);
    expect(borrowToTargetUsd(null, 1, 0.9)).toBeNull();
  });
  it('computes shares and health tones', () => {
    expect(shareOf(25, 100)).toBe(0.25);
    expect(shareOf(1, 0)).toBeNull();
    expect(healthTone(0.99)).toBe('liquidatable');
    expect(healthTone(1.03)).toBe('danger');
    expect(healthTone(1.1)).toBe('warning');
    expect(healthTone(2)).toBe('healthy');
    expect(healthTone(null)).toBe('unknown');
  });
});

describe('collateralAtRiskFromMorpho', () => {
  it('maps price ratios to price changes, 0% first', () => {
    const out = collateralAtRiskFromMorpho([
      { collateralPriceRatio: 0.9, collateralUsd: 45 },
      { collateralPriceRatio: 1, collateralUsd: 0 },
      { collateralPriceRatio: 0.5, collateralUsd: null },
    ]);
    expect(out.map((p) => p.priceChange)).toEqual([0, -0.1, -0.5]);
    expect(out.map((p) => p.collateralUsd)).toEqual([0, 45, 0]);
    expect(out[1].positions).toBeNull();
  });
});

describe('irmCurveFromRateAtTarget', () => {
  it('samples 0–100% utilization; at 90% borrow APY is the rate at target', () => {
    const rateAtTarget = String(Math.round((Math.log(1.04) / 31_536_000) * 1e18));
    const curve = irmCurveFromRateAtTarget(rateAtTarget, 0);
    expect(curve).toHaveLength(101);
    expect(curve[90]!.borrowApy).toBeCloseTo(0.04, 4);
    // blue-sdk getSupplyApy: compound borrow rate × utilization.
    expect(curve[90]!.supplyApy).toBeCloseTo(Math.pow(1.04, 0.9) - 1, 6);
    expect(curve[100]!.borrowApy).toBeGreaterThan(curve[90]!.borrowApy);
    expect(curve[0]!.supplyApy).toBe(0);
  });
});

describe('positionLtv', () => {
  it('is borrowed × 1e36 / (collateral × oracle price)', () => {
    // 1 cbBTC (8 dp) at 100,000 USDC (6 dp): price = 1e5 × 1e36 × 1e6 / 1e8.
    const price = BigInt(100_000) * BigInt(10) ** BigInt(34);
    expect(positionLtv(BigInt(50_000_000_000), BigInt(100_000_000), price)).toBeCloseTo(0.5, 12);
  });
  it('is null with no collateral value', () => {
    expect(positionLtv(BigInt(1), BigInt(0), BigInt(1))).toBeNull();
  });
});

describe('mergeSuppliers', () => {
  const usd = (raw: bigint) => Number(raw);
  it('names Muscadine adapters, adds Muscadine vaults outside the page, sorts largest first', () => {
    const rows = mergeSuppliers(
      [
        { address: '0xBig', supplyAssets: BigInt(1000) },
        { address: '0xadapterA', supplyAssets: BigInt(500) },
      ],
      [
        { address: '0xAdapterA', supplyAssets: '500', supplyAssetsUsd: 500, vaultAddress: '0xvA', vaultName: 'Vault A' },
        { address: '0xAdapterB', supplyAssets: '700', supplyAssetsUsd: 700, vaultAddress: '0xvB', vaultName: 'Vault B' },
      ],
      usd
    );
    expect(rows.map((r) => [r.address, r.vaultName])).toEqual([
      ['0xBig', null],
      ['0xAdapterB', 'Vault B'],
      ['0xadapterA', 'Vault A'],
    ]);
  });
});

describe('isCollateralAtRiskKnown', () => {
  const ok = { oraclePriced: true, collateralPrice: 2, collateralDecimals: 18 };
  it('needs the oracle price, the collateral price and the collateral decimals', () => {
    expect(isCollateralAtRiskKnown(ok)).toBe(true);
    expect(isCollateralAtRiskKnown({ ...ok, oraclePriced: false })).toBe(false);
    expect(isCollateralAtRiskKnown({ ...ok, collateralPrice: null })).toBe(false);
    expect(isCollateralAtRiskKnown({ ...ok, collateralDecimals: null })).toBe(false);
  });
});
