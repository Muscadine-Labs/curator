import { decodeFunctionData, getAddress, type Address, type Hex } from 'viem';
import type { VaultV2PendingItem } from '@/app/api/vaults/[id]/pending/route';
import {
  describeMidnightAdapterCall,
  MIDNIGHT_TIMELOCKED_NAMES,
  midnightSelector,
  midnightSubmitsFromSafeTx,
  type MidnightTimelocksResponse,
} from '@/lib/morpho/midnight-timelocks';
import { loadSafeHistory } from '@/lib/morpho/vault-activity.server';
import { fetchVaultPendingSubmits } from '@/lib/morpho/vault-v2-pending.server';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { publicClient, readContractOutcome } from '@/lib/onchain/client';
import { midnightAdapterAbi } from '@/lib/onchain/midnight-adapter-abi';
import { SAFE_ACCOUNTS } from '@/lib/safe/config';
import { isTransactionServiceConfigured } from '@/lib/safe/transaction-service';
import { logger } from '@/lib/utils/logger';

/**
 * The vault's Midnight adapters: the ones it has, and the ones a pending `addAdapter` will add
 * (their settings should be checked before that is accepted). Read on chain, because the indexer
 * lags an accept. An adapter counts only when it answers `midnight()` and names this vault.
 */
async function findMidnightAdapters(vault: Address, chainId: number): Promise<Array<{ address: Address; added: boolean }>> {
  const [count, pending] = await Promise.all([
    publicClient.readContract({ address: vault, abi: vaultV2Abi, functionName: 'adaptersLength' }),
    fetchVaultPendingSubmits(vault, chainId),
  ]);
  const added = await publicClient.multicall({
    allowFailure: false,
    contracts: Array.from({ length: Number(count) }, (_, i) => ({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'adapters' as const,
      args: [BigInt(i)] as const,
    })),
  });
  const adapters = new Map<string, { address: Address; added: boolean }>();
  for (const address of added) adapters.set(address.toLowerCase(), { address: getAddress(address), added: true });
  for (const item of pending) {
    if (item.functionName !== 'addAdapter') continue;
    const [address] = decodeFunctionData({ abi: vaultV2Abi, data: item.data }).args as readonly [Address];
    if (!adapters.has(address.toLowerCase())) {
      adapters.set(address.toLowerCase(), { address: getAddress(address), added: false });
    }
  }
  const checked = await Promise.all(
    [...adapters.values()].map(async (adapter) => {
      const midnight = await readContractOutcome<Address>(adapter.address, midnightAdapterAbi, 'midnight', [], { probe: true });
      if (midnight.status === 'error') throw new Error(`Adapter ${adapter.address} could not be read`);
      if (midnight.status === 'miss') return null;
      const parent = await publicClient.readContract({
        address: adapter.address,
        abi: midnightAdapterAbi,
        functionName: 'parentVault',
      });
      return parent.toLowerCase() === vault.toLowerCase() ? adapter : null;
    })
  );
  return checked.filter((a) => a !== null);
}

type Submitted = Map<string, { data: Hex; txHash: string }>;

/**
 * Everything the curator ever submitted to each adapter. Only the vault's curator can submit, so
 * its Safe's executed history holds every submission. Morpho's API does not cover the adapter's
 * queue, and a log scan is too wide (Base has 5 blocks a second; free RPCs cap `eth_getLogs`).
 */
