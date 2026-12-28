/**
 * Morpho Vault V2 send-assets gate rollout (WhitelistSendAssetsGate).
 *
 * **Underlying-only:** the four production strategy vaults point at one shared gate.
 * Who may deposit is whatever that gate returns (`isWhitelisted`), not a list in this
 * file.
 *
 * The gate contract address is `DEPOSIT_GATE_CONTRACT_ADDRESS` below; change it here after a redeploy.
 * See `docs/deposit-gates.md`. Writes: muscadine-onchain `gate` commands.
 */
import type { Address } from 'viem';
import { getAddress } from 'viem';
import {
  getConfiguredVaultDisplayName,
  getVaultByAddress,
} from '@/lib/config/vaults';
import { getSafeByAddress, getSafeByRole } from '@/lib/safe/config';

export type AllowlistedAddress = {
  address: Address;
  label: string;
};

/** Production gate (Base, 2026-09-05 deploy). Edit this constant when the gate is redeployed. */
export const DEPOSIT_GATE_CONTRACT_ADDRESS: Address = getAddress(
  '0xb7f2598ac79a3c6406dddb81edcc60ea72a134b9'
);

/**
 * Safes that may call `setIsWhitelisted` on the gate (`roleSetter` appoints via
 * `setIsWhitelister`). Allocator can manage the deposit allowlist without Curator Safe.
 */
export function depositGateGateWhitelisters(): AllowlistedAddress[] {
  return [
    { address: getAddress(getSafeByRole('curator').address), label: 'Curator Safe' },
    { address: getAddress(getSafeByRole('allocator').address), label: 'Allocator Safe' },
  ];
}

const UNNAMED_ACCOUNT_LABEL = 'Whitelisted address';

/** Safe or vault label. Otherwise "Whitelisted address". */
export function resolveAllowlistLabel(address: string): string {
  const safe = getSafeByAddress(address);
  if (safe) return safe.role === 'treasury' ? 'Muscadine Treasury' : `${safe.label} Safe`;
  const vault = getVaultByAddress(address);
  if (vault) return getConfiguredVaultDisplayName(vault);
  return UNNAMED_ACCOUNT_LABEL;
}

/** Whether `resolveAllowlistLabel` knows this account, so a preview can show the address if not. */
export function hasAllowlistName(address: string): boolean {
  return resolveAllowlistLabel(address) !== UNNAMED_ACCOUNT_LABEL;
}

export type ConfiguredSendAssetsGate = {
  address: Address;
  label: string;
};

/** Gates the curator UI can interact with. One shared gate today. */
export function configuredSendAssetsGates(): ConfiguredSendAssetsGate[] {
  return [
    {
      address: DEPOSIT_GATE_CONTRACT_ADDRESS,
      label: 'Shared send-assets gate (all underlying vaults)',
    },
  ];
}

