'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { getAddress, type Address } from 'viem';
import { useConnection } from 'wagmi';
import { TxPreviewDialog } from '@/components/morpho/TxPreviewDialog';
import { Button } from '@/components/ui/button';
import { useVaultWrite } from '@/lib/hooks/useVaultWrite';
import { vaultV2GovernanceQueryKey } from '@/lib/hooks/useVaultV2Governance';
import { midnightRepayment, type MidnightAdapterPosition } from '@/lib/morpho/midnight-adapter';
import { buildDeallocatePreview } from '@/lib/morpho/tx-preview';
import { curatorWriteToCalldata } from '@/lib/morpho/vault-v2-curator-write';
import { v2WriteConfigs } from '@/lib/onchain/vault-writes';
import { ALLOCATION_SAFE_ROLE, type SafeRole } from '@/lib/safe/config';
import { queueSafeTransaction } from '@/lib/safe/queue-vault-write-lazy';
import {
  canConfirmVaultWriteDestination,
  coerceVaultWriteDestination,
  defaultAllocationDestination,
  eligibleSafeRolesForAddresses,
  walletCanSignAllocation,
  type VaultWriteDestination,
} from '@/lib/safe/vault-write-destination';
import { isBroadcastTxHash, isWalletRejection } from '@/lib/utils/wallet-error';
import { getConnectorProvider } from '@/lib/wallet/connector-provider';

/**
 * Pulls one loan's repaid money back to the vault as Idle (`deallocate`), from an allocator wallet
 * or Safe. The Sentinel tab has the same action for sentinels.
 */
export function MidnightPullBack({
  position,
  label,
  adapterAddress,
  vaultAddress,
  chainId,
  allocators,
  assetSymbol,
  assetDecimals,
}: {
  position: MidnightAdapterPosition;
  label: string;
  adapterAddress: string;
  vaultAddress: string;
  chainId: number;
  allocators: ReadonlyArray<string> | undefined;
  assetSymbol: string;
  assetDecimals: number;
}) {
  // Fixed when the dialog opens, so a background refetch cannot change what is being confirmed.
  const [pending, setPending] = useState<{
    preview: NonNullable<ReturnType<typeof buildDeallocatePreview>>;
    config: ReturnType<typeof v2WriteConfigs.deallocate>;
  } | null>(null);
  const [destination, setDestination] = useState<VaultWriteDestination>({ kind: 'wallet' });
  const [queueing, setQueueing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const write = useVaultWrite({ chainId });
  const queryClient = useQueryClient();
  const router = useRouter();
  const { address: wallet, isConnected, connector } = useConnection();

  const safeRoles = useMemo(() => eligibleSafeRolesForAddresses(allocators), [allocators]);
  const isAllocator = walletCanSignAllocation(wallet, allocators);
  const walletReady = isConnected && isAllocator;
  const canConfirm = canConfirmVaultWriteDestination(destination, { walletReady, eligibleSafeRoles: safeRoles });

  useEffect(() => {
    if (!write.isSuccess) return;
    setPending(null);
    for (const queryKey of [
      ['vault-v2-risk', vaultAddress],
      vaultV2GovernanceQueryKey(vaultAddress),
      ['vault', vaultAddress],
    ]) {
      void queryClient.refetchQueries({ queryKey });
    }
  }, [write.isSuccess, queryClient, vaultAddress]);

  const repayment = midnightRepayment(position);

  const open = () => {
    if (!repayment) return;
    const preview = buildDeallocatePreview({
      label,
      amountRaw: repayment.assets,
      currentRaw: BigInt(position.creditAssets),
      symbol: assetSymbol,
      chainDecimals: assetDecimals,
    });
    if (!preview) return;
    write.reset();
    setError(null);
    setDestination(
      coerceVaultWriteDestination(defaultAllocationDestination(allocators, wallet), {
        eligibleSafeRoles: safeRoles,
        preferredSafeRole: ALLOCATION_SAFE_ROLE,
      })
    );
    setPending({
      preview: {
        ...preview,
        title: 'Pull repaid money back',
        description: 'Moves what borrowers have already repaid to vault idle cash. The rest of the loan stays as it is.',
        footnote: 'Before and after are what borrowers owe the vault at maturity.',
      },
      config: v2WriteConfigs.deallocate(
        vaultAddress as Address,
        adapterAddress as Address,
        repayment.data,
        repayment.assets
      ),
    });
  };

  const queue = useCallback(
    async (role: SafeRole) => {
      if (!pending) return;
      setQueueing(true);
      try {
        await queueSafeTransaction({
          safeRole: role,
          calldata: curatorWriteToCalldata(pending.config),
          description: `Pull back repaid loan — ${label}`,
          preview: pending.preview,
          source: {
            type: 'allocation',
            action: 'rebalance',
            vaultAddress: getAddress(vaultAddress),
            vaultSymbol: assetSymbol,
          },
          proposer: wallet ? getAddress(wallet) : undefined,
          provider: await getConnectorProvider(connector),
        });
        setPending(null);
        router.push(`/safe/${role}/transactions`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to queue Safe transaction.');
      } finally {
        setQueueing(false);
      }
    },
    [pending, label, vaultAddress, assetSymbol, wallet, connector, router]
  );

  const confirm = async () => {
    if (!pending || !canConfirm) return;
    setError(null);
    if (destination.kind === 'safe') return queue(destination.role);
    write.reset();
    try {
      await write.write(pending.config);
    } catch (e) {
      if (!isWalletRejection(e)) setError(e instanceof Error ? e.message : 'Failed to submit transaction.');
    }
  };

  const broadcasting = write.isLoading && isBroadcastTxHash(write.txHash);
  if (!repayment && !pending) return null;

  return (
    <>
      <Button type="button" size="sm" variant="outline" disabled={!repayment || write.isLoading} onClick={open}>
        Pull back
      </Button>
      <TxPreviewDialog
        open={pending !== null}
        preview={pending?.preview ?? null}
        onOpenChange={(next) => {
          if (next || broadcasting || queueing) return;
          setPending(null);
          setError(null);
          write.reset();
        }}
        destinationOptions={{
          destination,
          onDestinationChange: setDestination,
          walletReady,
          walletHint: !isConnected
            ? 'Connect your wallet in the top bar to sign directly with your EOA.'
            : !isAllocator
              ? 'Connected wallet is not an on-chain allocator. Switch to one or queue in the Allocator Safe.'
              : undefined,
          safeRoles,
          confirmEnabled: canConfirm,
        }}
        onConfirm={confirm}
        isLoading={queueing || write.isLoading}
        error={error ? new Error(error) : destination.kind === 'wallet' ? write.error : null}
      />
    </>
  );
}
