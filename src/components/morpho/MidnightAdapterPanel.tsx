'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { V2AdapterRiskData } from '@/app/api/vaults/[id]/risk/route';
import {
  CuratorEmptyText,
  CuratorErrorText,
  CuratorKvList,
  CuratorKvRow,
  CuratorPanel,
  CuratorTableShell,
} from '@/components/morpho/CuratorChrome';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatAllocationTableAmount } from '@/lib/format/allocation-display';
import { formatPercentage, formatUSD } from '@/lib/format/number';
import {
  formatDurationDays,
  summarizeMidnightPositions,
  type MidnightAdapterPosition,
} from '@/lib/morpho/midnight-adapter';
import { formatLltvWad, formatMidnightMaturityUtc } from '@/lib/morpho/midnight-format';
import { curatorMidnightMarketHref, morphoMidnightMarketHref } from '@/lib/morpho/morpho-app-links';

function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function collateralText(position: MidnightAdapterPosition): string {
  if (position.collaterals.length === 0) return `${position.marketId.slice(0, 6)}…${position.marketId.slice(-4)}`;
  return position.collaterals
    .map((c) => `${c.symbol ?? `${c.token.slice(0, 6)}…${c.token.slice(-4)}`} ${formatLltvWad(c.lltv)}`)
    .join(' + ');
}

function dueText(maturity: number, now: number): string {
  if (maturity <= now) return 'Matured';
  const left = maturity - now;
  return left < 86_400 ? 'in under a day' : `in ${formatDurationDays(Math.floor(left / 86_400) * 86_400)}`;
}

const rate = (value: number | null | undefined) => (value == null ? '—' : formatPercentage(value * 100, 2));

/**
 * A Midnight adapter's fixed-rate loans. Read-only: the vault's `allocate` reverts for this
 * adapter, loans are bought and sold as Midnight offers in Morpho's Markets app.
 */
export function MidnightAdapterPanel({
  adapter,
  vaultAddress,
  chainId,
  assetSymbol,
  assetDecimals,
}: {
  adapter: V2AdapterRiskData;
  vaultAddress: string;
  chainId: number;
  assetSymbol: string;
  assetDecimals: number;
}) {
  const now = useNowSeconds();
  const positions = adapter.midnight?.positions ?? null;
  const limits = adapter.midnight?.limits ?? null;
  const summary = positions ? summarizeMidnightPositions(positions, now) : null;
  const amount = (raw: string | null | undefined) =>
    raw ? formatAllocationTableAmount(BigInt(raw), assetSymbol, assetDecimals) : '—';

  return (
    <CuratorPanel
      title={adapter.adapterLabel}
      description="Fixed-rate loans to a set date. Not part of Rebalance: loans are bought and sold in Morpho's Markets app, and the money comes back when borrowers repay."
    >
      <CuratorKvList>
        <CuratorKvRow label="Value now">
          {amount(adapter.allocationAssets)} · {formatUSD(adapter.allocationUsd, 2)}
        </CuratorKvRow>
        <CuratorKvRow label="Average rate now">{rate(summary?.apr)}</CuratorKvRow>
        <CuratorKvRow label="Next maturity">
          {summary?.nextMaturity ? formatMidnightMaturityUtc(summary.nextMaturity) : '—'}
        </CuratorKvRow>
        {limits ? (
          <CuratorKvRow label="Adapter limits">
            Lowest rate {rate(limits.minBuyRate)}, longest loan{' '}
            {limits.maxTtmSeconds == null ? '—' : formatDurationDays(limits.maxTtmSeconds)}, up to{' '}
            {limits.maxMarkets ?? '—'} markets
          </CuratorKvRow>
        ) : null}
      </CuratorKvList>
      {positions === null ? (
        <div className="px-4 py-3">
          <CuratorErrorText>Loans could not be loaded. The value above is still read on chain.</CuratorErrorText>
        </div>
      ) : positions.length === 0 ? (
        <div className="px-4 py-3">
          <CuratorEmptyText>No fixed-rate loans yet.</CuratorEmptyText>
        </div>
      ) : (
        <CuratorTableShell>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Collateral</TableHead>
                <TableHead>Maturity (UTC)</TableHead>
                <TableHead className="text-right">Fixed rate</TableHead>
                <TableHead className="text-right">Value now</TableHead>
                <TableHead className="text-right">Owed at maturity</TableHead>
                <TableHead className="text-right">Market</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {positions.map((p) => (
                <TableRow key={p.marketId}>
                  <TableCell>
                    <Link
                      href={curatorMidnightMarketHref(p.marketId, chainId, `/vault/${vaultAddress}/allocation`) ?? '#'}
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {collateralText(p)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {formatMidnightMaturityUtc(p.maturity)}
                    <p className="text-xs text-muted-foreground">{dueText(p.maturity, now)}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{rate(p.apr)}</TableCell>
                  <TableCell className="text-right tabular-nums">{amount(p.valueAssets)}</TableCell>
                  <TableCell className="text-right tabular-nums">{amount(p.creditAssets)}</TableCell>
                  <TableCell className="text-right">
                    <a
                      href={morphoMidnightMarketHref(p.marketId, chainId) ?? '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-muted-foreground hover:underline"
                    >
                      Morpho ↗
                    </a>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CuratorTableShell>
      )}
    </CuratorPanel>
  );
}
