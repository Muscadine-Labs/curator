# AGENTS.md — Working Instructions for AI Assistants

**Brain hub (closed loop):** [`docs/README.md`](docs/README.md) — session protocol, changelog, Morpho MCP.  
This file is the **invariants contract**. Deep architecture: **`CLAUDE.md`**. Intent queue: **`TODO.md`**.

## Session checklist

1. **Read `TODO.md` first.** Work "Today" top-to-bottom unless directed otherwise. "Later" is out of scope unless asked.
2. **Follow the brain loop** (`docs/README.md`): load context → use Morpho MCP for live Morpho data when needed → implement → close loop (TODO + `docs/CHANGELOG.md` + docs).
3. **Read relevant `CLAUDE.md` sections** (especially §3 vault mental model and §5 reallocation UX) before changing allocation logic. Create-market: §18.
4. After substantive changes, run and pass:

```bash
npm run lint    # eslint . --max-warnings=0 (ESLint 9 + eslint-config-next — see CLAUDE.md §11)
npm run build   # next build
```

5. **Git, branches and PRs:** commit, create feature branches, push them and open PRs without asking first. **Never push to, commit directly on, force-push, or merge into `main`** — changes reach `main` only through a PR the user merges.

## Key invariants (do not regress)

- **Layout:** source lives in `src/` (`src/app`, `src/components`, `src/lib`); `@/` → `src/`. The auth proxy is `src/proxy.ts` and must stay next to `src/app`, or Next.js skips it and `/api/*` is unauthenticated.
- **Auth:** the only login username is `admin` (role `'admin'`); password from
  `CURATOR_ADMIN_PASSWORD`. BFF
  routes require the HttpOnly `curator_session` cookie (`src/proxy.ts` plus
  a route-level check). `apiFetch` sends `credentials: 'same-origin'`.
  `POST /api/auth/verify` is IP rate-limited (`AUTH_LOGIN_MAX_ATTEMPTS`).
  Sessions are HMAC-signed with `CURATOR_SESSION_SECRET` when set, otherwise
  `CURATOR_ADMIN_PASSWORD`. Bump
  `CURATOR_SESSION_VERSION` to invalidate sessions. Login rate limits are
  per-instance memory (Upstash is not used).
- **V2-only vault config:** all tracked vaults are Morpho V2 (`lib/config/vaults.ts`).
  No MetaMorpho / V1 vault routes. Blue market risk uses `blue-market-data.ts` +
  `compute-blue-market-risk.ts`. MetaMorpho adapters are ignored in risk, allocation,
  and sentinel UIs. **Fee wrappers were deleted** (no `kind` / `underlyingAddress` /
  `adapterAddress` config, no Fee wrapper tab, no ` (wrapper)` label, no TVL or
  user-count special case); do not add them back. A `MorphoVaultV2Adapter` still
  reads its child vault from Morpho `innerVault` (no config fallback) with empty
  allocate `data` (`EMPTY_ADAPTER_DATA`), and the liquidity adapter panel picks its
  mode from the vault's own adapters. Catalog and sidebar list configured vaults
  using Morpho/on-chain names. Send-assets gate (underlying strategy
  vaults only): `lib/config/deposit-gates.ts` (`docs/deposit-gates.md`).
  Gate calldata / propose: muscadine-onchain CLI. In this app, `/curator/gates`
  + `GET /api/gates/[address]` read the live gate and queue `setIsWhitelisted` /
  `setIsWhitelister` through Allocator / Curator Safes.
