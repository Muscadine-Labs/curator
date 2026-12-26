import { logger } from '@/lib/utils/logger';
import { earningsBetween, holderEarningsStartDate, type HolderEarningsPeriod } from '@/lib/morpho/holder-earnings';
import { morphoRestGet, morphoRestList, morphoSelector } from '@/lib/morpho/rest-client';
import { toBigInt } from '@/lib/morpho/rest-data';

/**
 * Every current holder of a Vault V2 from Morpho REST `/v0/vaults-v2/{v}/positions` (public,
 * every nonzero position, largest shares first; added to the spec by 2026-12-17). Read in full
 * (1,000 rows a page) so a top list ranks the whole vault; `morphoRestList` throws rather than
 * return a cut list. Cached 30s by the REST client.
 */

export type RestVaultPosition = {
  user_address?: string | null;
  shares?: string | null;
  assets?: string | null;
};

export type VaultHolderRow = {
  address: string;
  shares: bigint;
  /** Underlying asset base units at the page's indexed block. */
  assets: bigint;
};

const NOT_DEPOSITORS = new Set([
  '0x0000000000000000000000000000000000000000',
  // Inflation-protection shares minted at vault creation.
  '0x000000000000000000000000000000000000dead',
]);

/** Pure: REST rows → holders, dropping the zero / dead addresses and empty rows. */
export function toVaultHolders(rows: readonly RestVaultPosition[]): VaultHolderRow[] {
  const out: VaultHolderRow[] = [];
  for (const r of rows) {
    const address = r.user_address?.trim();
    if (!address || NOT_DEPOSITORS.has(address.toLowerCase())) continue;
    const shares = toBigInt(r.shares);
    if (shares <= BigInt(0)) continue;
    out.push({ address, shares, assets: toBigInt(r.assets) });
  }
  return out;
}

export async function loadVaultHolders(chainId: number, vaultAddress: string): Promise<VaultHolderRow[]> {
  const rows = await morphoRestList<RestVaultPosition>(`/v0/vaults-v2/${morphoSelector(chainId, vaultAddress)}/positions`, {
    limit: 1000,
  });
  return toVaultHolders(rows);
}

/**
 * Each holder's earnings over `period` in raw asset units: Morpho's average-cost
 * `net_earnings_assets` now minus the same figure at the period start (`as_of_date`). One read
 * per holder for all time, two for a dated period. A holder whose read failed is `null`.
 */
export async function loadHolderEarnings(
  chainId: number,
  vaultAddress: string,
  users: readonly string[],
  period: HolderEarningsPeriod,
  nowTs: number = Math.floor(Date.now() / 1000)
): Promise<Record<string, string | null>> {
  const startDate = holderEarningsStartDate(period, nowTs);
  const read = async (user: string, asOf?: string) => {
    const data = await morphoRestGet<{ net_earnings_assets?: string | null }>(
      `/v0/vaults-v2/${morphoSelector(chainId, vaultAddress)}/users/${user}/position/performance`,
      asOf ? { as_of_date: asOf } : undefined
    );
    return data.net_earnings_assets ?? null;
  };
  // Requests in flight are capped for the whole process by the REST client.
  const entries = await Promise.all(
    users.map(async (user): Promise<[string, string | null]> => {
      try {
        const [now, start] = await Promise.all([read(user), startDate ? read(user, startDate) : '0']);
        return [user, earningsBetween(now, start)];
      } catch (error) {
        logger.warn('Holder earnings read failed', {
          vault: vaultAddress,
          error: error instanceof Error ? error.message : String(error),
        });
        return [user, null];
      }
    })
  );
  return Object.fromEntries(entries);
}
