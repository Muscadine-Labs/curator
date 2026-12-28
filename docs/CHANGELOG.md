# Brain changelog

Append-only session log. Newest first. Keep entries short; link files.

---

## 2026-12-28 — Display names and dependencies

- The hardcoded wallet names in `deposit-gates.ts` are gone. `/curator/gates` still shows a Basename read from chain; Safe previews show the short address for an unnamed account, never **Whitelisted address**. The Safe queue card now prints each change's detail line, so a signer sees the full account and whether it is a depositor or a whitelister.
- `SECURITY.md` has no contact email: provided as is, no support.
- Deps: react-query 5.109.0, radix slot 1.5.6 / tabs 1.2.8, in-range transitive updates. ESLint 10 and TypeScript 7 still wait for `eslint-config-next`'s plugins; `ox` stays at viem's 0.16.9.

## 2026-12-25 — Midnight adapter: its own timelocks, APY, low cash

- Timelocks and Sentinel show changes pending on the adapter itself, apart from the vault's, with Accept / Revoke by wallet or Safe, plus the adapter's delays. `midnight-timelocks(.server).ts`, `midnight-adapter-abi.ts`, `MidnightAdapterTimelocks`, `GET /api/vaults/[id]/midnight-timelocks`. Source: Curator Safe history, then `executableAt`; a failed read is an error, never "none".
- Vault APY counts fixed-rate loans instead of falling back to Morpho's 6h average (`midnightAdapterApy`).
- Allocation: cash users can withdraw now (warning under 10% of the vault) and what is due in 30 days.
- Vault page menu links Morpho Curator.
- Docs: Midnight links go to markets.morpho.org (links checked, none needed changing).
- Adapters table and Sentinel show loans as an APY like the variable markets, not their simple rate; an adapter with no loans shows a value of 0, not a dash.
- Deps: react-query 5.108.10, radix slot 1.5.5 / tabs 1.2.7.

## 2026-12-25 — Midnight adapter: submit market caps

- Caps tab, **Add a fixed-rate market cap** (vaults with a Midnight adapter or a pending cap for one): pick loan terms, enter absolute and relative caps for them and for the collateral tokens they need, submit as one batch from the Curator Safe or curator wallet. `MidnightCapForm`, `midnight-caps.ts`, `midnight-caps.server.ts`.
- Morpho REST returns some markets' collaterals out of order, which would give a cap that never matches a loan: sorted, and every market is checked against its own id.
- Safe previews and pending changes name each cap from its bytes, and say a submitted change only starts its timelock (also inside a `multicall`).

## 2026-12-25 — Midnight adapter: pull repaid money back

- Each fixed-rate loan shows what borrowers have already repaid, with **Pull back** (vault `deallocate`) on Allocation for allocators and a row in Sentinel's Deallocate to idle for sentinels; wallet or Safe.
- `withRepaidAssets` (`midnight-adapter.server.ts`) reads the amount on chain; `midnightRepayment` refuses data that does not hash to the loan's market id. A failed read is a dash and no button, never 0. Safe previews name the loan and its due date.

## 2026-12-24 — Midnight adapter, phase 1

- Plan and facts: `docs/midnight-adapter.md`. Curator names the adapter, lists its fixed-rate loans on the Allocation tab (read-only), decodes family and duration caps (Caps, Sentinel, pending) and leaves it out of Rebalance, the liquidity adapter options and the risk grade.
- `midnight-adapter.ts` (pure), `midnight-adapter.server.ts` (REST loans, on-chain limits), `MidnightAdapterPanel.tsx`. `resolveCapIdData` sends a decoded cap's bytes only when they hash to its id.
- Duration caps: the vault always books 0 for them, so usage is computed from the loans.

## 2026-12-24 — Holder earnings; Codex review fixes

- Vault **Top Holders**: an Earned column for past week / month / year / all time, from Morpho `/position/performance` (`as_of_date`). `loadHolderEarnings`, `holder-earnings.ts`, `GET /api/vaults/[id]/holders/earnings`. A failed read is a dash, a loss stays negative.
- `rest-vault.server.ts`: a child Vault V2 (`innerVault`) carries `liquidity`, `liquidityUsd` and `avgNetApy` again. Without them Min on the Allocation and Sentinel tabs planned to withdraw the illiquid part too.
- `market-activity.server.ts`: collateral at risk is unavailable, not $0, when the collateral token's decimals could not be read.
- Market **Suppliers**: a vault that supplies one market through several adapters gets one row per adapter (`marketSupplyByAdapter`); the total used to land on the first adapter and count twice.

## 2026-12-24 — Dependency bumps; Morpho REST spec re-check

- Deps: viem 2.58.15 with ox 0.16.9, `@safe-global/protocol-kit` 9 / `types-kit` 5 (major; the type changes are API response types we do not use), react-query 5.108.9, lucide-react 1.96, radix slot / tabs, vite 8.4.6, plus in-range transitive updates. `es-toolkit` override (GHSA-mc5p-3gj7-h877); `npm audit` clean. ESLint 10 / TypeScript 7 / ox 1 still blocked by peers.
- Morpho REST: nothing removed, no gap closed; unused routes that could help are listed in `docs/morpho-rest-migration.md` §5. Treasury and vault `inception` history is still daily.

## 2026-12-17 — Review fixes on the REST restore

- Collateral at risk is `unavailable` (not a $0 curve, and not cached) when the oracle or collateral price read fails (`market-activity.server.ts`).
- A liquidation feed past the 60-page scan cap is held 6h before the next full scan, not 5s (`market-liquidations.server.ts`, test added).

## 2026-12-17 — Dependency bumps; new Morpho REST routes restore holders, market activity and bad debt

