'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { getAddress, type Address } from 'viem';
import { useConnection } from 'wagmi';
import { CuratorErrorText, CuratorPanel, CuratorTableShell } from '@/components/morpho/CuratorChrome';
import { TxPreviewDialog } from '@/components/morpho/TxPreviewDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VaultV2PendingItem } from '@/app/api/vaults/[id]/pending/route';
import { useMidnightCapOptions } from '@/lib/hooks/useMidnightCapOptions';
import { useVaultWrite } from '@/lib/hooks/useVaultWrite';
import { vaultV2GovernanceQueryKey } from '@/lib/hooks/useVaultV2Governance';
import { decodeMidnightCapIdData, midnightCapLabel } from '@/lib/morpho/midnight-adapter';
import {
  midnightCapRows,
  planMidnightCaps,
  type MidnightCapInputs,
  type MidnightCapOption,
  type MidnightCapRow,
} from '@/lib/morpho/midnight-caps';
import { formatMidnightMaturityUtc } from '@/lib/morpho/midnight-format';
import type { TxPreview } from '@/lib/morpho/tx-preview';
import { formatCapCompactAmount, formatCapRelative } from '@/lib/morpho/v2-cap-format';
import { curatorWriteToCalldata } from '@/lib/morpho/vault-v2-curator-write';
import { v2WriteConfigs } from '@/lib/onchain/vault-writes';
import { CURATOR_SAFE_ROLE, type SafeRole } from '@/lib/safe/config';
import { queueSafeTransaction } from '@/lib/safe/queue-vault-write-lazy';
import {
  canConfirmVaultWriteDestination,
  coerceVaultWriteDestination,
  defaultCuratorDestination,
  eligibleSafeRolesForAddresses,
  walletCanSignCurator,
  type VaultWriteDestination,
} from '@/lib/safe/vault-write-destination';
import { isBroadcastTxHash, isWalletRejection } from '@/lib/utils/wallet-error';
import { getConnectorProvider } from '@/lib/wallet/connector-provider';

function optionLabel(option: MidnightCapOption): string {
  const target = decodeMidnightCapIdData(option.idData);
  // The token names are ours to add; everything else comes from the bytes the vault will get.
  return target?.kind === 'family'
    ? midnightCapLabel({ ...target, collaterals: option.collaterals })
    : 'Unknown loan terms';
}

function maturityRange(maturities: readonly number[]): string {
  const [first] = maturities;
  const last = maturities.at(-1);
  if (first === undefined || last === undefined) return '—';
  if (first === last) return formatMidnightMaturityUtc(first);
  return `${maturities.length} dates, ${formatMidnightMaturityUtc(first)} – ${formatMidnightMaturityUtc(last)}`;
}

/**
 * Submits caps for one set of fixed-rate loan terms, with the collateral-token caps those loans
 * also need, as one vault `multicall` of `submit` calls (Curator Safe or curator wallet).
 */
