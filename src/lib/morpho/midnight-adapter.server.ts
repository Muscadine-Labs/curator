import { getAddress, parseAbi, type Address } from 'viem';
import { publicClient } from '@/lib/onchain/client';
import { getRestToken, toBigInt } from '@/lib/morpho/rest-data';
import { morphoRestList } from '@/lib/morpho/rest-client';
import {
  midnightPositionValue,
  midnightRatePerYear,
  type MidnightAdapterLimits,
  type MidnightAdapterPosition,
  type MidnightAdapterState,
} from '@/lib/morpho/midnight-adapter';
import { logger } from '@/lib/utils/logger';

type RestMidnightPosition = {
  market_id?: string | null;
  maturity?: number | string | null;
  credit?: string | null;
  pending_fee?: string | null;
  effective_apr?: number | null;
};

type RestMidnightMarket = {
  market_id?: string | null;
  collaterals?: Array<{ token?: string | null; lltv?: string | null } | null> | null;
};

/** `market_ids` per request, so the URL stays short. An adapter holds at most 100 markets. */
const MARKET_IDS_PER_REQUEST = 25;

/** Each market's collateral set. A failed read leaves the names out, never the positions. */
async function loadCollaterals(
  chainId: number,
  marketIds: readonly string[]
): Promise<Map<string, MidnightAdapterPosition['collaterals']>> {
  const out = new Map<string, MidnightAdapterPosition['collaterals']>();
  try {
    const chunks: string[][] = [];
    for (let i = 0; i < marketIds.length; i += MARKET_IDS_PER_REQUEST) {
      chunks.push(marketIds.slice(i, i + MARKET_IDS_PER_REQUEST));
    }
    const markets = (
      await Promise.all(
        chunks.map((ids) =>
          morphoRestList<RestMidnightMarket>('/v0/midnight/markets', {
            chain_ids: chainId,
            market_ids: ids.join(','),
            limit: MARKET_IDS_PER_REQUEST,
          })
        )
      )
    ).flat();
    const tokens = [
      ...new Set(markets.flatMap((m) => (m.collaterals ?? []).flatMap((c) => (c?.token ? [c.token.toLowerCase()] : [])))),
    ];
    const symbols = new Map(
      await Promise.all(
        tokens.map(async (token) => {
          const info = await getRestToken(chainId, token).catch(() => null);
          return [token, info?.symbol ?? null] as const;
        })
      )
    );
    for (const m of markets) {
      if (!m.market_id) continue;
      out.set(
        m.market_id.toLowerCase(),
        (m.collaterals ?? []).flatMap((c) =>
          c?.token ? [{ token: c.token, symbol: symbols.get(c.token.toLowerCase()) ?? null, lltv: c.lltv ?? '0' }] : []
        )
      );
    }
  } catch (error) {
    logger.warn('Midnight market terms unavailable', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return out;
}

/** The adapter's open loans, largest first. Throws when the position list cannot be read. */
export async function loadMidnightAdapterPositions(
  chainId: number,
  adapter: string,
  usd: (raw: bigint) => number | null,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<MidnightAdapterPosition[]> {
  const rows = await morphoRestList<RestMidnightPosition>(
    `/v0/midnight/users/${encodeURIComponent(getAddress(adapter))}/positions`,
    { chain_ids: chainId, types: 'lend' }
  );
  const held = rows.flatMap((row) => {
    const credit = toBigInt(row.credit) - toBigInt(row.pending_fee);
    return row.market_id && credit > 0n ? [{ row, marketId: row.market_id, credit }] : [];
  });
  const collaterals = await loadCollaterals(chainId, held.map((h) => h.marketId));
  return held
    .map(({ row, marketId, credit }): MidnightAdapterPosition => {
      const maturity = Number(row.maturity);
      // Without a date a loan cannot be valued or counted against caps: loans are unknown.
      if (!(maturity > 0)) throw new Error(`Midnight position ${marketId} has no maturity`);
      const apr = typeof row.effective_apr === 'number' && Number.isFinite(row.effective_apr) ? row.effective_apr : null;
      const value = midnightPositionValue(credit, apr, maturity, nowSeconds);
      return {
        marketId,
        maturity,
        creditAssets: credit.toString(),
        valueAssets: value === null ? null : value.toString(),
        valueUsd: value === null ? null : usd(value),
        apr,
        collaterals: collaterals.get(marketId.toLowerCase()) ?? [],
      };
    })
    .sort((a, b) => {
      const diff = BigInt(b.valueAssets ?? b.creditAssets) - BigInt(a.valueAssets ?? a.creditAssets);
      return diff === 0n ? a.maturity - b.maturity : diff > 0n ? 1 : -1;
    });
}

const midnightAdapterAbi = parseAbi([
  'function maxTtm() view returns (uint256)',
  'function maxMarkets() view returns (uint256)',
  'function minNetBuyRate() view returns (uint256)',
  'function maxNetSellRate() view returns (uint256)',
]);

async function readLimits(adapter: Address): Promise<MidnightAdapterLimits> {
  const read = (functionName: 'maxTtm' | 'maxMarkets' | 'minNetBuyRate' | 'maxNetSellRate') =>
    ({ address: adapter, abi: midnightAdapterAbi, functionName }) as const;
  const [ttm, markets, buy, sell] = await publicClient.multicall({
    allowFailure: true,
    contracts: [read('maxTtm'), read('maxMarkets'), read('minNetBuyRate'), read('maxNetSellRate')],
  });
  const value = (r: { status: string; result?: unknown }) => (r.status === 'success' ? (r.result as bigint) : null);
  const [t, m, b, s] = [value(ttm), value(markets), value(buy), value(sell)];
  return {
    maxTtmSeconds: t === null ? null : Number(t),
    maxMarkets: m === null ? null : Number(m),
    minBuyRate: b === null ? null : midnightRatePerYear(b),
    maxSellRate: s === null ? null : midnightRatePerYear(s),
  };
}

/** Loans and settings of one Midnight adapter. Either half may be null (unknown) on a failed read. */
export async function loadMidnightAdapterState(
  chainId: number,
  adapter: string,
  usd: (raw: bigint) => number | null
): Promise<MidnightAdapterState> {
  const failed = (what: string) => (error: unknown) => {
    logger.warn(`Midnight adapter ${what} unavailable`, {
      adapter,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  };
  const [positions, limits] = await Promise.all([
    loadMidnightAdapterPositions(chainId, adapter, usd).catch(failed('positions')),
    readLimits(getAddress(adapter)).catch(failed('settings')),
  ]);
  return { positions, limits };
}
