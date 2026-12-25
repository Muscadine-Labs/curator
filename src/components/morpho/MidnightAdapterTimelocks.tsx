'use client';

import { format } from 'date-fns';
import {
  CuratorEmptyText,
  CuratorErrorText,
  CuratorPanel,
  CuratorTableShell,
} from '@/components/morpho/CuratorChrome';
import { ExplorerAddressLink } from '@/components/morpho/ExplorerAddressLink';
import { VaultV2Pending } from '@/components/morpho/VaultV2Pending';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VaultV2GovernanceResponse } from '@/app/api/vaults/[id]/governance/route';
import type { VaultV2PendingResponse } from '@/app/api/vaults/[id]/pending/route';
import { useMidnightTimelocks } from '@/lib/hooks/useMidnightTimelocks';
import { vaultUsesMidnight } from '@/lib/morpho/midnight-caps';
import { MIDNIGHT_TIMELOCKED_FUNCTIONS } from '@/lib/morpho/midnight-timelocks';
import { formatTimelockDuration } from '@/lib/morpho/vault-v2-timelocks';

/**
 * The Midnight adapter's own timelock queue, which is separate from the vault's. `sentinel` shows
 * pending changes with Revoke only; otherwise Accept and the list of delays come with it.
 */
export function MidnightAdapterTimelocks({
  vaultAddress,
  chainId,
  governance,
  vaultPending,
  assetSymbol,
  assetDecimals,
  sentinel = false,
}: {
  vaultAddress: string;
  chainId: number;
  governance: VaultV2GovernanceResponse;
  vaultPending: VaultV2PendingResponse | null | undefined;
  assetSymbol?: string | null;
  assetDecimals?: number | null;
  sentinel?: boolean;
}) {
  const enabled = vaultUsesMidnight(governance, vaultPending?.pending);
  const { data, isLoading, error } = useMidnightTimelocks(vaultAddress, enabled);
  if (!enabled) return null;

  const title = 'Midnight adapter changes';
  if (isLoading) {
    return (
      <CuratorPanel title={title}>
        <div className="p-4">
          <Skeleton className="h-12 w-full" />
        </div>
      </CuratorPanel>
    );
  }
  if (!data) {
    return (
      <CuratorPanel title={title}>
        <div className="px-4 py-3">
          <CuratorErrorText>{error instanceof Error ? error.message : 'Failed to load the adapter’s changes'}</CuratorErrorText>
        </div>
      </CuratorPanel>
    );
  }

  return data.adapters.map((adapter) => (
    <CuratorPanel
      key={adapter.address}
      title={title}
      description="Changes to the fixed-rate adapter’s own limits. They wait in the adapter, apart from the vault’s pending actions above."
    >
      <div className="space-y-4 px-4 py-3">
        <p className="text-xs text-muted-foreground">
          <ExplorerAddressLink address={adapter.address} chainId={chainId} />
          {adapter.added ? null : ' · Not added to the vault yet'}
        </p>
        {data.pendingError ? (
          <CuratorErrorText>
            Pending changes on this adapter are unknown: {data.pendingError}.
          </CuratorErrorText>
        ) : adapter.pending.length === 0 ? (
          <CuratorEmptyText>No pending changes on this adapter.</CuratorEmptyText>
        ) : (
          <VaultV2Pending
            vaultAddress={vaultAddress}
            adapterAddress={adapter.address}
            chainId={chainId}
            preloadedData={{ vaultAddress, pending: adapter.pending }}
            preloadedGovernance={governance}
            assetSymbol={assetSymbol}
            assetDecimals={assetDecimals}
            vaultSymbol={assetSymbol}
            embedded
            compactEmbedded
            sentinelEmpty={sentinel}
            allowAccept={!sentinel}
            allowRevoke
          />
        )}
        {data.pendingSince ? (
          <p className="text-xs text-muted-foreground">
            Changes submitted before {format(new Date(data.pendingSince * 1000), 'MMM d, yyyy')} are not checked.
          </p>
        ) : null}
      </div>
      {sentinel ? null : (
        <CuratorTableShell>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Adapter function</TableHead>
                <TableHead>Delay</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adapter.timelocks.map((t) => (
                <TableRow key={t.functionName}>
                  <TableCell className="whitespace-normal">
                    <p className="font-medium text-foreground">{MIDNIGHT_TIMELOCKED_FUNCTIONS[t.functionName].title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {MIDNIGHT_TIMELOCKED_FUNCTIONS[t.functionName].description}
                    </p>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {t.abdicated
                      ? 'Disabled'
                      : t.functionName === 'decreaseTimelock'
                        ? 'Same as the delay it shortens'
                        : formatTimelockDuration(t.durationSeconds)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CuratorTableShell>
      )}
    </CuratorPanel>
  ));
}
