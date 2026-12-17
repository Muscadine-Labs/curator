import { morphoRestList, morphoSelector } from '@/lib/morpho/rest-client';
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
