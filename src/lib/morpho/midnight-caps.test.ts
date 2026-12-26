import { decodeFunctionData, keccak256, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import fixture from '@/lib/morpho/fixtures-midnight.json';
import { decodeMidnightCapIdData, encodeMidnightFamilyCapIdData } from '@/lib/morpho/midnight-adapter';
import {
  groupMidnightLoanTerms,
  midnightCapRows,
  planMidnightCaps,
  vaultUsesMidnight,
  type LiveCap,
  type MidnightCapOption,
} from '@/lib/morpho/midnight-caps';
import type { MidnightMarketRow } from '@/lib/morpho/midnight-markets';
import { encodeCollateralCapIdData } from '@/lib/morpho/v2-id-data';
import { curatorWriteToCalldata } from '@/lib/morpho/vault-v2-curator-write';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { v2WriteConfigs } from '@/lib/onchain/vault-writes';
import { buildVaultCalldataPreview, inferVaultSourceFromCalldata } from '@/lib/safe/decode-vault-calldata-preview';

const m = fixture.market;
const row: MidnightMarketRow = {
  market_id: m.id,
  loan_token: m.loanToken,
  maturity: Number(m.maturity),
  rcf_threshold: m.rcfThreshold,
  enter_gate: m.enterGate,
  liquidator_gate: m.liquidatorGate,
  total_units: '5',
  listed: true,
  collaterals: m.collateralParams.map((c) => ({
    token: c.token,
    lltv: c.lltv,
    liquidation_cursor: c.liquidationCursor,
    oracle: c.oracle,
  })),
};
const options = {
  chainId: Number(m.chainId),
  midnight: m.midnight as Address,
  loanToken: m.loanToken.toLowerCase(),
  nowSeconds: Number(m.maturity) - 1000,
};
const asset = { symbol: 'USDC', decimals: 6 };
const cap = (absoluteCap: string, relativeCap: string): LiveCap => ({ absoluteCap, relativeCap, allocation: '0' });
const none = cap('0', '0');

function form(live: LiveCap | null = none, collateral: LiveCap | null = none, pending: Parameters<typeof midnightCapRows>[2] = []) {
  const [terms] = groupMidnightLoanTerms([row], options).terms;
  const option: MidnightCapOption = { ...terms!, cap: live };
  const caps = Object.fromEntries(option.collaterals.map((c) => [c.token.toLowerCase(), collateral]));
  return midnightCapRows(option, caps, pending, 'Terms');
}

/** `submit(increase…Cap(idData, value))` → [function, cap id, value]. */
function unwrap(call: Hex) {
  const submit = decodeFunctionData({ abi: vaultV2Abi, data: call });
  expect(submit.functionName).toBe('submit');
  const inner = decodeFunctionData({ abi: vaultV2Abi, data: submit.args![0] as Hex });
  const [idData, value] = inner.args as [Hex, bigint];
  return [inner.functionName, keccak256(idData), value];
}

describe('encodeMidnightFamilyCapIdData', () => {
  it('rebuilds the bytes of real caps', () => {
    for (const { cap_data, cap_id } of fixture.familyCaps) {
      const target = decodeMidnightCapIdData(cap_data);
      if (target?.kind !== 'family') throw new Error('not a family cap');
      expect(encodeMidnightFamilyCapIdData(target)).toBe(cap_data);
      expect(keccak256(encodeMidnightFamilyCapIdData(target))).toBe(cap_id);
    }
  });
});

describe('groupMidnightLoanTerms', () => {
  it('uses a market whose terms hash to its id', () => {
    const { terms, skipped } = groupMidnightLoanTerms([row], options);
    expect(skipped).toBe(0);
    expect(terms).toHaveLength(1);
    expect(terms[0]).toMatchObject({ listed: true, gated: false, maturities: [Number(m.maturity)], sizeAssets: '5' });
  });

  it('puts collaterals in the contract order when REST returns another one', () => {
    const reversed = { ...row, collaterals: [...row.collaterals!].reverse() };
    expect(groupMidnightLoanTerms([reversed], options)).toEqual(groupMidnightLoanTerms([row], options));
  });

  it('leaves out terms that do not match the market id', () => {
    const wrong = [
      { ...row, rcf_threshold: '1' },
      { ...row, collaterals: row.collaterals!.slice(1) },
      { ...row, collaterals: undefined },
      { ...row, maturity: 'soon' },
    ];
    expect(groupMidnightLoanTerms(wrong, options)).toEqual({ terms: [], skipped: 4 });
  });

  it('skips matured markets and other loan tokens', () => {
    expect(groupMidnightLoanTerms([row], { ...options, nowSeconds: Number(m.maturity) }).terms).toEqual([]);
    expect(groupMidnightLoanTerms([row], { ...options, loanToken: m.midnight }).terms).toEqual([]);
  });
});

describe('planMidnightCaps', () => {
  it('submits both caps of the terms and names what still blocks lending', () => {
    const rows = form();
    const plan = planMidnightCaps(rows, { [rows[0]!.capId]: { absolute: '1,000.5', relative: '2.55' } }, asset);
    expect(plan.errors).toEqual({});
    expect(plan.calls.map(unwrap)).toEqual([
      ['increaseAbsoluteCap', rows[0]!.capId, 1_000_500_000n],
      ['increaseRelativeCap', rows[0]!.capId, 25_500_000_000_000_000n],
    ]);
    expect(plan.stillBlocking).toEqual(rows.slice(1).map((r) => r.label));
  });

  it('uses the collateral token cap id', () => {
    const rows = form(cap('5', '5'));
    const token = m.collateralParams[0]!.token;
    expect(rows[1]!.capId).toBe(keccak256(encodeCollateralCapIdData(token)));
    const plan = planMidnightCaps(rows, { [rows[1]!.capId]: { absolute: '1', relative: '100' } }, asset);
    expect(plan.calls.map(unwrap)[1]).toEqual(['increaseRelativeCap', rows[1]!.capId, 10n ** 18n]);
  });

  it('still blocks when only one of the two caps is set', () => {
    const rows = form(none, cap('5', '5'));
    const plan = planMidnightCaps(rows, { [rows[0]!.capId]: { absolute: '1', relative: '' } }, asset);
    expect(plan.calls).toHaveLength(1);
    expect(plan.stillBlocking).toEqual(['Terms']);
  });

  it.each([
    ['0', ''],
    ['-5', ''],
    ['abc', ''],
    ['1e60', ''],
    ['5', ''],
    ['', '0'],
    ['', '100.1'],
    ['', '1e1'],
    ['', '.'],
    ['', '50'],
    ['9'.repeat(40), ''],
  ])('refuses absolute %j, relative %j', (absolute, relative) => {
    const rows = form(cap('5000000', '500000000000000000'));
    const plan = planMidnightCaps(rows, { [rows[0]!.capId]: { absolute, relative } }, asset);
    expect(plan.errors[rows[0]!.capId]).toBeTruthy();
    expect(plan.calls).toEqual([]);
  });

  it('builds nothing at all while any cap has an error', () => {
    const rows = form();
    const inputs = {
      [rows[0]!.capId]: { absolute: '1', relative: '1' },
      [rows[1]!.capId]: { absolute: 'x', relative: '' },
    };
    expect(planMidnightCaps(rows, inputs, asset).calls).toEqual([]);
  });

  it('refuses to change a cap that could not be read, and does not call it missing', () => {
    const rows = form(null, null);
    expect(planMidnightCaps(rows, {}, asset).stillBlocking).toEqual([]);
    const plan = planMidnightCaps(rows, { [rows[0]!.capId]: { absolute: '1', relative: '' } }, asset);
    expect(plan.errors[rows[0]!.capId]).toMatch(/could not be read/);
  });

  it('counts an increase already waiting, and refuses a second one', () => {
    const idData = form()[0]!.idData;
    const pending = (['increaseAbsoluteCap', 'increaseRelativeCap'] as const).map((functionName) => ({
      data: '0x01',
      functionName,
      decoded: { type: 'IncreaseCap' as const, cap: '7', capType: 'Unknown', capId: '', idData },
    }));
    const rows = form(none, cap('5', '5'), pending);
    expect(rows[0]!.pending.map((p) => p.kind)).toEqual(['absolute', 'relative']);
    expect(planMidnightCaps(rows, {}, asset).stillBlocking).toEqual([]);
    const plan = planMidnightCaps(rows, { [rows[0]!.capId]: { absolute: '9', relative: '' } }, asset);
    expect(plan.errors[rows[0]!.capId]).toMatch(/already waiting/);
    expect(vaultUsesMidnight({ adapters: [], caps: [] }, pending)).toBe(true);
    expect(vaultUsesMidnight({ adapters: [], caps: [] }, [])).toBe(false);
  });
});

describe('Safe preview of submitted caps', () => {
  it('names each cap and says it only starts the timelock', () => {
    const rows = form();
    const vault = '0x89712980Cb434eF5aE4AB29349419eb976B0b496' as Address;
    const { calls } = planMidnightCaps(
      rows,
      Object.fromEntries(rows.map((r) => [r.capId, { absolute: '10', relative: '5' }])),
      asset
    );
    const { data } = curatorWriteToCalldata(v2WriteConfigs.multicall(vault, calls));
    const preview = buildVaultCalldataPreview({ vaultAddress: vault, data, vaultSymbol: 'USDC' });
    expect(preview.title).toBe('Submit timelocked vault changes');
    expect(preview.changes).toHaveLength(calls.length);
    expect(preview.changes[0]!.label).toMatch(/98%/);
    expect(preview.changes[2]!.label).toMatch(/^Collateral 0x/);
    expect(preview.changes.every((c) => c.subtitle?.includes('timelock'))).toBe(true);
    expect(inferVaultSourceFromCalldata(vault, data)).toEqual({ type: 'curator', action: 'submit', vaultAddress: vault });
  });
});