- Deps: next / eslint-config-next 16.5.3, viem 2.58.14 with ox 0.16.7, react-query 5.108.8, lucide-react 1.94, radix tabs 1.2.5, tw-animate-css 1.5, types, vite 8.4.4; `semver@^7` override → 7.8.6 (GHSA-rfgr-cjwv-66j6); `npm audit` clean. ESLint 10 / TypeScript 7 still blocked by plugin peers.
- Re-checked the OpenAPI spec. New public routes used: vault `/positions` → vault **Holders**, dashboard **Users** KPI + Top holders (`vault-holders.server.ts`, `protocol-users.server.ts`); market `/supply-positions`, `/borrow-positions`, `/transactions?type=liquidate` → Suppliers, Borrowers (health at Morpho's indexed oracle price), Collateral at risk, Recent liquidations, all without an API key.
- Realized bad debt is back: Σ `bad_debt_assets` over each market's liquidations (`market-liquidations.server.ts`, incremental per market), on the risk tab and the Blue detail; the "bad debt > $1 ⇒ F" override fires again.
- Vault `listed` from membership in `/v0/vaults-v2`. Docs: `docs/morpho-rest-migration.md` §3–5.

## 2026-12-09 — Checked migration docs against Morpho's GraphQL migration guide

- APY history: confirmed trailing-average windows per `lookback` (`seven_days` hourly but 1-day averages; `ninety_days` 30-day), so the market Rates chart stays realized.
- New finding: `inception` sampling is by age; 2024 history is monthly. Documented the risk to the treasury statement and history charts (`docs/morpho-rest-migration.md`, TODO).

## 2026-12-08 — Pending calldata from REST parameters; oracle price fallback; rewards removed

- Pending changes: calldata rebuilt from `/pending-governance-actions` `action_type` + `parameters` (`encodePendingAction` in `vault-v2-pending-decode.ts`), no receipt read for decoded rows; `unknown` rows still read the submit receipt. Byte-for-byte test against 12 real Base pending actions (`fixtures-pending-governance.json`). `executableAt` multicall kept.
- Oracle panel: when the on-chain `price()` read fails, REST `/v0/oracles/{o}/state` supplies Morpho's indexed price (`tryGetRestOraclePrice`, `priceSource: 'morpho'`, the panel warns).
- Market Rates chart stays on realized APY from `state/history`: REST market `apy/history` is a trailing average (lagged up to 1 pp).
- Removed rewards fields (`rewards`, `netApyWithoutRewards`, `marketRewards`) and rewards doc rows: Muscadine vaults do not raise APY with rewards.

## 2026-12-08 — Review fixes carried over from CodeRabbit on app#159

- `rest-client.ts`: a body that fails after 200 headers is a transport failure (retried, can serve the last good response), not a "no data" error.
- `marketRates`: a missing `rate_at_target_per_second_wad` returns `null` (unknown, falls back to the 6h average) instead of `Number(null)` = a 0% market.
- `loadMarketDetails` tags `apySource` (`instant` | `average`); a vault's instant APY (`instantGrossApy`) uses only instant market rates and otherwise falls back to Morpho's vault 6h average.

## 2026-12-08 — Dependency patch bumps; GraphQL shutdown moved to 2027-01-31

- Patch bumps: next / eslint-config-next 16.5.1, wagmi 3.7.12 (@wagmi/core 3.6.10, @wagmi/connectors 8.2.5), viem 2.58.10 (still ox 0.14.67), react-query 5.108.7, recharts 3.11.3, vite 8.4.2, protocol-kit 8.0.13, lucide-react 1.89, radix slot/tabs, tailwind-merge, fake-indexeddb. Lint, tsc, 407 tests and build pass.
- Morpho now shuts GraphQL down on **2027-01-31** (GraphQL `removalAt` warnings and the API changelog); docs updated.
- Re-checked every REST route curator reads against the live API and OpenAPI spec: all 200, none deprecated. ESLint 10 and TypeScript 7 stay blocked (eslint-config-next 16.5.1 peers).

## 2026-11-29 — Codex round 5: global REST limit; market index fails instead of shrinking

- `rest-client.ts` caps Morpho REST requests in flight at 10 for the whole process (a slot is held only while a fetch is open), so concurrent vault snapshots, routes and per-call pools cannot add up past the request budget. Test in `rest-client.test.ts`.
- `fetchMuscadineMarketIndex`: a failed vault snapshot fails the index (not cached) instead of silently dropping that vault's markets from the browser list; only a 404 is skipped.

## 2026-11-29 — Supply APY matches Morpho's blue-sdk

- Supply APY is now `rateToApy(borrowRate × utilization × (1 − fee))` (blue-sdk `Market.getSupplyApy`), in `marketRates` and the IRM curve. It was the compounded borrow APY × utilization × (1 − fee), which overstates supplier yield (20% borrow APY, 90% utilization, 10% fee: 16.2% vs 15.91%). Codex flagged this twice; the first decline was wrong.

## 2026-11-29 — Codex round 4: no truncated vault list; bounded browser prices

- `/api/vaults`: a failed vault snapshot read fails the list (error, not cached) instead of silently dropping the row; only a vault Morpho does not index (404) is left out.
- `loadPrices` (markets browser) runs price reads through the bounded worker pool.

## 2026-11-29 — Codex round 3: no spot price for past days, no synthetic TVL points

- Vault history and protocol TVL: a past day with no DefiLlama price has no USD point (only the last 24h use spot); protocol stats report unpriced days in `warning` (uncached) instead of valuing them at today's price.
- Protocol stats: removed the flat 30-day placeholder trend (no Morpho history → empty chart) and the synthetic T−30d point added to single-point vault lines.
- `loadRiskPositions` runs collateral / price reads through the bounded worker pool.

## 2026-11-29 — No static fallbacks; second Codex round on the REST PR

- `tryGetRestTokenPriceUsd` returns null only when Morpho has no price (404); an outage throws instead of valuing anything with a missing price.
- A failed collateral token read fails the market (`loadMarketDetails`) instead of guessing 18 decimals; collateral USD is unknown (never a guessed scale) everywhere it is computed.
- Treasury statement: a vault with no asset decimals throws (was 18); days with a balance but no DefiLlama price are counted and the statement carries a warning (uncached) instead of reading as $0 income.
- Vault instant APY is unknown (Morpho's 6h average is used) when the vault funds a child vault through a Vault V2 adapter, instead of counting that money at 0%.
- Cap enrichment (`enrichMarketCapParams`) runs market, price and collateral reads through the bounded worker pool (`mapWithConcurrency`, 10 at a time).

## 2026-11-29 — Codex review fixes on the REST PR

- `marketRates`: a market with nothing borrowed now reports the curve's borrow rate at 0% utilization (was 0%); supply APY stays 0. Supply APY formula: see the blue-sdk entry above (this was wrong). Tests in `rest-data.test.ts`.
- Allocation history: each adapter cap is carried forward before summing a market, so staggered samples from two adapters on one market no longer look like a deallocation.

## 2026-11-29 — REST gap register

- `docs/morpho-rest-migration.md` §5: every GraphQL field REST lacks, what used it, what REST has, whether a cheap on-chain read could fill it (none can), the decision, and the route to watch for. Old §5 notes are now §6.

## 2026-11-29 — Allocation history chart from REST caps/history; positions/health is private

- Allocation tab: **Allocation history** chart (`AllocationHistoryChart`, `GET /api/vaults/[id]/allocation-history`, `lib/morpho/vault-v2-caps-history.ts` + test). One REST `caps/history` read per vault; stacked live position per market. The allocate / deallocate list stays dropped (no REST route).
- Docs: `/positions/health` (borrowers, collateral at risk) and `/blue/markets/{m}/vaults` are on Morpho's private host; setting `MORPHO_API_KEY` turns borrowers and collateral at risk on with no code change.

## 2026-11-29 — Dependency patch bumps, repo 1.6.11

- `viem` 2.58.8 (still on ox 0.14.67), `recharts` 3.11.2, `lucide-react` 1.83.0, `@safe-global/protocol-kit` 8.0.12, `vite` 8.4.0, `@types/node` 26.6.11, `postcss` override `>=8.5.34`.
- Held back on purpose: ESLint 10 / `@eslint/js` 10, TypeScript 7, ox 1 (same reasons as 1.6.10).
- Repo version `1.6.10` → `1.6.11`.
- `overrides` trimmed to entries that change the tree (fresh resolution compared with and without each): wagmi / `@wagmi/*` and the redundant Dependabot / picomatch pins removed; `sharp` 0.35.6 and `ws` 8.23.1.

## 2026-11-25 — Off Morpho GraphQL: every read is REST

- New REST layer: `rest-client.ts` (cache, retries, stale-on-rate-limit), `rest-data.ts`, `rest-markets.ts`, `rest-vault.server.ts` (one 30s snapshot per vault shared by list, detail, governance, risk, markets), `lib/defillama/historical-prices.ts` (historical USD).
- Converted: vault list / detail / governance / risk / history, protocol stats, token metadata and prices, cap enrichment, markets browser and detail, market activity, Midnight price history, treasury statement and transfers, bots. `graphql-client.ts`, `batch-vault-graphql.ts`, GraphQL constants and the `graphql` / `graphql-request` dependencies are gone.
- Computed where REST has no field: instant vault / market APY (Adaptive Curve IRM), realized history APY from share prices, market collateral from `state/history`.
- Dropped until Morpho REST adds them (no paid RPC or indexer): holders, vault and protocol transaction tables, the dashboard Users KPI, market liquidations, full supplier list, bad debt, Morpho warnings, oracle creation date. Borrowers and collateral at risk return when `/positions/health` ships.
- Checked against the GraphQL branch on all six vaults: list, detail, governance and risk inputs identical; risk scores within 0.2; treasury revenue to the cent; protocol TVL history identical. Details and restore steps: `docs/morpho-rest-migration.md`.

## 2026-11-25 — Dependency patch bumps, repo 1.6.10

- `@types/node` 26.6.10, `@types/react` 19.3.3, `lucide-react` 1.80.0, `vitest` 5.1.2. Only those packages (and vitest's own `@vitest/*`) changed in the lockfile.
- Held back on purpose: ESLint 10 / `@eslint/js` 10 (eslint-config-next plugins), TypeScript 7 (typescript-eslint peers `<6.1.0`), ox 1 (viem 2.58.6 needs ox 0.14.67).
- Repo version `1.6.9` → `1.6.10`.
## 2026-11-25 — Review fixes on the Dec 2 migration

- A pending management fee change was labelled from the per-second calldata rate (2%/yr read as 0.00%). `describePendingDecoded` now shows it per year (`managementFeePerSecondToYearPercent`).
- A failed Morpho REST collateral-cap read was only logged; the governance response now carries `capsWarning`, shown on Caps and above Sentinel **Decrease caps** (those caps cannot be labeled or decreased until it loads).

## 2026-11-25 — Off Morpho GraphQL fields retired on 2026-12-02

- Morpho removes `CollateralCapData.collateralAddress`, `VaultV2PendingConfig.data`, `VaultV2IncreaseCapPendingData.cap` and `VaultV2AllocationTransaction` on 2026-12-02 (no GraphQL replacement); a removed field fails the whole query, so every vault page would have errored.
- New `lib/morpho/rest-client.ts` (`morphoRestGet`, `morphoRestList` with cursor paging that throws instead of returning a cut list).
- Collateral caps: REST `/allocations` (`vault-v2-collateral-caps.server.ts`), merged into governance caps; GraphQL caps kept if REST fails.
- Pending: REST submit tx hashes → receipt `Submit` events (this vault only) → on-chain `executableAt` → local decode (`vault-v2-pending.server.ts`, `vault-v2-pending-decode.ts`). `functionName` is now the ABI name. `VAULT_V2_PENDING_QUERY` / `mapPendingDecoded` removed.
- Allocation history **removed**: the Allocation tab history (`AllocationHistory`, `GET /api/vaults/[id]/reallocations`, `useVaultReallocations`) and Activity's allocation rows, type filter, Amount and Target columns. A REST rebuild (net per interval from market supply shares) matched GraphQL within cents but had no tx hash or sender and cost 12–65 REST reads per vault, so it was dropped. Activity reports `pendingHistory`.
- Bots: the per-sender GraphQL allocation query is gone (`batchVaultV2AllocationTransactions` removed); candidates come from role-Safe history only, so bot EOA allocations no longer appear.
- Verified live against GraphQL before the cutoff (see `docs/morpho-rest-migration.md` §0). No `removalAt: 2026-12-02` warning left in the server log.
- Collateral caps and pending submits are cached 30s per vault. Optional `MORPHO_API_KEY` uses Morpho's keyed REST host.

## 2026-11-25 — Fee wrappers deleted

- The five fee wrappers (USDC Prime / Frontier, WETH Prime, cbBTC Prime, USDC Test) and their adapter addresses are gone from `lib/config/vaults.ts`, along with `kind` / `underlyingAddress` / `adapterAddress`, `withFeeWrapperLabel` (now `vaultDisplayName`), `isFeeWrapperVault`, `isFeeWrapperAdapterAddress`, `getVaultByAdapterAddress`, `getFeeWrapperForUnderlying`, `resolveUnderlyingVaultAddress` and the Underlying / Wrapper list split (`groupVaultsByKindAndCategory` → `groupVaultsByCategory`).
- Fee wrapper tab and panel deleted (`/vault/[address]/fee-wrapper`, `FeeWrapperPanel.tsx`); the vault page no longer redirects wrapper addresses. `VaultV2Timelocks` lost `showPending`; `FEE_WRAPPER_TIMELOCK_FUNCTIONS` removed.
- Protocol TVL sums every business vault; the Active vaults drill-down has no Kind column. Holders that are a Vault V2 adapter (the retired wrapper adapters still hold $1–$13 each) are detected on-chain with `parentVault()` (`findVaultAdapterHolders`) and left out of unique users and `/api/protocol-users`, instead of a config list. Verified live on Base: the 4 adapters are flagged; the treasury Safe, a wallet and a vault are not. `GET /api/vaults` no longer returns `kind` / `underlyingAddress`.
- Gate config no longer lists wrapper adapters (`depositGateWrapperAdapterPairs`, `depositGateAdapterAllowlist`); the gate roster still finds every whitelisted account from Safe history and logs.
- `MorphoVaultV2Adapter` support stays generic: the child vault comes only from Morpho `innerVault` (`mergeUnderlyingVaultInfo(graph)`), and the liquidity adapter panel picks vault-or-idle vs market from the vault's own adapters (`usesVaultLiquidityTargets`) instead of a `variant` prop.
- Hub link "Create Fee Wrapper" removed.
- `/api/vaults/[id]/governance` and `/pending` now 404 for an address that is not configured, like every other vault route (an unknown address used to be queried anyway, and Morpho's "No results" error came back as a 500). The unused `factory { address }` selections are gone from the governance query: Morpho removes `MetaMorphoAdapterFactory.address` on 2026-12-02 and a removed field fails the whole query.
- **Open:** Morpho also removes, on **2026-12-02** with no GraphQL replacement, `CollateralCapData.collateralAddress`, `VaultV2PendingConfig.data`, `VaultV2IncreaseCapPendingData.cap` and the whole `VaultV2AllocationTransaction` type. Curator queries all of them (vault overview, governance, risk, pending, reallocations, activity, bots), so those pages fail from that date until they move to REST (`docs/morpho-rest-migration.md`).

## 2026-11-24 — Source under src, markets in one route tree

- Source now lives in `src/app`, `src/components` and `src/lib`, matching the depositor app. `@/` points at `src/` (tsconfig, vitest). The auth proxy moved to `src/proxy.ts`: Next.js only picks it up next to `src/app`.
- Blue detail is `/markets/blue/[id]`, Midnight detail is `/markets/midnight/[id]`. `/market/blue/[id]`, `/midnight/[id]`, `/market/midnight/[id]` and `/curator/market/blue/[id]` redirect there (308). `curatorBlueMarketHref` / `curatorMidnightMarketHref` build the new paths.

## 2026-11-24 — Not a Safe App; Coinbase SDK lazy

- Safe Apps SDK removed (`@safe-global/safe-apps-sdk`, `@safe-global/safe-apps-react-sdk`, `lib/safe/safe-apps-context.tsx`, `safe-apps-send.ts`, the Safe App mode banner, `public/manifest.json` and its CORS headers). Queueing always goes to localStorage, then the Queue Service. CSP `frame-ancestors` is now `'none'` (it allowed `app.safe.global`).
- Coinbase Wallet SDK no longer loads on every page (it sent 2 `HEAD` requests): the Coinbase connector (id `coinbaseWallet`, so AppKit adds no second one) now uses the same lazy wrapper as Base Account. `lib/wallet/lazy-base-account.ts` + `coinbase-connector.ts` → `lib/wallet/lazy-connectors.ts` (`lazyConnector`, `lazyBaseAccount`, `lazyCoinbaseWallet`). Coinbase Wallet and Base Account (smart wallet) both stay in the Reown modal.
- The lazy wrapper also remembers a disconnect from the wallet side (`onDisconnect`).
- Queue Service propose: a 409 now posts the sender's signature to the existing proposal (it was dropped). A 422 on that post is swallowed only when the sender is not an on-chain owner.

## 2026-11-24 — Safe Queue Service migration

- Safe moved the off-chain queue (proposals, signatures, pending list, delegates) from the Transaction Service to the Safe Queue Service (https://docs.safe.global/core-api/safe-queue-service-migration). `lib/safe/transaction-service.ts` now calls `https://api.safe.global/queue/api/v1` over REST: propose `POST /multisig-transactions` (response safeTxHash must match ours), sign `POST /multisig-transactions/{hash}/signatures`, pending `GET /multisig-transactions/queue?safes={safe}:8453`, proposers `GET /delegates?safe=…&chainId=8453`. 409 (already there) posts the sender's signature to `/signatures` instead of dropping it; a 422 there counts as done only for a non-owner (proposer) sender. Responses are normalized to Curator's shape (null zero addresses → zero address, null data → `0x`, lowercase → checksummed).
- `@safe-global/api-kit` removed: 5.0.4 (latest) does not support the Queue Service, and nothing else used it. The `currentNonce` option is gone (the queue endpoint filters by the Safe's nonce itself).
- Executed history (activity feed, bot watcher, gate roster, Safe History tab) stays on the Transaction Service, which keeps on-chain data.
- Verified against the live service for every role Safe on Base (queue, delegates, proposal history reads). 10 new tests in `transaction-service.test.ts`. Not exercised: a live propose / sign (needs an owner key).
- The Morpho GraphQL → REST migration (`docs/morpho-rest-migration.md`) is still work in progress and is not part of this change.

## 2026-11-24 — Review follow-ups: lazy Base Account, AppKit font

- Base Account connector wrapped in `lazyBaseAccount` (`lib/wallet/lazy-base-account.ts`, tests beside it). wagmi's mount-time `reconnect()` calls `getProvider()` on every configured connector, so the Base Account SDK (and its COOP `HEAD` request) loaded on every page. It now wakes only when used, or when it was the last connector and was not disconnected; a disconnect is remembered and tolerates a provider without `disconnect`.
- AppKit `--apkt-font-family` / `--w3m-font-family` → `inherit`. `var(--font-geist-sans)` was invalid where AppKit declares it (`:root`; next/font sets the variable on `<body>`). Still skips the `fonts.reown.com` preloads.
- `@base-org/account` / `@coinbase/wallet-sdk` pinned exact (2.6.0 / 4.4.0). Dead `qr` override removed.
- Not changed, noted: `--font-geist-sans` is also undefined on `:root` for the app itself (Tailwind's `--default-font-family`), so the UI renders in the system font while Geist is preloaded. Moving the next/font variable classes to `<html>` would switch the app to Geist — a visible design change, left for a deliberate decision.

## 2026-11-24 — No optional analytics or telemetry

- AppKit `features.analytics` `true` → `false`. Reown's mandatory `INITIALIZE` / `CONNECT_SUCCESS` events and wallet-list impressions cannot be turned off; nothing else is sent.
- `overrides["@reown/appkit-utils"]` points AppKit's nested `@base-org/account` (2.4.0) and `@coinbase/wallet-sdk` (4.3.6, which still had telemetry) at our direct 2.6.0 / 4.4.0, so one copy of each is installed.
- AppKit `--apkt-font-family` / `--w3m-font-family` use our self-hosted Geist, which stops AppKit preloading 8 font files from `fonts.reown.com` on every page load.
- `dev` / `build` / `start` scripts set `NEXT_TELEMETRY_DISABLED=1` (Next.js build telemetry off locally and on Vercel).
- `useVaultWrite` no longer passes a `chain` that wagmi ignores (it derives the chain from `chainId`); the supported-chain guard stays.
- `public/favicon.ico` (16/32/48) added so the default browser request no longer 404s.

## 2026-11-24 — wagmi 3 + Reown AppKit 2

- `wagmi` 2.19.5 → 3.7.11, `@reown/appkit*` 1.8.24 → 2.0.0, `@wagmi/connectors` 6.2.0 → 8.2.4 (now a direct dep, `$` override), `@wagmi/core` override 3.6.9. 212 packages left the tree (old WalletConnect ethereum-provider, MetaMask SDK, `bufferutil` / `keccak` / `utf-8-validate`), so those `allowScripts` entries and the unused `esbuild` one are gone. `npm audit`: 0.
- Connector SDKs are optional peers in connectors 8: `@base-org/account` ^2.6.0 and `@coinbase/wallet-sdk` ^4.4.0 added as direct deps. `lib/wallet/config.ts` and `coinbase-connector.ts` import from `@wagmi/connectors/baseAccount` / `/coinbaseWallet`, so the barrel's uninstalled MetaMask / WalletConnect / Tempo SDKs no longer warn in the webpack build. Ids (`baseAccount`, `coinbaseWalletSDK` → rewritten `coinbaseWallet`) still reach AppKit 2 unchanged.
- Off deprecated wagmi 3 aliases: `useAccount` → `useConnection` (16 files, same hook), and `mutateAsync` for `useSwitchChain` / `useWriteContract` / `useSendTransaction` in `useVaultWrite`, `useSafeFunding`, `useSafeTransactionActions`, `CuratorNetworkContext`.
- Review follow-ups: `wagmi` pinned exact (it pins core / connectors exactly). Dead overrides removed (`uuid`, `lodash`, `hono`, `socket.io-parser`, `decode-uri-component`; their packages left the tree, so the `hono` patch above never applied); `qr` kept as a guard. `allowScripts.unrs-resolver` removed (no install script). Deprecated `enableWalletConnect` removed from `createAppKit` (default `true`). `@coinbase/wallet-sdk` 4.4 has no telemetry option: dropped it from the Coinbase connector; the id rewrite is now documented as AppKit dedupe; Base Account still sets `telemetry: false`. `public/favicon.png` re-encoded as a 256-colour PNG: 298 KB → 15 KB, same pixels to the eye (44 dB PSNR). README / CLAUDE.md §7 / §11 / AGENTS.md drift fixed.
- Verified on Node 26: lint, `tsc`, 376 tests, build with no warnings.

## 2026-11-24 — Node 26, dependency patches, doc drift

- Node `24.x` → `26.x` (`engines`, `README.md`, `CLAUDE.md` §11) to match Vercel. `@types/node` `^26.6.6`. Verified on Node 26.13.1: lint, `tsc`, 376 tests, build.
- `viem` 2.58.1 → 2.58.6 (still depends on `ox` 0.14.67). Override patches: `axios` 1.21.1, `hono` 4.13.21, `follow-redirects` 1.16.3, `source-map-js` 1.2.4, `brace-expansion` 1.1.22 / 5.1.0. `npm audit`: 0.
- Overrides `js-yaml`, `nanoid`, `h3` back to the newest versions their dependents accept (`^4.3.2`, `^3.3.20`, `^1.15.11`). The `>=5.5.0` / `>=6.0.2` / `>=2.0.8` floors forced new majors onto `@eslint/eslintrc` (wants js-yaml 4), `postcss` (wants nanoid 3) and `unstorage` (wants h3 1). No advisories on those lines.
- Still held: wagmi 2 + AppKit 1.8 (AppKit 2.0 needs wagmi 3 — migrate together), ESLint 9, TypeScript 6, ox 0.14.
- `CLAUDE.md` names that no longer exist in code: `formatPercent` / `formatBigIntValue` / `formatRelativeCap` (now `formatPercentage`, `formatRelativeCapWad`), `totalRawAssets` (now `planningTotalRaw`), `getMultisigTransactions` (now `fetchExecutedMultisigTransactions`), the removed client hooks `useVaultCaps` / `useVaultQueues`, and the V1 `parseSupplyCap` note.

## 2026-11-23 — Favicon and dependency floors, repo 1.6.9

- Google Search favicon is `public/favicon.png` (real 512×512 PNG). Homepage, Apple, sidebar, wallet metadata, and the Safe manifest `iconPath` all use it. Removed `public/muscadinelogo.jpg` and `public/muscadinelogo.svg`.
- Direct ranges now match the installed versions: `@tanstack/react-query` and devtools `^5.108.4`, `lucide-react` `^1.78.0`, `recharts` `^3.11.1`, `tailwind-merge` `^3.7.1`. Override floors match what the tree resolved (`uuid` 14.0.3, `h3` 2.0.8, `js-yaml` 5.5.0, `nanoid` 6.0.2, and the other floors in `package.json`). Still held: wagmi 2, Reown AppKit 1.8.24, viem 2.58.1, ox 0.14.67, ESLint 9, TypeScript 6.
- Repo version `1.6.8` → `1.6.9`.

## 2026-11-20 — `docs/brain/` flattened to `docs/`

- Every file in `docs/` lived under `docs/brain/`, so they moved up one level (`docs/README.md`, `CHANGELOG.md`, `MCP.md`, `deposit-gates.md`, `morpho-rest-migration.md`). References in `CLAUDE.md`, `AGENTS.md`, `TODO.md`, `lib/config/deposit-gates.ts` and app `CLAUDE.md` updated; `MCP.md` relative links now go up one level.

## 2026-11-20 — Repo review: smaller vault pages, viem pin

- Vault pages no longer bundle the Safe SDK + ethers (892 KB chunk): seven vault components queue through `lib/safe/queue-vault-write-lazy.ts`, which imports `queue-vault-write` on first use. The chunk now loads only on `/safe/*`.
- `viem` pinned exact (2.58.1) to match the exact `ox` pin.
- Review sweep found nothing else to fix: tsc, lint, 376 tests, build and `npm audit` clean; no stray console calls, no server keys in client files, every interval / listener cleaned up, every server fetch has a timeout. knip findings are known false positives (config-alias files, `$ox` / root `valtio`, eslint config packages, test-only exports).

## 2026-11-19 — Dependency update

- viem 2.58.1 with ox 0.14.67 (viem's own ox version), @tanstack/react-query(+devtools) 5.108.1, recharts 3.11.0, lucide-react 1.76.0, vitest 5.1.1; lockfile refreshed. Held on purpose: wagmi 2 and Reown AppKit 1.8.24 (AppKit 2.0 needs wagmi 3), ESLint 9, TypeScript 6, ox 0.14, @types/node 24. Lint, tests and build pass.
- Independent review fixes to `morpho-rest-migration.md`: history sampling per lookback (`one_year` weekly), `apy/history` points are trailing averages, `/v0/vaults-v2` lists listed vaults only (ours are unlisted), adapter kind `morpho_market_v1_v2`, pending `parameters` are not calldata, sustained rate limit ~333/min.

## 2026-11-19 — Morpho REST migration plan

- Morpho GraphQL (`api.morpho.org/graphql`) shuts down 2027-01-29. Added `docs/morpho-rest-migration.md`: REST endpoint map (checked against the OpenAPI spec and live mpUSDC), file-by-file plan, and gaps (holders, vault txs, allocation txs, liquidations / suppliers, bad debt, USD history). No code change.
- Added §6 to that doc: proposed hybrid approach (shared on-chain multicall snapshot for current state, REST only for history / wallet history / pending / roles), marked under consideration.

## 2026-11-15 — Second review pass

- `batchVaultV2ByAddress` single-vault retries map only GraphQL errors to null; a timeout / 429 / network error fails the read, so a list with a real vault missing is never cached.
- `GET /api/markets/[marketId]` validates the id before the rate limiter (junk ids no longer mint buckets).
- The Safe queue counts only signatures that recover to their signer, matching execute.
- `%` input accepts a trailing `%` (`50%`).

## 2026-11-15 — Review fixes (Safe, parsing, batch fallbacks)

- Safe execution outcome reads both event layouts: Safe v1.3.0 (`txHash` in `data`) and v1.4.1+ (`txHash` indexed in `topics[1]`). Tested.
- Execute drops owner signatures that do not recover to their signer (`lib/safe/verify-signature.ts`; EIP-712 v 27/28, eth_sign v 31/32, contract / approved-hash signatures left to the Safe). The error names the invalid signers.
- MultiSend batching checks the Transaction Service too: a read failure, or any proposal outside the batch with a later nonce, refuses the batch (it would strand that nonce). Paged service reads no longer pin a nonce from page 1.
- `parseHumanTokenInput`: empty → 0, a lone `.` or `-` throws. `% input` uses a strict decimal regex. Rebalance preview uses display amounts for before/after.
- `batchVaultV2ByAddress` retries each vault alone only on a GraphQL error; a 429 / timeout / network failure is not split into N requests. Malformed ECDSA signatures are dropped at execute (only v 0/1 go to the chain unchecked). Token metadata cache is capped at 5,000 entries. `GET /api/markets/[marketId]` returns 400 for a malformed id.

## 2026-11-15 — Env cleanup, ox pin, small fixes

- Removed env keys nothing needs: `COINBASE_CDP_API_KEY`, `MORPHO_API_URL` (never read), Upstash (`UPSTASH_REDIS_REST_*`, login limits are in-memory), `BLOCKSCOUT_API_KEY` / `ETHERSCAN_API_KEY` (paid gate-roster sources removed), `CURATOR_OWNER_PASSWORD`, the 11 `NEXT_PUBLIC_VAULT_*` overrides, `SEND_ASSETS_GATE_ADDRESS` / `GATE_ADDRESS`, `ALLOCATOR_SAFE_8453`. Addresses are constants in config.
- `ox` pinned to 0.14.65 (viem 2.57.19's version).
- Probe reads use an unbatched client so a multicall-induced failure is not cached as a miss.
- `protocol-stats` falls back per vault only on GraphQL errors; a timeout fails the refresh instead of a slower second round.

## 2026-11-14 — Fewer upstream calls (measured)

Measured on the production build with server-side fetch logging and a browser driver.
- `protocol-stats` (polled every 30s on the overview): TVL histories and first depositor pages are one aliased Morpho query each, with per-vault fallback. Overview: first load 21 → 6 upstream calls, idle 38 → 10 per minute. Response identical.
- Markets: Midnight token metadata and loan prices come from one `assets(where: { address_in })` read (`prefetchAssets`). 78 → 9 upstream calls on a cold load. Tested in `known-tokens.test.ts`.
- Server `publicClient` batches same-tick reads into Multicall3 + JSON-RPC batches: a vault tab's risk + governance reads ~25 → ~15 RPC requests. Responses structurally identical.
- Tab switches join an in-flight on-chain refetch (`cancelRefetch: false`) instead of cancelling it; Caps / Overview no longer fetch governance twice.

## 2026-11-14 — Sidebar names from Morpho, dependency bumps

- Sidebar shows the Morpho / on-chain vault name once the vault list loads (`withFetchedVaultNames` in `lib/config/vaults.ts`, tested); the configured fallback name renders first. Ported from the student curator.
- Bumped next / eslint-config-next 16.4.6, viem 2.57.19, ox 0.14.65+, lucide-react 1.73, vite 8.3.8, postcss floor 8.5.33; hono override 4.13.18 for the new hono advisories (via wagmi → porto). `npm audit --omit=dev` is clean.

## 2026-11-09 — Review follow-ups (PR #83, Codex P2)

- Execute: an `unknown` Safe outcome (no execution event for the hash) keeps the row queued and asks the user to check, instead of marking it executed. Duplicate raw-count pre-check removed (owner count is enforced in `executeSafePendingTransaction`); `canExecute` also refuses terminal rows.
- Import rejects non-integer `value` / `nonce` and unknown `operation`; paged service reads dedupe by `safeTxHash` and never pin a non-finite nonce.

## 2026-11-08 — Safe flow + treasury review fixes

- Safe: sync keeps executed/stale/cancelled rows out of the queue; execute checks `ExecutionSuccess` / `ExecutionFailure`; only current owners' signatures count; bundle import validated per row (role from config, status reset, bad rows skipped); pending service txs paginated with the known nonce; Safe App hash swap adopts all matching fields or keeps the local row; batch refuses a spent nonce; `upsertPendingTransaction` copies before writing.
- Treasury statement: a day with shares but no `assets` sample is valued at the nearest assets-per-share (`fillMissingTokens`) instead of 0 tokens.
- Tests: `execution-outcome`, `service-sync`, `compute-treasury-statement`, more `pending-store` / `queue-vault-write` cases.

## 2026-11-08 — Dependency bumps + review pass

- Patched GHSA-g3hv-75wg-m249 (minimatch globparts DoS, dev-only via typescript-eslint): `overrides` pins `@typescript-eslint/typescript-estree` → `minimatch@^11.0.5`. `npm audit` (dev included) is clean.
- Bumped `@tanstack/react-query` / devtools 5.107.1, `viem` 2.57.17, `fake-indexeddb` 6.2.8. Held majors stay held (ESLint 10, wagmi 3, TypeScript 7, ox 1); `@types/node` stays on 24 to match `engines`.
- Review of auth/session, proxy, BFF auth coverage (every route but the three `/api/auth/*` calls `unauthorizedUnlessAdmin`) and `v2-rebalance-plan.ts` found no new defects. lint, tsc, 0-warning build and tests pass; `npm audit --omit=dev` is clean.

## 2026-11-07 — Triangular smoothing, final review (PR #82)

- Derivative trends use a triangular N-day average (`triangularTrend`, mean of means: 30 → 15 + 16). A plain mean stepped twice per large day; TVL 30D 2nd-derivative biggest one-day step 62% → 6.6% of range, steps > 10%: 8 → 0. EMA measured and rejected (only removes the exit step; Fees / Revenue got jumpier).
- TVL Total view: one point per day (live snapshot replaces today's midnight point), like Cumulative.
- Server-side markets paging measured and not adopted (~200 KB gzipped; cold time is the upstream fetch).

## 2026-11-06 — Code review fixes (PR #82)

- Midnight "(nD data)" label: coverage starts at the oldest usable sample, so a young market's 90D average no longer reads as complete.
- Midnight list past the page cap returns `warning` (shown in the browser, served uncached).
- DefiLlama live "so far today" point tagged at the source (`tagLivePoint`, `live: true`); charts drop it by flag (`dropLivePoints`) instead of a timestamp heuristic. Cumulative view is one point per day.
- TVL gaps interpolated (`fillLevelDays`) so the 2nd-derivative trend has no holes.
- `useDerivativeSeries` shares FlowTrendCard / ChartTvl wiring; derivative and range cut memoized separately.
- Removed dead order-0 `derivativeView` branch, the page's duplicate treasury running sum (now `cumulativeFromDaily`, which sums same-day flows), and an inline day-key helper.

## 2026-11-06 — Smoother derivative trends (PR #82)

- 2nd-derivative trend is now the slope of the smoothed 1st derivative, not the mean of the raw 2nd derivative (which telescoped to two single raw days). Sign flips over 240 days: Fees 57 → 6, Revenue 21 → 3, TVL 118 → 17 at 30D.
- **Smoothing 7D | 30D** control on derivative views (default 30D). `avg7` → `trend`. Remaining TVL cliffs are single large deposit/withdrawal days entering and leaving the 30D window.

## 2026-11-06 — Daily changes switch on derivative views (PR #82)

- Derivative views now show only the 7D average (the rate of change) by default; a **Daily changes** switch adds each day's actual value at full scale. Replaces the fit-to-average axis + clipping note (`averageFitDomain` removed). New `components/ui/switch.tsx`.

## 2026-11-06 — Derivatives of the cumulative series (PR #82)

- Flow charts' derivative views are now computed from the cumulative series (`flowViewSeries`) and labelled **1st derivative** / **2nd derivative** (TVL too). Missing days carry the total forward; the first day's amount is kept.
- Fixed: DefiLlama's live "so far today" point merged into today's derivative ($50.99 vs the real $26.58). `dropPartialDayPoints` keeps it out of derivative views.

## 2026-11-06 — Dashboard derivative views (PR #82)

- Overview charts: Inflows / Fees / Revenue get **Daily change** (2nd derivative) beside Cumulative / Daily (1st); TVL gets **Daily change** and **Change in daily change**. Options live in each chart's existing view dropdown (two-control rule, §16.3).
- `lib/utils/series-derivative.ts` (per-day derivative, 7D trailing average, flow view selection, average-fit axis) + tests; `formatSignedCompactUSD`.
- Derivative views draw raw faintly under a bold 7D average; 2nd derivatives fit the axis to the average and clip spikes, with a note.
- Shared `ChartModeFilter`, `TrendLineChart`, `FlowTrendCard`; `ChartInflows` / `ChartFees` / `ChartRevenue` are thin wrappers now. TVL empty state keeps its mode dropdown.

## 2026-11-06 — Markets browser pagination (PR #82)

- `/markets` renders 100 rows per page with the shared `PaginationBar` (first / prev / next / last) under the table; page resets on filter / sort / product change and scrolls back to the table top. `paginateBrowseRows` + tests. Fetching is unchanged (filter/sort need both full lists).

## 2026-11-06 — Review fixes + dependency bumps (PR #82)

- Deps (in-range): next / eslint-config-next 16.4.5, @tanstack/react-query(+devtools) 5.106.1, lucide-react 1.70.0, tailwindcss / @tailwindcss/postcss 4.3.5, graphql 17.1.0, vite 8.3.6, ox 0.14.63, @swc/helpers 0.5.24; `npm update` for transitive. Majors still held (§11).
- Listed filter: the browser says how many markets the Listed filter hides, with **Show all** (61 active Base Midnight markets are unlisted, including the largest).
- Rate averages: a window the series does not reach back to shows its real span (`90D avg 4.1% (20D data)`); points with a non-finite timestamp are skipped; Midnight APR averages are weighted by units lent that day (`MidnightHistoryPoint.lendUnits`); vault APY averages stay visible when the selected range has no points.
- `listed` normalized once, at the API boundary.

## 2026-11-06 — APY averages on history charts + Midnight API check

- 7D / 30D / 90D trailing averages (`lib/morpho/rate-averages.ts`, `components/morpho/RateAverages.tsx`) on the vault history **APY** chart and the Midnight **APR** chart — same rule as the Blue market Rates breakdown, which now uses the shared helper. Vault averages use the whole series, not the selected range. Midnight averages skip days with no fills.
- Midnight API check (2026-11-06): no history, price, APR or oracle endpoints yet (`/v0/midnight/markets/{id}/history|prices|apr|…` 404; GraphQL has no Midnight fields). History stays transactions-derived; collateral oracles stay on-chain. Book already comes from REST `/v0/midnight/books/{id}`.
- Midnight **Listed**: list rows carry the API `listed` flag; the Listed column and filter (default Listed) now apply to Midnight too. A missing flag is unknown and stays under Listed (`matchesListedFilter`).
- Midnight list: query used `sort` / `order`, which the API ignores — now `sort_by` / `sort_direction`; page size 100 → 1000 (API max). Base had 1,281 markets on 2026-11-06, so two pages instead of 13+; cap 5 pages with a warning past it.

---

## 2026-11-03 — Dependency minor/patch bumps

- Bumped to latest within current majors: next / eslint-config-next 16.4.4, viem 2.57.16, @tanstack/react-query(+devtools) 5.105.3, lucide-react 1.67.0, tailwindcss / @tailwindcss/postcss 4.3.4, vitest 5.1.0, fake-indexeddb 6.2.7.
- Majors held back (see CLAUDE.md §11): wagmi 3, ESLint 10 (eslint-plugin-react peers ≤9), TypeScript 7 (typescript-eslint peers <6.1), ox 1, @types/node 26 (runtime is Node 24).

---

## 2026-11-02 — Code review fixes (PR #80)

- `/markets` no longer bundles server Midnight / oracle / RPC code: pure helpers moved to `lib/morpho/midnight-format.ts`; clients import types only from `midnight-markets`.
- Midnight detail: history paging runs in parallel with metadata + oracle decode; collateral oracle reads cut at 12s, spot at 5s; incremental price top-up; snapshot map capped at 48 (LRU). Dead bucket mapper removed.
- Safe queue: a revert with proposals queued ahead is a card warning (`simulationWarning`), not a block — sequenced proposals can queue.
- Adapters table: Idle uses on-chain idle; token amounts from raw on-chain allocation (`adapterAllocationRaw`), no float → BigInt crash.
- Codex: Midnight live USD headline uses the live loan price (`loanPriceUsd`), not a $0 opening-balance point; snapshot eviction covered by the LRU cap.
- Codex: `useVaultWrite` / `useSafeFunding` switch chains based on the wallet's real chain (`useAccount().chainId`), not `useChainId()` (always Base with Base-only config).
- Codex: Safe queue's "queued ahead" count includes Transaction Service proposals (other browsers) above the on-chain nonce, deduped by `safeTxHash`; fetched only after a revert.
- Codex: local Safe rows below the on-chain nonce (executed by another client) no longer count as queued ahead.
- Codex: a failed Midnight history read is held 5s, not 30s, so a recovered endpoint is retried promptly.
- Review: today's price refreshes on each top-up; imported Safe bundles drop `simulationWarning`.
- Blue market detail route deduped in-process for 30s (was uncached: GraphQL + RPC per poll per tab).

---

## 2026-11-02 — Gates "Safe history only" + env docs

- Gate roster status `safeHistory` when candidates come from the Curator / Allocator Safe history; `/curator/gates` labels it **Safe history only** (misses other whitelisters and relayed signatures). No paid log source added.
- README / `.env.example` / CLAUDE env table drop Upstash and the paid Blockscout / Etherscan keys (not used). The optional code paths stay.

---

## 2026-11-01 — On-chain path review (PR #80)

- Liquidity adapter options require market params that hash to the market id; zero-filled params would set `liquidityData` for a nonexistent market and brick deposits/withdrawals.
- Safe proposals are simulated from the Safe before queueing (`assertSafeCallSucceeds`); reverts block, RPC failures do not.
- Codex: unknown Midnight `total_units` charts null not zero; incomplete first scans are retried in full.
- Verified unchanged: v2 write builders, cap-decrease parsing (≤ current, exact WAD), Sentinel deallocate data/clamp, rebalance finalize + fingerprint + simulate-as-Safe, Safe hash re-check, execute `value: 0`, receipt-gated executed.

---

## 2026-11-01 — Whole-repo review + Codex (PR #80)

- Codex: transactions 404 → history unavailable (not empty); USD series uses daily `historicalPriceUsd`; chart dates in UTC.
- Token cache: spot prices expire at 30s, failures not cached; metadata falls back to on-chain decimals, placeholders held 30s only.
- Midnight history: raw events cached within 30s TTL with incremental refresh (only newer events); headline uses live total; price-history call capped at 5s.
- Meta oracle: unreadable `currentOracle()` → no active source + panel warning (no primary substitution).
- Market activity: failed supplier lookups set `warning` and skip the cache.
- Removed duplicate `oracle.type` selection; vault-activity decodes each call once.

---

## 2026-11-01 — PR #80 review fixes

- Midnight outstanding history: count `total_units_delta` on `lend` / `exit_borrow_secondary` (one leg per fill). Debt handovers no longer inflate past outstanding by billions; `roll` stays uncounted (its `exit_borrow_primary` already subtracts). Tests use the live shapes.
- Midnight history paging has a 20s budget and degrades to partial / last good series; snapshot freshness is decided once; failures are held 30s instead of restarting the scan every request.
- Market suppliers: listing vaults with no supply are not supplier rows; merged list re-sorted; unused `vaults` output and curator fields removed; configured-vault adapters fetched in parallel.
- "Wallet not on Base" hint reads `useAccount().chainId` (useChainId stays 8453 with Base-only config).
- Midnight charts use shared `formatCompactAmount` / `formatPrice`; units → USD via `formatUnits`.
- CLAUDE.md: Base-only sidebar note replaces the stale Ethereum line.

---

## 2026-11-01 — Price chart scale

- The Midnight price chart scales to the take prices. A price near 1 is no longer drawn on a 0–1 axis.

---

## 2026-11-01 — Midnight history comes from transactions

- The charts were empty because the Morpho app history route answers servers with a bot challenge. Daily APR and outstanding loans are now built from the public Midnight transaction list. A failed read is not cached. The rate panel title follows the APR / Price toggle, and an empty tooltip value stays a dash.

---

## 2026-11-01 — Base is the only network

- The account sheet, wallet, and market APIs no longer offer Ethereum, HyperEVM, or Robinhood. Base stays labeled in the account sheet. Explorer links for other chains still resolve.

---

## 2026-11-01 — Midnight analytics charts

- The Midnight market page charts daily APR and outstanding loans the way Morpho’s analytics tab does. APR uses that day’s take price and the time left until maturity. The public Midnight API has no history route, so the series comes from the markets app history call. A failed history call leaves the charts empty.

---

## 2026-11-01 — Vault overview drops the allocation bar

- The pinned "Where assets sit" bar is gone from the vault overview. Adapter rows still mark Blue and Midnight.

---

## 2026-11-01 — Supplier rows and market filter links

- Market back-links and the Blue / Midnight product switch keep the current browse filters. `replaceState` does not update `useSearchParams`.
- A V2 supplier row sums every adapter and links the largest adapter. Configured Muscadine vaults are included even when Morpho omits them from the 20-vault `supplyingVaultV2s` list and the top 100 suppliers.

---

## 2026-11-01 — 1% steps on market curves

- Blue market IRM utilization curve and collateral-at-risk curve are sampled every 1% (`numberOfPoints: 100`). The collateral axis labels stay every 10%.

---

## 2026-11-01 — Market pages drop repeated facts

- Blue and Midnight market pages keep oracle price, contract, and feeds in `MarketOraclePanel` only. Overview no longer repeats network, oracle price, supply, utilization, or instant APY. Liquidation LLTV stays once. `MarketRiskDetailCard` on the market page is scores only.
- Market page names every listing vault on the supplier list, including vaults outside the top 100 positions. Listed and Muscadine filters hide on Midnight-only browse. Blue row tint is Muscadine caps only. Midnight adapter rows stay light so the address stays readable.

---

## 2026-11-01 — Vault allocation colors and market suppliers

- Vault overview allocation bar and adapter rows: Blue is blue, Midnight is black, and the bar stays pinned while the overview scrolls.
- Market page drops the separate vaults-supplying table. A V2 vault that supplies through its adapter is named on the supplier row and links to the vault.

---

## 2026-11-01 — One markets table for Blue and Midnight

- `/markets` sorts Blue and Midnight in one table (`markets-browse-rows.ts`). Shared columns stay blank when a product has no value, and blanks sort last. Blue-only and Midnight-only browse keep the columns that product fills.

---

## 2026-11-01 — Midnight active / matured filter on /markets

- `/markets` Midnight table defaults to markets that have not matured. The Midnight select is Active, Matured, or All (`maturity` query; Active omitted). `isMidnightMarketActive` in `lib/morpho/midnight-markets.ts`.
## 2026-11-01 — High-effort review follow-ups (carried onto PR #80)

- Rate-limit buckets key on the route template (hex ids → `:id`), so varying an id cannot mint fresh budgets.
- Protocol transactions panel shows the API error instead of "No recent transactions" during a Morpho outage.
- Oracle panel: feeds read Unknown (not Unverified) when the Chainlink directory is unavailable (`registryAvailable`).
- Adapter table liquidity in compact tokens like Morpho (`24.85k USDC`).

---

## 2026-11-01 — Repo-wide review fixes (PR #79)

- protocol-stats: failed vault TVL / depositor reads go into `warning` (dashboard banner) and the result is not cached; depositors page past 1,000. protocol-transactions throws instead of caching an empty list.
- Transactions: shared `vault-v2-tx-amounts.ts`; transfers flagged `assetsEstimated` (today's share price), USD marked as today's price (≈).
- Holders ranked over every page (positions has no orderBy), cached 30s, `parseBoundedIntParam`.
- Rate limit buckets per endpoint path (`rateLimitIdentifier`).
- Bots watcher: shared per-Safe history cache; Safe-sourced txs decoded from history calldata, no RPC.
- `lltvToFraction` is the single LLTV parser (risk scoring, formatLtv, penalty).
- Codex: Blue market detail polls every 30s so the ticking oracle clock does not mark live feeds Late.

---

## 2026-11-01 — Review + Codex fixes on PR #79

- Activity feed: executed submits match `pendingConfigs` per call (tx hash + submitted calldata), not per tx (Codex P2 — batched submits with different timelocks). Missing `validAt` is never Executable; badges tick. Safe histories cached per Safe (100 newest) and a truncation cutoff is surfaced. `vault-activity` refetches after Safe execute.
- Market activity no longer fetches 500 borrowers (Morpho's curve covers every position; fallback uses the 100-row table page).
- Shared `ExplorerAddressLink` / `ExplorerTxLink`; adapter rate column labelled Supply APY (gross, excludes rewards/fees).

---

## 2026-11-01 — Market activity sections, vault activity feed and adapter table

- **Blue market page** (`MarketActivitySections.tsx`, `GET /api/markets/[marketId]/activity`): collateral at risk (Morpho's full-market `marketCollateralAtRisk`), liquidations, rates (90-day history, averages, rate at target) with IRM breakdown + curve, vaults supplying the market (V2 allocation matched through adapter addresses), borrowers (health, distance to liquidation) and suppliers. One GraphQL round trip, ≤30s cache.
- **Vault Overview**: Morpho Curator–style adapters table (allocation / %, abs / rel cap, withdrawable liquidity, weighted rate, force-deallocation penalty); Public Allocator fee and a Risk parameters panel; collapsible **Activity** feed (allocations from Morpho, pending submits, executed governance decoded from the role Safes' history — Morpho does not index governance; needs `NEXT_PUBLIC_SAFE_API_KEY`), filterable by type and role.
- PR review fixes: exact meta-oracle active source, `error` oracle kind, `*.server.ts` naming, shared decoder for freshness, registry failure cache, ticking panel clock.
- `PaginationBar` moved to `components/ui/pagination-bar.tsx` (holders + new tables).

---

## 2026-11-01 — Oracle panel decodes every oracle (Morpho-style price construction)

- Morpho GraphQL types only MorphoChainlinkOracle(V2); primary/backup **MetaOracleDeviationTimelock** proxies (e.g. PAXG/USDC, USDe/USDC on Base) come back `type: Unknown`, `data: null`, so the panel showed no feeds and freshness scored the oracle as opaque (20). `lib/morpho/oracle-decode.server.ts` reads the oracle on-chain in one multicall: V2 feeds + ERC-4626 vaults, or the meta oracle's primary/backup sources, `currentOracle`, deviation vs threshold, challenge/healing state. `getOracleTimestampData` follows `currentOracle()` too (PAXG/USDC oracle score 20 → 85, also on vault Risk tabs). Midnight collateral oracles (no GraphQL hints) now show their feeds.
- Feed heartbeat / deviation / name / type come from Chainlink's public feed directory (`lib/morpho/chainlink-feed-registry.server.ts`, ≤30s cache, last-good copy on failure). Feeds not in it read **Unverified**.
- `MarketOraclePanel` redesign: attributes (contract, type, created, providers, oracle vs Morpho reference price + signed gap, value secured, stalest feed), primary/backup state, per-source price-construction table grouped Collateral / Loan (Fixed 1:1, ERC-4626 rate, feed rows with heartbeat/deviation, age + **Late** past heartbeat+10%, latest answer in the feed's own unit, bounds). Alerts: bound-pinned, ≥5% gap, late feeds, pricing from backup, open challenge, hardcoded source, unrecognized type.
- Blue market page: Oracle price, Created, Morpho warnings in overview; new **Liquidations** panel (LLTV, liquidation penalty = `min(1.15, 1/(0.3·LLTV+0.7)) − 1`, realized / unrealized bad debt).
- Pure helpers + tests: `lib/morpho/oracle-display.ts`, `oracle-display.test.ts`.

---

## 2026-11-01 — Gate history reads MultiSend batches; Basenames are forward-checked

- The Safe-history roster source only decoded transactions whose `to` was the gate. A whitelist call batched with **Batch into MultiSend** (or Safe's transaction builder) executes with `to` = MultiSend, so that account was missed while the scan still reported `complete`. `accountsFromSafeTx` now also unpacks canonical MultiSend batches (`lib/safe/multisend.ts`) and reads the plain calls to the gate inside. Tests in `send-assets-gate-roster.test.ts`.
- `resolveBasenames` showed any reverse record, and anyone can set theirs to a name they do not own. A name is now kept only when it resolves forward to the same address, through the name's own resolver from the Basenames registry (newer names use a different resolver than reverse records). Checked live: every whitelisted account's real Basename still shows. `lib/onchain/basename.ts` + test.

---

## 2026-10-31 — Whitelisted rows show a Basename or the full address

- On `/curator/gates`, an account labeled only "Whitelisted address" now shows its Basename. With no Basename, the row shows the full address.

---

## 2026-10-31 — Gate roster stops at a Safe history checkpoint

- `/curator/gates` reads Curator and Allocator history newest-first and stops at the transactions in `lib/morpho/send-assets-gate-history.ts` (2026-10-31). Accounts from that pass stay in the file. A missing hash reads that Safe in full.

---

## 2026-10-31 — Gate roster reads Safe history

- `/curator/gates` lists whitelist candidates from executed Curator and Allocator Safe calls to the gate (`NEXT_PUBLIC_SAFE_API_KEY`). Blockscout's free tier no longer includes Base, so that API is only a paid fallback.

---

## 2026-10-31 — Morpho MCP is the hosted server

- `docs/MCP.md` now points at Morpho's public MCP (`https://mcp.morpho.org/`), not the community `mcp-morpho-server` package. No account and no API key. Cursor config is `.cursor/mcp.json`; Claude Code config is `.mcp.json`. Prepare tools are not a write path for this app.

---

## 2026-10-31 — Gate logs failed: Blockscout blocks server requests

- `/curator/gates` always said "Could not load the gate's logs". `base.blockscout.com/api` now answers server requests with a Cloudflare bot challenge (HTTP 403 HTML), so the only log source never worked. Basescan via Etherscan V2 needs a paid plan for Base, and free Alchemy caps `eth_getLogs` at 10 blocks.
- `lib/morpho/send-assets-gate-roster.server.ts` now tries Blockscout PRO API (`BLOCKSCOUT_API_KEY`, free) → Etherscan V2 (`ETHERSCAN_API_KEY`) → keyless Blockscout → one full-range `eth_getLogs` on the server RPC. The response carries `rosterScan.reason` (per-source failure, no URLs or keys) and the panel shows it.
- Fixed pagination: a full 1,000-log page restarted from `lastBlock + 1`, skipping the rest of that block. It now restarts from `lastBlock`. Hitting the page limit reports `failed` instead of `complete`. Explorer fetches time out after 15s. Lookups (including failures) are cached 30s, so a missing key does not repeat the failing calls on every load. The whole source chain shares a 32s budget with 10s reserved for the RPC fallback (Codex review: three stalled explorers used to run past the 40s cache loader timeout, so the RPC never ran). `env-validation` warns when no gate log key is set.
- Client error readers in Safe settings/history/balances/info, the gate panel, and Curator markets hooks use `apiErrorMessage`.
- Outbound requests that had no deadline now time out: Morpho GraphQL client (30s, under the 40s cache loader timeout), Midnight REST (15s), Google Sheets CSV (15s), Upstash rate-limit store (5s; login already fails closed on error).
- Removed **Muscadine Ledger** (`/muscadine-ledger`), its only backend `GET /api/google-sheets`, `lib/constants/google-ledger.ts`, and the CSV parser that only that route used (`lib/utils/csv.ts` + test). Sidebar link and nav area entry gone; `/muscadine-ledger` and `/overview/muscadine-ledger` redirect to `/monthly-statement`.
- **DefiLlama is now the default revenue source**: Monthly Income Statement opens on the DefiLlama tab (Treasury Wallet second), and the dashboard Revenue KPIs / chart / `Revenue · DefiLlama` box default to DefiLlama (`RevenueSourceContext`). The treasury statement query only runs while Treasury Wallet is selected.
- Tests: `send-assets-gate-roster.test.ts` (challenge, keyed source, page boundary), new `allocation-dust.test.ts`.

---

## 2026-10-30 — Vault pages failed: Morpho removed `forumLink`

- Morpho dropped `VaultV2Metadata.forumLink`. The V2 detail query in `app/api/vaults/[id]/route.ts` still asked for it, so Morpho rejected the whole query, the route returned 502, and every vault page showed "Failed to fetch vault". Removed the field from the query and both types. Every other curator query was validated against the live schema and is fine. Added to CLAUDE.md §4.4.1.

---

## 2026-10-28 — Treasury income dated to the day it happened

- Morpho DAY points are 00:00 UTC balances, so the point on day D+1 closes day D. Share increases (and the day price / share snapshots) are now keyed by the day the point closes (`utcDayClosedBySnapshot`). Before, every increase landed one day after the deposit that caused it, the same-day match missed, and treasury deposits stayed in revenue: all-time revenue $795.70 → $237.17, October $362.53 → $13.68. `lib/morpho/compute-treasury-statement.ts`, `lib/utils/utc-calendar.ts`.

---

## 2026-10-28 — Chart days stay on UTC

- TVL history, vault history, and the DefiLlama inflow fallback group samples by the UTC day. A point just after UTC midnight no longer lands on the previous local day. `app/api/protocol-stats/route.ts`, `lib/morpho/vault-history.ts`, `lib/defillama/service.ts`.

---

## 2026-10-28 — Treasury revenue ignores capital movement

- Overview revenue, YTD, and the monthly statement no longer treat deposits or inbound share transfers as income. Fee mints (`Transfer` from `address(0)`) stay. Same-day match is still capped at booked share-increase income. `lib/morpho/compute-treasury-statement.ts`, `lib/morpho/treasury-transfers.ts`.
- Chart day labels and the TVL-by-vault series use the UTC calendar day. A date-only string was shifting to the previous local day.

---

## 2026-10-27 — Curator stays private

- Public Overview / Vaults / Markets was built and then reverted: depositor info lives on app.muscadine.xyz and muscadine.xyz, and risk grades stay internal. The work is kept on branch `public-read` if it is revisited.

---

## 2026-10-27 — Analytics site retired; git rules

- `analytics.muscadine.xyz` is deprecated. Its link is removed from the Muscadine domains list (`lib/constants/links.ts`). Vault details for depositors now live on the app's vault pages.
- CLAUDE.md / AGENTS.md: AI assistants may commit, push feature branches and open PRs; never push to or merge into `main`.

---

## 2026-10-10 — PR review fixes for the October Done items

- Dependency pins restored: ESLint 9, `@eslint/js` 9, Vitest 4 (no direct `vite`). Lockfile regenerated.
- Claim fees and Public Allocator previews now show wallet and Safe submit failures inside the dialog. `useVaultWrite` clears its own error before rethrowing, so both keep the reason locally.
- Claim fees uses `vaultV2Abi` (`accrueInterest`, `accrueInterestView`, `previewRedeem`) and `v2WriteConfigs.accrueInterest` instead of an inline ABI. Imported Safe rows with that call decode as **Claim fees**. Reopening the dialog after a claim no longer starts in the confirmed state.
- Public Allocator calldata and the wallet write config share one builder. The confirm handler is awaited so the button stays locked until the wallet opens.
- IRM `kink()` reverts are cached (the function does not exist); RPC failures are still retried.
- Removed dead vault-shell context (`morphoUiUrl`) and wrapper-only branches that never run after the wrapper redirect. AGENTS.md catalog text matches `/vaults` (underlyings only); the `next dev` agent-rules block is back so it does not reappear as a diff.

---

## 2026-10-09 — Claim fees, Midnight size, and pre-deploy review

- Claim fees sits on the fee wrapper tab and on each underlying vault overview. The quote is `accrueInterestView` plus `previewRedeem` of the pending performance and management shares. Confirm sends `accrueInterest()` from the connected wallet or queues it in a Safe. `components/morpho/ClaimFeesButton.tsx`.
- Midnight browse uses filled size (`total_units`) and can be ordered like Blue. Pair labels drop the loan token when another collateral exists, and drop Tenor symbols ending in `-collat`. Detail pages still show every collateral and the posted amount.
- `/vaults` omits fee-wrapper rows. Each wrapper remains the Fee wrapper tab on its underlying vault.
- Coinbase’s connector id is `coinbaseWallet`, which is the id AppKit checks before adding a default SDK that posts telemetry. A missing `kink()` is not cached. Oracle `price()` reverts still log. A Chainlink feed revert skips the other feeds; an RPC failure still reads them.

---

## 2026-10-09 — Review fixes for Public Allocator writes and Midnight totals

- A confirmed Public Allocator wallet write clears its success state, so the next preview can be sent.
- A missing Midnight positions page stays blank. It is not shown as zero credit and zero debt.
- Verified market params are cached for the caps table, so editing a cap does not rehash every row.

---

## 2026-10-09 — Midnight filled size is separate from the open book

- Market page shows filled size (`state.total_units`), plus lender credit and borrower debt summed from `GET /v0/midnight/markets/{id}/positions`. Browse columns are open offers (asks and bids), labeled open lend and open borrow.
- A position scan that fails or passes the page cap leaves credit and debt blank. `lib/morpho/midnight-markets.ts`.

---

## 2026-10-09 — Vault pages follow the Morpho curator frame

- Header is the vault name, chain, category, and a more menu (copy address, Morpho, explorer). Tabs are text links. The pending count sits on Timelocks and Sentinel.
- Overview order is metrics, fees, max rate, roles, gates, adapters, then holders, transactions, and history.
- Timelocks lists pending actions (accept and revoke) above the delay table. Fee-wrapper caps keep their own pending block and do not repeat it.
- Left as-is: Fee wrapper and Risk tabs, Safe queue, caps tables, and the deposit/withdraw transaction list.

---

## 2026-10-09 — Allocator can edit Public Allocator caps

- Caps → Public Allocator **Edit** writes `setAbsoluteCap`, `setCanPullFromMarket`, and `setCanPullFromIdle` on the Blue Public Allocator. Several changes go out as one `multicall`. An allocator wallet signs directly; otherwise the Allocator Safe queues the call. Settings apply immediately.
- Markets whose vault absolute cap is 0 stay in the table and are labeled **No vault cap**. A failed on-chain read is not written back as zero.
- `lib/morpho/v2-public-allocator-plan.ts`, `lib/onchain/public-allocator-calldata.ts`, `components/morpho/PublicAllocatorCaps.tsx`.

---

## 2026-09-26 — Gate allowlist from the contract, one address lookup

- The curator gate page no longer keeps a depositor address list. Membership is whoever the gate names in `SetIsWhitelisted` / `SetIsWhitelister` logs, then the live `isWhitelisted` / `isWhitelister` reads. Display names are Basenames, **Muscadine Treasury**, or **Whitelisted address**.
- Those logs come from one Blockscout `getLogs` call for the gate address (creation transaction through later calls), not a block-range walk. `SEND_ASSETS_GATE_DEPLOY_BLOCK` is gone. `lib/morpho/send-assets-gate-roster.server.ts`.
- The unused scan progress, `scanning` status, and the depositor-list aliases (`depositGateFullWhitelist`, `depositGateWhitelistForUnderlying`) are removed. The lookup is `complete` or `failed`.

---

## 2026-09-25 — Docs match installed dependency pins

- `package.json` floors raised to the versions already installed (no upgrades). Majors still held: ESLint 9.39.5, wagmi 2.19.5, TypeScript 6.0.3, ox 0.14.48, Vitest 4.1.11.
- `CLAUDE.md` §11 pins, sharp override (`>=0.35.4`, same as Next’s optional dep), and the removed Redux peer note. Holders/sidebar pitfalls no longer describe a V1 vault list. `README.md` and `.env.example` include Node 24 and the gate/session/rate-limit env vars the code reads.

---

## 2026-09-25 — Reallocation: withdraw accrued interest, exact relative caps

- Deallocations were capped at booked `allocation(id)`, which does not include interest accrued since the market was last touched, so "0" and fully liquid Min left that interest supplied while the preview said 0. The risk overlay now emits `liveAllocationAssets` (on-chain live read only), plan rows carry `displayTarget` when the booked target clamps to 0, and `deallocateAmountForRow` (`lib/onchain/v2-rebalance-plan.ts`) is the single rule for multicall, single-call, Safe queue, funding, cap simulation and preview. Stale live reads (booked moved by submit) fall back to booked. Sentinel Deallocate to Idle uses the live position too.
- Sentinel relative cap decreases parse the percent exactly (`parseUnits(pct, 16)`); float math was a few wei off for ~7% of 2-dp inputs.
- Tests: `v2-rebalance-plan.test.ts` (interest exit), `cap-decrease-input.test.ts` (exact WAD).

---

## 2026-09-25 — Risk cap scale, cap id verification, review leftovers

- Risk caps now match their labels on the current grade scale: weak oracle ≤ 76 (C+ max), very high utilization ≤ 79 (B− max), partial coverage ≤ 83 (B max). They were 54 / 60 / 68 (F / D / C−). Caps are declared as grades in `RISK_SCORE_CAPS` and derived from `GRADE_FLOORS`, and `getMarketRiskGrade` is now the single grade scale (the vault risk route and on-chain overlay had their own copies). This raises grades for markets hit by a cap, as requested.
- `resolveCapIdData` only encodes market params that hash to `cap.marketKey` and always uses the cap's adapter. Partial params used to encode a nonexistent market id, so a Sentinel decrease-to-0 could succeed on-chain as a no-op and the cap overlay could show that cap as 0. Public Allocator reads use the same check.
- Fee-wrapper liquidity options sort Idle last consistently (comparator was asymmetric).
- Address book snapshot is keyed on the raw localStorage string, so another tab's edits show up even when nothing was subscribed, and an upsert no longer overwrites them.
- Safe history fetch has a timeout (`EXTERNAL_API_TIMEOUT_MS`).
- Tests: `compute-blue-market-risk.test.ts`, `v2-id-data.test.ts`.

---

## 2026-09-25 — Code review fixes (Safe, gates, allocation, risk, BFF)

- Safe execute sent the inner tx `value` as `msg.value`, so the executor paid for ETH the Safe sent out. Now `value: 0` plus threshold and Safe-balance checks, and the row is marked executed only after a successful receipt (`lib/safe/protocol-kit-client.ts`, `useSafeTransactionActions.ts`).
- Sign / Share / auto-share recompute `safeTxHash` from the stored fields before signing. DelegateCall to anything but a Base MultiSend is flagged and blocked; MultiSend batches decode per call; undecodable vault `multicall` calls stay in the preview (`lib/safe/multisend.ts`).
- Batches must include the last queued nonce. Bundle import merges signatures. Post-execute refetch matches keys case-insensitively. Send keeps saved address-book labels. Receive shows Failed on a reverted funding tx.
- Open redirect: `safeReturnPath` rejects `/\host` and control characters.
- Gate roster comes from the gate's events plus config, scanned in 6s slices with progress (`send-assets-gate-roster.server.ts`).
- Allocation: display uses the adapter's live position (`expectedSupplyAssets` / `realAssets`) and idle uses `balanceOf(vault)`; % mode no longer turns untouched rows into deallocations; Idle is re-anchored on live cash at submit. Governance overlays on-chain `liquidityAdapter()` / `liquidityData()`.
- Fee wrapper: one liquidity adapter panel, pending shown on Caps / timelocks, Allocation has an error state.
- Risk: cap-only markets get real borrow/supply/collateral USD; missing borrow data no longer scores as "safest". Score-cap labels corrected to the grades they actually give (54 = F, 60 = D, 68 = C−); numbers unchanged pending a policy call.
- BFF: errors redact RPC URLs/secrets; hooks show `{ message }` instead of raw JSON; int query params are bounded; vault detail returns 502 on GraphQL failure; treasury statement flags (and does not cache) results missing self-deposits; protocol TVL trend no longer includes the synthetic T−30d point; Google Sheets CSV handles quoted newlines.
- Pending timelocks: status re-derived on the client; null `validAt` is never Executable. Accept/revoke previews no longer say "Allocate".
- Bots: Safe-executed actions come from Transaction Service history and are decoded through `execTransaction` / MultiSend.

---

## 2026-09-24 — Safe wallet execute, history, gates, markets, fee wrapper

- Send and Settings crashed with React #185 because the address book snapshot was a new array every read (`lib/safe/address-book.ts`).
- Execute now builds Safe calldata in protocol-kit and sends it with wagmi `sendTransaction`, so the connected wallet prompts (`lib/hooks/useSafeTransactionActions.ts`).
- History reads Transaction Service v2 directly (`lib/safe/transaction-service.ts`); the api-kit GET helper was returning an empty list.
- Gate page splits on-chain whitelisters and whitelisted accounts, each with a Basescan link.
- Market links carry a `from` path back to the vault section or the markets filter query. Liquidity USD uses available liquidity (`liquidityAssetsUsd`), matching the token amount.
- Muscadine pages: dropped Portfolio and Portfolio API, added Reown under RPC & wallet, moved Cloudflare next to Vercel.
- Fee wrapper tabs: Overview, Allocation (Morpho vault adapter or idle), Caps / timelocks. APY and fee percents appear once.
- DefiLlama still uses current `/summary/fees` and `/protocol`. Morpho stays on `api.morpho.org/graphql`. `npm audit` reported no advisories.
- In-range npm bumps: Next `16.3.6`, viem `2.56.9`, ox `0.14.48`, Reown `1.8.24`, TanStack Query `5.103.2`, lucide `1.48.0`, tailwind-merge `3.7.0`. Left majors (wagmi 3, ox 1, ESLint 10, TypeScript 7, Vitest 5).

---

## 2026-09-12 — Allocation / Safe / sentinel write-path review

- Unchanged rebalance rows snap to live `allocation(id)` so indexer/interest drift cannot inject phantom alloc/dealloc. Adapter/collateral cap occupancy is reread before cap checks.
- Safe App publish failure now throws (local draft still saved). Rebalance simulates as the Allocator Safe before queue; confirm rebuilds the preview if calldata changed.
- Gate writes pass a role-gated Safe App SDK. Sentinel deallocate amounts clamp to market liquidity. Extra vault/adapter revert selectors mapped in the wallet banner.

---

## 2026-09-12 — Overview DefiLlama TVL, Base default, markets sidebar

- DefiLlama overview source now drives TVL KPI, TVL chart, and TVL detail (token series), not only revenue/fees/inflows.
- Active vaults detail lists all 8 active vaults including fee wrappers (protocol TVL still excludes wrappers to avoid double-count).
- Markets sidebar: Browse / Blue / Midnight routes. Network picker defaults to Base on load.
- Liquidity adapter waits for the receipt before closing; gate Safe execute refetches the gate query; rebalance preview errors if RPC is missing.

---

## 2026-09-12 — Reallocate AbsoluteCapExceeded (0x4616e4af)

- Multicall revert `0x4616e4af` is Vault V2 `AbsoluteCapExceeded()`. ABI had no custom errors, so viem could not decode it (same gap for Unauthorized, RelativeCapExceeded, timelock, adapter errors on other writes).
- Allocate checks **market + adapter + collateral** IDs; accrued interest is written into `allocation(id)`. Planner only checked the market booked target.
- Rebalance now simulates those IDs (dealloc first), Max uses display occupancy, pending-accept ABI includes `setIsAllocator` / gates / fee recipients. Wallet banner maps the selectors.

---

## 2026-09-12 — Login password HMAC + Dependabot

- Session HMAC uses `CURATOR_ADMIN_PASSWORD` in production when `CURATOR_SESSION_SECRET` is unset (`lib/auth/session.ts`). Fixes “Auth not configured” with only the documented env vars.
- Dropped unused `@reduxjs/toolkit`, `react-redux`, `@base-org/account`. Vitest `4.1.11`, sharp `>=0.35.4`.

---

## 2026-09-12 — Dead code after onchain split

- Deleted unused create-market / vault-position leftovers: `blue-create-market.ts`, `create-market-deployments.ts`, `erc20-token-meta.ts`, `fetch-user-vault-positions.ts`, `useUserVaultPositions.ts`, `app/api/vaults/positions`, empty `scripts/tsconfig.json`, Bundler3 constants, `buildUserTxPreview`.
- Dropped unused `@morpho-org/morpho-ts`. Redirect `/vaults/transact`, `/markets/create`, `/markets/positions` to catalog pages.

---

## 2026-09-12 — Split muscadine-onchain; drop deposit/lend UI

- Onchain writes for Blue/Midnight lend-borrow, vault deposit/withdraw, Vineyard deploy, and gate calldata live in private CLI https://github.com/Muscadine-Labs/muscadine-onchain
- Removed `/vaults/transact`, `/markets/create`, `/markets/positions` and related components/scripts from curator. Markets browse + vault curator ops + Safe stay.

---

## 2026-09-12 — Pre-prod review fixes (Bugbot + Security)

- Gate txs imported from Transaction Service decode `setIsWhitelisted` / `setIsWhitelister` / `multicall` on the configured send-assets gate (`lib/safe/decode-vault-calldata-preview.ts`). Preview shows the account and allow/deny.
- MultiSend batch refuses **any** `serviceSynced` row (including the earliest nonce) and any `DelegateCall`.
- JSON import drops stored previews and re-classifies from calldata (`sanitizeImportedPending`).
- Login rate limits use Upstash REST when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` are set; Redis errors fail closed. Without them, limits stay per-instance (warned in production).
- Production HMAC requires `CURATOR_SESSION_SECRET` (no login-password fallback except during `next build`).

---

## 2026-09-12 — Safe subagent leftovers + dep bumps

- Queue **auto-shares** to the Transaction Service when `NEXT_PUBLIC_SAFE_API_KEY` and a proposer wallet are present (`lib/safe/auto-share.ts`); uses wagmi `connector.getProvider()`, not `window.ethereum`.
- Next nonce = max(on-chain, local pending, **service pending**) + 1.
- Safe App embed: if `sdk.txs.send` returns a different hash, replace the local `safeTxHash`/nonce instead of leaving a forked proposal.
- Service-imported Curator txs titled from `inferSafeTxSource` (sends are “Send …”, not “Vault action”).
- Rebalance **re-finalizes** `allocation(id)` + idle cash at Confirm, not only at preview open.
- Custom token add invalidates balances; failed ERC-20 reads stay omitted (not `0`).
- Wrapper APY falls back to `netApy` when `avgNetApy` is null. Sentinel overview always includes Idle.
- Bumped in-range: Next `16.3.5`, React `19.3.0`, protocol-kit `8.0.7`, lucide `1.45.0`. Left ESLint 9, wagmi 2, ox 0.14, vitest 3, TypeScript 6 (majors).

---

## 2026-09-12 — TODO.md Today: Vineyard, revenue, Safe, gates, Polygon, Wyoming

- **Vineyard**: `lib/config/usdc-vineyard.ts`, `scripts/create-usdc-vineyard-vault.ts`, `scripts/usdc-vineyard/README.md`, `npm run vault:vineyard`. Prints full pre-deploy plan + live Prime snapshot. `--broadcast` deploys with Prime roles/timelocks; does **not** set or abdicate Morpho adapter registry `0x5C2531…`.
- **DefiLlama**: `app/api/monthly-statement-defillama/route.ts` uses reported protocol revenue as Total Revenue even when 0; Cost of Revenue = yields − protocol take.
- **Polygon** dropped from `CURATOR_MARKET_NETWORKS` / wallet. **Wyoming** dropped from ledger (`lib/constants/google-ledger.ts`). **NameSilo → Cloudflare** on `/muscadine-frontends` (`lib/constants/links.ts`).
- **Send-assets gate UI**: vault overview (`VaultV2GatesRead`) + `/curator/gates` (`SendAssetsGatePanel`). `GET /api/gates/[address]`. Writes queue to Allocator/Curator Safe.
- **Allocation / Sentinel**: fail closed on overshoot; caps keyed by `keccak256(encodeMarketCapIdData)`; unknown caps stay listed; `% Alloc` vs display total; `useVaultV2Governance({ initialData })`; `finalizeRebalancePlan` fails if `allocation(id)` or idle cash read fails; Sentinel deallocate needs booked + market params; wallet reject is cancel.
- **Safe**: History tab (`GET /api/safe/[address]/history`), Settings (modules/guard + address book), MultiSend batch (`queueSafeBatch`), nonce = on-chain + queued local, sign/execute via wagmi + Base switch, send redirects to Transactions, import merges by `safeTxHash`.
- **Depositors**: `DepositorAddress` shows Basename / ENS beside the truncated address (`useWalletDisplayName`).
- Deploy Vineyard is **not** done in this session — config + scripts only.

---

## 2026-09-08 — Safe review pass: transfer decoding, trust rules, tests

- **Signing safety**: a transfer imported back from the Transaction Service had no stored preview, so `resolveSafePendingPreview` fell through to vault decoding. Vault shares are ERC-20s at a tracked vault address, so a share transfer rendered as *"Vault transaction / Undecoded calldata"* with a "View vault" link — an owner was asked to sign with no recipient and no amount on screen. `decode-vault-calldata-preview.ts` now decodes ERC-20 `transfer` and bare native value transfers, and `inferSafeTxSource` classifies them before vault inference.
- **Login bypass reintroduced and removed**: an intermediate revision trusted `cf-connecting-ip` whenever `CURATOR_TRUSTED_PROXY_HOPS` was set. Any caller can send that header, so it restored unlimited guessing (verified: 25/25 forged-header attempts allowed). Trust is now hop-counted `x-forwarded-for` only, plus `x-vercel-forwarded-for` on Vercel. Explicit hop config takes precedence over Vercel auto-detection.
- **Send dialog preselection**: the dialog stayed mounted, so `useState(initialToken)` kept its first value and clicking Send on any row opened with the *first* asset selected (verified: clicking WETH Prime opened ETH). Dialogs now mount only while open. Added zero-address and self-send guards.
- Auth limits are consumed atomically before the body is read (was peek-then-consume across an `await`); the client bucket is charged first so a locked-out client cannot drain the global budget.
- `initSafeProtocolKit` no longer caches signer-bound kits — they capture the wallet's chain id at init and would sign for the wrong chain after a network switch. Read-only kits (fixed Base RPC) are still cached.
- `qrcode` is imported on demand inside the Receive dialog instead of shipping a ~30KB chunk with every Safe page; QR failure now shows a fallback instead of an endless skeleton.
- Wallet errors go through `TxErrorBanner` / `summarizeWalletError` like the rest of the app, so a user rejection reads "Cancelled." instead of a viem dump.
- `?tokens=` capped at 50 entries; dropped a pointless balance refetch after queueing (a proposal changes nothing on-chain).
- Tests: `npm test` is **vitest** (CLAUDE.md §17 claimed Jest was unconfigured — corrected). Added 34 tests across `lib/utils/rate-limit.test.ts`, `lib/safe/build-transfer-calldata.test.ts`, `lib/safe/tokens.test.ts`, `lib/safe/decode-vault-calldata-preview.test.ts`. 77 pass.
- Verified out of band: all 14 declared token decimals match the chain; the app's viem client has `multicall3` configured (without it both new multicalls would throw).

## 2026-09-08 — Safe assets, send/receive, app.safe.global-style tabs

- `/safe/[role]` split into **Home / Assets / Transactions** under a shared layout with `SafeAccountHeader` (`base:0x…` address + copy, threshold, ETH balance, Send/Receive) and `SafeRoleSubnav`. Post-queue redirects now land on `.../transactions`.
- **Send from a Safe** (all five roles): `build-transfer-calldata.ts` (native value transfer or ERC-20 `transfer`, always `Call`) → `queue-transfer.ts` → the existing queue/sign/execute path. `queueVaultWriteInSafe` generalized to `queueSafeTransaction` and now threads `value`.
- **Receive**: QR of the chain-prefixed address plus a direct wallet → Safe transfer (`useSafeFunding`, no signatures needed). Added `qrcode` dep.
- **Assets**: `GET /api/safe/[address]/balances` reads native + USDC/WETH/cbBTC + every configured vault's shares in one multicall; unknown tokens added by address and persisted per role in localStorage. No Transaction Service balances call — free tier is 5 req/s.
- Optimizations: `readSafeOnChainInfo` is one multicall instead of four `eth_call`s; `initSafeProtocolKit` caches the **read-only** kit per Safe (failed inits evicted). Signer-bound kits are never cached — they capture the wallet's chain id at init, so a cached one would sign for the wrong chain after a network switch.
- Send dialog mounts only while open: it previously kept `initialToken` from first mount, so clicking Send on a row always preselected the first asset (verified: clicking WETH Prime opened with ETH selected). Added zero-address and self-send guards on an irreversible action.
- Display fixes: Safe amounts use 6 dp (`SAFE_AMOUNT_DP`) so ETH gas float and share dust stop rendering as `0.00`; vault-share rows use the vault name as the symbol so two USDC vaults are distinguishable; a `transfer` source no longer resolves to a "view vault" link.

## 2026-09-08 — Auth rate-limit bypass fixed

- `POST /api/auth/verify` keyed its 10/15min bucket off `x-forwarded-for`, so rotating that header gave a fresh bucket per guess — unlimited password attempts. Verified against the running app: 15 rotated-IP guesses all returned 401 before, all 429 after attempt 10 now.
- `resolveClientIp()` (`lib/utils/rate-limit.ts`) only trusts a forwarded IP when `CURATOR_TRUSTED_PROXY_HOPS` says how many proxies are in front (or on Vercel via `x-vercel-forwarded-for`); otherwise every unattributable client shares one bucket.
- Every attempt is charged atomically before the body is read (`consumeRateLimit` checks and increments in one synchronous step); a successful login clears both buckets. Added `AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS` (50) over a **1-minute** window as a spray backstop. The short global window is deliberate — a global counter is a lockout an attacker can hold open, and a 15-minute one locked out the real admin indefinitely.
- `cf-connecting-ip` is deliberately **not** trusted: any caller can send it, and an intermediate revision that trusted it whenever a hop count was set reopened the full bypass (verified: 25/25 forged-header guesses allowed). Cloudflare appends the client IP to `x-forwarded-for`, so hop counting covers that deployment.
- General BFF routes keep best-effort IP keying: a shared bucket there would let one client lock out everyone.

## 2026-09-05 — Allow Reown + esbuild install scripts

- `package.json` `allowScripts` now includes `@reown/appkit`, `esbuild`, and `fsevents` so npm 12 / Vercel stop warning on those postinstalls.

## 2026-09-05 — Sidebar + vault list load time

- Vaults sidebar renders from config (`getSidebarNavVaults`) — no Morpho wait, no 30s poll, wrappers omitted.
- `GET /api/vaults` no longer pulls treasury or 1k positions per vault (catalog/transact never used them).
- Vault detail skips treasury + unused tx list. Gate RPC moved off governance onto `GET /api/vaults/[id]/gates` (Fee wrapper tab only).

## 2026-09-05 — Fee wrapper tab on underlying vaults

- Strategy vaults with a configured wrapper get `/vault/[address]/fee-wrapper` (condensed TVL, users, history, fees, roles, gates, max rate, timelocks).
- Wrapper contract URLs redirect to that tab; vaults sidebar lists underlyings only. Catalog Wrapper rows still link through `getVaultPageHref`.
- Governance overlay now includes on-chain gate addresses (`lib/morpho/vault-v2-gate-state.ts`).

## 2026-09-05 — Gate verify CLI + app config-only allowlist

- `npm run gates:verify` — RPC read of `sendAssetsGate`, gate `isWhitelisted`, vault `canSendAssets` vs config.
- Docs: app never calls gate RPC; run verify after every allowlist change (`docs/deposit-gates.md`).

## 2026-09-05 — Send-assets gate config (no deploy)

- `lib/config/deposit-gates.ts`: underlying-only gate on four strategy vaults; gate whitelist = 4 adapters + 5 partner/Treasury depositors (9 total). Wrappers stay open.
- Gate ABI + `npm run gates:calldata` (requires `SEND_ASSETS_GATE_ADDRESS` after external deploy).
- Docs: `docs/deposit-gates.md`.

## 2026-09-04 — Wrapper adapters + treasury migration

- Users / holders / txs label **MorphoVaultV2Adapter** addresses as the parent fee wrapper (`adapterAddress` on wrapper config). The adapter — not the wrapper vault — holds the underlying.
- Unique-user KPI and the Users directory skip wrapper adapters (protocol internals, not depositors). Holders and txs still label them.
- Treasury income no longer treats redeem-underlying → deposit-wrapper as a loss: unmatched opening self-deposits are not subtracted (`treasury-self-deposit.ts`). Self-deposits match FIFO and only on business vaults.

## 2026-09-04 — Vault list kind groups + depositor labels

- `/vaults` and the vaults sidebar group **Underlying** then **Wrapper**, then Prime / Frontier / Test (`groupVaultsByKindAndCategory`).
- Overview Users, vault holders, and tx counterparties label fee wrappers and the Treasury Safe.
- Treasury `VAULT_ASSET_MAP` is built from `getVaultAddressesForBusinessViews()` plus V1 leftovers; transfers use `treasuryAssetKeyForVault`.

## 2026-09-04 — Income months + Morpho create links

- Treasury/DefiLlama statements keep every month after first income, including $0.00 (e.g. August 2026).
- Curator Morpho hub: create [market](https://curator.morpho.org/markets/create), [vault](https://curator.morpho.org/vaults/create), [fee wrapper](https://curator.morpho.org/fee-wrapper/create). Create-market page links Morpho as an alternative. Removed muscadine-bots `upstream` branch links.

## 2026-09-04 — Fee wrapper display suffix

- Vault names append ` (wrapper)` via `withFeeWrapperLabel` (transact, catalog, sidebar, vault page, protocol/user/tx APIs).

## 2026-09-04 — Unstick cancelled wallet txs

- Preview dialogs stay dismissible until a real tx hash is broadcast, except while
  a Safe queue is in flight. Wallet reject resets wagmi so Confirming does not stick.

## 2026-09-04 — Dependabot #114 / #115

- Overrides: `browserslist>=4.28.7` (CVE-2026-73088, babel via eslint-config-next) and `decode-uri-component>=0.5.0` (CVE-2026-45822, WalletConnect `query-string`).

## 2026-09-04 — Review: AppKit cleanup + underlying vault naming

- Wallet: RPC helpers live in `lib/wallet/rpc.ts` so Basename lookup does not load WagmiAdapter. Custom AppKit networks avoid the `viem/chains` barrel. AppKit overlay timeout is cleared on unmount.
- History APY hiding is derived (no setState-in-effect). User-facing fee-wrapper copy is **underlying vault** (`underlyingAddress` / `underlying`); Morpho GraphQL still uses `innerVault`.

## 2026-09-04 — Reown AppKit + two more fee wrappers

- Replaced RainbowKit with Reown AppKit (`@reown/appkit` + wagmi adapter), same pattern as the muscadine app: no SIWE, featured Rabby/MetaMask/Base/Phantom, theme sync, cookie wagmi storage.
- Connect button shows Basename/ENS; wallet RPCs fall back to public endpoints instead of Alchemy `/demo`. History hides a flat 0% APY until Morpho indexes a rate (new wrappers).
- Tracked cbBTC Prime wrapper `wmpcbBTC` (`0x0e0a857d2AF1A2d43c82d1FA54766239CAb70147` → mpCBBTC) and USDC Test wrapper (`0x9efdc9986052e058ef717c02d500Ca0456d8c1cb` → testing-usdc).

## 2026-09-02 — Fee wrapper review: names, users, inner fallback

- Transact + configured labels use Morpho/on-chain names (`USDC Prime`); keep **Open on Morpho**. Wrappers and test vaults stay in transact.
- Unique-user / active-vault KPIs include wrappers; protocol TVL still excludes them. Catalog deposits subtitle notes the exclusion.
- `innerVaultAddress` shares the child vault env default and fills GraphQL `innerVault` misses (`mergeInnerVaultInfo`).

## 2026-09-02 — Fee wrapper Vault V2 GraphQL on /vaults

- Tracked three Morpho fee wrappers (Prime USDC `wmpUSDC`, Frontier USDC `wmfUSDC`, Prime WETH `wmpWETH`) as `kind: 'feeWrapper'` in `lib/config/vaults.ts`.
- GraphQL: `... on MorphoVaultV2Adapter { innerVault { … } }` on list, governance, and risk. Allocate/deallocate `data` is empty (`EMPTY_ADAPTER_DATA`).
- Catalog/sidebar show wrappers; protocol TVL and muscadine market index skip them (deposits live in the inner vault). Treasury still includes wrapper fees.
- Allocation section **Morpho Vault V2**; Risk links to the inner vault. Docs: Morpho [Fee Wrapper](https://docs.morpho.org/developers/earn/concepts/fee-wrapper/).

## 2026-09-02 — Review fixes: load race, preview lock, full-repay

- Positions `loadMarket` catch/finally ignore stale requests; token-meta failure clears balances; Load/expand disabled while signing.
- `TxPreviewDialog` locks Confirm/Escape/overlay on click (before React `isLoading`) so a double click cannot send two txs.
- Full repay uses shares only when wallet covers debt. Vault full-exit uses bigint `isNearFullAmount` (not `Number`).
- Allocation sort uses a row map; header sort uses a hoisted `onSortColumn` + functional `setFilters`. Positions amount fields parse once per render (`evaluateAmountInput`).

## 2026-09-02 — Allocation column header sort cycle

- Vault `/allocation` headers (Rate / APY, Util., Liquidity, caps, Allocation, % Alloc., Name) cycle **high→low → low→high → default**.
- Default sort is `default` (allocated high→low, no header highlight). `cycleAllocationHeaderSort` in `lib/allocation/allocation-filters.ts`.
- Files: `AllocationListView.tsx`, `VaultV2Allocations.tsx`, `AllocationFilters.tsx`.

## 2026-09-02 — Transact + positions review modal

- `/vaults/transact` and `/markets/positions` open `TxPreviewDialog` before the wallet signs (same chrome as Allocation / Sentinel).
- User actions use `buildUserTxPreview` in `lib/morpho/tx-preview.ts`. Dialog stays open through signing and shows a confirmed tx link until Done.
- Files: `TxPreviewDialog.tsx`, `VaultTransactBox.tsx`, `MarketPositionBox.tsx`.

## 2026-09-02 — Review: pair search, MAX repay, deps

- Pair search matches symbol words/prefixes (`ETH` no longer hits `WETH`); market ids still substring-match.
- Full repay preflight no longer requires a 1% extra wallet balance (broke MAX when wallet = debt). Shares repay still used for close.
- Positions load: one RPC pass, ignore stale responses, skip the duplicate refresh after load.
- MAX parse/fill uses the same `formatUnits`/`parseUnits` decimals. Deps: Next 16.3.4, lucide-react 1.39, viem 2.56.3 (still ESLint 9 / wagmi 2 / TypeScript 6).

## 2026-09-02 — Markets pair search + positions MAX

- Browse Loan / Collateral / Search now filter Midnight as well as Blue (`lib/morpho/market-pair-filter.ts`, `CuratorMarketsBrowser.tsx`). Pair queries match tokens in any order (`cbBTC/USDC` hits a USDC loan + cbBTC collateral Midnight book).
- `/markets/positions`: Muscadine-app MAX on every amount (`AmountMaxInput.tsx`). Wallet ERC-20 for supply/add collateral; LLTV-buffered borrow; repay `min(wallet, debt)` and shares on full close; max-safe collateral withdraw; full supply withdraw by shares. Docs: Morpho borrow/earn assets-flow (not Vault V2 `maxDeposit`/`maxWithdraw`, which return 0).

## 2026-08-29 — Vercel install/build log noise

- `package.json` `allowScripts` for `bufferutil`, `keccak`, `unrs-resolver`, `utf-8-validate` (npm 12 install-script policy).
- Skip `CURATOR_SESSION_SECRET` warn during `next build` (`NEXT_PHASE=phase-production-build`). Session HMAC falls back to `CURATOR_ADMIN_PASSWORD` when the dedicated secret is unset.

## 2026-08-29 — AI review: bugs, deps, dead code

- Caps relative rings: `vault.analytics.totalAssetsUnderlying` (detail API also returns it at top level). Catalog APY matches detail (`netApy` → `avgNetApy` → `apy`).
- Login: IP rate limit on `POST /api/auth/verify`; timing-safe password compare; production requires `CURATOR_SESSION_SECRET`; session version stamp. Dependabot overrides: nanoid, postcss, js-yaml, hono, socket.io-parser.
- Dropped unused exports (`AllocationListShell`, midnight helpers). Deps updated within pins (no wagmi 3 / ESLint 10 / TypeScript 7).

## 2026-08-29 — Vaults catalog + Morpho Caps / tab order

- `/vaults` uses Morpho Curator-style tables (network, deposits, liquidity adapter, liquidity, APY) still grouped Prime / Frontier / Vineyard / Test.
- Vault tabs: Overview → Allocation → Caps → Risk → Timelocks → Sentinel. `/analytics` redirects to `/risk`.
- Caps: grouped market / collateral / adapter tables with utilization rings. Public Allocator toggle when the V2 Blue PA is an allocator ([docs](https://docs.morpho.org/learn/concepts/public-allocator/)).

## 2026-08-29 — Midnight market pages

- `/midnight/[id]` is a Midnight-only detail page (order book, maturity, outstanding units, per-collateral LLTV/cursor/oracle). Not Blue APY/utilization/IRM.
- External link: `https://markets.morpho.org/fixed/{chain}/{marketId}`. Browse rows go in-app (`curatorMidnightMarketHref`).
- BFF: `GET /api/markets/midnight/[id]` (market + state + book).

## 2026-08-29 — Name public allocator on Bots

- `0xAED2…e412` labeled **Public Allocator** (`lib/constants/bots.ts`).

## 2026-08-29 — Review fixes: auth, treasury, cache, GraphQL batching

- HttpOnly `curator_session` cookie + `proxy.ts` on `/api/*`. `apiFetch` sends cookies. BFFs `private, no-store`. Each BFF also checks the session (proxy is not an auth boundary).
- Treasury income: daily **share** change × day's USD; GraphQL self-deposits excluded.
- `/api/vaults` one aliased GraphQL query + 30s cache; protocol-users paginate positions.
- Shared `getBaseRpcUrl()` (no Alchemy `/demo`). UTC calendar for statements/charts.
- Bots roles/realloc batched; Rebater surfaces truncated/error.

## 2026-08-29 — Bots: Safe is the bot, not the EOA

- Dropped **Bot** label on `0xf35B…B333`. Allocator/Sentinel Safes are the bot actors (`lib/constants/bots.ts`); Alchemy watch is Safes only.

## 2026-08-29 — Curator tools at `/curator`

- Hub moved from `/morpho` to `/curator`; bots at `/curator/bots`. `/morpho` and `/morpho/bots` redirect (`next.config.ts`).

## 2026-08-29 — Drop Morpho vault-v2-reallocation-bot from hub

- Removed [vault-v2-reallocation-bot](https://github.com/morpho-org/vault-v2-reallocation-bot) from `/morpho` Automation bots (`lib/constants/links.ts`).

## 2026-08-29 — Bots tabs, treasury inflows, Midnight, load times

- Bots `/morpho/bots`: Allocator / Sentinel / Rebater tabs; Safes on by default, EOAs off; Rebater watches treasury outflows (`lib/bots/rebater-activity.ts`). Telegram + muscadine-bots links (`lib/constants/links.ts`).
- Bot activity BFF: `?panel=`, one APY series per vault, Alchemy only for known bot/Safes (`app/api/bots/activity/route.ts`).
- Protocol txs: single `vaultV2transactions` query (`app/api/protocol-transactions/route.ts`).
- Treasury income: GraphQL **daily share change** × that day's USD; self-deposits excluded (`compute-treasury-statement.ts`). No RPC/ABI; not `assetsUsd` mark-to-market. BFFs require HttpOnly session cookie (`proxy.ts`). Vault list is one aliased GraphQL query + 30s cache.
- Markets: All/Blue/Midnight toggle; Midnight REST books (`lib/morpho/midnight-markets.ts`, `GET /api/markets/midnight`); wallet positions card on `/markets`.

## 2026-07-31 — Bot market labels via GraphQL + repos on Morpho Tools

- Bots activity labels markets as `cbBTC/USDC (86%)` via Morpho GraphQL
  (`marketById` / assets lookup) from decoded allocate/deallocate/liquidity calldata.
- Automation bot GitHub links restored on `/morpho`; `/morpho/bots` is activity-only.

## 2026-07-31 — Bots: Allocator + Sentinel boxes, all role holders

- `/morpho/bots`: separate Allocator and Sentinel panels; watches every on-chain
  allocator/sentinel (Bot EOA labeled **Bot**, Safes labeled); decodes
  liquidity-adapter market switches from calldata.

## 2026-07-31 — Top Holders pagination + mobile polish

- Vault overview Holders → **Top Holders**: USD-sorted, 10/page arrows like
  transactions, mobile card rows, larger touch targets.
- Protocol Users drill-down + bots watch: mobile card layouts; fixed nested
  link-in-button a11y on bot activity rows; drop zero/burn addresses from
  protocol users.

## 2026-07-31 — Protocol stats drill-down + Curator Bots page

- Overview Protocol KPIs (TVL / Fees / Users / Active Vaults) are clickable;
  Users shows paginated holders with per-vault token+$ and combined latest txs
  (`/api/protocol-users`, `/api/protocol-transactions`,
  `components/overview/ProtocolStatsDetail.tsx`).
- Curator sidebar **Bots** at `/morpho/bots`: watch allocator/sentinel EOA
  (default `0xf35B…B333`) with allocate/deallocate legs, APY delta, risk note
  (`/api/bots/activity`); automation bot repo links moved here from `/morpho`.

## 2026-07-30 — Overview: collapsible holders / txs / history

- Moved holders + recent txs from Risk Analytics onto Overview Vault State.
- Order under Vault State: Holders → Recent Transactions → History (all
  collapsible, default closed). Holders/txs show 10 per page with bottom
  arrows; History filters visible immediately on expand.
- Risk Analytics is market risk grades only.

## 2026-07-30 — Morpho hub: three automation bots

- `/morpho` Automation bots: Muscadine vault bots, morpho-bots, vault-v2-reallocation-bot
  (`lib/constants/links.ts`).

## 2026-07-28 — Morpho hub: automation bots list

- `/morpho` Automation bots: morpho-bots monorepo first, Muscadine realloc fork second;
  removed standalone liquidation and Morpho realloc bot links.

## 2026-07-28 — Morpho hub: remove StartOS bot link

- `/morpho` Automation bots: removed Muscadine Vault V2 Reallocation Bot (StartOS) entry;
  Muscadine Docker fork link remains.

---

## 2026-07-28 — v1.5.2: token-primary vault + markets display

- Release **1.5.2**: vault overview + markets show token amounts primary, USD secondary.
- Vault tabs: liquidity/history on Overview; Risk Analytics tab; emergency actions on Sentinel.
- Vault catalog (`/vaults`): TVL rows use `TokenUsdValue` + GraphQL `totalAssets`.
- Risk API: reverted extra market `state` fields that exceeded Morpho query complexity.
- Shared `TokenUsdValue` component; Morpho `sizeUsd` / `totalLiquidityUsd` for display columns.

---

## 2026-07-28 — Markets/vault display polish

- Aligned `MarketRiskDetailCard` USD fields with Morpho columns (`sizeUsd`,
  `totalLiquidityUsd`); vault share % still uses `supplyAssetsUsd`.
- Market detail: split total liquidity (USD) vs available liquidity (token + USD).
- `TokenUsdValue`: USD-only primary when no underlying; no fake `$0.00`.
- Docs: §4.2 vault tabs, §4.4 overview metrics, §4.7 token-primary table.

---

## 2026-07-28 — Markets token amounts

- Markets browser + Blue market detail: token amount primary, USD muted secondary
  (`CuratorMarketsBrowser`, `app/market/blue/[id]/page.tsx`, `MarketRiskDetailCard`).
- GraphQL: `supplyAssets`, `borrowAssets`, `collateralAssets`, `liquidityAssets` on list + detail.

---

## 2026-07-28 — Vault overview token amounts

- Overview Metrics (Total Assets / Liquidity / Idle): token amount primary,
  USD muted secondary (`VaultOverviewPanel`).

---

## 2026-07-27 — Mobile shell polish

- AppShell: sticky topbar, `min-w-0` content column, safe-area bottom, clamped
  page descriptions on small screens.
- Account sheet: z-index above sidebar, body scroll lock while open.

---

## 2026-07-27 — Market positions: borrow + summary

- `/markets/positions`: borrow against collateral (`executeBorrowAssets`);
  position card under Blue market alert shows pair + Market/Morpho links,
  LLTV, collateral, debt, supply (`MarketPositionBox`).

---

## 2026-07-27 — Remove middleware + Morpho path aliases

- Deleted `middleware.ts` (legacy `/morpho/create-market` + `/morpho/transact`
  redirects). Use `/markets/create`, `/vaults/transact`, `/markets/positions`.
- Dropped unused `/vaults/:chainId/:address/*` next.config aliases.

---

## 2026-07-27 — Drop unused Morpho `/vaults/:chainId/:address` redirects

- Removed inbound Morpho Curator path aliases from `next.config.ts` (unused;
  catalog is `/vaults`, ops pages are `/vault/[address]/*`).

---

## 2026-07-27 — Vault tab order + tiny realloc + link hover

- Tabs: Overview → Analytics → Allocation → Caps → Timelocks → Sentinel.
- Allocation market links: blue underline on hover.
- Tiny realloc: stop treating sub-display-dp edits as no-ops (USDC was
  effectively blocked below 0.001); exact display match only for unchanged.

---

## 2026-07-27 — Delete legacy morpho routes + bugfixes

- Removed `app/morpho/create-market` and `app/morpho/transact` pages; middleware
  redirects bookmarks (query-aware for market tab).
- Fixed: MarketPositionBox URL load waits for RPC; repay uses max approve + 1%
  buffer; vault Morpho app link uses chain slug.

---

## 2026-07-27 — App IA: top nav + area sidebars

- Topbar: Overview · Vaults · Markets · Curator · Business (`lib/nav/areas.ts`).
- Sidebar is area-scoped (vault tree only under Vaults).
- Routes: `/vaults`, `/vaults/transact`, `/markets/create`, `/markets/positions`.
- Legacy `/morpho/create-market` + `/morpho/transact` redirect/compat.

---

## 2026-07-27 — Blue market position manager + hub polish

- `/morpho/transact`: Vault | Blue market tabs — repay+withdraw collateral, supply,
  withdraw supply (`MarketPositionBox`, `market-bootstrap` exit helpers).
- Create-market keeps one-time dead deposit + seed; links to position manager.
- Morpho Tools hub: same compact row style as External links; Muscadine realloc bot
  forks under Automation bots.

---

## 2026-07-27 — Create-market bootstrap + sidebar

- Dead deposit + optional rate seed stay on `/morpho/create-market` after create
  (`MarketBootstrapPanel`, `lib/morpho/market-bootstrap.ts`).
- Sidebar Curator Tools: Morpho Tools → Morpho Markets → Multisig; denser vault rows.
- TODO Today cleared.

---

## 2026-07-27 — Overview Roles/Adapters density

- Roles & Adapters match Metrics/Fees row cards (no nested boxes / card-table toggle).
- Dropped fee recipient addresses from Roles (already in Fees).
- Files: `VaultV2Roles.tsx`, `VaultV2Adapters.tsx`, `VaultOverviewPanel.tsx`.

---

## 2026-07-27 — Allocation edit Allocated-column jump + dead code

- **Rebalance:** Allocated column / % stay in display-space while planning uses
  booked (`bookedTargetToDisplayInput`); unchanged inputs treat format round-trip
  (USDC 3dp) as no-op. Prefill keeps full display precision.
- **Dust recipient:** still wired (`DustRecipientSelect` → `applyPlanningDust`;
  auto → Idle).
- **Dead code removed:** unused AllocationListView helpers; `maxTargetForRow`,
  `clampPlanToFundableIdle`; `buildUnwrapWalletWethBundle`; `ORACLE_PRICE_SCALE`.

---

## 2026-07-27 — Dep refresh + sharp GHSA-f88m-g3jw-g9cj

- Bumped in-range deps (next/react/viem/recharts/radix/tanstack/…).
- **Held:** wagmi 2 (RainbowKit peer), ESLint 9, TypeScript 6.
- Override `sharp>=0.35.3` (Dependabot #98 / libvips CVEs); Next still optional-deps `^0.34.5`.
- Fixed recharts 3.10 `labelFormatter` ReactNode typing in ChartFees/Inflows/Revenue.

---

## 2026-07-27 — Allocation edit fix + Morpho vault routes + Safe audit

- **Allocation:** Rebalance inputs show display amounts (Allocated column); planning
  maps `booked + (input − display)`. Cancel/Safe-queue clear `inputValues`.
  Files: `VaultV2Allocations.tsx`, CLAUDE §3 display/booked, AGENTS.
- **Routes:** `/vault/[address]/allocation|caps|timelocks|sentinel|analytics` via
  `VaultPageShell`; Morpho `/vaults/:chainId/:address/*` redirects in `next.config.ts`.
- **Safe:** Curator role Safe configured; public catalog listing paused by Safe →
  TODO Later (Custom App works). Manifest description refreshed.
- USDC test vault + Overview/Analytics + `/morpho/transact` from prior session.

---

## 2026-07-14 — Post-review fixes (create-market sticky success, Sentinel placeholder)

- Create-market: set market id only on success; clear success UI when MarketParams change.
- Sentinel illiquid Min placeholder shows `0` (not full booked amount).
- Docs: AGENTS create-market multi-chain; CLAUDE per-row deallocate; idle error “Min a row”.

---

- Hub links: [app vaults](https://app.morpho.org/vaults), [liquidation](https://liquidation.morpho.org/), [docs](https://docs.morpho.org/get-started/); removed Curator V1 + V1 realloc bot.
- Deleted unused ratings API stack (`/api/morpho-markets`, `service`/`compute`/`query`/`types`/`config`) and unused `@morpho-org/blue-sdk` / `blue-api-sdk`.
- CLAUDE §14: CCTP docs removed (code not in tree).

---

## 2026-07-14 — Morpho hub UI + Sentinel booked fix + dead code

- `/morpho`: cohesive hub (create-market primary + external UIs list + automation bots list).
- Sentinel deallocate/Min: `bookedAllocationAssets` (not display `allocationAssets`).
- Removed unused: Base-only create-market address constants, `listCreateMarketDeployments`, `wrapCuratorWriteWithTimelock`.

---

## 2026-07-14 — Create-market Morpho link + Sentinel Min deallocate

- `CreateMarketForm`: persist market id on create; success card shows id + Morpho app / Curator / explorer links; pre-create Market ID also links Morpho.
- Sentinel Deallocate **Max → Min**: amount = withdrawable liquidity (`minTargetFromLiquidity`), matching Allocations Min.
- Files: `CreateMarketForm.tsx`, `VaultV2Sentinel.tsx`.

---

## 2026-07-14 — Pre-prod review: create-market + network hardening

- Fixed create-market `BASE_CHAIN_ID` crash; validation gen race; Safe payload `transactions[0]` null-safe.
- Network: `ready` gate for markets fetch; no auto `switchChain` on connect (explicit switcher only).
- `useVaultWrite` optional `value`; oracle deploy passes payload value; lazy create-market deployments.
- Lint + `npm run build` clean.

---

## 2026-07-14 — Multi-chain create-market + network switcher without wallet

- Top-bar `NetworkSwitcher` (localStorage preference) works disconnected; syncs wallet when connected.
- `/markets` + create-market follow preference; createMarket uses per-chain Morpho/IRM/oracle factory from `@morpho-org/morpho-ts`.
- RainbowKit `chainStatus="none"` (app owns network UI).

---

## 2026-07-14 — Oracle portal Safe JSON → deploy + auto-fill

- Paste Gnosis Safe payload from oracles.morpho.dev; wallet deploys `createMorphoChainlinkOracleV2` on Base factory `0x2DC2…bd3d`; receipt event fills oracle address.
- Files: `oracle-safe-payload.ts`, `CreateMarketForm.tsx`, Base factory constant fix.

---

## 2026-07-14 — Create-market tokens + oracle paste; Sentinel Max; Safe execute disable

- Removed create-market presets. Loan/collateral addresses resolve ERC-20 symbol/name/decimals (`erc20-token-meta.ts`).
- Oracle UX: paste address after oracles.morpho.dev deploy; validate code + factory `isMorphoChainlinkOracleV2`.
- Sentinel “Zero out” → **Max** (fills full deallocate amount; not Allocations Min).
- Safe Execute disabled when wallet disconnected.
- TypeScript 7 still blocked (`typescript-eslint` peer `<6.1.0`).

---

## 2026-07-14 — Review: docs + TODO closed-loop fix

- Verified Today-batch code vs CHANGELOG (realloc Idle, Safe execute, networks, Min, markets tokens, display decimals, revenue §4.6).
- Fixed `TODO.md` Done (batch was only in CHANGELOG; Done had create-market only).
- Restored dep-refresh Done note; noted CLAUDE §5/§13 still thin on Min + permissionless execute (AGENTS has invariants).
- Lint + `tsc --noEmit` clean. Minor UX: Execute button clickable without wallet (throws connect error).

---

## 2026-07-14 — Dependency refresh (stay wagmi 2 / ESLint 9)

- Bumped safe minors (Next 16.2.10, viem, Morpho SDKs, lucide, etc.).
- Held: wagmi 2.x, ESLint 9.x, TypeScript 6.0.3 (TS 7 breaks typescript-eslint).

---

## 2026-07-14 — Finish Today TODO batch

### Realloc Idle after Max
- Root cause: Idle after Max used `totalAssets − Σ strategy` (accrual phantom).
- Fix: `planningTotalRaw = Σ booked + GraphQL idle`; Max Idle = `remainingDeployableIdleAfterMax`.
- Files: `VaultV2Allocations.tsx`, `v2-rebalance-plan.ts` (`minTargetFromLiquidity`, `remainingDeployableIdleAfterMax`).

### Safe execute
- Execute was already open; relaxed UX copy so non-owners know they can execute.
- Files: `SafeTransactionQueue.tsx`, `VaultWriteDestinationSelect.tsx`, `AGENTS.md`.

### Networks
- Wallet + markets: Base, Ethereum, HyperEVM, Robinhood (4663), Polygon only.
- `/markets` uses `useChainId` (no page switcher).
- Files: `lib/constants/core.ts`, `lib/wallet/config.ts`, `CuratorMarketsBrowser.tsx`, `morpho-app-links.ts`.

### Min / markets tokens / decimals
- Zero → Min (liquidity-aware).
- Markets: USD + raw loan token amounts.
- Holders/txs/history: display decimals 6/3 via `getTokenDisplayDecimals`.

### Revenue (documented, no code change)
- Monthly = Σ MoM `assetsUsd` on treasury V2 vault shares (4 business vaults).
- Negatives without withdrawals = mark-to-market (esp. WETH/cbBTC).
- Not loose wallet balances. See CLAUDE §4.6.

### Brain
- Closed loop scaffold complete; optional topic split left in Later.

---

## 2026-07-14 — Create market + brain scaffold (v1.4.0)

**Shipped:** `/morpho/create-market`, oracle portal links, brain hub + Morpho MCP.
**Follow-ups:** oracle deploy / dead-deposit / seed in UI; fill `.env.local` keys.
