import { encodeAbiParameters, getAddress, parseAbi, type Address, type Hex } from 'viem';
import { publicClient } from '@/lib/onchain/client';
import { getRestToken, toBigInt } from '@/lib/morpho/rest-data';
import { morphoRestList } from '@/lib/morpho/rest-client';
import {
  decodeMidnightMarketData,
  MIDNIGHT_MARKET_ABI,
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
        repaidAssets: null,
        marketData: null,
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

const midnightAbi = parseAbi([
  'struct CollateralParams { address token; uint256 lltv; uint256 liquidationCursor; address oracle; }',
  'struct Market { uint256 chainId; address midnight; address loanToken; CollateralParams[] collateralParams; uint256 maturity; uint256 rcfThreshold; address enterGate; address liquidatorGate; }',
  'function midnight() view returns (address)',
  'function toMarket(bytes32 id) view returns (Market)',
  'function withdrawable(bytes32 id) view returns (uint128)',
  'function updatePositionView(Market market, bytes32 id, address user) view returns (uint128 credit, uint128 pendingFee, uint128 accruedFee)',
]);

/**
 * Adds what each loan's borrowers have repaid: the smaller of the market's `withdrawable` (shared
 * by all its lenders) and the adapter's own credit, which is what Midnight's `withdraw` allows. A
 * loan whose reads fail, or whose market does not hash to its id, keeps `repaidAssets: null`.
 */
export async function withRepaidAssets(
  adapter: Address,
  positions: MidnightAdapterPosition[],
  client: Pick<typeof publicClient, 'readContract' | 'multicall'> = publicClient
): Promise<MidnightAdapterPosition[]> {
  if (positions.length === 0) return positions;
  const midnight = await client.readContract({ address: adapter, abi: midnightAbi, functionName: 'midnight' });
  const ids = positions.map((p) => p.marketId as Hex);
  const [markets, withdrawable] = await Promise.all([
    client.multicall({
      allowFailure: true,
      contracts: ids.map((id) => ({ address: midnight, abi: midnightAbi, functionName: 'toMarket' as const, args: [id] as const })),
    }),
    client.multicall({
      allowFailure: true,
      contracts: ids.map((id) => ({ address: midnight, abi: midnightAbi, functionName: 'withdrawable' as const, args: [id] as const })),
    }),
  ]);
  const known = positions.flatMap((p, i) => {
    const market = markets[i];
    const cash = withdrawable[i];
    if (market?.status !== 'success' || cash?.status !== 'success') return [];
    const data = encodeAbiParameters(MIDNIGHT_MARKET_ABI, [market.result]);
    if (decodeMidnightMarketData(data)?.marketId !== p.marketId.toLowerCase()) return [];
    return [{ marketId: p.marketId, market: market.result, cash: cash.result, data }];
  });
  const credits = await client.multicall({
    allowFailure: true,
    contracts: known.map((k) => ({
      address: midnight,
      abi: midnightAbi,
      functionName: 'updatePositionView' as const,
      args: [k.market, k.marketId as Hex, adapter] as const,
    })),
  });
  const repaid = new Map(
    known.flatMap((k, i) => {
      const credit = credits[i];
      if (credit?.status !== 'success') return [];
      const owed = credit.result[0];
      return [[k.marketId, { repaidAssets: (k.cash < owed ? k.cash : owed).toString(), marketData: k.data }] as const];
    })
  );
  return positions.map((p) => ({ ...p, ...repaid.get(p.marketId) }));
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
    loadMidnightAdapterPositions(chainId, adapter, usd)
      .then((loans) =>
        withRepaidAssets(getAddress(adapter), loans).catch((error) => {
          failed('repaid amounts')(error);
          return loans;
        })
      )
      .catch(failed('positions')),
    readLimits(getAddress(adapter)).catch(failed('settings')),
  ]);
  return { positions, limits };
}
