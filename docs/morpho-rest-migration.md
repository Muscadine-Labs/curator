# Morpho GraphQL → REST migration (curator) — done

Morpho shuts down `https://api.morpho.org/graphql` on **January 31, 2027** (moved from
Jan 29; GraphQL deprecation warnings say `removalAt: 2027-01-31`, checked 2026-12-08),
so that is the deadline. Curator no longer calls GraphQL: `graphql-request` and `graphql` are
removed, and every Morpho read goes through Morpho REST, the chain, or DefiLlama.

Sources: https://docs.morpho.org/api/ and the OpenAPI spec
https://docs.morpho.org/openapi.json (read it before touching a read: REST silently
ignores unknown params, and Morpho keeps adding routes). Every route was checked
against the GraphQL version (branch `claude/morpho-rest-dec2`) on all six
configured vaults on 2026-11-25; results below.

**Decision (2026-11-25): no paid RPC tier and no indexer.** Anything that would need
long-range `eth_getLogs` (free Alchemy: 10 blocks per call) is dropped until Morpho
REST adds a route. Section 4 lists each drop with restore steps.

---

## 1. Building blocks

| Piece | File | Notes |
| --- | --- | --- |
| HTTP client | `src/lib/morpho/rest-client.ts` | `morphoRestGet` / `morphoRestList` (cursor paging, max 20 pages, throws rather than return a cut list). 30s in-memory + Next data cache, in-flight dedupe, retries 429/5xx honouring `Retry-After` ≤3s, last good response served 10 min on a rate limit or outage. `revalidate: 0` = fresh. `MorphoRestError { status, rateLimited }`. Optional server-only `MORPHO_API_KEY` → `private.api.morpho.org`. |
| Typed reads | `src/lib/morpho/rest-data.ts` | Vault, state, allocations, roles, withdrawal options, token, price, market, market state. Math: `marketRates` / `adaptiveCurveBorrowRate` (Adaptive Curve IRM), `managementFeePerYear`, `wadToFraction`, `allRestCaps`, `adapterTypeName`. |
| Markets | `src/lib/morpho/rest-markets.ts` | `loadMarketDetails` (params, tokens, state, rates; 10 at a time; takes params the caller already has), `loadPrices`, `loadMarketCollateralAssets` (`state/history` newest `total_collateral_assets`). |
| Vault snapshot | `src/lib/morpho/rest-vault.server.ts` | `loadRestVaultSnapshot`: one cached (30s) read of a vault shaped like the old GraphQL objects (adapters, caps, liquidity data, timelocks), shared by the list, detail, governance, risk, markets index and market suppliers. `loadRiskPositions` for the risk route. |
| Historical USD | `src/lib/defillama/historical-prices.ts` | `fetchDailyPricesUsd` / `priceOnDay` from DefiLlama `coins.llama.fi/chart` (Morpho's own price provider). REST has no historical prices. |

## 2. Route by route

| Area | GraphQL had | Now | Checked (2026-11-25) |
| --- | --- | --- | --- |
| Vault list `/api/vaults` | `vaultV2ByAddress` batch | Snapshot per vault | Every field identical (except `depositors`, below) |
| Vault detail `/api/vaults/[id]` | `vaultV2ByAddress` | Snapshot | Identical except APY note, `depositors`, `warnings` |
| Governance | caps, adapters, roles, timelocks, liquidity data, fees | Snapshot (`/allocations`, `/sentinels`, `/allocators`, `/withdrawal-options` for force penalties, vault for timelocks / fees / recipients; selector from the ABI) + existing on-chain overlays | Listed caps, roles, timelocks, adapters, penalties, liquidity adapter identical on 6 vaults |
| Risk | positions with market state, collateral, bad debt | Snapshot + `loadRiskPositions` (collateral from `state/history`) | Vault risk scores within 0.2 points |
| Vault history | `historicalState` | `state/history?lookback=inception`; USD = DefiLlama daily price; APY = realized daily APY from the share price (`realizedApySeries`) | Deposits, USD, share price identical; APY within normal day-to-day noise |
| Protocol stats | TVL series batch, depositors | REST `state/history` per vault × DefiLlama price | TVL history identical (e.g. $580,449 40 days ago on both) |
| Pending | `pendingConfigs` | REST submit tx hashes → receipts → `Submit` calldata → `executableAt` (done in the Dec 2 PR) | Identical |
| Token metadata / prices | `assets(where)` batch | `/v0/tokens/{t}` and `/price` per token, 8 at a time (`prefetchAssets`) | — |
| Cap labels / cap-only markets | 1,000-market GraphQL index | REST by market id and token address (`fetch-markets-by-id.ts`) | — |
| Markets browser | top 1,000 markets with state | Morpho-listed Blue markets + Muscadine markets (`/v0/blue/markets?listed=true` + state per market), cached 2 min | All 101 listed markets present; supply, liquidity, utilization, APY match; Muscadine flags identical |
| Market detail | `marketById` | REST market, state, `/liquidity`, `/apy-averages` (6h row), collateral from `state/history`, creation time from the list route; oracle decoded on chain as before; if the on-chain `price()` read fails, REST `/v0/oracles/{o}/state` gives the indexed price (flagged in the panel) | Identical except bad debt, oracle creation date / type, total liquidity (below) |
| Market activity | borrowers, suppliers, liquidations, collateral at risk, rate history, IRM curve | Realized daily supply / borrow APY from share growth (`state/history`), utilization history, IRM curve from the current rate at target, Muscadine vault suppliers from snapshots | Rate and utilization history, rate at target, IRM curve match |
| Midnight | loan-token historical price | DefiLlama daily price (rest was already REST) | — |
| Treasury statement | `userByAddress` position history (V1 + V2) with `assetsUsd`; `vaultV2transactions` | REST positions (`/v0/vaults-v1|v2/users/{u}/positions`) + `/position/history?lookback=inception` (00:00 UTC points; off-grid "now" point dropped) × DefiLlama price; transfers from `/position/activity` per vault | Every month within a few cents |
| Bots | market labels, vault roles, APY around txs | REST market + tokens; REST roles; REST `apy/history` (last 7 days) or realized APY from the share price | Builds and returns; no Safe API key in the test container to exercise rows |

**Pending calldata (done 2026-12-08):** rebuilt from `/pending-governance-actions` `action_type` + `parameters` (`encodePendingAction`, every V2 action type in the OpenAPI spec), which drops the receipt read for every decoded row. Checked 2026-12-08 against all 12 decoded pending actions on Base Vault V2s: each matched its `Submit` calldata byte for byte (kept as a test fixture). REST returned 17 of the 29 rows it listed as `unknown` (no parameters), mostly vault-setup batches; those still read the receipt. The `executableAt(data)` multicall stays: the indexer can keep listing an accepted or revoked change.

**Market rate history (checked 2026-12-08, not switched):** REST `/v0/blue/markets/{m}/apy/history` points are trailing averages (on a USDC market the `ninety_days` series lagged the realized daily rate by up to 1 pp and still read 4.76% after the market fell to 3.9–4.0%), so the Rates chart keeps the realized daily APY from `state/history` share growth.

**History sampling (checked 2026-12-09 against Morpho's migration guide):** `apy/history` points are trailing averages whose window follows `lookback` (`six_hours` → 6h, `one_day` / `seven_days` → 1-day, both hourly; `thirty_days` → 7-day, daily; `ninety_days` / `one_year` / `inception` → 30-day; `one_year` is weekly). `inception` sampling is picked by age ("hourly, daily or monthly"): mvUSDC V1 (from June 2025, 554 points) and every Muscadine V2 vault are still daily, but Base vaults and markets from 2024 return **monthly** points. The vault history chart, Allocation history (`inception`) and the treasury statement (`/position/history?lookback=inception`, which reads day-over-day share changes and matches capital inflows by UTC day) all assume daily points. When a treasury position's `inception` history goes monthly, the statement's same-day inflow matching stops working. Before that happens, read `one_year` / `ninety_days` for the recent part or rebuild daily points. No date is published; check the point spacing now and then.

## 3. Trade-offs (accepted 2026-11-25)

- **Instant APY is computed.** Vault net APY = Σ(funded market supply APY × vault supply) / total assets × (1 − performance fee) − management fee; market rates come from the Adaptive Curve IRM at the indexed utilization with the stored rate at target (same as Morpho's figure). Non-Adaptive-Curve markets fall back to REST 6h averages. GraphQL `avgNetApy` (a 6h-ish average) now shows the instant figure in the detail's `avgApy` fields.
- **Markets browser:** "Market size" = supply USD (GraphQL `sizeUsd` was a different, sometimes larger Morpho measure). The APY column is the instant supply APY (was a 6h net average; the detail page still shows Morpho's 6h average). Total liquidity (Public Allocator–inclusive) is only on the detail page, from REST `/liquidity` (`market_liquidity + reallocatable_liquidity`), which counts more reallocatable liquidity than GraphQL's figure did. The list is cached **2 minutes** (exception to the 30s ceiling): ~110 REST calls per refresh would otherwise use most of the 333 req/min sustained public limit.
- **Unlisted Blue markets** that no Muscadine vault caps are not in the browser.
- **Vault status (updated 2026-12-17):** REST has no `listed` field on the vault object, but `/v0/vaults-v2` lists listed vaults only, so `snapshot.listed` = membership (37 Base vaults; no Muscadine vault, so status stays "paused", as on GraphQL). A failed list read leaves it unknown.
- **`depositors`** on vault rows is `null` (it was hard-coded 0 on the list already; nothing shows it).

## 4. Dropped until Morpho adds them

Each: what went away, what is shown now, how to restore.

### 4.1 Vault holders and the unique-users KPI — restored 2026-12-17
- Morpho added public `/v0/vaults-v2/{v}/positions` (every nonzero holder, largest shares first, `user_address` / `shares` / `assets`). The vault Overview **Holders** section, the dashboard **Users** KPI and its **Top holders** detail, `/api/vaults/[id]/holders` and `/api/protocol-users` are back (`vault-holders.server.ts`, `protocol-users.server.ts`; adapter holders still dropped by `vault-adapter-holders.server.ts`). USD is at today's price. Checked 2026-12-17: mpUSDC 5 holders (dead shares dropped), 6 unique users across active vaults.
- **Earned per holder** (2026-12-24): `/users/{u}/position/performance` now minus the same read with `as_of_date` at the period start (week / month / year), or just now for all time (`loadHolderEarnings`, `/api/vaults/[id]/holders/earnings`). Only the visible page is read: 10 or 20 reads.

### 4.2 Vault and protocol transaction tables
- **Gone:** vault Overview **Transactions** section, the protocol transactions table under Users, `/api/vaults/[id]/transactions`, `/api/protocol-transactions`, `useVaultTransactions`, `VaultTransactions.tsx`, `vault-v2-tx-amounts.ts`, `vault-v2-transaction-utils.ts`.
- **Restore when** REST has a vault-wide activity route (rows like `/users/{u}/position/activity`): bring the files back from git history (commit "Vault list and protocol stats read Morpho REST; drop holder and transaction views"). Still missing on 2026-12-17.

### 4.3 Allocation history
- **Moves are still gone:** the Dec 2 PR (curator#93) dropped the allocate / deallocate list and Activity's allocation rows. Restore them from that PR when REST lists allocate / deallocate transactions.
- **Balances are back (2026-11-29):** the Allocation tab's **Allocation history** chart reads REST `/v0/vaults-v2/{v}/caps/history?lookback=` (one call per vault; `seven_days` hourly, longer lookbacks daily). Each market cap's `allocation` is the adapter's live position (interest included), which is why the Dec 2 PR could not use it for a moves list, but it is exactly what a balance-over-time chart needs. Checked 2026-11-29 on mfUSDC: the newest point's market sum matches REST `/state` `allocated_assets` (27,331.79 vs 27,331.84 USDC, the gap is interest since the point).

### 4.4 Market liquidations, suppliers, borrowers, collateral at risk — restored 2026-12-17
Morpho added three **public** market routes (no API key):
- **Suppliers:** `/v0/blue/markets/{m}/supply-positions` (largest supply shares first). The top 100 are merged with Muscadine vaults (`mergeSuppliers`: a Muscadine adapter row is named after its vault; a Muscadine vault outside the page is added). The count shows when the list fits one page.
- **Borrowers and collateral at risk:** `/borrow-positions` (largest first; `borrow_assets` accrued, `collateral_assets`). Health = LLTV / LTV, LTV = `borrowed × 1e36 / (collateral × price)` at Morpho's indexed oracle price (`/v0/oracles/{o}/state`, same indexer as the positions). The top 1,000 positions feed the collateral-at-risk curve. `/positions/health` (private) is no longer read.
- **Liquidations:** `/transactions?type=liquidate` (newest first, `repaid_assets`, `seized_assets`, `bad_debt_assets`, liquidator, borrower). The panel shows the newest 100.
- A failed read sets its `MarketActivity.unavailable` flag ("Morpho's API did not answer") and the response is not cached. Checked 2026-12-17 on a Base wstETH/USDC market: 43 suppliers, 200+ borrowers, health 1.23 for the largest, curve and liquidations filled.

### 4.5 Realized / unrealized bad debt
- **Realized: restored 2026-12-17** from the liquidation feed: Σ `bad_debt_assets` over every `liquidate` event (`market-liquidations.server.ts`). The first read of a market scans the whole feed (1,000 a page; Base cbBTC/USDC has ~38k, 38 pages, ~15s), later reads page only events newer than the newest counted (one 100-row page). Past 60 pages the total is null, never a partial sum. The risk route and the Blue detail wait 6s; a longer cold scan finishes in the background. USD at today's loan price. Checked 2026-12-17: of 33 markets Muscadine vaults cap, one has real bad debt (5,939.77 USDC, graded F); the rest are 0 or under $0.10.
- **Unrealized** (open bad debt) still needs every position's health against the oracle: stays null.

### 4.6 Morpho `warnings`, oracle creation date / indexed type
- **Now:** empty / null. Restore from REST if added.

## 5. Gap register: GraphQL fields REST does not have

Checked 2026-11-29, re-checked **2026-12-17** against https://docs.morpho.org/openapi.json (new public routes since: vault `/positions`, market `/supply-positions`, `/borrow-positions`, `/transactions`, `/public-allocator-vaults`, `/v0/blocks/{b}/timestamp`, `/v0/curators`; vault `state/history` gained `pa_reallocatable_assets`; `apy/history` gained `six_hours` and `apy_excluding_loss`). For each gap: could one cheap
on-chain read (a multicall curator already makes, or one more call in it) fill it? If yes it
would be added; if not, it stays dropped until Morpho adds a field. **Re-check the spec before
touching a row**: Morpho keeps adding routes, and private routes (`private.api.morpho.org`,
needs `MORPHO_API_KEY`) are marked `security: ApiKeyAuth`.

| GraphQL field | Used for | REST today | Cheap RPC? | Decision | Watch for |
| --- | --- | --- | --- | --- | --- |
| Vault `positions` (all holders) | Holders section, Users KPI | **Now in REST** (`/v0/vaults-v2/{v}/positions`, public) | Not needed | Restored (§4.1) | — |
| `vaultV2transactions` (vault-wide) | Vault and protocol transaction tables | Per user only (`/position/activity`) | **No** (same logs) | Dropped (§4.2) | A vault-wide `/activity` route |
| `vaultV2AllocationTransactions` | Allocate / deallocate list, Activity rows | `/caps/history` (balances) | **No** (`Allocate` / `Deallocate` logs) | Balances chart from `caps/history`; moves dropped (§4.3). Market `/transactions` (2026-12-17) has supply / withdraw rows whose `position_owner_address` is our adapter, but no owner filter: busy markets would need thousands of rows paged per refresh, so not used | Allocation transactions route, or an owner filter on market `/transactions` |
| Market borrowers, collateral at risk | Market detail | **Now public** (`/borrow-positions`) | Oracle price from REST `/oracles/{o}/state` | Restored (§4.4) | — |
| Market suppliers (all) | Suppliers table | **Now public** (`/supply-positions`) | Not needed | Top 100 + Muscadine vaults (§4.4) | — |
| Market liquidations | Recent liquidations | **Now public** (`/transactions?type=liquidate`) | Not needed | Restored (§4.4) | — |
| `realizedBadDebt` | Risk "bad debt ⇒ F" override, detail rows | Σ `bad_debt_assets` over `/transactions?type=liquidate` | Not needed | Restored (§4.5) | A bad debt total on market state (would drop the scan) |
| `badDebt` (unrealized) | Detail row | None | **No** (every position's health) | `null` (§4.5) | — |
| Market `warnings`, vault `warnings` | Detail badges | None | **No.** Morpho's off-chain checks | Empty (§4.6) | — |
| Oracle creation date, indexed oracle type | Oracle panel | None | Type: already decoded on chain. Date: **no** (contract creation needs an explorer or trace API) | Type on chain; date null (§4.6) | — |
| Vault `listed` | Vault status | Membership in `/v0/vaults-v2` (lists listed vaults only) | Not needed | `snapshot.listed` (§3) | A `listed` flag on `/v0/vaults-v2/{v}` |
| Market `sizeUsd` | Browser size column | None | **No** (Morpho's own measure) | Supply USD (§3) | — |
| Unlisted Blue markets no vault caps | Browser | `/v0/blue/markets` lists them (omit `listed`), but with no state: one `/state` read each | Not needed (REST has them); the cost is REST calls, not RPC: one per market against a 333 req/min sustained limit | Not shown (§3) | Market state included in the list route |
| Rate at target history | Rates chart | Current rate at target only | **No** (archive reads at past blocks) | Current value only (§2) | `rate_at_target` in `state/history` |
| Historical USD (`*Usd` per point) | Charts, treasury statement | Spot only | **No** (Chainlink rounds per point) | DefiLlama daily prices (§1) | A token price history route |

**Re-checked 2026-12-24** (OpenAPI spec + live calls): no route curator reads was removed or
deprecated, and no row above changed. Still 404: vault-wide `/transactions` or `/activity`, token
price history. History is still daily for the V2 vaults checked and for all 11 treasury positions
(max gap 1 day). Routes and fields in the spec that these notes did not list, none used yet:

| Route / field | Access | Could be used for |
| --- | --- | --- |
| `/v0/blue/markets/{m}/public-allocator-discovery?max_hops=` | Public | Market detail: which vaults can bring liquidity in, and through how many hops. It is configuration only; liquidity must be checked separately |
| `borrow_amount_to_target_utilization` on market `/liquidity` | Public | Cross-check for the "borrow to target" figure we compute (we already read this route) |
| `pa_reallocatable_assets` on vault `state/history` | Public | History of what the Public Allocator could move out (non-null on nearly all daily points) |
| `/v0/vaults-v2/{v}/markets/{m}/reallocatable-liquidity` | API key | Exact Public Allocator capacity of one vault into one market, with routes and penalty |
| `/v0/blue/markets/{m}/vaults` | API key | Every vault configured for a market (V1 and V2) |

**Re-checked 2026-12-28:** shutdown date unchanged, every route curator reads answers, none is deprecated,
and token price history is still a 404.

Morpho's docs changelog page is behind a bot check, so these are compared with our notes, not dated.

Writes and on-chain overlays (caps, booked allocation, idle cash, live positions, pending
`executableAt`, oracle decode) never depend on any of these.

## 6. Notes for future reads

- REST amounts are integer strings. `share_price_ray` is decimals-adjusted (assets per share × 1e27); raw share → asset conversions use `total_assets / total_supply`.
- `management_fee_wad` and `setManagementFee` calldata are **per second** (× 31,536,000 for a year).
- With no liquidity adapter, REST `liquidity_data` is keccak256 of empty bytes (`0xc5d2…a470`), not a market id.
- `/v0/blue/markets/{m}/state` has no collateral total; `state/history` does (`total_collateral_assets`).
- REST history ends with an off-grid "now" point; drop it when a series must be whole days.
- Public limit 750 req/min per IP; 3,334 in 10 min blocks the IP for 7 days. Set `MORPHO_API_KEY` on Vercel before raising poll rates or adding per-market reads.
