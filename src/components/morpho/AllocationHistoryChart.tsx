'use client';

import { useMemo, useState } from 'react';
import { CalendarRange } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ChartModeFilter } from '@/components/charts/ChartModeFilter';
import { formatLltvPill, formatMarketPairLabel } from '@/components/morpho/AllocationListView';
import { useVaultAllocationHistory } from '@/lib/hooks/useVaultAllocationHistory';
import type { AllocationHistoryLookback } from '@/lib/morpho/vault-v2-caps-history';
import type { CapInfo } from '@/app/api/vaults/[id]/governance/route';
import { formatCompactNumber, formatRawTokenAmount } from '@/lib/format/number';
import { getTokenDisplayDecimals } from '@/lib/format/asset-decimals';

const LOOKBACK_OPTIONS: ReadonlyArray<{ value: AllocationHistoryLookback; label: string; hint: string }> = [
  { value: 'seven_days', label: '7D', hint: 'Hourly' },
  { value: 'thirty_days', label: '30D', hint: 'Daily' },
  { value: 'ninety_days', label: '90D', hint: 'Daily' },
  { value: 'inception', label: 'All', hint: 'Daily' },
];

/** Series beyond this many are summed into "Other markets" so the legend stays readable. */
const MAX_SERIES = 7;
const OTHER_KEY = '__other';
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899'];
const OTHER_COLOR = '#94a3b8';

interface AllocationHistoryChartProps {
  vaultAddress: string;
  assetDecimals: number;
  assetSymbol: string;
  /** Governance caps, used only to label markets. */
  caps?: readonly CapInfo[] | null;
}

function marketLabel(marketId: string, caps: readonly CapInfo[] | null | undefined): string {
  const cap = caps?.find((c) => c.marketKey?.toLowerCase() === marketId);
  const params = cap?.marketParams;
  const pair = formatMarketPairLabel(
    params?.collateralAsset?.symbol ?? cap?.collateralSymbol ?? null,
    params?.loanAsset?.symbol ?? null
  );
  const lltv = formatLltvPill(params?.lltv ?? null);
  const name = pair === 'Market' ? `${marketId.slice(0, 10)}…` : pair;
  return lltv ? `${name} · ${lltv}` : name;
}

function rawOf(value: string | undefined): bigint {
  if (!value) return BigInt(0);
  try {
    return BigInt(value);
  } catch {
    return BigInt(0);
  }
}