export function MidnightCapForm({
  vaultAddress,
  chainId,
  curator,
  pending,
  assetSymbol,
  assetDecimals,
}: {
  vaultAddress: string;
  chainId: number;
  curator: string | null;
  /** Null when the pending list could not be read: a change already waiting would not show. */
  pending: readonly VaultV2PendingItem[] | null;
  assetSymbol: string | null | undefined;
  assetDecimals: number;
}) {
  const [open, setOpen] = useState(false);
  const [showUnlisted, setShowUnlisted] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inputs, setInputs] = useState<MidnightCapInputs>({});
  // Fixed when the dialog opens, so a background refetch cannot change what is being confirmed.
  const [review, setReview] = useState<{
    label: string;
    preview: TxPreview;
    config: ReturnType<typeof v2WriteConfigs.multicall>;
  } | null>(null);
  const [destination, setDestination] = useState<VaultWriteDestination>({ kind: 'wallet' });
  const [queueing, setQueueing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const { data, isLoading, error: loadError } = useMidnightCapOptions(vaultAddress, open);
  const write = useVaultWrite({ chainId });
  const queryClient = useQueryClient();
  const router = useRouter();
  const { address: wallet, isConnected, connector } = useConnection();

  const safeRoles = useMemo(() => eligibleSafeRolesForAddresses(curator ? [curator] : []), [curator]);
  const isCurator = walletCanSignCurator(wallet, curator);
  const walletReady = isConnected && isCurator;
  const canConfirm = canConfirmVaultWriteDestination(destination, { walletReady, eligibleSafeRoles: safeRoles });

  const words = search.trim().toLowerCase().split(/[\s/+]+/).filter(Boolean);
  const matching = (data?.options ?? []).filter((option) => {
    const text = option.collaterals.map((c) => `${c.symbol ?? ''} ${c.token}`).join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const visible = matching.filter((o) => showUnlisted || o.listed || o.capId === selectedId);
  const hidden = matching.length - visible.length;

  const selected = data?.options.find((o) => o.capId === selectedId) ?? null;
  const rows =
    data && selected ? midnightCapRows(selected, data.collateralCaps, pending ?? [], optionLabel(selected)) : [];
  const plan = planMidnightCaps(rows, inputs, { symbol: assetSymbol, decimals: assetDecimals });

  const setInput = (capId: string, kind: 'absolute' | 'relative', value: string) => {
    setSubmitted(false);
    setInputs((prev) => ({ ...prev, [capId]: { absolute: '', relative: '', ...prev[capId], [kind]: value } }));
  };

  const openReview = () => {
    if (!selected || plan.calls.length === 0) return;
    write.reset();
    setError(null);
    setDestination(
      coerceVaultWriteDestination(defaultCuratorDestination(curator, wallet), {
        eligibleSafeRoles: safeRoles,
        preferredSafeRole: CURATOR_SAFE_ROLE,
      })
    );
    setReview({
      label: optionLabel(selected),
      preview: {
        title: 'Submit fixed-rate market caps',
        description:
          'Starts the timelock for these cap increases. Nothing changes until it ends and each one is accepted.',
        changes: plan.changes,
        footnote:
          plan.stillBlocking.length > 0
            ? `Lending on these terms also needs a cap on: ${plan.stillBlocking.join(', ')}.`
            : null,
      },
      config: v2WriteConfigs.multicall(vaultAddress as Address, plan.calls),
    });
  };

  useEffect(() => {
    if (!write.isSuccess) return;
    setReview(null);
    setInputs({});
    setSubmitted(true);
    for (const queryKey of [
      ['vault-v2-pending', vaultAddress],
      vaultV2GovernanceQueryKey(vaultAddress),
      ['midnight-cap-options', vaultAddress],
    ]) {
      void queryClient.refetchQueries({ queryKey });
    }
  }, [write.isSuccess, queryClient, vaultAddress]);

  const queue = async (role: SafeRole) => {
    if (!review) return;
    setQueueing(true);
    try {
      await queueSafeTransaction({
        safeRole: role,
        calldata: curatorWriteToCalldata(review.config),
        description: `Submit fixed-rate caps — ${review.label}`,
        preview: review.preview,
        source: {
          type: 'curator',
          action: 'submit',
          vaultAddress: getAddress(vaultAddress),
          vaultSymbol: assetSymbol ?? undefined,
        },
        proposer: wallet ? getAddress(wallet) : undefined,
        provider: await getConnectorProvider(connector),
      });
      setReview(null);
      setInputs({});
      router.push(`/safe/${role}/transactions`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to queue Safe transaction.');
    } finally {
      setQueueing(false);
    }
  };

  const confirm = async () => {
    if (!review || !canConfirm) return;
    setError(null);
    if (destination.kind === 'safe') return queue(destination.role);
    write.reset();
    try {
      await write.write(review.config);
    } catch (e) {
      if (!isWalletRejection(e)) setError(e instanceof Error ? e.message : 'Failed to submit transaction.');
    }
  };

  const broadcasting = write.isLoading && isBroadcastTxHash(write.txHash);

  return (
    <CuratorPanel
      title="Add a fixed-rate market cap"
      description="Choose the loan terms this vault may lend on. One cap covers every maturity of those terms."
    >
      <div className="space-y-4 p-4">
        <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Close' : 'Choose loan terms'}
        </Button>
        {submitted ? (
          <p role="status" className="text-sm text-muted-foreground">
            Submitted. It appears under pending changes once Morpho has indexed the transaction.
          </p>
        ) : null}
        {open && isLoading ? <Skeleton className="h-40 w-full" /> : null}
        {open && loadError ? <CuratorErrorText>{loadError.message}</CuratorErrorText> : null}
        {open && data ? (
          <>
            {data.warning ? <p className="text-xs text-muted-foreground">{data.warning}</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search collateral"
                aria-label="Search collateral"
                className="w-full sm:w-64"
              />
              <Switch checked={showUnlisted} onCheckedChange={setShowUnlisted} label="Show unlisted" />
              {hidden > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {hidden} not listed by Morpho {hidden === 1 ? 'is' : 'are'} hidden
                </span>
              ) : null}
            </div>
            <div className="max-h-80 overflow-y-auto">
              <CuratorTableShell>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Collateral and LLTV</TableHead>
                      <TableHead>Maturities</TableHead>
                      <TableHead>Market size</TableHead>
                      <TableHead>Cap now</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((option) => (
                      <TableRow key={option.capId} data-state={option.capId === selectedId ? 'selected' : undefined}>
                        <TableCell>
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="radio"
                              name="midnight-loan-terms"
                              checked={option.capId === selectedId}
                              onChange={() => {
                                setSelectedId(option.capId);
                                setInputs({});
                                setSubmitted(false);
                              }}
                            />
                            <span className="font-medium" title={option.collaterals.map((c) => c.token).join('\n')}>
                              {optionLabel(option)}
                            </span>
                            {option.listed ? null : (
                              <Badge variant="outline" className="text-[10px] font-normal">
                                Unlisted
                              </Badge>
                            )}
                          </label>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{maturityRange(option.maturities)}</TableCell>
                        <TableCell className="tabular-nums">
                          {formatCapCompactAmount(option.sizeAssets, assetSymbol, assetDecimals)}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {option.cap ? formatCapCompactAmount(option.cap.absoluteCap, assetSymbol, assetDecimals) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                    {visible.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-muted-foreground">
                          No loan terms match.
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </CuratorTableShell>
            </div>
            {selected ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Leave a field empty to keep that cap. A loan counts toward the terms and every collateral below, at
                  the amount owed at maturity. 100% means no relative limit. The adapter and maturity caps still
                  apply.
                </p>
                <CuratorTableShell>
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Cap</TableHead>
                        <TableHead>Now</TableHead>
                        <TableHead>New absolute cap{assetSymbol ? ` (${assetSymbol})` : ''}</TableHead>
                        <TableHead>New relative cap (%)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row) => (
                        <CapInputRow
                          key={row.capId}
                          row={row}
                          input={inputs[row.capId]}
                          error={plan.errors[row.capId]}
                          assetSymbol={assetSymbol}
                          assetDecimals={assetDecimals}
                          onChange={setInput}
                        />
                      ))}
                    </TableBody>
                  </Table>
                </CuratorTableShell>
                {plan.stillBlocking.length > 0 ? (
                  <p className="text-sm text-amber-700 dark:text-amber-400">
                    Lending on these terms also needs an absolute and a relative cap on: {plan.stillBlocking.join(', ')}.
                  </p>
                ) : null}
                {pending === null ? (
                  <p className="text-sm text-amber-700 dark:text-amber-400">
                    Pending changes are not loaded, so an increase already waiting would not show here.
                  </p>
                ) : null}
                <Button type="button" size="sm" disabled={plan.calls.length === 0 || write.isLoading} onClick={openReview}>
                  Review
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      <TxPreviewDialog
        open={review !== null}
        preview={review?.preview ?? null}
        onOpenChange={(next) => {
          if (next || broadcasting || queueing) return;
          setReview(null);
          setError(null);
          write.reset();
        }}
        destinationOptions={{
          destination,
          onDestinationChange: setDestination,
          walletReady,
          walletHint: !isConnected
            ? 'Connect your wallet in the top bar to sign directly with your EOA.'
            : !isCurator
              ? 'Connected wallet is not the on-chain curator. Queue this in the Curator Safe.'
              : undefined,
          safeRoles,
          confirmEnabled: canConfirm,
        }}
        onConfirm={confirm}
        isLoading={queueing || write.isLoading}
        error={error ? new Error(error) : destination.kind === 'wallet' ? write.error : null}
      />
    </CuratorPanel>
  );
}

function CapInputRow({
  row,
  input,
  error,
  assetSymbol,
  assetDecimals,
  onChange,
}: {
  row: MidnightCapRow;
  input: { absolute: string; relative: string } | undefined;
  error: string | undefined;
  assetSymbol: string | null | undefined;
  assetDecimals: number;
  onChange: (capId: string, kind: 'absolute' | 'relative', value: string) => void;
}) {
  const show = (kind: 'absolute' | 'relative', raw: string) =>
    kind === 'absolute' ? formatCapCompactAmount(raw, assetSymbol, assetDecimals) : formatCapRelative(raw);
  return (
    <TableRow>
      <TableCell>
        <span className="font-medium">{row.label}</span>
        {row.kind === 'collateral' ? (
          <p className="text-xs text-muted-foreground">Shared with variable-rate markets</p>
        ) : null}
        {row.pending.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            Waiting: {row.pending.map((p) => show(p.kind, p.value.toString())).join(', ')}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </TableCell>
      <TableCell className="tabular-nums">
        {row.live ? (
          <>
            {show('absolute', row.live.absoluteCap)} · {show('relative', row.live.relativeCap)}
            {BigInt(row.live.allocation) > 0n ? (
              <p className="text-xs text-muted-foreground">{show('absolute', row.live.allocation)} used</p>
            ) : null}
          </>
        ) : (
          'Unknown'
        )}
      </TableCell>
      {(['absolute', 'relative'] as const).map((kind) => (
        <TableCell key={kind}>
          <Input
            value={input?.[kind] ?? ''}
            onChange={(e) => onChange(row.capId, kind, e.target.value)}
            inputMode="decimal"
            placeholder="No change"
            aria-label={`New ${kind} cap for ${row.label}`}
            className="w-36"
          />
        </TableCell>
      ))}
    </TableRow>
  );
}
