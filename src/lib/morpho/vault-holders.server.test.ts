import { describe, expect, it } from 'vitest';
import { toVaultHolders } from './vault-holders.server';

describe('toVaultHolders', () => {
  it('drops the zero and dead addresses and empty rows', () => {
    expect(
      toVaultHolders([
        { user_address: '0xAbc0000000000000000000000000000000000001', shares: '10', assets: '11' },
        { user_address: '0x000000000000000000000000000000000000dEaD', shares: '5', assets: '5' },
        { user_address: '0x0000000000000000000000000000000000000000', shares: '1', assets: '1' },
        { user_address: '0xAbc0000000000000000000000000000000000002', shares: '0', assets: '0' },
        { user_address: null, shares: '3', assets: '3' },
      ])
    ).toEqual([{ address: '0xAbc0000000000000000000000000000000000001', shares: BigInt(10), assets: BigInt(11) }]);
  });
});
