import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearMorphoRestCache } from './rest-client';
import { loadHolderEarnings, toVaultHolders } from './vault-holders.server';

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

describe('loadHolderEarnings', () => {
  const VAULT = '0x314fD07319ef645bA7D548915CCd91F4788A1839';
  const A = '0xabc0000000000000000000000000000000000001';
  const B = '0xabc0000000000000000000000000000000000002';
  const now = Date.parse('2026-12-24T06:00:00Z') / 1000;

  afterEach(() => {
    vi.unstubAllGlobals();
    clearMorphoRestCache();
  });

  it('subtracts the figure at the period start, and a failed holder is null, not 0', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      urls.push(input);
      if (input.includes(B)) return new Response('{}', { status: 404 });
      const value = input.includes('as_of_date=2026-12-17') ? '100' : '130';
      return Response.json({ data: { net_earnings_assets: value } });
    });
    expect(await loadHolderEarnings(8453, VAULT, [A, B], 'week', now)).toEqual({ [A]: '30', [B]: null });
    expect(urls.filter((u) => u.includes(A))).toHaveLength(2);
  });

  it('reads once per holder for all time', async () => {
    const fetchMock = vi.fn(async () => Response.json({ data: { net_earnings_assets: '130' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadHolderEarnings(8453, VAULT, [A], 'all', now)).toEqual({ [A]: '130' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