- **Morpho REST only — no GraphQL.** GraphQL shuts down Jan 31, 2027; `graphql-request` is gone. Every Morpho read goes through
  `lib/morpho/rest-client.ts` (30s cache, retries, stale-on-rate-limit; optional
  server-only `MORPHO_API_KEY` → keyed host), typed reads in `rest-data.ts` /
  `rest-markets.ts`, and the shared per-vault snapshot `rest-vault.server.ts`.
  Historical USD comes from DefiLlama daily prices (`lib/defillama/historical-prices.ts`).
  Instant APYs are computed from market state (`marketRates`); history APY is realized
  from share-price growth. No paid RPC or indexer: vault / protocol transaction tables
  and allocate / deallocate transaction rows are **dropped until Morpho REST adds them**.
  Holders and the Users KPI read REST `/v0/vaults-v2/{v}/positions`; market suppliers,
  borrowers (health at Morpho's indexed oracle price), collateral at risk, liquidations
  and realized bad debt read public `/supply-positions`, `/borrow-positions` and
  `/transactions?type=liquidate` (restored 2026-12-17). The Allocation tab's
  **Allocation history** chart reads REST `caps/history` (per-market live position over
  time, one call). Restore steps,
  trade-offs and the gap register (§5: each missing field, whether a cheap RPC read could
  fill it, what route to watch for): `docs/morpho-rest-migration.md`. Never add a GraphQL query.
- **No static fallbacks:** no guessed decimals, no assumed prices. A failed Morpho read fails (or the field is unknown); only a token Morpho genuinely does not price (404) has no USD value.
- **Request budget:** REST has one route per token / market: run them through the
  helpers (cached, 8–10 concurrent; `rest-client.ts` also caps requests in flight at 10
  process-wide), reuse the vault snapshot, and keep the markets
  browser's 2-minute cache (≈110 calls per refresh; public limit 333 req/min sustained).
  The server `publicClient` multicall-batches same-tick reads; refetch with
  `cancelRefetch: false` when a mount fetch may already be running.
- **React Query polling** — dashboard hooks poll every 30s; indexed vault data
  (history, vault list) does not background-poll. The
  vaults sidebar tree is config-only; its names come from the
  vault list query once it loads (`withFetchedVaultNames`). On-chain vault
  hooks (`risk`, `governance`) use `staleTime: 0` + `refetchOnMount: 'always'`.
  See `lib/data/query-config.ts`.
- **V2 allocate/deallocate** is delta-based; idle is never in calldata;
  unallocated remainder defaults to implicit Idle, with an optional explicit
  dust recipient (cap-validated).
- **V2 cap `idData` ≠ deallocate `data`:** cap writes use prefixed ABI encoding
  (`"this"`, `"collateralToken"`, `"this/marketParams"`) via `lib/morpho/v2-id-data.ts`;
  allocate/deallocate adapter `data` is `encodeMarketParamsData(market)` for Morpho
  Blue markets only. Never pass bare addresses or raw MarketParams as cap `idData`.
- **V2 vault routes** (Morpho-style segments under `/vault/[address]/…`):
  Overview (`/vault/[address]`) → `/allocation` → `/caps` → `/risk` → `/timelocks` →
  `/sentinel`. `/analytics` redirects to `/risk`. The vault header is the name, chain, and more menu. Pending count is on Timelocks and Sentinel.
  Overview: metrics, fees, max rate, roles, gates, adapters, then collapsible activity → history
  (10 per page with arrows, default closed).
  Risk: market risk grades. Emergency actions on Sentinel (bottom).
  Pending actions embed in Caps and sit above the Timelocks delay list (accept and revoke). Sentinel is the only tab with sentinel writes (decrease caps,
  deallocate). Public Allocator caps on the Caps tab are changed by an allocator
  (connected allocator wallet, or the Allocator Safe) and apply immediately.
- **Allocation edit amounts** — Rebalance inputs show **display** (Allocated
  column / Morpho supply). Planning maps display → booked via
  `booked + (input − display)` so unchanged rows are no-ops and accrued interest
  is never treated as deployable cash. Min/Max write display-space values.
- **User deposit/withdraw and Blue/Midnight lend-borrow** — `muscadine-onchain` CLI (https://github.com/Muscadine-Labs/muscadine-onchain). This dashboard does not transact those.
- **Create Blue market / dead deposit** — same CLI (`blue create-market`).
  Browse Loan / Collateral / Search filter Blue **and** Midnight (`market-pair-filter.ts`).
  Top nav: Overview · Vaults · Markets · Curator · Business; sidebar is
  area-scoped (`lib/nav/areas.ts`). Curator area: Curator tools · Bots ·
  Send-assets gate · Multisig Safe. Overview Protocol KPIs open drill-downs (Users: holdings +
  combined txs). Bots (`/curator/bots`) watches allocator/sentinel/rebater activity
  (Allocator + Sentinel Safes on by default; other role holders off until toggled). Telegram:
  @MuscadineVaultBot. Bot repos: `Muscadine-Labs/muscadine-bots` is the
  **downstream** fork (`main`); `morpho-org/morpho-bots` is the upstream
  implementation (`MUSCADINE_BOTS_GITHUB_URL`, `MORPHO_BOTS_GITHUB_URL`).
- **Tx preview** — Allocation, Sentinel, and other vault role writes confirm
  through `TxPreviewDialog` + `lib/morpho/tx-preview.ts` before queueing to a Safe.
- **V2 pending revoke** — per-row `rowId` + `activeRowId`; never key tx state by
  `item.data` alone (batched pending actions can share calldata).
- **V2 cap labels / idData** — governance `marketParams` + `fetch-markets-by-id.ts`
  enrichment for zero-allocation market and collateral caps.
- **Allocation freshness** — **Rebalance** refetches `vault-v2-risk` +
  `vault-v2-governance` before edit mode; tx preview still re-reads chain via
  `finalizeRebalancePlan`. Risk/governance BFF routes use `no-store` (no CDN cache).
- **Governance query key** — use `vaultV2GovernanceQueryKey(address)` from
  `useVaultV2Governance.ts` for all `refetchQueries` / invalidations (suffix
  `'caps-state-v2'`).
- **Client data freshness** — hooks use `apiFetch` (`cache: 'no-store'`);
  `CURATOR_REFETCH_INTERVAL_MS` and default `staleTime` are **30s** (capped via
  `API_CACHE_MAX_AGE_MS` in `lib/api/response-cache.ts`).
- **No server-side private keys** — all writes go through the connected wallet.
- **Safe queue on vault pages** — vault components import `queueSafeTransaction` /
  `queueVaultRebalanceInSafe` from `lib/safe/queue-vault-write-lazy.ts`, not
  `queue-vault-write`, so the Safe SDK + ethers (~900 KB) load on first queue
  instead of with every vault page.
- **Multisig Safe** — Muscadine Allocator/Sentinel Safes (`lib/safe/config.ts`):
  queue from vault Allocation/Sentinel preview when governance lists the Safe as
  role holder; **owners sign** on `/safe/[role]`; **any connected wallet can
  execute** once signatures ≥ threshold (Safe `execTransaction` is permissionless). Execute drops signatures that do not recover to their owner; outcome events are read in both Safe v1.3.0 and v1.4.1+ layouts.
  **localStorage is always kept** (export/import); optional **Safe Queue Service**
  sync via `NEXT_PUBLIC_SAFE_API_KEY` (direct REST to `api.safe.global/queue/api/v1`;
  api-kit removed — it does not support the queue; executed history stays on the
  Transaction Service; see CLAUDE.md §13.2)
  (`lib/safe/transaction-service.ts`, `service-sync.ts`, rate limit in
  `transaction-service-rate-limit.ts` — manual sync only, no polling). Tabs:
  Home / Assets / Transactions / **History** (executed txs, on-demand) /
  **Settings** (modules, guard, address book). Queue several proposals into one
  MultiSend via `queueSafeBatch`. Not a Safe App (no
  Safe Apps SDK or manifest). Post-execute refetch
  via `refetch-vault-after-safe-execute.ts`; queue previews always shown (stored
  or decoded calldata in `decode-vault-calldata-preview.ts`). See `CLAUDE.md` §13.
- **Morpho REST gotchas** — unknown params are ignored silently; `share_price_ray` is
  decimals-adjusted; `management_fee_wad` is per second; `liquidity_data` with no
  liquidity adapter is keccak256 of empty bytes; market collateral totals are only on
  `state/history`. See `CLAUDE.md` §4.4.1.
- **App routes** — `/` (Overview), `/vaults`, `/vault/[address]/*`,
  `/markets`, `/markets/blue/[id]`, `/markets/midnight/[id]`, `/safe`, `/safe/[role]/{assets,transactions,history,settings}`,
  `/curator` (Curator tools hub), `/curator/gates` (send-assets gate), `/curator/bots` (bot watch + repos),
  `/monthly-statement`, `/muscadine-frontends`.
  Deposit/lend/create-market writes live in muscadine-onchain. Vault pages live
  at `/vault/[address]/*`; catalog at `/vaults`. Markets browse at `/markets`.
- **BFF routes (no `/curator` or `/v2` in API paths)** — `GET /api/markets`,
  `GET /api/markets/[marketId]`; on-chain vault reads at
  `GET /api/vaults/[id]/risk`, `…/governance`, `…/pending` (alongside
  `…/history`, `…/activity`); bot watch at
  `GET /api/bots/activity?panel=allocator|sentinel|rebater`; Midnight books at
  `GET /api/markets/midnight`, `GET /api/markets/midnight/[id]`; send-assets
  gate state at `GET /api/gates/[address]`; Safe extras at
  `GET /api/safe/[address]/history`, `GET /api/safe/[address]/settings`.
- **Vault pages** — `src/app/vault/[address]/{page,allocation,caps,…}` via
  `VaultPageShell` (`'use client'` + React Query); keep **dynamic** (no
  SSG/`generateStaticParams` for vault addresses).
- **Curator Morpho Markets** — `/markets` (default: All products, listed only, sort
  market size desc; product toggle All / Blue — variable rate / Midnight — fixed
  rate; Midnight status Active / Matured / All, default Active), `/markets/blue/[id]` (Blue), and
  `/markets/midnight/[id]` (Midnight order book — not Blue KPIs). `/markets` lists Blue and
  Midnight in one table; a blank cell means that product has no value (Midnight:
  liquidity, 6H net APY, listed, Muscadine; Blue: maturity). Loan / Collateral /
  Search apply to both products (`market-pair-filter.ts`). Midnight REST
  (`/v0/midnight/markets`, `/state`, `/books`, `/positions`, `/transactions`).
  Daily APR and outstanding-loan charts are built from market transactions
  (180 days). APR is that day's volume-weighted lend price over the time left
  to maturity. A failed history read is not cached. Browse lists filled
  market size (`total_units`). The market page adds summed lender credit and
  borrower debt; open lend / borrow offers stay there. Morpho app is
  `https://markets.morpho.org/fixed/{chain}/{id}`. Use `sizeUsd` /
  `totalLiquidityUsd` for Blue sort columns; display token primary + USD
  secondary via `TokenUsdValue` (§4.7). Market writes live in muscadine-onchain;
  this app only browses (`curatorBlueMarketHref` / `curatorMidnightMarketHref`). `MarketOraclePanel` is used
  on Blue detail and Midnight collateral detail (Base RPC). Allocation
  tab market names link in-app via `curatorBlueMarketHref`. Vault Risk
  Analytics tab uses the same helper. Midnight rows use `curatorMidnightMarketHref`.
  Sidebar Curator area: Curator tools + Bots + Send-assets gate + Multisig Safe. Markets area: Browse.
  Vaults area: All vaults + vault tree.
- **Oracle freshness** — `resolveMarketOracleAddress` accepts `oracleAddress` or
  `oracle.address`; oracle feeds are decoded on chain (`BASE_FEED_*`,
  `lib/morpho/oracle-utils.ts`, `oracle-decode.server.ts`); REST has no feed hints.
- **Allocation display vs booked** — UI shows the live on-chain position per row (REST supply as fallback);
  rebalance **inputs** show that display amount; deltas use on-chain
  `bookedAllocationAssets` via `booked + (input − display)`
  (`overlay-v2-onchain-caps.ts`, `VaultV2Allocations.tsx`). **Planning total** =
  Σ booked + idle (not `totalAssets`); Max leaves Idle at remaining
  deployable cash only (accrual residual is not Idle). Post-tx: refetch risk +
  governance, exit edit. Allocations **Min** = allocation minus withdrawable
  market liquidity (0 when fully liquid); replaces former Zero.
- **Curator networks** — Base only (`CURATOR_MARKET_NETWORKS` + wagmi `chains`).
  The account sheet shows Base; it does not offer another chain. `/markets`
  follows that chain.
- **Token display decimals** — `getTokenDisplayDecimals`: WETH/cbBTC → 6, USDC → 3
  (markets token lines).
- **Dependency pins** — ESLint **9.39.x**, wagmi **3.7.x** + Reown AppKit **2.0.x** (bump together), TypeScript **6.0.x**
  (`typescript-eslint` peers `<6.1.0`), ox **0.16.x**, Vitest **5.1.x**. Do not
  bump ESLint 10, TypeScript 7, or ox 1 (§11).
- Keep `docs/` (changelog + MCP), `CLAUDE.md`, `AGENTS.md`, and `TODO.md`
  in sync with behavior changes (closed loop).