function formatTick(timestamp: number, hourly: boolean): string {
  return new Date(timestamp * 1000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(hourly ? { hour: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

/**
 * Allocation tab: each Blue market's allocation over time, stacked (Morpho REST
 * `caps/history`). Values are the live position, so interest shows as a slow rise and a
 * rebalance as a step. Fetches only when opened.
 */
export function AllocationHistoryChart({
  vaultAddress,
  assetDecimals,
  assetSymbol,
  caps,
}: AllocationHistoryChartProps) {
  const [open, setOpen] = useState(false);
  const [lookback, setLookback] = useState<AllocationHistoryLookback>('thirty_days');
  const { data, isLoading, error } = useVaultAllocationHistory(vaultAddress, lookback, {
    enabled: open,
  });
  const displayDecimals = getTokenDisplayDecimals(assetSymbol, assetDecimals);
  const hourly = lookback === 'seven_days';

  const { series, rows, rawByTimestamp } = useMemo(() => {
    const rawMap = new Map<number, Record<string, bigint>>();
    if (!data || data.points.length === 0) return { series: [], rows: [], rawByTimestamp: rawMap };
    // Rank by peak allocation in the window, so a market emptied lately still gets its own band.
    const peak = new Map<string, bigint>();
    for (const p of data.points) {
      for (const m of data.markets) {
        const v = rawOf(p.allocations[m.marketId]);
        if (v > (peak.get(m.marketId) ?? BigInt(0))) peak.set(m.marketId, v);
      }
    }
    const ranked = [...data.markets].sort((a, b) => {
      const diff = (peak.get(b.marketId) ?? BigInt(0)) - (peak.get(a.marketId) ?? BigInt(0));
      return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : 0;
    });
    const shown = ranked.slice(0, MAX_SERIES);
    const rest = ranked.slice(MAX_SERIES);
    const seriesList = shown.map((m, i) => ({
      key: m.marketId,
      label: marketLabel(m.marketId, caps),
      color: COLORS[i % COLORS.length],
    }));
    if (rest.length > 0) {
      seriesList.push({ key: OTHER_KEY, label: `Other markets (${rest.length})`, color: OTHER_COLOR });
    }
    // Floats only for the plotted y values; tooltips format the raw bigints.
    const scale = 10 ** assetDecimals;
    const chartRows = data.points.map((p) => {
      const row: Record<string, number> = { timestamp: p.timestamp };
      const raw: Record<string, bigint> = {};
      for (const m of shown) {
        raw[m.marketId] = rawOf(p.allocations[m.marketId]);
        row[m.marketId] = Number(raw[m.marketId]) / scale;
      }
      if (rest.length > 0) {
        let other = BigInt(0);
        for (const m of rest) other += rawOf(p.allocations[m.marketId]);
        raw[OTHER_KEY] = other;
        row[OTHER_KEY] = Number(other) / scale;
      }
      rawMap.set(p.timestamp, raw);
      return row;
    });
    return { series: seriesList, rows: chartRows, rawByTimestamp: rawMap };
  }, [data, caps, assetDecimals]);

  const filters = (
    <ChartModeFilter
      value={lookback}
      onChange={setLookback}
      options={LOOKBACK_OPTIONS}
      icon={CalendarRange}
    />
  );

  const body = !open ? null : isLoading ? (
    <Skeleton className="h-60 w-full" />
  ) : error ? (
    <p className="text-sm text-red-600 dark:text-red-400">
      {error instanceof Error ? error.message : 'Failed to load allocation history'}
    </p>
  ) : rows.length === 0 ? (
    <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
      No allocation history for this range
    </div>
  ) : (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Live position in each market (interest included), from Morpho. A step is a rebalance
        between two points; individual allocate / deallocate transactions are not listed.
      </p>
      <ResponsiveContainer width="100%" height={260}>
        <AreaChart data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="timestamp"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(v) => formatTick(Number(v), hourly)}
            tick={{ fontSize: 10 }}
            minTickGap={32}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tickFormatter={(v) => formatCompactNumber(Number(v))}
            tick={{ fontSize: 10 }}
            width={64}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as Record<string, number>;
              const raw = rawByTimestamp.get(row.timestamp) ?? {};
              return (
                <div className="max-w-xs rounded-lg border bg-background p-2 shadow-md">
                  <p className="mb-1 text-xs font-medium">{formatTick(Number(label), true)} UTC</p>
                  {series.map((s) => {
                    const amount = formatRawTokenAmount(raw[s.key] ?? BigInt(0), assetDecimals, displayDecimals);
                    return (
                      <p key={s.key} className="flex justify-between gap-3 text-xs">
                        <span className="truncate" style={{ color: s.color }}>
                          {s.label}
                        </span>
                        <span className="tabular-nums">
                          {amount} {assetSymbol}
                        </span>
                      </p>
                    );
                  })}
                </div>
              );
            }}
          />
          {series.map((s) => (
            <Area
              key={s.key}
              type="stepAfter"
              dataKey={s.key}
              name={s.label}
              stackId="allocation"
              stroke={s.color}
              fill={s.color}
              fillOpacity={0.35}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );

  return (
    <CollapsibleCard
      title="Allocation history"
      headerRight={open ? filters : undefined}
      onOpenChange={setOpen}
    >
      {body}
    </CollapsibleCard>
  );
}
