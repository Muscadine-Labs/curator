import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeFunctionData, keccak256, toFunctionSelector } from 'viem';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { capTypeFromIdData, decodePendingCall, encodePendingAction } from '@/lib/morpho/vault-v2-pending-decode';
import pendingFixtures from './fixtures-pending-governance.json';

const ADDR = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf';
const collateralIdData = encodeAbiParameters(
  [{ type: 'string' }, { type: 'address' }],
  ['collateralToken', ADDR]
);
const adapterIdData = encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['this', ADDR]);

describe('capTypeFromIdData', () => {
  it('reads the cap kind from the idData tag', () => {
    expect(capTypeFromIdData(collateralIdData)).toBe('Collateral');
    expect(capTypeFromIdData(adapterIdData)).toBe('Adapter');
    expect(capTypeFromIdData('0x1234')).toBe('Unknown');
  });
});

describe('decodePendingCall', () => {
  it('decodes a cap increase with its amount, idData and cap id', () => {
    const data = encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'increaseAbsoluteCap',
      args: [collateralIdData, 50_000_000_000n],
    });
    expect(decodePendingCall(data)).toEqual({
      functionName: 'increaseAbsoluteCap',
      decoded: {
        type: 'IncreaseCap',
        cap: '50000000000',
        capType: 'Collateral',
        capId: keccak256(collateralIdData),
        idData: collateralIdData,
      },
    });
  });

  it('names the function a timelock change targets', () => {
    const selector = toFunctionSelector('setPerformanceFee(uint256)');
    const data = encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'increaseTimelock',
      args: [selector, 86_400n],
    });
    expect(decodePendingCall(data)?.decoded).toEqual({
      type: 'Timelock',
      selector,
      functionName: 'setPerformanceFee',
      timelock: '86400',
    });
  });

  it('decodes allocator grants', () => {
    const data = encodeFunctionData({ abi: vaultV2Abi, functionName: 'setIsAllocator', args: [ADDR, true] });
    expect(decodePendingCall(data)?.decoded).toEqual({ type: 'SetIsAllocator', account: ADDR, isAllocator: true });
  });

  it('returns null for calldata the vault ABI cannot decode', () => {
    expect(decodePendingCall('0xdeadbeef')).toBeNull();
  });
});

describe('pending management fee label', () => {
  it('shows the per-second calldata rate per year', async () => {
    const { describePendingDecoded } = await import('@/lib/morpho/vault-v2-api');
    const perSecond = String(Math.round((0.02 / 31_536_000) * 1e18));
    expect(describePendingDecoded({ type: 'SetManagementFee', managementFee: perSecond })).toBe(
      'Management fee → 2.00% a year'
    );
  });
});

describe('encodePendingAction', () => {
  // Real Base pending actions (REST rows) with the `Submit` calldata from their receipts.
  it.each(pendingFixtures.map((f) => [f.action_type, f] as const))(
    'rebuilds the %s calldata byte for byte',
    (_type, fixture) => {
      const data = encodePendingAction({ action_type: fixture.action_type, parameters: fixture.parameters });
      expect(data).not.toBeNull();
      expect(fixture.submits.map((s) => s.toLowerCase())).toContain(data!.toLowerCase());
    }
  );

  const SEL = toFunctionSelector('setPerformanceFee(uint256)');
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['set_is_allocator', { account: ADDR, is_allocator: true }, 'setIsAllocator'],
    ['set_receive_shares_gate', { new_gate: ADDR }, 'setReceiveSharesGate'],
    ['set_send_shares_gate', { new_gate: ADDR }, 'setSendSharesGate'],
    ['set_receive_assets_gate', { new_gate: ADDR }, 'setReceiveAssetsGate'],
    ['set_send_assets_gate', { new_gate: ADDR }, 'setSendAssetsGate'],
    ['set_adapter_registry', { new_adapter_registry: ADDR }, 'setAdapterRegistry'],
    ['add_adapter', { adapter: ADDR }, 'addAdapter'],
    ['remove_adapter', { adapter: ADDR }, 'removeAdapter'],
    ['increase_timelock', { selector: SEL, new_duration_seconds: '604800' }, 'increaseTimelock'],
    ['decrease_timelock', { selector: SEL, new_duration_seconds: '0' }, 'decreaseTimelock'],
    ['abdicate', { selector: SEL }, 'abdicate'],
    ['set_performance_fee', { new_fee_wad: '100000000000000000' }, 'setPerformanceFee'],
    ['set_management_fee', { new_fee_wad: '317097919' }, 'setManagementFee'],
    ['set_performance_fee_recipient', { new_recipient: ADDR }, 'setPerformanceFeeRecipient'],
    ['set_management_fee_recipient', { new_recipient: ADDR }, 'setManagementFeeRecipient'],
    ['increase_absolute_cap', { id_data: collateralIdData, new_absolute_cap: '1000000' }, 'increaseAbsoluteCap'],
    ['increase_relative_cap', { id_data: adapterIdData, new_relative_cap_wad: '500000000000000000' }, 'increaseRelativeCap'],
    ['set_force_deallocate_penalty', { adapter: ADDR, new_penalty_wad: '1000000000000000' }, 'setForceDeallocatePenalty'],
  ];

  it.each(cases)('encodes %s as %s', (action_type, parameters, functionName) => {
    const data = encodePendingAction({ action_type, parameters });
    expect(data).not.toBeNull();
    expect(decodePendingCall(data!)?.functionName).toBe(functionName);
  });

  it('returns null for rows REST could not decode, so the receipt is read instead', () => {
    expect(encodePendingAction({ action_type: 'unknown', parameters: null })).toBeNull();
    expect(encodePendingAction({ action_type: 'set_new_thing', parameters: { x: 1 } })).toBeNull();
    expect(encodePendingAction({ action_type: 'add_adapter', parameters: { adapter: 'nope' } })).toBeNull();
    expect(encodePendingAction({ action_type: 'increase_absolute_cap', parameters: { id_data: collateralIdData } })).toBeNull();
  });
});