async function loadSubmitted(
  curator: Address,
  adapters: readonly Address[]
): Promise<{ submitted: Submitted[]; since: number | null } | { error: string }> {
  const safe = SAFE_ACCOUNTS.find((s) => s.address.toLowerCase() === curator.toLowerCase());
  if (!safe) return { error: 'the vault’s curator is not a Muscadine Safe, so its submissions cannot be listed' };
  if (!isTransactionServiceConfigured()) return { error: 'the Safe API key is not set' };
  try {
    const { txs, truncated } = await loadSafeHistory(safe.address);
    const submitted = adapters.map((adapter): Submitted => {
      const out: Submitted = new Map();
      // Newest first: keep the latest submission of the same calldata.
      for (const tx of txs) {
        if (tx.isSuccessful === false) continue;
        for (const data of midnightSubmitsFromSafeTx({ to: tx.to, data: tx.data }, adapter)) {
          if (!out.has(data)) out.set(data, { data, txHash: tx.transactionHash ?? '' });
        }
      }
      return out;
    });
    const times = txs.map((tx) => Date.parse(tx.executionDate ?? '') / 1000).filter(Number.isFinite);
    return { submitted, since: truncated && times.length > 0 ? Math.floor(Math.min(...times)) : null };
  } catch (error) {
    logger.warn('Midnight adapter submissions unavailable', {
      safe: safe.address,
      error: error instanceof Error ? error.message : String(error),
    });
    return { error: 'the Curator Safe’s history could not be read' };
  }
}

/** Delays and pending changes of a vault's Midnight adapters. Empty `adapters` when it has none. */
export async function loadMidnightTimelocks(
  vaultAddress: string,
  chainId: number,
  asset: { symbol?: string | null; decimals?: number | null }
): Promise<MidnightTimelocksResponse> {
  const vault = getAddress(vaultAddress);
  const adapters = await findMidnightAdapters(vault, chainId);
  if (adapters.length === 0) return { vaultAddress: vault, adapters: [], pendingError: null, pendingSince: null };

  const curator = await publicClient.readContract({ address: vault, abi: vaultV2Abi, functionName: 'curator' });
  const addresses = adapters.map((a) => a.address);
  const [history, delays] = await Promise.all([
    loadSubmitted(curator, addresses),
    Promise.all(
      addresses.map((address) =>
        Promise.all(
          MIDNIGHT_TIMELOCKED_NAMES.map(async (functionName) => {
            const args = [midnightSelector(functionName)] as const;
            const [duration, abdicated] = await Promise.all([
              publicClient.readContract({ address, abi: midnightAdapterAbi, functionName: 'timelock', args }),
              publicClient.readContract({ address, abi: midnightAdapterAbi, functionName: 'abdicated', args }),
            ]);
            return { functionName, durationSeconds: Number(duration), abdicated };
          })
        )
      )
    ),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const pending = await Promise.all(
    addresses.map(async (address, i): Promise<VaultV2PendingItem[]> => {
      if ('error' in history) return [];
      const rows = [...(history.submitted[i]?.values() ?? [])];
      // 0 once accepted or revoked. Read fresh every time, so a row goes away with its transaction.
      const executableAt = await publicClient.multicall({
        allowFailure: false,
        contracts: rows.map((row) => ({
          address,
          abi: midnightAdapterAbi,
          functionName: 'executableAt' as const,
          args: [row.data] as const,
        })),
      });
      return rows
        .map((row, r) => ({ ...row, validAt: Number(executableAt[r]) }))
        .filter((row) => row.validAt > 0)
        .sort((a, b) => a.validAt - b.validAt)
        .map((row, rowId) => {
          const call = describeMidnightAdapterCall(row.data, asset);
          return {
            rowId,
            data: row.data,
            functionName: call?.functionName ?? row.data.slice(0, 10),
            title: call?.title,
            txHash: row.txHash,
            validAt: row.validAt,
            status: row.validAt <= now ? ('ready' as const) : ('waiting' as const),
            summary: call?.summary ?? `Unrecognized adapter call ${row.data.slice(0, 10)}`,
            decoded: { type: 'Unknown' as const },
          };
        });
    })
  );

  return {
    vaultAddress: vault,
    adapters: adapters.map((adapter, i) => ({ ...adapter, timelocks: delays[i] ?? [], pending: pending[i] ?? [] })),
    pendingError: 'error' in history ? history.error : null,
    pendingSince: 'error' in history ? null : history.since,
  };
}
