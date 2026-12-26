import { getAddress } from 'viem';
import {
  getActiveVaultAddressesForStats,
  getConfiguredVaultDisplayName,
  vaultDisplayName,
} from '@/lib/config/vaults';
import { BASE_CHAIN_ID } from '@/lib/constants';
import { API_CACHE_MAX_AGE_MS } from '@/lib/api/response-cache';
import { withServerResponseCache } from '@/lib/api/server-response-cache';
import { loadRestVaultSnapshot } from '@/lib/morpho/rest-vault.server';
import { rawToNumber } from '@/lib/morpho/rest-data';
import { loadVaultHolders } from '@/lib/morpho/vault-holders.server';
import { findVaultAdapterHolders } from '@/lib/morpho/vault-adapter-holders.server';
import { logger } from '@/lib/utils/logger';

export type ProtocolUserVaultPosition = {
  vaultAddress: string;
  vaultName: string;
  assetSymbol: string;
  assetDecimals: number | null;
  assets: string | null;
  /** At today's asset price. */
  assetsUsd: number | null;
  shares: string | null;
};

export type ProtocolUser = {
  address: string;
  totalUsd: number;
  vaultCount: number;
  positions: ProtocolUserVaultPosition[];
};

export type ProtocolUsersResponse = {
  users: ProtocolUser[];
  totalUsers: number;
  /** Some vaults' holders failed to load: the list is incomplete (not cached). */
  warning: string | null;
};

/**
 * Unique depositors across active vaults, from Morpho REST `/v0/vaults-v2/{v}/positions`
 * (every holder). Another vault's Vault V2 adapter holding shares is not a user.
 */
async function readProtocolUsers(): Promise<ProtocolUsersResponse> {
  const vaults = getActiveVaultAddressesForStats();
  const byUser = new Map<string, ProtocolUser>();
  const failed: string[] = [];

  const results = await Promise.all(
    vaults.map(async (vault) => {
      const chainId = vault.chainId ?? BASE_CHAIN_ID;
      try {
        const [holders, snap] = await Promise.all([
          loadVaultHolders(chainId, vault.address),
          loadRestVaultSnapshot(chainId, vault.address),
        ]);
        return { vault, holders, snap };
      } catch (error) {
        failed.push(getConfiguredVaultDisplayName(vault));
        logger.warn('Vault holders read failed', {
          vault: vault.address,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    })
  );

  for (const r of results) {
    if (!r) continue;
    const { vault, holders, snap } = r;
    const vaultName = vaultDisplayName(snap.vault.name?.trim() || getConfiguredVaultDisplayName(vault));
    const decimals = snap.vault.asset.decimals;
    for (const h of holders) {
      const key = h.address.toLowerCase();
      const assetsUsd = snap.priceUsd === null ? null : rawToNumber(h.assets, decimals) * snap.priceUsd;
      const position: ProtocolUserVaultPosition = {
        vaultAddress: getAddress(vault.address),
        vaultName,
        assetSymbol: snap.vault.asset.symbol ?? vault.assetSymbol,
        assetDecimals: decimals,
        assets: h.assets.toString(),
        assetsUsd,
        shares: h.shares.toString(),
      };
      const existing = byUser.get(key);
      if (existing) {
        existing.positions.push(position);
        existing.totalUsd += assetsUsd ?? 0;
        existing.vaultCount = existing.positions.length;
      } else {
        byUser.set(key, { address: getAddress(h.address), totalUsd: assetsUsd ?? 0, vaultCount: 1, positions: [position] });
      }
    }
  }

  for (const adapter of await findVaultAdapterHolders(byUser.keys())) byUser.delete(adapter);

  const users = Array.from(byUser.values()).sort((a, b) => b.totalUsd - a.totalUsd);
  return {
    users,
    totalUsers: users.length,
    warning: failed.length > 0 ? `Holders failed to load for ${failed.join(', ')}; the list is incomplete.` : null,
  };
}

/** Cached 30s; a result with `warning` (some vault failed) is not cached. */
export function loadProtocolUsers(): Promise<ProtocolUsersResponse> {
  return withServerResponseCache('protocol-users-rest', API_CACHE_MAX_AGE_MS, readProtocolUsers, (r) => r.warning == null);
}
