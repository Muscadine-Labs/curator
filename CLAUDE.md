# CLAUDE.md — Curator App Architecture & Vault Mechanics

This document is the canonical reference for AI assistants (and humans) working in
this repository. It captures the structure of the app, how Morpho V1 and V2 vaults
work, the subtle on-chain rules that caused real reallocation bugs in the past, and
the conventions the code follows today. Keep it up to date whenever you change
vault mechanics, contract wiring, or the data flow.

---

## 0. Working Agreements (read first)

- **Review `TODO.md` at the start of every session.** It is the running task list
  for the repo. Work the "Today" section top-to-bottom unless the user
  directs otherwise; leave "Later" items alone unless asked.
- **Closed-loop brain:** [`docs/README.md`](docs/README.md) — session
  protocol, changelog, Morpho MCP. Append `docs/CHANGELOG.md` when you
  finish substantive work.
- **Before pushing:** run `npm run lint` and `npm run build` and make sure all pass.
- **Git, branches and PRs:** AI assistants may commit, create branches, push those branches, and open pull requests without asking first. **Never push to, commit directly on, force-push, or merge into `main`** — every change reaches `main` only through a PR that the user merges. Work on a feature branch (create one if you are on `main`).

### Environment variables

Copy `.env.example` → `.env.local`. See that file for the full list.

| Variable | Required? | Purpose |
|----------|-----------|---------|
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | **Yes in production** | WalletConnect / Reown |
| `ALCHEMY_API_KEY` | Recommended | Server Base RPC (public Base RPC if unset) |
| `NEXT_PUBLIC_ALCHEMY_API_KEY` | Recommended | Client Base RPC |
| `NEXT_PUBLIC_APP_URL` | No | App origin (wallet metadata) |
| `MORPHO_API_KEY` | No | Server-only Morpho REST key: `lib/morpho/rest-client.ts` then uses `private.api.morpho.org` (higher rate limits) |
| `NEXT_PUBLIC_SAFE_API_KEY` | **Yes for `/curator/gates`** | Safe API: Queue Service (proposals, signatures, proposers) and Transaction Service (executed history, gate whitelist history) |
| `CURATOR_ADMIN_PASSWORD` | Login | Admin auth and session HMAC (unless `CURATOR_SESSION_SECRET` is set) |
| `CURATOR_SESSION_SECRET` | No | Optional dedicated HMAC for `curator_session` |
| `CURATOR_SESSION_VERSION` | No | Bump to invalidate all sessions |
| `CURATOR_TRUSTED_PROXY_HOPS` | **Yes in production** | Proxy count in front of the app; required for per-IP login rate limiting |

Vault addresses, the send-assets gate and the role Safes are constants in
`lib/config/vaults.ts`, `lib/config/deposit-gates.ts` and `lib/safe/config.ts` —
there are no env overrides for them.

---

## 1. Project Overview

**Curator** is a Next.js (App Router) + TypeScript + Tailwind dashboard used by
Muscadine for managing and reporting on Morpho-style vaults on Base (chainId
`8453`). It covers:

- Vault overview, TVL, revenue and fee charts
- Per-vault pages for **Morpho V2** vaults (risk, governance, caps, allocation,
  sentinel) plus **Curator Morpho Markets** browser/detail
- Monthly statements (via DefiLlama and Morpho REST)
- Curator tools (EIP-7702 delegation, Safe, frontend, morpho)

### Tech stack

- **Framework**: Next.js App Router (`src/app/`)
- **Language**: TypeScript (strict)
- **Styling**: Tailwind CSS + shadcn-style components in `components/ui/*`
- **Data**: React Query (`@tanstack/react-query`) for client caches
- **Wallet UI**: `@reown/appkit` + `@reown/appkit-adapter-wagmi` + `wagmi`
  (`WagmiAdapter` in `lib/wallet/config.ts`, `createAppKit` in
  `lib/wallet/appkit.ts`, custom connect button in topbar). Featured wallets
  (in order): **Rabby, MetaMask, Base, Phantom** — plus WalletConnect and
  injected EIP-6963. No server-side private keys for vault writes.
- **Privacy**: no optional analytics or telemetry. AppKit `features.analytics:
  false` (Reown still receives its mandatory `INITIALIZE` / `CONNECT_SUCCESS`
  events and wallet-list impressions). Base Account connector sets
  `telemetry: false`. It and our Coinbase Wallet connector (id renamed to
  `coinbaseWallet` so AppKit lists it and adds no second one) are lazy
  (`lib/wallet/lazy-connectors.ts`: kept out of wagmi's mount-time reconnect, so
  each SDK and its COOP `HEAD` request run only once it is used; a disconnect, from
  the app or the wallet, is remembered, and cleared only after a successful connect).
  `preloadWalletSdks()` fetches both SDK chunks when Connect is opened
  (`ConnectWalletButton`, `TransactionButton`; same-origin, starts no SDK) so the
  first connect does not import between the click and the wallet popup. `@coinbase/wallet-sdk` is pinned at 4.4
  (no telemetry) and the `@reown/appkit-utils` override dedupes AppKit's nested SDK
  copies onto ours.
  npm scripts set `NEXT_TELEMETRY_DISABLED=1`. AppKit's font variables are
  `inherit` (the modal uses the page font; a `var(--font-…)` value is undefined on
  `:root` where AppKit declares it), which also stops it loading fonts from
  `fonts.reown.com` on every page. Do not add analytics.
- **Morpho data: REST only.** Morpho GraphQL is no longer called (it shuts down
  Jan 2027; `graphql-request` was removed). Every Morpho read is Morpho REST
  (`lib/morpho/rest-client.ts`: cached, retried, stale-on-rate-limit) through
  typed reads (`rest-data.ts`, `rest-markets.ts`) and one shared per-vault
  snapshot (`rest-vault.server.ts`), plus the chain and DefiLlama daily prices
  (`lib/defillama/historical-prices.ts`) for historical USD. What each route
  reads, trade-offs, and features dropped until Morpho adds them (with restore
  steps): **`docs/morpho-rest-migration.md`**. No paid RPC tier or indexer.
- **Onchain writes (allocator / sentinel / Safe UI)**: ABIs in
  `lib/onchain/abis.ts` + `vault-writes.ts`. Blue create-market, vault
  deposit/withdraw, gates, and Vineyard deploy live in
  [muscadine-onchain](https://github.com/Muscadine-Labs/muscadine-onchain).
- **Auth**: Custom curator auth (`lib/auth/*`) with signed session tokens

---

## 2. Repository Layout

```
src/proxy.ts           Auth proxy for /api/* (Next.js needs it next to src/app)

src/app/
  api/                 Next.js route handlers (BFF for Morpho + onchain data)
    vaults/            GET /api/vaults, /api/vaults/[id], history, governance, risk, …
    vaults/[id]/       On-chain vault endpoints (risk, governance, pending)
    markets/           Morpho Blue markets browser + detail BFF
    protocol-stats/    Aggregate TVL / revenue
    monthly-statement-* Statement generators
    auth/              Session verify
    safe/[address]/    GET /api/safe/[address]/info (owners, threshold, nonce, ETH)
  markets/             Morpho Markets browser (`/markets`)
    blue/              Blue list (`/markets/blue`) and detail (`/markets/blue/[id]`)
    midnight/          Midnight list (`/markets/midnight`) and detail (`/markets/midnight/[id]`)
  safe/                Multisig Safe workspace
  curator/             Curator tools hub (`/curator`)
  curator/bots/        Bot activity watch (`/curator/bots`)
  monthly-statement/   Treasury / DefiLlama statements
  muscadine-frontends/ Frontend links
  vault/[address]/     Vault detail page (Morpho V2)

src/components/
  morpho/              VaultV2Allocations, VaultV2Caps, VaultV2Sentinel,
                       TxPreviewDialog, AllocationListView, …
  safe/                SafeOverviewPanel, SafeTransactionQueue, workspace link
  layout/              AppShell, Sidebar, Topbar
  ui/                  Primitive components (button, card, input, table, ...)

src/lib/
  auth/                Curator auth context + server helpers
  config/vaults.ts     Tracked vault addresses (V1 + V2)
  data/                api-fetch, query-config (30s refetch)
  api/                 response-cache helpers for BFF routes
  format/number.ts     Central number/BigInt formatting helpers
  hooks/               React Query hooks for vault data
  morpho/              Morpho REST reads, tx-preview, cap-decrease-input, …
  safe/                Muscadine role Safe config, Protocol Kit client,
                       localStorage pending queue, vault calldata builders
  onchain/
    abis.ts            Vault V2 ABI only
    vault-writes.ts    V2 write config builders
    client.ts          viem client factory
    contracts.ts       Chain/address constants
    vault-writes.ts    Typed write config builders (reallocate, allocate,
                       deallocate, caps, multicall, ...)
  theme/               Theme context
  utils/               Logger, rate limit, env validation, error handler
  wallet/              Wagmi + Reown AppKit (`WagmiAdapter`, `createAppKit`), indexeddb polyfill

.env / .env.local      Env vars: WalletConnect, Alchemy RPC, app URL, Safe API key,
                       Morpho API URL, auth secrets
```

---

## 3. Vault Mental Model

A **Morpho vault** is an ERC-4626 wrapper that supplies user deposits into one or
more Morpho Blue markets. Each market is identified by a 32-byte `Id =
keccak256(marketParams)`. In Morpho GraphQL (2026+), the same 32-byte id is
exposed as `market.marketId` (legacy field name was `uniqueKey`). App code still
uses the JSON key `marketKey` in API responses; resolve GraphQL with
`marketKeyFromGraphQL()` in `lib/morpho/morpho-app-links.ts`.

Allocators (curator/allocator role) periodically rebalance idle + market
balances. V1 and V2 reach the same goal via _different_ contract semantics.
Getting those semantics wrong is the #1 source of reverts.

### 3.1 Morpho V1 (MetaMorpho) — **protocol reference only**

> **Curator does not use V1 vaults.** All configured vaults are Morpho V2
> (`lib/config/vaults.ts`). There is no V1 detail route, no MetaMorpho adapter
> UI, and no `vaultByAddress` queries. The rules below are kept only for
> understanding Morpho Blue / MetaMorpho protocol semantics elsewhere.

- Contract: `MetaMorpho` (Morpho Blue ERC-4626 vault)
- Write entrypoint: `reallocate(MarketAllocation[] allocations)`
  - `MarketAllocation { MarketParams marketParams; uint256 assets; }`
  - `assets` is the **target supply** the vault should hold in that market
    after the call (NOT a delta)
- Semantics (critical):
  1. Contract iterates the array **in order**. For each entry, if the target is
     lower than the current on-chain supply, it **withdraws** the difference; if
     higher, it **supplies** the difference. This means withdrawals must come
     _before_ deposits in the array.
  2. `sum(withdrawn) == sum(supplied)` must hold exactly, or the transaction
     reverts with **`InconsistentReallocation`**.
  3. Between building the tx client-side and executing it on-chain, interest
     accrues. The on-chain "current" value drifts upward. If we fix every target
     numerically, `sum(withdrawn)` ends up slightly larger than
     `sum(supplied)` and the call reverts.
  4. The vault idle balance is also included in the reconciliation. If the
     totals don't match, excess idle must be absorbed by a deposit.
- **Mitigation (the "max catcher")**:
  - Set the last deposit's `assets` to `type(uint256).max` (`maxUint256`). The
    contract interprets this as "supply whatever is still idle," which exactly
    absorbs the dust from accrual and guarantees the invariant.
  - When implementing V1 reallocate UIs elsewhere, withdrawals must precede
    deposits and the largest deposit should be the catcher.
- **Cap model**: each market has a `supplyCap` (absolute assets). We validate
  targets against `supplyCap` client-side before sending the tx.

### 3.2 Morpho V2 — **delta-based `allocate` / `deallocate`**

- Contract: Vault V2 (`lib/onchain/abis.ts: vaultV2Abi`)
- Write entrypoints (per adapter):
  - `allocate(address adapter, bytes data, uint256 assets)`
  - `deallocate(address adapter, bytes data, uint256 assets)`
  - `multicall(bytes[] calls)` for batching
- Semantics:
  1. `assets` is the **delta** to move (not a target). Calls are independent.
  2. Allocation identities are keyed by `id = keccak256(idData)`. The adapter
     decodes `idData` into a Morpho market or child vault.
  3. V2 enforces two caps per id:
     - `absoluteCap` — raw token cap (same units as the underlying asset)
     - `relativeCap` — fraction of `firstTotalAssets` scaled by `WAD = 1e18`
       (`1e18 == 100%`). `firstTotalAssets` is the vault assets snapshot at the
       start of the tx (approximated client-side with the current total assets).
  4. Violating a cap reverts. We validate both caps before sending.
- **Cap data source**: `useVaultV2Governance` (`/api/vaults/[id]/governance`),
  which returns `CapInfo[]` keyed by `id = keccak256(idData)`.
  Every cap (market, collateral, adapter) comes from Morpho REST `/allocations`
  in the vault snapshot (`rest-vault.server.ts`), with `collateral_address` and
  market params; a failed read fails the route (never a partial cap list). The
  on-chain overlay re-reads the values.
- **Cap `idData` vs adapter `data` (critical — do not conflate)**:
  All encoding helpers live in `lib/morpho/v2-id-data.ts`. The vault hashes
  `idData` to get the cap/allocation id; adapter calldata uses different bytes.

  | Purpose | Function | Encoding |
  | ------- | -------- | -------- |
  | Adapter cap id | `encodeAdapterCapIdData` | `abi.encode("this", adapterAddress)` |
  | Collateral cap id | `encodeCollateralCapIdData` | `abi.encode("collateralToken", collateralAddress)` |
  | Market cap id | `encodeMarketCapIdData` | `abi.encode("this/marketParams", adapterAddress, marketParams)` |
  | Blue market allocate/deallocate `data` | `encodeMarketParamsData` | `abi.encode(marketParams)` — five-tuple, no prefix |
  | MorphoVaultV2Adapter allocate/deallocate `data` | `EMPTY_ADAPTER_DATA` | empty bytes (`0x`) |

  Use `resolveCapIdData(cap, risk)` for `decreaseAbsoluteCap` /
  `decreaseRelativeCap`. Market caps need `cap.adapterAddress` from governance
  (REST snapshot) plus full market params from the risk API (oracle, irm, lltv, token
  addresses). Wrong encoding causes silent cap lookup misses or on-chain reverts.
  `resolveCapIdData` only encodes market params that hash back to
  `cap.marketKey` (`marketParamsMatchMarketKey`: Blue id =
  `keccak256(abi.encode(marketParams))`) and always uses the cap's own
  adapter; otherwise it returns `null`. Partial params back-filled with zero
  addresses give the id of a market that does not exist, and
  `decreaseAbsoluteCap(wrongId, 0)` **succeeds on-chain while changing nothing**
  — a silent no-op on the emergency path. Do not bypass the check.
  Reference: [Morpho market listing docs](https://docs.morpho.org/curate/tutorials-v2/market-listing/).
- **No max-catcher needed** — V2 is delta-based so interest drift doesn't cause
  a balancing revert; the allocator simply chooses deltas.
- **Display vs booked allocation** — risk overlay (`overlay-v2-onchain-caps.ts`)
  sets `allocationAssets` / UI `displayAssets` to the adapter's **live position**
  — Blue adapter `expectedSupplyAssets(marketId)`, Vault V2 adapter
  `realAssets()` — so accrued interest shows between rebalances. Only when that
  read fails does it fall back to `max(Morpho position supply, allocation(id))`.
  Do **not** go back to the max as the primary source: right after a
  deallocation Morpho's indexer still reports the old supply, the row keeps
  showing it, and `booked + (input − display)` then moves far more than the
  curator typed. Write planning uses on-chain `bookedAllocationAssets` /
  `currentAssets` only. Always
  emit `bookedAllocationAssets` as a string (including `"0"`). **Rebalance
  inputs** show display amounts (same as Allocated column); resolve via
  `booked + (input − display)` so unchanged rows are no-ops. Min/Max write
  display-space values. Post-wallet rebalance: await risk + governance refetch,
  exit edit mode, reset write hook.
- **Withdrawing accrued interest** — `allocation(id)` only moves when a market
  is allocated to or deallocated from, but `deallocate` withdraws from the
  adapter's live position. A booked-space plan therefore capped every
  withdrawal at the booked amount, so typing **0** (or **Min** on a fully liquid
  market) left the interest accrued since the last touch supplied while the
  preview said 0. The risk overlay now also emits `liveAllocationAssets` — the
  live read (`expectedSupplyAssets` / `realAssets`), set **only** when that read
  and the booked read both succeeded. When a token-mode input resolves to booked
  target 0, the plan row carries `displayTarget` (the typed live-space position)
  and `deallocateAmountForRow` withdraws `live − displayTarget`. Every
  deallocation amount — multicall, single call, funding, cap simulation, tx
  preview — goes through `deallocateAmountForRow`; do not recompute it inline.
  If booked `allocation(id)` changed by submit time the live read is stale, so
  `snapUnchangedTargetsToLiveCurrent` drops `displayTarget` and the row falls
  back to a booked withdrawal. Min uses the live position when it is known.
  % mode stays booked-only (0% leaves the interest). Sentinel **Deallocate to
  Idle** clamps and Min-fills against `positionRaw` (live, else booked).
- **Idle (vault cash)** — V2 holds unallocated assets in the vault contract.
  **Deployable idle** is the vault's own `asset().balanceOf(vault)`, read on-chain
  in `overlay-v2-onchain-caps.ts` (same read the submit-time refresh uses);
  Morpho REST `idle_assets` is only the fallback when that read fails. It is
  **never** `totalAssets − Σ allocation(id)`: that residual includes **interest
  accrual** in `totalAssets()` that is not withdrawable cash — treating it as
  idle caused phantom ~8 USDC buffers and `TransferReverted` on allocate.
  Planning totals use Σ row currents + idle; relative cap checks use on-chain
  `totalAssets` (`chainTotalRaw`). This is
  **not** a strategy adapter contract, but the UI treats idle as a first-class
  rebalance target alongside **Morpho Blue market** (`MorphoMarketV1Adapter`) rows
  and any **Morpho Vault V2** (`MorphoVaultV2Adapter`) rows:
  - **Adapters tab** (`VaultV2Adapters.tsx`): always show an **Idle Adapter**
    row (even at $0).
  - **Allocations tab** (`VaultV2Allocations.tsx`): idle is an editable target
    row included in totals and `%` columns; cap validation is skipped.
  - **Rebalance submit**: never call `allocate`/`deallocate` with idle `idData`.
    Raising the idle target emits **deallocate** calls on lowered adapter targets;
    lowering idle emits **allocate** calls elsewhere. **Do not** auto-push
    under-allocation remainder onto the largest strategy target — that inflated
    a single market by tens of thousands of units. V2 planning uses `inputSum`
    (sum of entered targets) for the banner; unallocated remainder is implicit
    **Idle** via deallocations. With `auto`, `applyPlanningDust` writes that
    remainder onto the **Idle** planning row only (Idle never reaches
    calldata). At submit, `refreshPlanRowsFromChain` re-anchors Idle with
    `shiftTargetToLiveCurrent` (live cash ± the planned delta) — keeping the
    absolute value would carry a stale GraphQL idle into the plan total and trip
    "exceeds on-chain vault total". The curator can **explicitly** route the
    remainder to a strategy target via `DustRecipientSelect` (default `auto` =
    Idle); the explicit recipient still goes through cap validation before submit.
  - **% input mode**: switching writes each row as a 2-dp percent rounded down.
    A row whose string still equals `rawToPercentInput(current, total)` resolves
    to its **booked** amount (`resolveTargetAssetsFromInput`); otherwise every
    untouched row became a small phantom deallocation.
  - **Delisted targets**: a strategy row with **zero allocation and no active
    cap** (absolute and relative both absent/zero, with governance caps loaded)
    is hidden from the Allocations list — the vault can no longer allocate to
    it (e.g. a deallocated + delisted Blue market that Morpho's own UI no
    longer shows). Zero-allocation rows with a live cap stay visible.
  - **Risk tab** (`VaultRiskV2.tsx`): idle counts toward **Adapters Count**
    (`strategy adapters + 1`) and appears as its own row (“No strategy risk”).

#### 3.2.1 Vault V2 adapters (Vault V2 → child Vault V2)

**Fee wrappers were deleted.** There is no fee-wrapper config (`kind`,
`underlyingAddress`, `adapterAddress`), no Fee wrapper tab or panel, no
` (wrapper)` label, no wrapper special case in TVL / user stats, and no
wrapper adapters in the gate config. Do not add them back.

A vault may still allocate through a `MorphoVaultV2Adapter` (snapshot
`__typename`; `type` is `MorphoVaultV2`) into a child Vault V2. Everything about
that child comes from Morpho, not config: `innerVault { address name symbol
avgNetApy liquidity }` maps to **underlying vault** (`underlying`) via
`mergeUnderlyingVaultInfo` (a configured child only fills in a missing name or
symbol). Allocate/deallocate `data` is **empty** (`0x` / `EMPTY_ADAPTER_DATA`);
cap `idData` is `abi.encode("this", adapterAddress)`. In REST the adapter is an
`/allocations` entry with `adapter_kind` `morpho_vault_v2…` and the child in
`target.vault_address` (`adapterTypeName` maps it to `MorphoVaultV2Adapter`); the snapshot reads the child's name, `withdrawable_assets` (liquidity: Min needs it to leave the illiquid part) and 6h net APY. Allocation sections: **Idle → Morpho
Vault V2 → Morpho Blue Market**. The liquidity adapter panel reads the vault's
own adapters (`usesVaultLiquidityTargets` in `lib/morpho/vault-v2-liquidity.ts`):
when every adapter is a Vault V2 adapter it offers those adapters or Idle,
otherwise verified Blue markets. There is no prop for this.

Keep **skipping** `MetaMorphoAdapter` (V1 MetaMorpho child).

#### 3.2.2 Midnight adapter (fixed-rate loans)

Plan, on-chain facts and `idData` layouts: **`docs/midnight-adapter.md`**. Do not regress:

- `allocate` reverts and money returns only as borrowers repay, so it is **never** a Rebalance target, a liquidity adapter option, or liquidity. The Allocation tab shows it in `MidnightAdapterPanel`; planning totals leave it out, the page total includes it.
- Two writes: submitting market caps (next item), and pulling repaid money back to Idle with the vault’s `deallocate` per loan (`MidnightPullBack` for allocators, a Sentinel deallocate row for sentinels). The amount is `repaidAssets` = min(`withdrawable(id)`, the adapter's credit), read on chain by `withRepaidAssets`; null means unknown (dash, no button), and maturity does not mean repaid. Build the call only through `midnightRepayment`, which checks that the market data hashes to the market id.
- **Submitting market caps** (`MidnightCapForm` on Caps, `midnight-caps.ts`, `GET /api/vaults/[id]/midnight-cap-options`): one `multicall` of `submit(increaseAbsoluteCap / increaseRelativeCap)` for the loan terms and their collateral tokens, Curator Safe or curator wallet. Take terms only through `groupMidnightLoanTerms`: it sorts collaterals by token address (REST returns some in another order, which changes the cap id) and drops a market whose terms do not hash to its id. A cap for wrong terms is accepted on chain and never matches a loan. The loan token itself is often a collateral and needs its own cap.
- Caps and `allocation(id)` count **face value**; show `realAssets()` as the value (`overlay-v2-onchain-caps.ts`).
- Duration caps: `allocation(id)` is **always 0** (the adapter enforces them). Use `withMidnightDurationExposure`; an empty allocation means unknown and shows a dash.
- Family / duration caps carry `capId` + `capIdData` + `midnight` (`decodeMidnightCapIdData`). `resolveCapIdData` returns the bytes only when they hash to `capId`. Caps nobody can decode are listed as Unrecognized.
- **Adapter timelocks** (`MidnightAdapterTimelocks` on Timelocks and Sentinel, `midnight-timelocks(.server).ts`): the adapter keeps its own queue (`submit` / `revoke` / `executableAt` on the adapter, roles from the vault). Morpho REST has none of it and Base logs are too many to scan, so submissions come from the Curator Safe's newest 100 executed transactions, and `executableAt` on chain keeps what is pending. A change submitted another way, or before `pendingSince`, is not seen; a failed read is `pendingError`, never "none". Accept and revoke go to the **adapter** (`VaultV2Pending` `adapterAddress`), never the vault.
- **APY:** the vault's instant APY counts loans at `midnightAdapterApy` on their live value; an unknown rate or unreadable list gives the Morpho 6h average, never 0. The Adapters table and Sentinel rate column use the same APY; only `MidnightAdapterPanel` shows the simple fixed rate.
- **Low cash:** the panel warns when withdrawable liquidity is under `LOW_CASH_FRACTION` (10%) of the vault.
- Not risk scored: excluded from `vaultRiskScore`, never shown as grade F.

### 3.3 Summary of V1 vs V2

| Aspect              | V1 (MetaMorpho)                                | V2                                                    |
| ------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| Write fn            | `reallocate(MarketAllocation[])`               | `allocate` / `deallocate` / `multicall`               |
| Amount semantics    | Absolute target per market                     | Delta per adapter/id                                  |
| Ordering            | Withdrawals first, then deposits               | Independent calls                                     |
| Balancing invariant | `sum(with) == sum(sup)` (incl. idle)           | None (per-call)                                       |
| Dust handling       | Last deposit = `type(uint256).max`             | N/A                                                   |
| Caps                | `supplyCap` per market                         | `absoluteCap` + `relativeCap` (WAD) per id            |
| Common revert       | `InconsistentReallocation` from accrued dust   | Cap exceeded / adapter-level checks                   |

---

## 4. Data Flow for Allocation Pages

### 4.1 Vault list (V2 only)

`GET /api/vaults` and `GET /api/vaults/[id]` query **Morpho V2** vaults from
`lib/config/vaults.ts` only. There is no V1 vault list batch and no
`src/app/vault/v1/…` detail route.

### 4.2 V2 (`src/app/vault/[address]/page.tsx`)

**Rendering** — the vault page is `'use client'` and loads all tab data via React
Query (`useVaultV2Complete` → BFF + on-chain hooks). Keep the `[address]` segment
**dynamic**; do not add `generateStaticParams` or SSG — TVL, allocations, caps,
and risk change continuously and hooks refetch on tab switch and post-tx.

**Tab order**: Overview → Allocation → Caps → Risk → Timelocks → Sentinel.
The vault header is the vault name, chain, and a more menu (copy address, Morpho, Morpho Curator, explorer). Tabs are text links under that header. Pending timelock count is on Timelocks and Sentinel.
Overview holds metrics, fees (incl. Public Allocator fee), risk parameters (max rate, force
deallocation penalty), roles, gates, and the adapters table, then collapsible activity →
history (default closed); Risk holds market risk
grades; Sentinel holds emergency actions at the bottom.

1. `useVaultV2Complete` fans out to:
   - `useVault(address)` for base data
   - `useVaultV2Risk` → `/api/vaults/[id]/risk` (adapters, markets, idle)
   - `useVaultV2Governance` → `/api/vaults/[id]/governance` (caps, roles,
     timelocks, `idleAssets`)
   - `useVaultV2Pending`
2. **Roles** — `VaultV2Roles.tsx` (read-only): owner, curator, allocators,
   sentinels.
3. **Adapters** — `VaultV2Adapters.tsx` is a Morpho Curator–style table: idle
   first, then strategy adapters from governance (MetaMorpho adapters hidden).
   Columns: adapter, underlying (N markets / child vault), allocation / %,
   absolute / relative cap, liquidity, rate, force-deallocation penalty.
   Liquidity = Σ min(market allocation, market `liquidityAssetsUsd`) (child
   vault: min(allocation, child liquidity)), shown as compact tokens like Morpho
   (`24.85k USDC`, USD in the tooltip); **Supply APY** = allocation-weighted
   gross supply APY (child vault: `avgNetApy`, else `netApy`) — it excludes
   fees, so it is labelled Supply APY, not the vault's net rate — `summarizeAdapter` in
   `lib/morpho/vault-adapter-summary.ts`. Pass `assetSymbol` / `assetDecimals`.
   The Idle row uses the risk overlay's on-chain idle (REST only as
   fallback); adapter token amounts come from the overlay's raw
   `allocationAssets` via `adapterAllocationRaw` (a non-finite governance
   number is unknown, never `BigInt`-ed mid-render).
   **Activity** (`VaultActivityFeed`, `GET /api/vaults/[id]/activity`,
   `lib/morpho/vault-activity(.server).ts`) merges pending submits and
   executed governance calls from the Owner / Curator / Allocator / Sentinel
   Safes' Transaction Service history (direct vault calls, vault `multicall`,
   canonical MultiSend batches). **Allocations are not listed**: Morpho removes
   `vaultV2AllocationTransactions` on 2026-12-02 and REST has no vault-wide
   transaction list. A net-per-interval rebuild from market supply shares was
   built, checked and then dropped (no tx hash or sender, many REST reads); real
   per-transaction history needs on-chain logs (paid RPC `eth_getLogs` or an
   indexer). The Allocation tab instead has an **Allocation history** chart
   (`AllocationHistoryChart`, `GET /api/vaults/[id]/allocation-history?lookback=`,
   `lib/morpho/vault-v2-caps-history.ts`, `useVaultAllocationHistory`): one REST
   `caps/history` read, market caps only, stacked per market (top 7 + "Other
   markets"), labels from governance caps. Values are the adapter's **live**
   position (interest included), so it is a balance chart: a step is a rebalance
   between two points, never a list of moves. `seven_days` is hourly, longer
   lookbacks daily. Collapsed by default; fetches when opened. **Pending rows** come from `fetchVaultPendingSubmits` (below).
   Morpho does **not** index
   governance history; without `NEXT_PUBLIC_SAFE_API_KEY` the feed says so and
   shows pending submissions only. A partial Safe read is not cached. Each
   Safe's newest 100 executed txs are cached **per Safe** (shared across
   vaults); when a page is full the response carries
   `governanceHistorySince` and the feed says older calls may be missing.
   `pendingHistory` = `unavailable` when that read fails (the feed says so;
   the result is not cached).
   Executed submits reconcile with pending submits **per call** (tx hash +
   submitted calldata, `matchPendingConfig`) — a batch can submit several
   configs with different timelocks next to calls that have none. A pending
   config with no `validAt` is never Executable (`pendingStatus` → unknown);
   badges tick every 30s. `vault-activity` refetches after Safe execute.
   `loadSafeHistory` (per-Safe cache) is also used by `/api/bots/activity`,
   which decodes Safe-sourced candidates from the history calldata instead of
   an RPC `getTransaction`.
   Filter: role (`activityRoles` — an address can hold several). Fetches only
   when the card is opened.
4. **Caps** — `VaultV2Caps.tsx`. Morpho-style tables grouped **markets →
   collateral → adapters** (Name, Allocation, Absolute cap, Relative cap with
   utilization rings). Embeds `VaultV2Pending` when `pending.length > 0`.
   Pass `assetSymbol` / `assetDecimals` /
   `totalAssetsUnderlying` from the vault page. Compact amounts
   (`83.36k USDC`); infinite uint128/uint256 caps show **Infinite**. When the
   Vault V2 Blue Public Allocator is an allocator, a **Vault | Public Allocator**
   toggle shows idle-pull, penalty, per-market target ceiling, and allow
   deallocation ([docs](https://docs.morpho.org/learn/concepts/public-allocator/)).
   **Edit** on that view is an allocator write: idle permission, each market's
   Public Allocator absolute cap (including a vault cap of 0), and allow
   deallocation. Calls go to the Public Allocator contract (`setAbsoluteCap`,
   `setCanPullFromMarket`, `setCanPullFromIdle`, or one `multicall`), from the
   allocator wallet or the Allocator Safe, and apply immediately. Vault caps
   still bind the move. Penalty stays read-only here.
5. **Timelocks** — `VaultV2Timelocks.tsx`: pending actions (accept / revoke via
   `VaultV2Pending`) above the read-only delay list.
   **Pending source** (`GET /api/vaults/[id]/pending`,
   `lib/morpho/vault-v2-pending.server.ts`): REST `/pending-governance-actions`
   decodes each submitted call (`action_type` + `parameters`), and
   `encodePendingAction` (`vault-v2-pending-decode.ts`, every V2 action type)
   rebuilds the exact calldata with `encodeFunctionData` — tested byte for byte
   against real Base `Submit` data (`fixtures-pending-governance.json`). A row
   REST returns as `unknown` (it could not decode the call; common for
   vault-setup batches) falls back to its submit tx receipt, whose `Submit`
   events **from this vault** give the calldata (one tx can submit to several
   vaults). `executableAt(data)` on chain keeps what is still pending (0 once
   accepted or revoked; the indexer can keep listing those) and is the `validAt`.
   `decodePendingCall` (`vault-v2-pending-decode.ts`) decodes the calldata into
   `VaultV2PendingDecoded` (cap kind from the idData tag). `functionName` is the
   ABI name (`increaseAbsoluteCap`; GraphQL said `IncreaseAbsoluteCap`). Any
   failed read throws — a short list must not look complete. A just-submitted
   change appears once Morpho REST indexes its tx.
6. **Allocation** — `VaultV2Allocations.tsx` receives `preloadedData`
   (governance) **and** `preloadedRisk`. Its **Liquidity adapter** panel marks
   the current option from governance `liquidityAdapter` / `liquidityData`,
   which the governance route overlays with on-chain `liquidityAdapter()` /
   `liquidityData()` (the indexer lags `setLiquidityAdapterAndData`, so a
   post-write refetch would otherwise still show the old adapter as current). A
   Blue market is offered as a liquidity target **only** when its params hash
   back to its own id (`marketParamsMatchMarketKey` in
   `buildLiquidityAdapterOptions`): zero-filled params give `liquidityData` for
   a market that does not exist, the vault accepts it, and every user deposit
   and withdrawal then reverts. Caps are resolved via
   `keccak256(idData)` using helpers in `lib/morpho/v2-id-data.ts` (see §3.2).
   **List layout** — sections **Idle → Morpho Vault V2 → Morpho Blue Market**.
   Row types:
   - **MorphoMarketV1Adapter** — one row per Morpho Blue market position. LLTV pill
     next to name. Utilization, borrow/supply APY, liquidity from `market.state`.
     APY/utilization values (computed from REST) are **decimals**; multiply by 100 before
     `formatPercentage`.
   - **MorphoVaultV2Adapter** — child Vault V2 from Morpho `innerVault` (empty allocate `data`).
     Name links to `/vault/{underlying}`. Rate column is underlying `avgNetApy`.
   - **Idle** — vault cash row; no on-chain cap; no direct writes.
7. **Risk** — `VaultAnalyticsPanel` on the **Risk** tab (`/vault/[address]/risk`;
   `/analytics` redirects here): market risk grades (`VaultRiskV2`) only.
8. **Sentinel** — `VaultV2Sentinel.tsx` (Morpho Curator–style; **only tab with
   sentinel writes**). **Emergency Actions** link at the bottom. Sections:
   - **Allocation Overview** — stacked bar + per-target token amounts and `%`.
   - **Vault Pending Actions** — embedded `VaultV2Pending` with **Revoke** per row
     (`allowRevoke`). Each item has a stable `rowId` (list index) so per-row tx
     state does not bleed when multiple pending actions share the same `data`
     bytes (e.g. batched cap increases). Only the active row shows loading/error.
     Status (Executable vs Pending) is re-derived on the client from `validAt`
     and a ticking clock; a missing `validAt` (0) is never Executable.
     Accept/revoke previews use the `accept` / `revoke` actions, not `allocate`.
   - **Decrease Caps** — adapter / collateral / market tables; radio pick
     absolute vs relative per row; new value input; **Clear** resets the row form
     only; **Decrease** submits a single-row `decreaseAbsoluteCap` /
     `decreaseRelativeCap`. Per-row `activeRowKey` — only one write in flight.
     Market/collateral labels and cap `idData` resolve from governance
     `marketParams` + Morpho market index (`lib/morpho/fetch-markets-by-id.ts`)
     even when allocation is zero. Uses `resolveCapIdData` + `parseHumanTokenInput`.
     New cap must be **≤ current** cap. `TransactionButton` uses
     `suppressConnectPrompt` (wallet connect is in the topbar only).
   - **Deallocate to Idle** — table (Idle row display-only) with amount + Min
     per Blue market row; **per-row Deallocate** via `encodeMarketParamsData`.
     **Min** fills withdrawable liquidity (`minTargetFromLiquidity` — same rule
     as Allocations Min: leaves illiquid remainder). Amounts are capped by the
     row's `positionRaw` — the live adapter position when read on-chain (so a
     full exit also pulls accrued interest), else booked `allocation(id)`.
     Token parse via `parseHumanTokenInput`.
9. **Emergency actions** — bottom of **Sentinel** tab (not Overview). Links to
   Morpho Curator emergency actions:
   `https://curator.morpho.org/vaults/{chainId}/{vaultAddress}/emergency-actions`
10. Submits use `v2WriteConfigs.allocate/deallocate` wrapped in
   `v2WriteConfigs.multicall` when multiple moves are planned.

Per-market risk scoring lives in `lib/morpho/compute-blue-market-risk.ts` and is
surfaced on the vault **Risk** tab and Curator market detail pages.

### 4.3 Caching

**TTL ceiling (30s):** BFF CDN cache, in-process server cache, React Query
`staleTime`/poll intervals, and `fetch-markets-by-id` lookup reuse are all
capped at **30 seconds** via `API_CACHE_MAX_AGE_SECONDS` / `API_CACHE_MAX_AGE_MS`
in `lib/api/response-cache.ts` (`clampCacheMaxAgeSeconds`, `clampCacheTtlMs`).

**BFF HTTP cache** — authenticated routes use `mergeApiCacheHeaders()` →
`private, no-store` (session cookie; do not CDN-cache). In-process
`withServerResponseCache` still dedupes Morpho for 30s.

**On-chain vault routes** — `GET /api/vaults/[id]/risk` and
`.../governance` use `mergeApiOnChainVaultHeaders()` → `private, no-store`
(no CDN cache; each request reads the 30s REST vault snapshot + RPC overlay).

**In-process dedupe** — `withServerResponseCache()` (`lib/api/server-response-cache.ts`)
for expensive handlers (e.g. `protocol-stats`, vault list, treasury statement);
TTL clamped to 30s; expired keys pruned; loader timeout 40s.

**Client React Query** (`lib/data/query-config.ts`):

| Tier | Hooks | Poll | staleTime | Refetch triggers |
| ---- | ----- | ---- | --------- | ---------------- |
| Dashboard | protocol stats | 30s | 30s | mount, poll |
| Indexed vault | history, vault list | none | 30s | mount, tab |
| On-chain vault | `useVaultV2Risk`, `useVaultV2Governance` | none | 0 | mount (always), vault tab switch (allocations/caps/sentinel/adapters), post-tx, **Rebalance** click |

Hooks use `apiFetch` (`cache: 'no-store'`) to bypass the browser HTTP cache.

Query keys:

- `['vault', address]`
- `['vault-history', address]`
- `['vault-holder-earnings', address, period, users]`
- `['vault-allocation-history', address, lookback]`
- `['vault-v2-risk', address]`
- `['vault-v2-governance', address, 'caps-state-v2']` — use
  `vaultV2GovernanceQueryKey(address)` from `lib/hooks/useVaultV2Governance.ts`
  for refetches/invalidations
- `['vault-v2-pending', address, 'row-id']`
- `['markets']`, `['protocol-stats']`

Hooks live in `lib/hooks/` and should be the only entry points for reading
vault data from components.

### 4.3.1 Vault list API and sidebar

`GET /api/vaults` (`src/app/api/vaults/route.ts`) reads each configured vault's REST
snapshot (`loadRestVaultSnapshot`, shared with the vault pages). Each row is enriched
from `lib/config/vaults.ts` with:

- `id` — same as vault `address` (for legacy UI keys)
- `version` — `v1` | `v2` from config `morphoVersion`
- `listCategory` — optional `prime` | `vineyard` | `frontier` | `test`

`?includeAll=true` includes test vaults (`excludeFromBusinessViews`); default list
is business vaults only.

Protocol TVL (`getVaultAddressesForProtocolStats`) sums every business vault:
REST `state/history` per vault, each day priced with DefiLlama's price for that
day. The active-vault KPI uses `getActiveVaultAddressesForStats`. The **Users** KPI
and its detail (top holders across active vaults) and the vault Overview **Holders**
section read REST `/v0/vaults-v2/{v}/positions` (every holder, read in full;
`lib/morpho/vault-holders.server.ts`, `protocol-users.server.ts`; zero / dead
addresses dropped, another vault's V2 adapter dropped via `findVaultAdapterHolders`).
USD is at today's price. The Holders table also shows what each holder **earned** over the past week / month / year / all time (default all time): `GET /api/vaults/[id]/holders/earnings?period=&users=` (`loadHolderEarnings`), Morpho's `net_earnings_assets` now minus the same figure at the UTC midnight nearest the period start (`as_of_date`), read for the visible page only; a failed read is a dash, a loss is negative. A failed vault read puts `warning` on the response (not
cached). There is still **no transaction table**: REST has no vault-wide activity
list (see `docs/morpho-rest-migration.md` §4).

**Top nav + Sidebar** — Topbar areas: Overview · Vaults · Markets · Curator ·
Business (`lib/nav/areas.ts`). Sidebar is **area-scoped**. Under **Vaults**: All
vaults (`/vaults`), then configured vaults grouped Prime → Frontier → Vineyard →
Test. The tree comes
from config (`getSidebarNavVaults`), so it renders before any fetch; once the
vault list (`useVaultList(SIDEBAR_VAULT_LIST_FILTERS)`, same query as the
catalog) loads, `withFetchedVaultNames` swaps each fallback name for the
Morpho / on-chain name. The `/vaults`
catalog (`VaultsCatalog`) uses `groupVaultsByCategory` on the same list. Legacy page/API paths still **redirect** via
`next.config.ts` (`/vaults/transact` → `/vaults`). Catalog is `/vaults`; vault
ops are `/vault/[address]/*`. User deposit/withdraw is muscadine-onchain.

The app is Base-only: `CURATOR_MARKET_NETWORKS` / `SIDEBAR_NETWORKS` and the
wagmi config hold Base alone. The "Wallet not on Base" hint reads the wallet's
real chain from `useConnection().chainId` — `useChainId()` only reports configured
chains, so with Base-only config it stays 8453 and the hint would never show. The same applies to writes: `useVaultWrite` and `useSafeFunding` compare `useConnection().chainId` to Base before `switchChainAsync`, or a wallet left on Ethereum skips the switch and viem rejects the write.

### 4.4 Vault overview, liquidity, and history (Morpho REST)

**Overview** — `VaultOverviewPanel` + `GET /api/vaults/[id]` (`src/app/api/vaults/[id]/route.ts`).

- **Metrics card** — token amount **primary**, USD **secondary** via
  `TokenUsdValue` (`components/morpho/TokenUsdValue.tsx`): Total Assets, Liquidity,
  Idle. Deployed % when available. History chart on Overview (not Risk).
- **TVL** — V1: `vault.state.totalAssetsUsd`; V2: `vaultV2.totalAssetsUsd`.
- **Liquidity (withdrawable)** — Morpho-computed amount users can actually redeem.
  - V1: `vault.liquidity { usd, underlying }` (vault root, not `state`).
  - V2: `vaultV2.liquidityUsd` / `liquidity` (raw underlying units).
  - **Not** `TVL − idle`, and **not** `VaultV2History.realAssetsUsd` (that series is
    deployed assets ≈ TVL − idle, which diverges from `liquidityUsd` when idle or
    adapter liquidity constraints differ).
- **Idle** — V2 only: `idleAssets` / `idleAssetsUsd` (cash in the vault contract).
- **Fees** — performance and management fee rates and recipients. **Claim fees**
  (`ClaimFeesButton`) quotes `accrueInterestView` + `previewRedeem` and sends
  `v2WriteConfigs.accrueInterest`, which mints the pending fees as vault shares
  to those recipients. Safe rows holding that call decode as **Claim fees**.
- Analytics object from `lib/morpho/vault-analytics.ts` (`buildVaultAnalytics`).

**History chart** — `VaultOverviewHistoryChart` + `GET /api/vaults/[id]/history`
(`lib/morpho/vault-history.ts`, `useVaultHistory`).

| Metric | V1 `VaultHistory` | V2 `VaultV2History` |
| ------ | ----------------- | ------------------- |
| TVL (tokens supplied) | `totalAssets` / `totalAssetsUsd` | same |
| APY | `netApy` (×100 for %) | `avgNetApy` (×100 for %) |
| Price per share (token) | `sharePriceNumber` (human decimal per share) | `sharePrice` |
| Price per share (USD) | `sharePriceUsd` | `totalAssetsUsd ÷ totalSupply` (18-decimal shares) |
| Liquidity | **not indexed** | **not indexed** |

- Response flag `liquidityHistoricalAvailable` is always `false`. Do **not** synthesize
  liquidity from TVL, idle, or `realAssetsUsd`.
- The history chart **does not offer a Liquidity metric** (removed — no indexed
  timeseries). Spot withdrawable liquidity stays on the **Overview** metrics card.
- History metrics (`MetricModeFilter`): **TVL** (label for tokens supplied),
  **Price per share**, **APY**.
  APY shows 7D / 30D / 90D trailing averages above the chart (`RateAverages`,
  `lib/morpho/rate-averages.ts` — shared with the Blue Rates breakdown and the
  Midnight APR chart). Averages use the whole series, not the selected range,
  and stay visible when that range is empty. A window the series does not reach
  back to shows its real span (`(20D data)`) — never present a partial history
  as a full 90D average. Points with a non-finite timestamp are skipped.
  Coverage starts at the oldest **usable sample** (finite rate, positive
  weight), not the oldest point: a complete Midnight history has 180 daily
  points, no-fill days included, so a 10-day-old market read as full 90D.
- **Price per share** uses `UsdTokenModeFilter`: **Tokens** = underlying per share;
  **USD** = dollar per share. Y-axis tick precision is **adaptive**
  (`axisFractionDigits` in `VaultOverviewHistoryChart.tsx`): fraction digits are
  derived from the zoomed domain span so near-flat series (e.g. cbBTC share
  price ≈ 1.0000x, or USD share price ≈ $104k with small drift) get distinct
  tick labels instead of repeating compact values.
- `useVaultHistory` normalizes responses via `normalizeVaultHistoryResponse()` so
  stale React Query cache missing new series keys does not crash the chart.
  Query key includes a version suffix when series shape changes.
- Filters: `MetricModeFilter`, `UsdTokenModeFilter` (USD / Tokens on supplied and
  share price), `TimeRangeFilter`.
- Pure helpers: `lib/morpho/vault-history.ts` (`mapMorphoTimeseries`,
  `computeSharePriceUsdSeries`, `VAULT_SHARE_DECIMALS = 18`).

### 4.4.1 Morpho REST notes (do not regress)

GraphQL is gone; the old schema-drift table no longer applies. REST facts that
bit during the migration (full list in `docs/morpho-rest-migration.md` §6; every GraphQL
field REST lacks, with the RPC check and the route to watch for, is the §5 gap register):

- REST silently ignores unknown query params: check names against
  https://docs.morpho.org/openapi.json.
- Amounts are integer strings. `share_price_ray` is decimals-adjusted (assets per
  share × 1e27); raw share → asset conversions use `total_assets / total_supply`.
- `management_fee_wad` and `setManagementFee` calldata are **per second**.
- With no liquidity adapter, `liquidity_data` is keccak256 of empty bytes, not a
  market id (looking it up 404'd the whole vault).
- Market `/state` has no collateral total; `state/history` has
  `total_collateral_assets` (risk headroom / coverage read the newest point).
- History ends with an off-grid "now" point; drop it when a series must be whole days.
- Instant APYs are computed (`marketRates`, Adaptive Curve IRM with the stored
  rate at target); vault net APY = Σ market supply APY × supply / total assets,
  net of fees. History APY = realized APY from share-price growth.
- Realized bad debt = Σ `bad_debt_assets` over `/v0/blue/markets/{m}/transactions?type=liquidate`
  (`lib/morpho/market-liquidations.server.ts`: one full scan per market, then only newer
  events; null past 60 pages, and a capped feed is not rescanned for 6h). Vault `listed` = membership in `/v0/vaults-v2` (listed
  vaults only; `snapshot.listed`). No `warnings`, oracle creation date.
- Public limit 750 req/min per IP (7-day block past 3,334 in 10 min). The markets
  browser list is cached 2 min for this reason; set `MORPHO_API_KEY` first.

### 4.5 Risk management scoring (V1 & V2)

Both vault versions score **Morpho Blue markets** with the same pure function:
`lib/morpho/compute-blue-market-risk.ts` → `computeBlueMarketRiskScores`. V1 and V2
differ in **how markets are fetched** and **how scores roll up** to vault/adapter
headlines. Do not duplicate scoring math in components or API routes.

#### Per-market score (Blue markets only)

**Formula** (each component ∈ [0, 100], equal 25% weight):

```
marketRiskScore = 0.25 × liquidationHeadroom
                + 0.25 × utilization
                + 0.25 × coverageRatio
                + 0.25 × oracle
```

Then `applyGlobalCaps` may lower the composite before grading:

| Condition | Cap |
| --------- | --- |
| `oracleScore ≤ 20` (missing/opaque oracle) | composite ≤ 76 (**C+** max) |
| `utilizationScore ≤ 20` (very high util) | composite ≤ 79 (**B−** max) |
| `coverageRatioScore < 100` (cannot fully cover shock liquidations) | composite ≤ 83 (**B** max) |

The caps are stated as grades (`RISK_SCORE_CAPS` in
`compute-blue-market-risk.ts`) and derived from the grade floors, so retuning
a floor moves its cap with it. The numbers used to be hardcoded as 54 / 60 / 68,
which on this scale graded F / D / C− instead of the labelled C+ / B− / B.
`getMarketRiskGrade` is the only copy of the scale — market, adapter and vault
grades all import it. Do not re-inline the thresholds elsewhere.

**Missing borrow data:** a market with `borrowAssetsUsd == null` but
`utilization > 0` scores 0 on headroom and coverage (`hasUnknownBorrow`), like
missing state — never "no borrow = safest". Cap-only markets on the V2 risk
route get supply/borrow/collateral USD from `fetch-markets-by-id.ts` so they are
scored on real data.

**Bad debt override:** if `market.realizedBadDebt.usd > 1`, force **grade F** and
**score 0** regardless of components. Bad debt comes from REST liquidations
(`loadRealizedBadDebtAmount`, USD at today's loan price): the risk route and the Blue
market detail wait up to 6s for it; a busy market's first scan (Base cbBTC/USDC: 38
pages) finishes in the background and the next refresh has it. Until then it is null
(unknown), never 0. **Unknown collateral** (a failed
`state/history` read) leaves headroom and coverage out (`collateralUnknown`): the
composite is then 50% utilization + 50% oracle, never an unknown scored as 0.

**Idle markets** (`isMarketIdle`): no `lltv`, missing collateral, or collateral
symbol `Unknown`. Return `scores: null`; never feed into weighted averages.

**Component details:**

1. **Liquidation headroom** — price shock on collateral: **−2.5%** for same/derivative
   pairs (USDC/USDC, wstETH/ETH, cbBTC/BTC, etc.), **−5%** otherwise.
   `headroom = collateralUsd × shockMultiplier × lltvRatio − borrowUsd`.
   Score tiers on `headroom / borrowUsd`: 0% → 0, 10% → 60, 20% → 80, 30%+ → 100.
   No borrow → 100.

2. **Utilization** — `scoreUtilizationRatio(util, target)` (`lib/morpho/irm-utils.ts`
   supplies target via on-chain IRM `kink()`, default **90%**). Morpho's Adaptive
   Curve IRM (`0x46415998…`) has no `kink()`; its target is the 90% constant.
   An RPC failure on the kink read is not cached; a revert (no `kink()`) is.
   - At or **below** target → **100** (low util is not penalized).
   - Above target → linear decay to **0** at 100% utilization.

3. **Coverage ratio** — `availableLiquidity = supplyUsd − borrowUsd`;
   `liquidatableBorrow = max(0, borrow − collateral × shock × lltv)`.
   Score from `coverage = availableLiquidity / liquidatableBorrow` (100 at ≥1.0).

4. **Oracle** — Chainlink freshness via `getOracleTimestampData` (`oracle-utils.ts`):
   100 if &lt;1h old; decay to 80 (24h), 60 (1 week), 20 (30d+). No/zero oracle
   address → 20. Valid oracle but no timestamp → 60.

**Letter grades** (`getMarketRiskGrade`, exported from `compute-blue-market-risk.ts`): A+ ≥93, A ≥90, A− ≥87,
B+ ≥84, B ≥80, B− ≥77, C+ ≥74, C ≥70, C− ≥65, D ≥60, F &lt;60.

**External links** — `lib/morpho/morpho-app-links.ts`:
- Blue market → `morphoMarketHref(marketKey)` → `app.morpho.org/base/market/…`
- Curator market detail → `curatorBlueMarketHref(marketKey, chainId)` →
  `/markets/blue/{marketKey}?chainId=…`

#### V2 vault risk (Curator)

| Layer | Where | Aggregation |
| ----- | ----- | ------------- |
| Market | `buildMarketRisk` in `risk/route.ts` | Same `computeBlueMarketRiskScores` |
| Adapter | `computeAdapterRisk` | USD-weighted avg of market scores in adapter |
| Vault headline | `risk/route.ts` response | USD-weighted avg of **strategy adapter** scores |

**MorphoMarketV1Adapter:** snapshot positions (`loadRiskPositions`) → one `buildMarketRisk` per position;
adapter score = `computeWeightedRisk` over non-idle markets with `allocationUsd > 0`.
API returns nested `markets[]` for per-market cards in `VaultRiskV2`.

**Vault score (API):** `vaultRiskScore = Σ(adapter.riskScore × adapter.allocationUsd) /
totalAdapterAssetsUsd` where `totalAdapterAssetsUsd` sums **strategy adapters only**.
**Idle is excluded** from vault score numerator and denominator (UI shows idle as
its own row with “No strategy risk”; it does not dilute or improve the headline).

**Idle row (UI only):** `VaultRiskV2` renders idle from `idleAssets` / `idleAssetsUsd`.
Adapter count KPI = `adapters.length + 1`. Total allocated display =
`totalAdapterAssetsUsd + idleAssetsUsd`.

**Server RPC batching:** `publicClient` (`lib/onchain/client.ts`) has `batch: { multicall: { batchSize: 4_096 } }` (plain JSON-RPC transport, no batch arrays), so reads made in the same tick share one Multicall3 `eth_call`; one failed batch call fails the reads in it together; a revert or empty return still fails only its own read. Probe reads (`readContractOutcome(..., { probe: true })`, e.g. IRM `kink()` and oracle shape checks) use an unbatched client, because their "miss" is cached and a call inside a shared multicall can fail for reasons that look like a miss. Tab switches refetch with `cancelRefetch: false` (`JOIN_IN_FLIGHT` in `VaultPageShell.tsx`), so a tab's mount fetch and the tab refetch are one request.

**Hooks / cache:** `useVaultV2Risk`, `useVaultV2Governance`; keys
`['vault-v2-risk', address]` and `vaultV2GovernanceQueryKey(address)`. Risk and
governance BFF routes use `mergeApiOnChainVaultHeaders()` (`no-store`). Other
BFF routes use `mergeApiCacheHeaders()` (CDN `s-maxage` ≤ 30s). Client hooks
use `apiFetch` (`cache: 'no-store'`); dashboard hooks poll every
`CURATOR_REFETCH_INTERVAL_MS` (30s); on-chain vault hooks refetch on mount,
tab switch, post-tx, and Rebalance (`lib/data/query-config.ts`).

#### Do not regress

- Reuse `computeBlueMarketRiskScores`; do not fork component weights in UI.
- Utilization: **100 at/below IRM target**, not “lower util = safer”.
- V2 vault score **excludes idle** from numerator and denominator.
- APY/utilization on the risk route are **fractions (0–1)**; multiply by 100
  before `formatPercentage` in allocation/risk UI.

### 4.6 Monthly income statement (treasury wallet)

**UI** — `src/app/monthly-statement/page.tsx` (tabs: **DefiLlama** (default) /
**By Treasury Wallet**). Treasury view modes: **Total** (default), By Token, By Vault.
Dashboard overview shows **Total Revenue** and **YTD Revenue** KPIs and the
Revenue chart (`ChartRevenue`) from the selected source (`src/app/page.tsx`). Toggle
DefiLlama vs treasury via `lib/RevenueSourceContext.tsx` (default: **DefiLlama**;
Treasury Wallet is the second option). Each source's query is `enabled` only
while it is selected (statement tab or dashboard source), so the treasury
treasury statement is not fetched on a default page load.

**Treasury API** — `GET /api/monthly-statement-morphoql` thin wrapper around
`computeTreasuryStatement()` in `lib/morpho/compute-treasury-statement.ts`
(shared types/helpers in `lib/morpho/treasury-statement.ts`).

| Field | Meaning |
| ----- | ------- |
| `assets` / `total` | Positive **daily share-balance change** for `TREASURY_ADDRESS`, converted to underlying tokens and valued at that day's implied USD. Fee mints stay. Capital inflows are subtracted only up to same-day booked income: deposits on behalf of the treasury, and inbound share transfers from a non-zero address. A transfer from `address(0)` is a fee mint, not capital. Opening deposits (including redeem-underlying → deposit-wrapper) are not income and are not subtracted. Price appreciation of a constant share amount is excluded. Outflows are not subtracted. |

**How monthly revenue is calculated**

1. Morpho REST: the treasury's V1 and V2 positions (`/users/{u}/positions`), each
   position's daily `/position/history?lookback=inception` (`shares` + `assets` at
   00:00 UTC; the off-grid "now" point dropped), USD = assets × that day's DefiLlama
   price (daily today; Morpho turns `inception` monthly for older history,
   which would break same-day inflow matching: see `docs/morpho-rest-migration.md`). No RPC, ABI, or Alchemy. Capital inflows come from each vault's REST
   `/position/activity` (deposit / withdraw rows carry no sender, so
   `isSelfDeposit` is unknown; deposits still count as capital).
2. For each vault position, sort the DAY series. Income on day *t* =
   `max(shares(t) − shares(t−1), 0)` converted via `assets/shares` that day.
3. USD = share-weight × `assetsUsd(t)`. Do **not** use
   `assetsUsd(t) − assetsUsd(t−1)` (that is mark-to-market).
4. Subtract capital inflows on the same UTC day, capped at that day's booked
   share-increase income. Capital is a deposit on behalf of the treasury (any
   sender) or an inbound share transfer from a non-zero address. Fee-share
   mints (`Transfer` from `address(0)`) are not subtracted. Opening balance on
   the first history point is not income — a deposit that created it (e.g.
   selling underlying shares and depositing the wrappers) is not subtracted.
   Redeems / Rebater outflows are not negative revenue.
5. Response always includes `statements`, `daily`, `vaults`, and `warning`. Cached
   30s via `withServerResponseCache` inside `computeTreasuryStatement()` —
   **except** when `warning` is set (treasury deposits and inbound transfers failed
   to load or were cut off at the page limit, so revenue may be overstated): that
   result is served uncached, the statement page shows the warning, and the
   dashboard marks revenue "may be overstated". Months run from
   the first month with income through the current month, including $0.00 gaps.

**Day alignment (do not regress)**

Morpho stamps each DAY point at 00:00 UTC with the balance at that moment, so
the point at 00:00 on day D+1 is the end of day D. A share increase between two
points is dated to the day the later point closes (`utcDayClosedBySnapshot`,
`timestamp: cur.x - 1`), and the per-day price / share snapshots use the same
key. Deposits and transfers are dated by their own UTC timestamp. Dating income
by the point's own stamp put every increase one day late, so treasury deposits
never matched and stayed in revenue (Oct 2026: $349 of $363).

A capital inflow is removed only when its UTC day matches the day that booked
the share increase. An unmatched inflow is not applied to another day, so it
does not create a negative day. Unmatched opening deposits are ignored. Outflows are tracked on
Rebater, not as negative revenue.

**Scope — what is / isn’t included**

| Included | Excluded |
| -------- | -------- |
| V1 MetaMorpho + V2 vault **token** positions for `TREASURY_ADDRESS` | Loose wallet balances (bare USDC/WETH/cbBTC/ETH) |
| V1 mvUSDC / mvWETH / mvcbBTC (fee accounting only) | Test vaults (`excludeFromBusinessViews`) |
| Any other Morpho vault the treasury holds (e.g. retired fee wrappers), by its asset | |
| Unknown Morpho vaults whose asset is USDC / WETH / cbBTC | Spam / unknown ERC-20s |

**Treasury wallet:** `TREASURY_ADDRESS` in `lib/morpho/treasury-statement.ts`
(`0x057f…266A`, Base Safe). **Start date:** `2025-11-01`.

**DefiLlama tab** — `GET /api/monthly-statement-defillama` (protocol-level fees/revenue;
unrelated to treasury wallet positions).

**Do not regress:** Do not reintroduce a vault-fees vs miscellaneous split in
the treasury dashboard without restoring the tx-classification pipeline in
`treasury-statement.ts`.

### 4.7 Curator Morpho Markets browser

**Routes** — `/markets` (list), `/markets/blue` and `/markets/blue/[id]?chainId=` (Blue), and
`/markets/midnight` and `/markets/midnight/[id]?chainId=` (Midnight). Old `/market/blue/[id]`,
`/midnight/[id]` and `/market/midnight/[id]` redirect into this tree. Old `/markets/create` and
`/markets/positions` redirect to `/markets`.
**Product toggle** on Browse: **All / Blue — variable rate / Midnight — fixed rate**
(default All, listed-only). Blue is variable rate
([app.morpho.org/variable](https://app.morpho.org/variable),
`MORPHO_VARIABLE_RATE_MARKETS_URL`); Midnight is fixed rate
([markets.morpho.org/fixed](https://markets.morpho.org/fixed),
`MORPHO_FIXED_RATE_MARKETS_URL`).
Midnight is Morpho’s fixed-term (tenor) **order book** — not Blue (no IRM,
utilization, or variable APY). GraphQL does **not** expose it.
`GET /api/markets/midnight` lists markets by filled size; `GET /api/markets/midnight/[id]`
loads market + state + full book + position totals
(`https://api.morpho.org/v0/midnight/…`). Daily APR and outstanding-loan charts
are built from `GET /v0/midnight/markets/{id}/transactions` (180 days). A day's
APR is the volume-weighted lend price over the time left until maturity. The APR
chart shows 7D / 30D / 90D averages over days with fills (a no-fill day is
skipped, not 0%), **weighted by units lent that day** (`lendUnits` on each
history point — the same volume behind that day's VWAP), so a dust fill at an
outlier price cannot move the average. As of 2026-11-06 the Midnight API has no price / APR /
history / oracle endpoint, so history stays transactions-derived and collateral
oracles stay on-chain. The list request uses `sort_by` / `sort_direction`
(`sort` / `order` are ignored) with `limit=1000` (API max). Base had 1,281
markets on 2026-11-06, so keep the cursor loop (cap 5 pages). Past the cap
`fetchMidnightMarkets` returns `warning` with the cut list; the route serves
it uncached and the browser shows it — never present a cut list as complete.
Outstanding at each UTC midnight is the live total units minus later changes.
**Unit changes (do not regress, `historyUnitChange`):** count `total_units_delta`
on the unit-buying leg of each fill — `lend` and `exit_borrow_secondary` — so a
fill counts once: a new loan is positive, a debt handover
(`borrow` + `exit_borrow_secondary`, delta 0) is 0, two exits matched together
are negative. Subtract `units` on `exit_borrow_primary` (repayment) and
`repaid_units` on liquidations. A `roll` to Blue always comes with an
`exit_borrow_primary` for the same units, so it is not counted. Subtracting
`units` on every `exit_borrow_secondary` inflated past outstanding by billions.
The markets app history route is behind a bot challenge, so the server does not
call it. History paging has a 20s budget (`HISTORY_BUDGET_MS`, inside the 40s
cache loader) and stops with a partial series instead of failing the market
page. The snapshot caches the raw transactions within the 30s TTL and each
refresh pages only events newer than the last one seen (a full 180-day re-scan
every 30s is too heavy); points are rebuilt from the events and the live
`total_units` on every request. Freshness is decided once, before the fetches.
A transactions 404 is a failure, not an empty history. A failed read serves the
last good series; with none, the charts say history is unavailable. A failed
read is held only 5s (`HISTORY_FAILURE_HOLD_MS`, not the 30s TTL) — enough to
stop a burst of requests each restarting the scan, short enough to retry a
recovered endpoint promptly. Daily prices are fetched with every retry, so
the read that recovers is valued at historical prices, not spot. USD uses each
day's `historicalPriceUsd` (5s cap; spot fills gaps). Points are UTC-day opening
balances (Morpho's DAY convention), so the headline uses live `totalUnits`.
Without a live `total_units` the outstanding series is null (unknown), never
zero; APR still charts. Incremental refresh only extends a **complete**
snapshot — an incomplete first scan is retried in full so older days fill in.
Chart dates format in UTC. History paging runs **in parallel** with token
metadata and collateral oracle decode (not before them), so the detail stays
inside the 40s loader: each collateral's oracle read is cut at 12s and spot
prices at 5s (the panel then shows no oracle data). An incremental refresh tops
the daily price map up from its newest day (today included, so today's price
keeps moving) instead of re-reading 180 days.
Snapshots are capped at 48 markets (least recently used evicted). The live USD headline is `totalUnits × loanPriceUsd` (live spot on the detail); without it, the price implied by the newest non-zero day — a zero opening balance is never reused for a positive live total.
**Client imports:** `midnight-markets.ts` is server code (REST, DefiLlama, RPC,
oracle decode). Client components import pure helpers from
`lib/morpho/midnight-format.ts` and only **types** from `midnight-markets` — a
value import bundled the oracle / RPC / history code into `/markets`.
External app: [Morpho Markets](https://markets.morpho.org/fixed/base/0x549cd072daf99328554f3a6d2d4d6f4a07f1c59369e891e6391946f9cf75f221)
`https://markets.morpho.org/fixed/{chain}/{marketId}`
(`morphoMidnightMarketHref`). In-app: `curatorMidnightMarketHref`.
Every Midnight link out to Morpho uses markets.morpho.org, never app.morpho.org (no `/fixed` route there).
[Morpho's docs](https://docs.morpho.org/get-started/resources/apps/market) say this app now lists variable rate (Blue) markets too.
Tenor = remaining time to `maturity`. `/markets` (All products) puts Blue and Midnight
in one table with one column set. A blank cell means that product has no value
there: Midnight leaves Liquidity, 6H net APY, and Muscadine blank; Blue
leaves Maturity blank. Blue-only and Midnight-only browse keep the columns that
product fills. Market size is filled loan-token units
(`total_units` from `GET /v0/midnight/markets`, sorted largest first). The pair
drops the loan token when another collateral exists, and drops Tenor receipt
symbols ending in `-collat`. Detail pages still list every accepted collateral
and how much is posted. Open lend and open borrow stay on the detail page;
they are book offers, not filled deposits or borrows.
**Browse filters** — Loan, Collateral, and Search apply to **both** Blue and
Midnight (`lib/morpho/market-pair-filter.ts`). Pair queries (`cbBTC/USDC`,
`WETH USDC`) match if every token is a symbol word or prefix (order-independent;
`ETH` does not match `WETH`). A Blue collateral/loan search still hits Midnight
books whose loan + collaterals contain those symbols. **Listed** applies to
both: Midnight rows carry `listed` from `GET /v0/midnight/markets` (Morpho app
trust layer). `matchesListedFilter` (`markets-browse-rows.ts`) treats a missing
flag (`null`) as unknown — kept under Listed, never under Not listed — so a
dropped API field cannot hide every Midnight market. The flag is normalized
once, in `fetchMidnightMarkets`. Under the default Listed filter the browser
says how many markets it hides, with **Show all** — the largest Base Midnight
books are unlisted, so hiding them silently looked like missing data.
Muscadine stays Blue-only.
Detail KPIs: filled size (`total_units`), lender credit and borrower debt
(summed from `/positions`), open lend/borrow offers, best lend/borrow rates, per-collateral
LLTV / liquidation cursor / oracle panel (price, freshness, Chainlink feeds on Base),
asks & bids.
Curator top-nav area holds Curator tools (`/curator`) + Bots + Multisig Safe. Business area:
`/monthly-statement`, `/muscadine-frontends`. (Muscadine Ledger and the
`/api/google-sheets` route were removed; `/muscadine-ledger` redirects to
`/monthly-statement`.)

**Wallet positions / lend-borrow** — not in this dashboard. Blue market detail
**Interact** links the Morpho app; Midnight uses **Trade on Morpho**. Writes:
muscadine-onchain (`blue`, `midnight`, `vault deposit|withdraw`).
Midnight lend stays on Morpho’s quote/router
([lend-at-a-fixed-rate](https://docs.morpho.org/developers/midnight/tutorials/lend-at-a-fixed-rate/)).

**BFF** — `GET /api/markets` and `GET /api/markets/[marketId]`
(`lib/morpho/curator-markets.ts`). The Blue detail is deduped in-process for 30s (`withServerResponseCache`, not cached when the oracle decode errored): every open tab polls it, and each uncached read is several REST reads (market, state, `/liquidity`, `/apy-averages`, `state/history` for collateral) plus oracle multicalls and the IRM read. No bad debt, oracle creation date or Morpho warnings (not in REST). Midnight: `GET /api/markets/midnight` and
`GET /api/markets/midnight/[id]` (`lib/morpho/midnight-markets.ts`). The only
network is Base (`CURATOR_MARKET_NETWORKS`, same as the wallet). The Blue list is
the **Morpho-listed markets plus every market a Muscadine vault caps** (REST
`/v0/blue/markets?listed=true` + one state read per market, `loadMarketDetails`, 10
at a time), sorted by supply USD; client re-sorts via column headers. It is cached
**2 minutes** (`BROWSER_CACHE_MS`, an exception to the 30s ceiling: ~110 REST calls
per refresh). Market size = supply USD (REST has no `sizeUsd`); the APY column is
the instant supply APY; total liquidity is on the detail page only (REST `/liquidity`).

**Market size / liquidity (token + USD):**

Display via `TokenUsdValue` / `formatMarketTokenAmount` — **token primary**, USD
muted secondary. Size sorts by `sizeUsd`; Liquidity sorts by `liquidityAssetsUsd`
(the USD value of the token amount shown).

| UI | Token (primary) | USD (secondary) |
| -- | --------------- | --------------- |
| Market size (browser + risk card) | `supplyAssets` (loan) | `sizeUsd` |
| Liquidity (browser + risk card “Available Liquidity”) | `liquidityAssets` (loan) | `liquidityAssetsUsd` |
| Market detail — total liquidity | — (USD only) | `totalLiquidityUsd` |
| Market detail — available liquidity | `liquidityAssets` (loan) | `liquidityAssetsUsd` |
| Supply / borrow / collateral (detail) | paired `*Assets` | paired `*AssetsUsd` |

Do **not** label a USD number as a token amount. Token lines use
`formatRawTokenAmount` + `getTokenDisplayDecimals` (or `formatMarketTokenAmount`).

Vault share % in `MarketRiskDetailCard` still uses `supplyAssetsUsd` internally
(not `sizeUsd`).

Never pair `liquidityAssets` with `totalLiquidityUsd`: the latter also counts
Public Allocator reallocatable liquidity, so it is a different measure.
`totalLiquidityUsd` appears only as its own USD-only “Total liquidity” row on
the market detail page.

**URL filters** — `CuratorMarketsBrowser` syncs `q`, `loan`, `collateral`,
`listed`, `muscadine`, `maturity` both ways: a real navigation (sidebar “Markets”, Back)
resets the filters, and typing writes the URL with `window.history.replaceState`
(no RSC round trip per keystroke). Market links carry `from=` so the detail
page's back link returns there; `safeReturnPath` rejects anything that is not a
same-origin path (`//`, `/\host`, control characters).

**List defaults** — filter **Listed** only (Blue and Midnight); sort **Market size** high → low.
**Pagination** — the table renders **100 rows per page** (`BROWSE_PAGE_SIZE`,
`paginateBrowseRows` in `markets-browse-rows.ts`) with the shared
`PaginationBar` under it (`showEdges` adds first / last). The page resets to 1
when filters, sort or product change (keyed state, not an effect), is clamped
if a refetch shrinks the list, and a page change scrolls back to the table top
(`scroll-mt-28` clears the sticky top bar). Filtering and sorting still run
over the full Blue + Midnight lists client-side, so both lists are fetched in
full; only rendering is paged. Server-side paging was measured (2026-11-07) and
not adopted: the two lists are ~106 KB + ~98 KB gzipped, and cold load time is
the server's upstream Morpho fetch (Blue ~19s, Midnight ~6s), which paging
cannot skip — the server still needs every market to filter and sort.
Midnight status defaults to **Active** (`maturity` omitted). **Matured** is
`maturity=matured`; **All** is `maturity=all`. Active means `maturity` is still
in the future (`isMidnightMarketActive`). The control is hidden on Blue-only
browse.
Muscadine rows (blue highlight) = business vault with allocatable market cap on
that `marketId` (30s in-process index in `curator-markets.ts`).

**Detail page** — overview keeps size, liquidity, borrow, collateral, LLTV, and
net APY once. Instant supply/borrow APY and utilization live on **Rates**.
Oracle price, contract, and feeds live only on `MarketOraclePanel` (kind is the
header badge, not a second type row). Liquidation penalty and bad debt sit
above **Recent liquidations**. `MarketRiskDetailCard` on this page is scores
only (`scoresOnly`); the vault Risk tab still shows the full snapshot. Base
only for the oracle panel and risk scores.

**Market activity** — `GET /api/markets/[marketId]/activity`
(`lib/morpho/market-activity.server.ts`, Morpho REST, ≤30s cache,
`useCuratorMarketActivity`) feeds `MarketActivitySections.tsx`:
**Rates** (90-day realized daily borrow / supply APY from the growth of assets per
share in REST `state/history`, utilization history, 7/30/90D averages, IRM
breakdown: target utilization from `targetUtilization` on the detail response,
borrow/repay to target = `target × supply − borrow`, IRM curve computed from the
current rate at target every 1% (`irmCurveFromRateAtTarget`); no rate-at-target
history in REST), **Suppliers** = the top 100 from public REST `/supply-positions`
merged with Muscadine vaults (`mergeSuppliers`: a Muscadine adapter row is named after
its vault, one row per adapter (`marketSupplyByAdapter`), a Muscadine vault outside the page is added). **Borrowers** = the top 1,000
from public `/borrow-positions`; health = LLTV / LTV with LTV =
`borrowed × 1e36 / (collateral × price)` at Morpho's indexed oracle price
(`/v0/oracles/{o}/state`, `positionLtv`). **Collateral at risk** is built from those
borrowers; without the oracle or collateral price it is unavailable, never $0. **Liquidations** = the newest 100 from `/transactions?type=liquidate`.
`/positions/health` (private host) is no longer read. A section whose read failed sets
its `MarketActivity.unavailable` flag and the response is not cached.
Tables paginate 10/page
with the shared `components/ui/pagination-bar.tsx`. Pure math:
`lib/morpho/market-activity-math.ts`.

**Oracle decoding (do not regress)** — Morpho GraphQL only types
MorphoChainlinkOracle(V2). Primary/backup `MetaOracleDeviationTimelock` proxies
come back `type: Unknown`, `data: null`. `decodeMorphoOracle`
(`lib/morpho/oracle-decode.server.ts`) reads the oracle on-chain in one multicall:
V2 feeds + `BASE_VAULT`/`QUOTE_VAULT`, else the meta oracle's `primaryOracle` /
`backupOracle` (each decoded as V2), `currentOracle`, `getDeviation` vs
`deviationThreshold`, challenge / healing state. REST has no feed hints, so
there is no fallback for the decode when the RPC read fails. The oracle's own
`price()` does have one: when that read fails, REST `/v0/oracles/{o}/state`
(`tryGetRestOraclePrice`) supplies Morpho's indexed price, and the snapshot says
so (`priceSource: 'morpho'`, `priceUpdatedAt`; the panel warns). `getOraclePriceSnapshot` returns `kind`, `sources[]`
(role `single`|`primary`|`backup`, `active`) and `meta`; `feeds` = the active
source's feeds. `activeChainlinkSource` matches `currentOracle()` exactly and
returns null when that source failed to decode — never substitute the other
source, and an unreadable `currentOracle()` is null too (the panel warns), not
primary; `onBackup` comes from the meta state alone. An RPC failure (no feed
hints) is kind `error`, not `unknown`. `getOracleTimestampData` uses the
same decoder (so a meta oracle is not scored as opaque); the market detail
routes derive freshness from the snapshot's feeds (`oracleTimestampFromFeeds`)
instead of re-reading them. The Chainlink directory failure is cached for the
30s window too. Feed heartbeat / deviation / name come from
Chainlink's feed directory (`chainlink-feed-registry.server.ts`, ≤30s cache); a feed
not in it is **Unverified** — but only when the directory loaded
(`registryAvailable`); during an outage feeds read **Unknown**, not flagged. Feed answers are in the feed's own unit (ETH, BTC,
USD) — never format them all as USD. A feed is **Late** past heartbeat + 10%.
Panel helpers live in `lib/morpho/oracle-display.ts`. Midnight collateral
oracles use the same panel.
`resolveMarketOracleAddress` prefers explicit `oracleAddress` then `oracle.address`
(`lib/morpho/market-oracle-address.ts`). Page title + `Morpho Blue · {network}`
link to Morpho app. Invalid `?chainId=` falls back to Base (`parseCuratorMarketChainId`).

**Allocation tab links** — Blue market row names link to
`curatorBlueMarketHref(marketKey, chainId)` (in-app `/markets/blue/…`), not the
Morpho app directly.

**Vault Risk tab links** — `MarketRiskDetailCard` market names link to
`curatorBlueMarketHref(marketKey, chainId)` (`lib/morpho/morpho-app-links.ts`).
Pass `chainId` from the vault page into `VaultRiskV2`.

**Hooks** — `useCuratorMarkets`, `useCuratorMarketDetail` (`lib/hooks/useCuratorMarkets.ts`);
dashboard poll tier (30s). The Blue detail polls every 30s too — the oracle
panel's clock ticks, and a frozen snapshot would turn healthy feeds Late.

**Mobile** — filter row uses `flex-wrap`; table is `overflow-x-auto` with
`whitespace-nowrap` sort headers; market detail overview uses responsive
`sm:grid-cols-2 lg:grid-cols-4`. AppShell header/actions already stack on small
viewports.

---

## 5. Reallocation UX Conventions (current code)

These rules are baked into `VaultV2Allocations.tsx`, `VaultV2Sentinel.tsx`,
`AllocationListView.tsx`, and `AllocationFilters.tsx` — preserve them:

### 5.1 List layout (`AllocationListView.tsx`)

- Morpho-style card: header **Allocation | Allocation** (name left, amount right).
- **Sections** (fixed order on V2): Idle → Morpho Vault V2 → Morpho Blue Market.
  Section headers replace per-row type labels.
- **No token icons.** LLTV on Blue rows is a gray pill (`86%`) via
  `formatLltvPill`, not “LLTV 86%”.
- Optional metric columns render as compact extra cells when enabled in filters.
- Column headers are clickable: **high → low**, again **low → high**, again **default**
  (allocated high → low, no header highlight). Same cycle for Name (Z→A / A→Z / default),
  Rate (supply APY), Util., Liquidity, caps, Allocation, and % Alloc. Persists with
  `filters.sort`.
- Edit mode adds a **New** column for target inputs.

### 5.2 Filters (`AllocationFilters.tsx`)

- Single popover for search, idle toggles, sort, **amount unit** (USD / Tokens),
  display mode (amount / percent), and optional columns.
- **Do not** add a separate `UsdTokenModeFilter` on allocation pages — amount
  unit lives only in Filters.
- **Default optional columns ON:** utilization, liquidity, supply APY, allocated.
- **Default optional columns OFF:** borrow APY, effective cap, percent cap.
- Column keys: `effectiveCap` (absolute token cap) and `percentCap` (relative
  WAD on V2).
- Filter preferences persist per vault via `usePersistedAllocationFilters` and
  `lib/allocation/allocation-filters-storage.ts`. Default sort is `default`
  (allocated high → low). Header clicks cycle a column’s desc → asc → `default`
  (`cycleAllocationHeaderSort` in `lib/allocation/allocation-filters.ts`).

### 5.3 Planning & submit

1. **Edit inputs are human-readable strings** parsed with `parseUnits` /
   percentage of `planningTotalRaw` (`percentInputToRaw` in
   `lib/onchain/v2-rebalance-plan.ts`).
2. **Cap validation** runs client-side before enabling submit.
   - V2: `target <= absoluteCap` and relative cap vs `firstTotalAssets`
3. **Remaining banner** (`RemainingBanner`):
   - **Planned** = `inputSum` (sum of resolved target inputs), **not** forced to
     `planningTotalRaw` after dust adjustment.
   - V2 under-allocation: “X will move to Idle after rebalance” (`implicitIdle`).
   - Uses `formatRawTokenAmount` for token amounts.
4. **V2 submit** batches via `multicall`; deallocates before allocates.
   `DustRecipientSelect` (auto = **Idle**) lets the curator explicitly route the
   unallocated remainder to a strategy target; with `auto` the remainder is
   implicit Idle. Never **auto**-inflate a strategy target to absorb
   under-allocation — only an explicit curator choice may do so, and it still
   passes cap validation. **`TxPreviewDialog`** shows human-readable deltas
   (`lib/morpho/tx-preview.ts`) before the wallet signs.
5. **V2 idle row** — editable for planning; never in `allocate`/`deallocate`
   calldata.
6. Use `formatRawTokenAmount` for all raw bigint display (avoid `1.23e-6`).
7. **APY / utilization** (V2 risk route, computed from Morpho REST): multiply by 100
   before `formatPercentage`.
8. **Sentinel cap decreases** parse via `parseCapDecreaseInput`
   (`lib/morpho/cap-decrease-input.ts`) with inline row errors.
9. **Rebalance freshness** — clicking **Rebalance** awaits
   `refetchRisk()` + `refetchGov()` before edit mode (`beginRebalance` in
   `VaultV2Allocations.tsx`). Partial refresh failure opens edit with a warning;
   hard failure (no cached risk) shows an error and stays read-only. Tx preview
   still calls `finalizeRebalancePlan` for a final on-chain read before sign.
10. **Planning total vs chain total** — `planningTotalRaw` = Σ booked strategy
    `currentAssets` + indexed idle (not on-chain `totalAssets`). Relative caps
    still use `chainTotalRaw` (= `totalAssets`). **Max** on a strategy row uses
    deployable idle and sets Idle via `remainingDeployableIdleAfterMax`. **Min**
    (formerly Zero) = `minTargetFromLiquidity` — leave illiquid remainder;
    fully liquid → 0. Helpers live in `lib/onchain/v2-rebalance-plan.ts`.

### 5.4 Adapters & caps tabs

- **Adapters** (`VaultV2Adapters.tsx`): idle row first, then strategy adapters.
  **Allocated** shows decimal token amount + symbol only — no USD line, no
  “Raw: … units”. Pass `assetSymbol` / `assetDecimals` from the vault page.
- **Caps** (`VaultV2Caps.tsx`): Morpho-style grouped tables; compact token
  amounts; utilization rings; Public Allocator view when PA is an allocator.
  Cap edit absolute inputs are human token amounts (`parseUnits`).

---

## 6. Number Formatting Conventions

All helpers live in `lib/format/number.ts`:

- `formatRawTokenAmount(value: bigint, decimals: number, options?)` — decimal
  string with grouping separators, up to `maxFractionDigits` (default 6).
- `formatFullUSD(value: number, options?)` — currency-formatted USD with full
  precision when required.
- `formatCompactNumber`, `formatCompactUSD`, `formatPercentage` — compact KPI
  displays. Relative caps format with `formatRelativeCapWad`
  (`lib/morpho/vault-v2-api.ts`, wrapped by `formatCapRelative` in
  `lib/morpho/v2-cap-format.ts`).
- `lib/format/asset-decimals.ts` — `resolveAssetDecimals`, `getTokenDisplayDecimals`
  for known symbols (USDC 6, WETH 18, cbBTC/BTC 8).
- `lib/format/allocation-display.ts` — `formatAllocationAmount`, `formatCapRawAmount`
  for USD vs raw token display on allocation tables.

Rules:

- Never render raw `bigint` via `.toString()` in the UI.
- Never do floating-point math on token amounts.
- `relativeCap` is WAD-scaled; convert with
  `Number(cap) / 1e18` only for display (`formatRelativeCapWad` handles this).

---

## 7. Onchain Writes

`lib/onchain/vault-writes.ts` defines typed **V2** write config builders:

- `v2WriteConfigs.allocate(vaultAddress, adapter, data, assets)`
- `v2WriteConfigs.deallocate(vaultAddress, adapter, data, assets)`
- `v2WriteConfigs.multicall(vaultAddress, calls)`
- `v2WriteConfigs.increase/decreaseAbsoluteCap`, relative cap variants

`lib/hooks/useVaultWrite.ts` wraps `wagmi`'s write hooks to expose
`{ write, txHash, receipt, isLoading, isWriting, isConfirming, isSuccess, error, reset }`. Always pass a fully-built
config object produced by the helpers above — do **not** hand-roll ABIs in
components.

---

## 8. Error Handling & Observability

- `lib/utils/logger.ts` is the structured logger used by API routes.
- `lib/utils/error-handler.ts` normalizes errors into `{ message, code, statusCode }`
  JSON. `AppError` messages pass through; any other error goes through
  `publicErrorMessage` (viem `shortMessage`, first line only, URLs replaced,
  configured secrets redacted) because viem RPC errors embed the request URL —
  which carries the server Alchemy key. The full error is logged server-side.
- Client hooks read failed BFF responses with `apiErrorMessage(res, fallback)`
  (`lib/data/api-fetch.ts`) — the `{ message | error }` field, not the raw body.
- Integer query params go through `parseBoundedIntParam` (`lib/api/query-params.ts`)
  so junk never reaches Morpho REST params or cache keys.
- `GET /api/vaults/[id]` returns **502** when the Morpho REST read fails.
- **Protocol stats** read each vault's REST `state/history` and price each day
  with DefiLlama (`fetchDailyPricesUsd`). A failed vault read is recorded in
  `warning` (shown on the dashboard) and that result is not cached — never serve a
  partial total as complete.
- **Rate limit buckets** are per route template per client
  (`rateLimitIdentifier`; hex ids collapse to `:id`): a single shared `api`
  bucket made ordinary vault-page fan-out and tab switches trip 429s, and a
  raw-path key let a caller mint a fresh budget per vault / market id.
- **Token metadata / spot prices** (`lib/morpho/known-tokens.ts`): REST
  `/v0/tokens/{t}` and `/price` per token (no batch route; `prefetchAssets` runs
  them 8 at a time). A 404 skips straight to the on-chain read for 30s; spot USD
  expires with the 30s TTL and failures are not cached; a failed metadata lookup
  falls back to on-chain `decimals()` / `symbol()`, and an unresolved 18-decimal
  placeholder is held only 30s — never cached for the process.
- **LLTV** is parsed only through `lltvToFraction` (`lib/format/number.ts`; WAD,
  fraction or percent) — risk scoring, `formatLtv`, liquidation penalty.
- `components/ErrorBoundary.tsx` catches render errors.
- For reallocation failures, surface:
  - Cap validation messages inline next to inputs
  - A top-level alert containing the revert reason (use `error.shortMessage`
    from viem when available)
- When adding new write flows, always add a UI path for the `error` state.

---

## 9. Auth & Gating

- Curator tools routes: `/markets`, `/markets/blue/[id]`, `/markets/midnight/[id]`, `/safe`, `/curator`,
  `/monthly-statement`, etc. Entire app is behind `AuthGuard` in `src/app/providers.tsx`.
- Server auth: `POST /api/auth/verify` sets an HttpOnly `curator_session`
  cookie (HMAC). Two limits: `AUTH_LOGIN_MAX_ATTEMPTS` / 15 min per client, and
  `AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS` / 1 min across all clients. Every attempt is
  charged **before** the body is read — `consumeRateLimit` checks and increments
  in one synchronous step, so concurrent requests cannot all pass a check before
  any of them counts. A successful login clears both buckets, so charging every
  attempt costs a legitimate admin nothing. The client bucket is charged first
  and returns early, so an already-locked-out client cannot drain the global
  budget.
  The per-client bucket keys off `resolveClientIp()`; when the IP is **not**
  trustworthy every such request shares one `untrusted` bucket, because
  `x-forwarded-for` is caller-controlled and rotating it would otherwise mint a
  fresh bucket per guess. Set `CURATOR_TRUSTED_PROXY_HOPS` to the number of
  proxies in front of the app (Cloudflare + Vercel = 2) to get real per-IP
  limits. The global window is short on purpose: any global counter is a lockout
  an attacker can hold open, so recovery takes under a minute.
- **Never trust `cf-connecting-ip` (or any single vendor header) as proof of
  origin.** Any caller can send it; it only means something if every request
  provably transited that vendor. Cloudflare appends the real client IP to
  `x-forwarded-for`, so hop counting already covers that deployment. An earlier
  revision of this fix trusted `cf-connecting-ip` whenever a hop count was set,
  which silently reopened the exact bypass it was meant to close.
- If `CURATOR_TRUSTED_PROXY_HOPS` is set **higher than the real number of
  proxies**, or the origin is reachable without passing through them, per-IP
  limits become forgeable again. The global cap is the backstop for that case
  and bounds guessing to ~50/min. Login rate limits are per-instance memory.
- HMAC uses `CURATOR_SESSION_SECRET` when set, otherwise
  `CURATOR_ADMIN_PASSWORD` (same in production and development).
  Bump `CURATOR_SESSION_VERSION` to invalidate sessions. `src/proxy.ts` requires the cookie on `/api/*` except
  `/api/auth/verify`, `/api/auth/me`, `/api/auth/logout`.
  `GET /api/auth/me` is the session check. LocalStorage is not a session.
  Each BFF also calls `unauthorizedUnlessAdmin` (proxy is not an auth
  boundary).
- The **only** username is **`admin`** (case-sensitive, role `'admin'`);
  password from env `CURATOR_ADMIN_PASSWORD` (must be uncommented in
  `.env.local`; server
  restart required after changes).
- Write UI (reallocate, caps, etc.) is gated on both wallet connection and
  curator role.
- **All on-chain writes** (V1/V2 reallocate, caps, etc.) go through
  **Reown AppKit → connected wallet** (`useVaultWrite` / wagmi `writeContract`).
  Do not add server-side private keys for allocation flows.
- **Multisig Safe writes** — when a vault's on-chain allocator/sentinel is a
  Muscadine Safe (`lib/safe/config.ts`), queue proposals from Allocation /
  Sentinel preview dialogs; owners sign EIP-712 on `/safe/[role]`.
  Direct wallet confirm remains for EOA role holders only (`lib/safe/vault-role-match.ts`).
- Wallet connect lives in the **topbar** (`ConnectWalletButton` / Reown
  AppKit). Featured wallets are configured in `lib/wallet/appkit.ts`. The app
  and the wallet stay on Base. The account sheet labels the network; it does
  not offer another chain.

---

## 10. Common Pitfalls & Playbook

### V1 reallocation reverts with `InconsistentReallocation`

- Confirm the last deposit's `assets` is `maxUint256`.
- Confirm withdrawals come before deposits in the array.
- Confirm no rounding error in human → raw conversion (`parseUnits` with the
  right decimals).
- Confirm the sum of planned deltas is reasonable vs current idle + supply.

### V2 allocation planning shows full vault total as “planned”

- **Symptom:** User edits one row (e.g. 50 USDC) but banner says
  `planned 109,475 / 109,475` and “45k rounding applied to largest non-idle target.”
- **Cause:** Empty rows kept **current** allocations; `applyPlanningDust` forced
  sum to the vault total by inflating the largest strategy target.
- **Fix:** Banner uses `inputSum`. Do not dust-balance partial edits onto
  strategy rows; under-allocation is implicit Idle. See §3.2 and §5.3.

### V2 Sentinel decrease-cap or deallocate reverts

- Confirm cap `idData` uses prefixed encoding from `lib/morpho/v2-id-data.ts`
  (§3.2 table) — **not** bare `abi.encode(address)` or raw `marketParams`.
- For market caps, confirm `cap.adapterAddress` from governance and full market
  params (oracle, irm, lltv) from the risk API are used in
  `encodeMarketCapIdData`.
- Deallocate Blue markets: `data = encodeMarketParamsData(market)`.
- New absolute/relative cap on decrease must be **≤ current** on-chain cap.
- Relative cap input is human **percent** (0–100); convert to WAD with
  `parseUnits(pct, 16)` — exact. `Math.round(pct * 1e16)` is a few wei off for
  ~7% of 2-dp inputs (0.28 → 2800000000000001).
- Use `parseHumanTokenInput` for deallocate amounts (comma-safe), not raw
  `parseUnits` on un stripped strings.
- Sentinel writes require a connected wallet with the **Sentinel** role (or
  Curator for some actions). Connect via topbar — Sentinel tab does not duplicate
  Connect Wallet (`suppressConnectPrompt` on `TransactionButton`).

### V2 allocation reverts

- Check `absoluteCap` and `relativeCap` — both enforced on-chain per id.
- Check adapter identity and that `idData` encodes the right market/vault.
- When batching, the order inside `multicall` matters if `deallocate` must
  precede `allocate` to free up balance in the vault.
- **Tiny Blue positions** (e.g. 1 raw unit) may fail to `deallocate` on-chain
  even when the UI builds valid calldata — adapter/market liquidity constraints.

### V2 writes must use a connected allocator wallet

- The app never reads allocator private keys from env. Connect Rabby (or another
  configured wallet) on Base before clicking Rebalance / cap submits.

### Numbers rendering as `1.23e-6` or losing precision

- You're doing `Number(bigint) / 10 ** decimals` somewhere. Switch to
  `formatRawTokenAmount`.

### "Vault not found" on detail pages

- Address missing from `lib/config/vaults.ts`.
- API route `/api/vaults/[id]` returns 404 if the vault isn't tracked.

### Vault liquidity vs idle vs deployed (Morpho API)

- **Vault liquidity** = Morpho `liquidityUsd` / `liquidity` (withdrawable). Never
  derive as `TVL − idle` for display or history.
- **Idle** = unallocated vault balance (`idleAssetsUsd` on V2).
- **`realAssetsUsd` in `VaultV2History`** ≈ deployed (TVL − idle), not withdrawable.
- **Historical liquidity** is not on `VaultHistory` or `VaultV2History`; only spot
  fields on `vaultByAddress` / `vaultV2ByAddress`.

### V2 cap validation always fails

- Match caps with `isAdapterCap` / `isMarketCap` in `cap-utils.ts` (`Adapter`, `MarketV1`).

### V2 allocations show wrong APY or dashes for utilization/borrow

- Risk route returns APY/utilization as **fractions** (0–1). UI must
  `× 100` before `formatPercentage`. Do not hardcode `—` for market metrics.
- Confirm `market.state { utilization, supplyApy, borrowApy, liquidityAssetsUsd }`
  is set on each position by `loadRiskPositions` (`rest-vault.server.ts`).

### V2 MetaMorpho adapter on-chain (should not happen)

- Curator **skips** `MetaMorphoAdapter` in risk, allocation, sentinel, and adapters
  tabs. If a vault still holds MetaMorpho allocation on-chain, it will not appear in
  rebalance UI and is omitted from `vaultRiskScore` / idle overlay. Strategy vaults
  use Morpho Blue market adapters; a vault-to-vault allocation uses `MorphoVaultV2Adapter` (not MetaMorpho).

### Vault V2 adapter missing its underlying vault

- Query `... on MorphoVaultV2Adapter { innerVault { address name } }` on adapters and
  `liquidityAdapter` (Morpho field name). There is no config fallback. Allocate/deallocate
  `data` must be `0x`. `avgNetApy` is often null until history accumulates — use `netApy`.

### V2 adapter count wrong in Risk

- Count is **strategy adapters + 1** (idle). Idle is not in the snapshot's
  `adapters` but must be included in the KPI.

### Risk score looks wrong after utilization/oracle changes

- Per-market math lives only in `lib/morpho/compute-blue-market-risk.ts`. Utilization
  uses `scoreUtilizationRatio`: optimal at IRM target (~90%), not “lower is safer”.
- V2 vault headline **ignores idle**; only Blue market adapter allocations weight
  `vaultRiskScore`.
- Realized bad debt &gt; $1 forces market grade **F** / score **0**.

### Pending tab visible with nothing to accept

- Pending embeds in the **Caps** tab (count in the tab label). Sentinel shows a
  read-only pending section with an empty state. There is no standalone Pending tab.

### Markets browser shows wrong size ranking

- Use Morpho `state.sizeUsd` for market size. The liquidity column shows
  `liquidityAssets` with its own `liquidityAssetsUsd` and sorts by that USD —
  not `totalLiquidityUsd`, which is a different (Public Allocator–inclusive)
  measure.
  See §4.7.

### Vault list empty or only V2 Prime in sidebar

- The sidebar tree is config-only (`getSidebarNavVaults`); only its names come
  from the vault list. An empty tree means the
  vault is missing from `lib/config/vaults.ts`, or its REST snapshot failed (check
  the server log for `Morpho REST read failed for a listed vault`).
- Hard-refresh or bump `useVaultList` / `useVaultHistory` query keys after schema fixes.
- Confirm the sidebar network **Base** is expanded (vaults are chainId `8453` only).

### History chart crashes on “Price per share”

- Stale React Query payload may lack `series.sharePrice` / `sharePriceUsd`.
  `normalizeVaultHistoryResponse()` in `useVaultHistory` backfills `[]`; chart
  uses `?? []` defensively.

---

## 11. Development Workflow

```bash
npm install
npm run dev            # next dev --webpack -p 3001 (scripts set NEXT_TELEMETRY_DISABLED=1)
npm run lint           # eslint . --max-warnings=0
npx tsc --noEmit
npm run build
npm test               # vitest run
```

Node **26.x** (`engines` in `package.json`; Vercel runs 26.x).

### Dependency pins

Ranges in `package.json` match the installed versions. Do not take these majors:

- **ESLint 9** — `eslint@^9.39.5` and `@eslint/js@^9.39.5`. Do **not** upgrade to
  ESLint 10 while using `eslint-config-next`; transitive plugins (`eslint-plugin-react`,
  etc.) still break on removed ESLint 10 APIs. npm marks ESLint 9 "no longer supported"
  (seen 2026-12-08), but `eslint-config-next` 16.5.1 still bundles `eslint-plugin-react`
  7.37.5 (peer stops at ESLint 9.7) and `eslint-plugin-jsx-a11y` / `import` (stop at 9), so
  stay on 9 until those accept 10. Lint-only, nothing ships to users.
- **wagmi 3 / AppKit 2** — `wagmi@3.7.12` (exact: it pins `@wagmi/core` 3.6.10 / `@wagmi/connectors` 8.2.5 exactly), `@reown/appkit*@^2.0.0`,
  `@wagmi/connectors@8.2.5` (direct). No wagmi overrides: AppKit only peers them, so the
  root copies are used. AppKit 2 peers wagmi / `@wagmi/core` ≥3 and `@wagmi/connectors`
  ≥8, so bump them together. Connector SDKs are optional peers in connectors 8:
  `@base-org/account` (2.6.0) and `@coinbase/wallet-sdk` (4.4.0) are exact direct
  deps (the privacy claims depend on those versions) because
  `lib/wallet/config.ts` registers those connectors. Import connectors from
  their subpaths (`@wagmi/connectors/baseAccount`, `/coinbaseWallet`), never the
  `wagmi/connectors` barrel: the barrel pulls in MetaMask / WalletConnect /
  Tempo connectors whose SDKs are not installed, and webpack warns on every
  build. wagmi 3 API names: `useConnection` (not `useAccount`), `useConnectors` (not `useConnect().connectors`), and `mutate` / `mutateAsync` on mutation hooks (`useConnect`, `useSwitchChain`, `useWriteContract`, `useSendTransaction`) instead of `connectAsync` / `switchChainAsync` / `writeContractAsync` / `sendTransactionAsync`; the old names are deprecated aliases. `useBalance` has no `formatted` field (use viem `formatUnits(value, decimals)`).
- **`npm ls` noise** — `@x402/*` 2.27.0 (pinned by `@reown/appkit-utils`) shows as
  invalid for `@coinbase/cdp-sdk`'s optional `^2.29.0` peer. Never bundled
  (`next.config.ts` aliases the client paths); `.npmrc` `legacy-peer-deps=true`
  keeps `npm ci` passing. Overrides for packages no longer in the tree (`uuid`,
  `lodash`, `hono`, `socket.io-parser`, `decode-uri-component`, `qr`) were removed.
- **TypeScript 6** — installed `typescript-eslint` peers `typescript >=4.8.4 <6.1.0`;
  stay on `typescript@^6.0.3` (not 7).
- **ox 0.16 / Vitest 5** — `ox@0.16.9` (exact: the version viem 2.58.15 depends on; bump both together — `viem` is pinned exact too, so `npm update` cannot pull a viem that needs a newer ox), `vitest@^5.1.2`, with `vite@^8.4.0` because Vitest 5 imports Vite directly. ox 1 stays off.
- **`sharp` override** — `>=0.35.6`, at or above Next’s optional `sharp@^0.35.4`
  (libvips CVEs, GHSA-f88m-g3jw-g9cj).
- **`overrides` keep only entries that change the tree** (checked 2026-11-29 by resolving
  fresh without overrides): `ox` (`$ox`; older ox copies otherwise), `valtio`, `sharp`,
  `use-sync-external-store` (wagmi pins 1.4.0), `ws`, `zod` 4.6.7, `postcss`,
  `es-toolkit` (WalletConnect pins 1.44.0; GHSA-mc5p-3gj7-h877, added 2026-12-24), `semver@^7`
  → 7.8.6 (AppKit and safe-deployments pin 7.7.2, GHSA-rfgr-cjwv-66j6; added 2026-12-17),
  and the `@reown/appkit-utils` SDK dedupe. Removed as redundant (the fresh tree is identical):
  `wagmi` / `@wagmi/*`, `h3`, `axios`, `follow-redirects`, `source-map-js`, `defu`,
  `flatted`, `js-yaml`, `nanoid`, `browserslist`, `brace-expansion@1` / `@5`, the
  `picomatch` pins and the `typescript-estree` `minimatch` pin. Before changing one,
  resolve a scratch copy with and without it and compare.
- **`eslint.config.mjs`** — official Next.js flat config:
  `eslint-config-next/core-web-vitals` + `eslint-config-next/typescript` (lints all
  `.ts`/`.tsx`, not just `.js`).
- **React Compiler advisory rules** (`react-hooks/set-state-in-effect`, `purity`, …)
  are **off** in `eslint.config.mjs` until a deliberate compiler migration.
- **`npm run lint`** fails on any warning (`--max-warnings=0`).

### Conventions

- Keep components typed. Prefer `ReadonlyArray<T>` for inputs and explicit
  `interface` for props.
- Server-side code goes in `src/app/api/*` route handlers or `lib/**/*.server.ts`
  modules; never import `wagmi`/viem-wallet code in server files.
- Use `lib/format/number.ts` helpers for all numeric display.
- Don't hardcode vault addresses in components — always import from
  `lib/config/vaults.ts` or receive via props from the route.
- When touching allocation logic, **re-read Section 3 and Section 5** before
  making changes and keep this file in sync.

---

## 12. Quick Reference: Key Files to Know

| Concern                          | File                                                     |
| -------------------------------- | -------------------------------------------------------- |
| V2 allocation UI + allocate/etc. | `components/morpho/VaultV2Allocations.tsx`              |
| Tx preview dialog + builders     | `components/morpho/TxPreviewDialog.tsx`, `lib/morpho/tx-preview.ts` |
| Allocation list shell + sections | `components/morpho/AllocationListView.tsx`               |
| Allocation filter persistence  | `lib/allocation/allocation-filters-storage.ts`, `usePersistedAllocationFilters.ts` |
| V2 adapters UI (incl. idle)      | `components/morpho/VaultV2Adapters.tsx`                 |
| V2 caps UI (read-only + pending) | `components/morpho/VaultV2Caps.tsx`                      |
| V2 Public Allocator reads        | `lib/morpho/v2-public-allocator.ts`                     |
| V2 roles / timelocks UI          | `components/morpho/VaultV2Roles.tsx`, `VaultV2Timelocks.tsx` |
| V2 Sentinel UI + writes          | `components/morpho/VaultV2Sentinel.tsx`                  |
| Cap decrease input parsing     | `lib/morpho/cap-decrease-input.ts`                       |
| V2 cap idData encoding           | `lib/morpho/v2-id-data.ts` (`resolveCapIdData`, …)       |
| V2 cap display helpers           | `lib/morpho/v2-cap-format.ts`                            |
| Market risk scoring (shared)     | `lib/morpho/compute-blue-market-risk.ts`, `lib/morpho/irm-utils.ts`, `lib/morpho/oracle-utils.ts` |
| V2 risk API + UI                 | `src/app/api/vaults/[id]/risk/route.ts`, `VaultRiskV2.tsx`, `MarketRiskDetailCard.tsx` |
| Morpho app deep links            | `lib/morpho/morpho-app-links.ts`                         |
| V2 pending UI                    | `components/morpho/VaultV2Pending.tsx`                    |
| V2 vault page (tabs)             | `src/app/vault/[address]/page.tsx`                            |
| Blue market types + normalize      | `lib/morpho/blue-market-data.ts` (`asBlueMarketData`) |
| Client fetch + refetch interval  | `lib/data/api-fetch.ts`, `lib/data/query-config.ts`      |
| BFF cache headers                | `lib/api/response-cache.ts`, `lib/api/server-response-cache.ts` |
| Governance query key helper      | `vaultV2GovernanceQueryKey` in `lib/hooks/useVaultV2Governance.ts` |
| Wallet / Reown AppKit config     | `lib/wallet/config.ts`, `lib/wallet/appkit.ts`, `src/app/providers.tsx`, `components/ConnectWalletButton.tsx` |
| Shared filters UI                | `components/morpho/AllocationFilters.tsx`               |
| Number formatting                | `lib/format/number.ts`                                   |
| ABIs                             | `lib/onchain/abis.ts` (V2 only)                          |
| Write configs                    | `lib/onchain/vault-writes.ts` (V2 only)                  |
| Planning dust helper             | `lib/onchain/allocation-dust.ts` (`applyPlanningDust`)   |
| Dust recipient UI                | `components/morpho/DustRecipientSelect.tsx`              |
| Write hook                       | `lib/hooks/useVaultWrite.ts`                             |
| V2 data hook                     | `lib/hooks/useVaultV2Complete.ts`                        |
| V2 caps API                      | `src/app/api/vaults/[id]/governance/route.ts`             |
| Vault overview + history chart   | `components/morpho/VaultOverviewPanel.tsx`, `VaultOverviewHistoryChart.tsx`, `TokenUsdValue.tsx` |
| Vault history BFF                | `src/app/api/vaults/[id]/history/route.ts`, `lib/morpho/vault-history.ts` |
| Treasury monthly statement       | `src/app/api/monthly-statement-morphoql/route.ts`, `lib/morpho/compute-treasury-statement.ts`, `lib/morpho/treasury-statement.ts`, `src/app/monthly-statement/page.tsx` |
| V2 cap market enrichment         | `lib/morpho/fetch-markets-by-id.ts` (`enrichMarketCapParams`, `enrichCollateralCapSymbols`) |
| Vault overview analytics         | `lib/morpho/vault-analytics.ts`                          |
| Chart metric / unit filters      | `components/charts/MetricModeFilter.tsx`, `UsdTokenModeFilter.tsx` |
| Asset decimals + allocation fmt  | `lib/format/asset-decimals.ts`, `allocation-display.ts` |
| V2 cap helpers                   | `lib/morpho/cap-utils.ts`, `lib/morpho/vault-v2-governance-map.ts` |
| Vault list API                   | `src/app/api/vaults/route.ts`, `src/app/api/vaults/[id]/route.ts`|
| Vault history + share price      | `lib/morpho/vault-history.ts`, `useVaultHistory.ts`, `VaultOverviewHistoryChart.tsx` |
| Sidebar vault sections           | `components/layout/Sidebar.tsx`, `lib/config/vaults.ts` (`getSidebarNavVaults`) |
| Market id helpers                | `lib/morpho/morpho-app-links.ts` (`marketKeyFromGraphQL`, `curatorBlueMarketHref`, `curatorMidnightMarketHref`, `morphoMidnightMarketHref`) |
| Midnight markets                 | `lib/morpho/midnight-markets.ts`, `src/app/markets/midnight/[id]/page.tsx`, `GET /api/markets/midnight`, `GET /api/markets/midnight/[id]` |
| Oracle address from GraphQL      | `lib/morpho/market-oracle-address.ts` (`resolveMarketOracleAddress`) |
| Explorer address / tx links      | `components/morpho/ExplorerAddressLink.tsx` |
| Market activity (blue detail)    | `lib/morpho/market-activity.server.ts`, `market-activity-math.ts`, `components/morpho/MarketActivitySections.tsx`, `GET /api/markets/[marketId]/activity` |
| Vault activity feed              | `lib/morpho/vault-activity.ts`, `vault-activity.server.ts`, `components/morpho/VaultActivityFeed.tsx`, `GET /api/vaults/[id]/activity` |
| Adapter table rollups            | `lib/morpho/vault-adapter-summary.ts` |
| Oracle decode + feed registry    | `lib/morpho/oracle-decode.server.ts`, `lib/morpho/chainlink-feed-registry.server.ts`, `lib/morpho/oracle-display.ts` |
| Morpho REST client + reads      | `lib/morpho/rest-client.ts`, `rest-data.ts`, `rest-markets.ts`, `rest-vault.server.ts`; `docs/morpho-rest-migration.md` |
| Historical USD prices           | `lib/defillama/historical-prices.ts` |
| Curator markets BFF + scoring    | `lib/morpho/curator-markets.ts`, `src/app/api/markets/` |
| Markets browser UI               | `components/morpho/CuratorMarketsBrowser.tsx`, `lib/morpho/market-pair-filter.ts`, `src/app/markets/page.tsx` |
| Market detail + oracle panel     | Blue: `src/app/markets/blue/[id]/page.tsx`; Midnight: `MidnightMarketView` + `MarketOraclePanel`; `lib/morpho/oracle-price.ts` |
| Create Blue market / vault deposit | muscadine-onchain CLI (not this dashboard) |
| Amount MAX (Safe send/receive)   | `components/morpho/AmountMaxInput.tsx` |
| Nav areas                        | `lib/nav/areas.ts`, `components/layout/Topbar.tsx`, `Sidebar.tsx` |
| Oracle Portal link               | `MORPHO_ORACLE_PORTAL_URL` in `lib/constants/links.ts` → https://oracles.morpho.dev/ |
| Brain / session loop             | `docs/`, `.cursor/mcp.json` |
| V2 on-chain allocation overlay   | `lib/morpho/overlay-v2-onchain-caps.ts` |
| Vault addresses                  | `lib/config/vaults.ts`                                   |
| Theme context + migration        | `lib/theme/ThemeContext.tsx`                             |
| Theme switcher UI                | `components/ThemeSwitcher.tsx`                           |
| Global density + theme vars      | `src/app/globals.css`                                        |
| Chart time-range filter          | `components/charts/TimeRangeFilter.tsx`                  |
| Chart cumulative/daily toggle    | `components/charts/ViewModeFilter.tsx`                   |
| Chart total/by-vault toggle      | `components/charts/SourceModeFilter.tsx`                 |
| Multisig Safe UI + queue         | `src/app/safe/`, `components/safe/*`                          |
| Safe config + Protocol Kit       | `lib/safe/config.ts`, `lib/safe/protocol-kit-client.ts`  |
| Safe pending store (localStorage)| `lib/safe/pending-store.ts`, `lib/safe/queue-vault-write.ts` |
| Safe Queue + Transaction Service | `lib/safe/transaction-service.ts`, `lib/safe/service-sync.ts` |
| Safe API rate limit (client)     | `lib/safe/transaction-service-rate-limit.ts`             |
| Safe vault write routing         | `lib/safe/vault-role-match.ts`, `lib/safe/build-vault-calldata.ts` |
| Safe calldata preview            | `lib/safe/decode-vault-calldata-preview.ts`              |
| Safe post-execute refetch        | `lib/safe/refetch-vault-after-safe-execute.ts`           |
| Safe on-chain info API           | `src/app/api/safe/[address]/info/route.ts`, `lib/safe/onchain-reads.ts` |

---

## 13. Multisig Safe (Curator)

`/safe` manages Muscadine role Safes on Base. Default tab: `/safe/allocator`. Under
top-nav **Curator**: Curator tools → Bots → Multisig Safe.

### 13.1 Role Safes (`lib/safe/config.ts`)

| Role | Purpose |
| ---- | ------- |
| Owner | Owner multisig |
| Curator | Curator multisig |
| Allocator | Vault rebalances queued here |
| Sentinel | Cap decreases + deallocations queued here |
| Treasury | Treasury multisig |

Workspace link: Muscadine on `app.safe.global` (`lib/safe/links.ts`).

### 13.2 Transaction flow

1. **Queue** — From a vault **Allocation** or **Sentinel** tab, use the tx
   preview dialog. When governance lists the Muscadine Allocator/Sentinel Safe as
   the vault role holder, the dialog is **Safe-only** (`vault-role-match.ts`).
   Queue builds a Safe meta-tx via Protocol Kit (RPC) and stores it in
   **browser localStorage** (`pending-store.ts`). With `NEXT_PUBLIC_SAFE_API_KEY`
   and a connected proposer wallet, auto-share also signs EIP-712 and proposes
   to the Safe Queue Service.
2. **Sign** — On `/safe/[role]`, connect a **Safe owner** hot wallet in
   the topbar. **Sign (EIP-712)** adds owner signatures locally. Sign, Share and
   auto-share rebuild the Safe tx from its stored fields and check it hashes to
   the stored `safeTxHash` **before** signing — a service-imported row carries
   the service's hash next to separate `to`/`data`, and the owner reads a
   preview decoded from `data`.
3. **Execute** — Once signatures ≥ threshold, **any connected wallet** may
   **Execute on-chain** (`execTransaction` is permissionless); owners are only
   required to **sign**. The **Safe address** calls the vault contract.
   `executeSafePendingTransaction` returns `execTransaction` calldata that the
   wagmi wallet sends with **`value: 0`** — never the inner tx's value, or the
   executor pays for ETH the Safe sends out. It re-checks the on-chain threshold
   and the Safe's ETH balance first (protocol-kit's own pre-checks). The row is
   marked **executed only after the receipt succeeds**; a revert keeps it queued
   (and its nonce reserved) with the hash linked. Then Curator refetches vault
   risk, governance, pending, overview, and the Safe header/assets
   (`refetch-vault-after-safe-execute.ts` — matches query keys by address
   **case-insensitively**; vault pages key on lowercase config addresses).
   Wallet/chain/threshold errors surface on the row; a ref guard stops a
   double-click from starting two executions.

Export/import JSON shares proposals between owners/browsers.

**Dual storage model** — localStorage is always the source of truth in Curator;
the **Safe Queue Service** is an optional sync layer.

**Safe Queue Service (migrated 2026-11-24).** Safe moved the off-chain queue —
proposals, signatures, the pending list and delegates — from the Transaction
Service to the Queue Service ([migration guide](https://docs.safe.global/core-api/safe-queue-service-migration),
schema `https://api.safe.global/queue/openapi.json`). `lib/safe/transaction-service.ts`
calls it directly over REST (`SAFE_QUEUE_SERVICE_BASE` =
`https://api.safe.global/queue/api/v1`, `Authorization: Bearer` API key);
`@safe-global/api-kit` 5.x does not support it and was removed. One base URL for
every chain: the chain goes in the body (`chainId: 8453`) or query
(`safes={safe}:8453`, `chainId=8453`).
- Propose: `POST /multisig-transactions` with the tx fields (wei / gas values as
  decimal strings), `signatures: [proposerSig]`, `originName: 'Curator'`. The
  service computes the safeTxHash itself; the response hash must equal ours or the
  call throws. **409 = already queued** (another owner shared it, or it was copied
  from the Transaction Service): the sender's signature is then posted to
  `/signatures` so it is not lost. A 422 there counts as done only when the
  sender is not a current on-chain owner (a proposer / delegate, whose signature the
  service refuses; read via `/api/safe/[address]/info`). For an owner, or when the
  owner read fails, the 422 is surfaced so the signature is not silently lost.
- Sign: `POST /multisig-transactions/{safeTxHash}/signatures` with
  `{ signatures: [sig] }`; 409 = already recorded.
- Pending: `GET /multisig-transactions/queue?safes={safe}:8453&nonceOrder=asc`
  (already non-executed and ≥ the Safe's current nonce, so no nonce is passed),
  paged 100 at a time, deduped by safeTxHash.
- Proposers: `GET /delegates?safe=…&chainId=8453`.
- Responses are normalized (`normalizeQueueMultisigTx`) to Curator's shape: the
  service sends `null` for an unset / zero `to` / `gasToken` / `refundReceiver`,
  `null` data, and lowercase addresses. It has no `origin`, `isExecuted`,
  `dataDecoded` or `confirmationsRequired` (threshold stays on-chain).
- Errors are `{ detail: string | ValidationError[] }` (`SafeApiError` carries the
  HTTP status). Signature / auth failures are 422.
- **Executed history stays on the Transaction Service** (activity feed, bot
  watcher, gate roster, Safe History tab): the Queue Service only knows
  transactions proposed off-chain.
- Tests: `lib/safe/transaction-service.test.ts` (fetch mocked).

1. **Queue** always writes to localStorage first.
2. **Auto-share** (when `NEXT_PUBLIC_SAFE_API_KEY` is set and a proposer wallet is
   connected): signs EIP-712 and proposes to the Queue Service (same path for
   Allocation and Sentinel queue flows).
3. **Sync from service** on `/safe/[role]` merges pending txs from the
   Queue Service into localStorage (signatures included).
4. **Share with owners** on unsynced rows re-proposes to the service.
5. **Sign** posts the signature to the Queue Service when `serviceSynced` is true.

Curator is **not a Safe App** (the Safe Apps SDK, `public/manifest.json` and the
`app.safe.global` framing allowance were removed); CSP is `frame-ancestors 'none'`.
Env: `NEXT_PUBLIC_SAFE_API_KEY` (https://developer.safe.global).
Free tier is **5 req/s** and **50K req/month** — Curator only calls the service on
queue (propose), sign (confirm), share, and manual **Sync from service** (no polling);
client serializes calls with ≥210ms spacing.

### 13.3 API

- `GET /api/safe/[address]/info` — owners, threshold, nonce, version, native
  ETH balance (`ethBalance` raw string), and Queue Service **proposers**
  (delegates who can propose without being owners). Proposers require
  `NEXT_PUBLIC_SAFE_API_KEY`; returns `proposersConfigured: false` when unset.
  Cached ≤15s. Reads are one **multicall**, not four `eth_call`s.
- `GET /api/safe/[address]/balances?tokens=0x…,0x…` — on-chain balances for the
  curated token set (native ETH, USDC/WETH/cbBTC, every configured vault's
  shares) plus any comma-separated extra addresses. One multicall; unknown
  tokens also resolve `symbol`/`name`/`decimals` in the same batch and are
  dropped if the reads fail. Cached ≤15s. There is **no** Safe Transaction
  Service balances call — the free tier is 5 req/s and this route is on the
  hot path.
- `GET /api/safe/[address]/history` — executed multisig txs from the Transaction
  Service (`fetchExecutedMultisigTransactions` → `v2/safes/{address}/multisig-transactions`, executed only). On-demand; same rate
  limit. Requires `NEXT_PUBLIC_SAFE_API_KEY`.
- `GET /api/safe/[address]/settings` — on-chain modules + guard
  (`readSafeOnChainSettings`). Address book is client-only
  (`lib/safe/address-book.ts`).
- `GET /api/gates/[address]` — live WhitelistSendAssetsGate state for a
  configured gate. Writes are Safe-only via `/curator/gates`. The gate has no
  on-chain enumeration, so candidates = configured addresses ∪ every account in
  its `SetIsWhitelister` / `SetIsWhitelisted(WithSig)` events
  (`lib/morpho/send-assets-gate-roster.server.ts`); the live `isWhitelisted` /
  `isWhitelister` mappings then decide the lists. Candidates come from one
  address-scoped log lookup (Etherscan-style `getLogs` for the gate), the same
  idea as the app's `vaultV2transactions` query — not a block-range walk.
  Sources in order: Safe Transaction Service (`NEXT_PUBLIC_SAFE_API_KEY`,
  executed Curator and Allocator calls whose `to` is the gate or a canonical
  MultiSend batch that calls it (the queue's **Batch into MultiSend** and Safe's
  transaction builder both execute through MultiSend), newest first,
  stopping at the hashes in `lib/morpho/send-assets-gate-history.ts`) → keyless
  `base.blockscout.com` → one full-range `eth_getLogs` on the server RPC. The
  paid Blockscout PRO / Etherscan sources were removed (Muscadine pays for no log
  subscription); in practice the Safe history is the source.
  **Keyless Blockscout answers server requests with a Cloudflare bot challenge
  (HTTP 403 HTML)** and free Alchemy caps `eth_getLogs` at 10 blocks, so without
  the Safe key the lookup fails. A full
  1,000-log page restarts from its last block (not +1) so a page that ends
  mid-block does not skip logs. The chain shares one 32s budget (inside the 40s
  cache loader timeout); the explorer stops 10s early so the RPC fallback always
  gets its turn, and a stalled RPC is cut at the deadline. Results (failures
  too) are cached 30s, and a failure logs once per lookup. Status is
  `safeHistory` (read from the Safe history — the panel labels it **Safe
  history only**, because it cannot see a whitelisting by another whitelister
  or a relayed `setIsWhitelistedWithSig`), `complete` (a full log source
  answered), or `failed`; `rosterScan.reason` names each failed source and the
  panel shows it. Do not report a Safe-history scan as `complete`. The panel also lists accounts whose reads failed instead of
  dropping them.

### 13.3.1 Assets, send and receive

`/safe/[role]` is five route segments — **Home** (`page.tsx`, owners/proposers/
details), **Assets** (`assets/`), **Transactions** (`transactions/`, the queue),
**History** (`history/`, executed txs), **Settings** (`settings/`, modules,
guard, address book)
— under a shared `layout.tsx` that renders `SafeAccountHeader` (chain-prefixed
`base:0x…` address, copy, threshold, ETH balance, Send/Receive) and
`SafeRoleSubnav`.

- **Send from a Safe** is a normal Safe proposal: `buildSafeTransferCalldata`
  emits a native value transfer or an ERC-20 `transfer`, `queueSafeTransfer`
  wraps it via `queueSafeTransaction`, and it then follows the existing
  queue → sign → execute path. Available on **all five roles** — a proposal
  confers no privilege on its own. Operation is always `Call`, never
  `DelegateCall`.
- **Receive** shows a QR of the `base:`-prefixed address plus a direct
  wallet → Safe transfer (`useSafeFunding`), which needs no signatures.
- **Balances** are read on-chain only. A Safe can hold any token, so unknown
  ones are added by address and persisted per role in localStorage
  (`custom-token-store.ts`) — there is no indexer to enumerate them.
- Safe amounts render with `SAFE_AMOUNT_DP` (6), not the app-wide default of 2:
  an ETH gas float and share dust both round to `0.00` at two places.
- Vault-share rows use the **vault name** as the symbol — several vaults share
  an asset, so `USDC shares` cannot tell two balances apart.

### 13.4 Key files

| Concern | File |
| ------- | ---- |
| Queue any Safe tx | `lib/safe/queue-vault-write.ts` (`queueSafeTransaction`, `queueSafeBatch`). Vault components import `lib/safe/queue-vault-write-lazy.ts` instead, so the Safe SDK + ethers (~900 KB) load on first queue, not with every vault page. Keep new vault-page imports on the lazy module. |
| Queue from vault | `lib/safe/build-vault-calldata.ts` |
| Queue a transfer | `lib/safe/queue-transfer.ts`, `build-transfer-calldata.ts` |
| Token registry + balances | `lib/safe/tokens.ts`, `read-balances.ts`, `custom-token-store.ts` |
| Assets / send / receive UI | `components/safe/SafeAssetsPanel.tsx`, `SafeSendDialog.tsx`, `SafeReceiveDialog.tsx`, `SafeModal.tsx` |
| History / settings UI | `components/safe/SafeHistoryPanel.tsx`, `SafeSettingsPanel.tsx`, `lib/safe/address-book.ts` |
| Safe page shell | `src/app/safe/[role]/layout.tsx`, `components/safe/SafeAccountHeader.tsx`, `SafeRoleSubnav.tsx` |
| Fund a Safe from a wallet | `lib/hooks/useSafeFunding.ts` |
| Calldata preview decode | `lib/safe/decode-vault-calldata-preview.ts` |
| Post-execute refetch | `lib/safe/refetch-vault-after-safe-execute.ts` |
| Sign / execute | `lib/safe/protocol-kit-client.ts` |
| Queue Service sync (+ Transaction Service history) | `lib/safe/transaction-service.ts`, `lib/safe/service-sync.ts` |
| API rate limit | `lib/safe/transaction-service-rate-limit.ts` |
| UI queue | `components/safe/SafeTransactionQueue.tsx` |
| Hooks | `useSafeInfo`, `useSafeBalances`, `useSafePending`, `useSafeTransactionActions` |

### 13.5 Do not regress

- Rebuild Safe tx with stored nonce/gas before **sign and** execute; verify `safeTxHash`.
- Execute drops owner signatures that do not recover to their signer (`verify-signature.ts`; contract and approved-hash signatures are left to the Safe), so one bad signature cannot make the threshold look met.
- MultiSend batching also reads the Queue Service pending list and refuses when that read fails or a proposal outside the batch has a later nonce.
- Execute marks a row **executed** only when the receipt also carries the Safe's `ExecutionSuccess` for that `safeTxHash` (both layouts: v1.3.0 `txHash` in `data`, v1.4.1+ indexed in `topics[1]`) (`safeExecutionOutcome`, `lib/safe/execution-outcome.ts`). `ExecutionFailure` (inner revert caught because `safeTxGas` / `gasPrice` ≠ 0) spends the nonce: the row goes **stale** and the user is told nothing changed. With neither event for that hash (`unknown`) the row stays queued with the hash linked and the user is asked to check it — never reported as executed.
- Sync from service never moves an executed / stale / cancelled row back into the queue (`isTerminalSafeStatus`): the service indexer lags execution.
- The queue's count also drops signatures that do not recover to their signer (`signatureMatchesSigner`, checked async), the same rule execute applies.
- Only **current owners'** signatures count toward the threshold — the queue's count and Execute button (`countOwnerSignatures`) and the execute pre-check (`getOwners()`). Execute readiness comes from that count, not the stored status.
- Bundle import: a new row's role comes from `getSafeByAddress` (rows for Safes not in `lib/safe/config.ts` are skipped), status resets to `awaiting_signatures`, signatures are validated, and one malformed row is skipped (reported) instead of failing the import.
- `fetchPendingMultisigTransactions` reads every page of the Queue Service `/multisig-transactions/queue` (the service filters to the Safe's current nonce itself).
- Batching refuses a nonce below the on-chain nonce.
- Execute sends `value: 0`; mark executed only on a successful receipt.
- DelegateCall hazards (`lib/safe/multisend.ts`, `safePendingWarnings`): a
  DelegateCall to anything but a canonical Base MultiSend / MultiSendCallOnly,
  or a nested DelegateCall inside a MultiSend, is shown in red and **blocked**
  from sign/share/execute. `inferSafeTxSource` never labels a DelegateCall as a
  transfer or vault write. MultiSend batches get a per-call decoded preview.
- Vault `multicall` / `submit` inner calls the Vault V2 ABI cannot decode are
  kept in the preview (ERC-20 calls named) and warned on the card — never
  silently dropped.
- A MultiSend batch must include the **last** queued nonce for that Safe
  (`prepareSafeBatchSelection(txs, queue)`): folding N rows into one nonce
  frees N−1 nonces and would strand any later signed proposal forever.
- Bundle import merges signatures into a proposal already held locally
  (union by signer) instead of overwriting it, and drops any imported
  `simulationWarning` (only Curator writes that, at queue time).
- Send's address-book upsert passes an empty label, which keeps an existing
  saved label (`upsertAddressBookEntry`).
- Safe Receive shows Confirmed only for a successful receipt; Failed otherwise.
- V2 calldata: deallocates before allocates in multicall batches.
- Cap preview amounts use asset display decimals (`formatCapRawAmount` in
  `allocation-display.ts`), not zero decimal places.
- localStorage remains authoritative; Queue Service sync is additive.
- Do not drop export/import when adding service features.
- Queue cards always show a tx preview — stored preview or decoded vault calldata.
- A `transfer` source must not resolve to a vault link: an ERC-20 share transfer
  targets the vault contract but is not a vault operation
  (`resolveVaultAddressFromPending`).
- `initSafeProtocolKit` caches only the **read-only** kit (fixed Base RPC, so it
  cannot go stale); a failed init must be evicted or every later call replays
  the error. Never cache a signer-bound kit — it captures the wallet's chain id
  at init and would sign for the wrong chain after a network switch.
- Dialogs that carry a preselection (`SafeSendDialog`) must mount only while
  open. Left mounted, `useState(initialToken)` keeps the first mount's value and
  every later launch preselects the wrong asset.
- Post-queue redirects go to `/safe/[role]/transactions`, not `/safe/[role]`.
- Next Safe nonce comes from on-chain **plus** queued local proposals
  (`resolveNextSafeNonce`) so two queued txs cannot share a nonce.
- Sign/execute use the AppKit/wagmi provider and switch to Base first.
- Over-allocated rebalance plans fail closed (do not trim then submit).
- `queueSafeTransaction` eth_calls the inner tx **from the Safe** before
  queueing (`checkSafeCallBeforeQueue`, `lib/safe/simulate-safe-call.ts`) so a
  call that would revert (stale cap, wrong role, insufficient balance) is never
  signed. The simulation sees today's state, not the state after proposals
  queued ahead execute, so with any unexecuted proposal queued for that Safe a
  revert is stored as `simulationWarning` (shown on the card, not blocking)
  instead of refusing — nonce N funding the Safe and N+1 spending it must
  still queue (`safeCallRevertOutcome`). "Queued ahead" counts local and Queue Service rows **at or above the on-chain nonce**, once per `safeTxHash` (`countDistinctQueuedProposals`) — a proposal made in another browser lives only on the service until a manual sync, and a local row another client already executed is stale and must not turn a dead call into a warning. Read only after a revert; a failed service read uses local rows, a failed nonce read keeps every row. Only a revert blocks; an RPC failure does not (an emergency sentinel
  proposal must not depend on a flaky RPC). MultiSend batches are DelegateCalls
  and are not simulated here; the Allocation rebalance path already simulates
  as the Safe (`simulateVaultRebalance`).
- Sentinel deallocate requires booked `allocation(id)` and market params
  (`data` is never `0x` for a Blue market).

---

## 14. CCTP (removed)

CCTP helpers and any `/cctp` page are **not in this branch**. Do not document or
import `lib/cctp/` until Cross-Chain Transfer is reintroduced under Later.

---

## 15. Repo Hygiene — Known Dead Code / Bloat

`knip` was run on 2026-04-24 to audit imports. Summary:

- **No unused files** — all source files are referenced.
- **Unused direct deps** — none flagged at last knip run after Reown AppKit
  migration (wallet stack is `@reown/appkit` + `@reown/appkit-adapter-wagmi` +
  `wagmi`).
- **Unused test/lint devDeps** — `fake-indexeddb` is required for the SSR
  indexedDB polyfill (`lib/wallet/polyfill-indexeddb.ts`), not for tests.
  `@eslint/*` and `eslint-config-next` are wired in `eslint.config.mjs` (ESLint 9
  flat config — see §11). **Don't remove `fake-indexeddb`.**
- **Vitest** — configured; `npm test` runs the suite. Add pure `lib/` unit tests
  alongside the code as `*.test.ts`.
- **Unused exports** — a number of helpers are exported but not yet consumed
  (examples: `lib/constants.ts` time helpers). They are kept as a shared vocabulary; remove individual ones only
  when you have a concrete reason. `filterDataByDate` was removed in favor of
  `filterDataByRange` (the superset).
- **`@swc/helpers`** is a direct devDependency. Next.js client chunks under the
  webpack builder need it. `@reduxjs/toolkit` and `react-redux` were removed;
  they are not dependencies.

If knip is re-run in the future, evaluate each flagged item individually; a
flag is a _signal_, not a mandate to delete.

---

## 16. Theme & Visual Density

### 16.1 Themes

The app supports three themes: `light`, `dark`, and `system` (follows OS).
They live in `lib/theme/ThemeContext.tsx` and are switched by
`components/ThemeSwitcher.tsx`.

A previous `y2k` theme was removed. `ThemeContext.getStored()` still recognizes
the legacy `'y2k'` value in `localStorage` and silently migrates those users to
`'system'`. The migration list (`LEGACY_THEMES`) is the place to add any
future retired themes.

### 16.2 Global compactness

The density that used to be scoped to the Y2K theme is now applied to every
theme through global CSS in `src/app/globals.css`:

- `html { font-size: 13.5px }` — intentionally smaller than shadcn's default
  16px, intentionally larger than the old Y2K `12.5px`. Tweak this single
  value before touching individual component paddings.
- `body { line-height: 1.45 }` — tighter than 1.5 so tables and lists pack
  more rows per viewport.
- `[data-slot='card-*']`, `[data-slot='table-*']`, `[data-slot='button']`,
  `[data-slot='input']`, `[data-slot='badge']`, `[data-slot='tabs-*']`,
  sidebar, and topbar selectors override shadcn defaults for tighter padding
  and smaller font sizes, across light/dark/system.

Rules:

- **Do not add a new theme to achieve compactness.** Adjust the global
  selectors instead so all themes stay consistent.
- **Do not inline `text-xs`/`p-2` on shadcn primitives** if the adjustment
  belongs on every instance — put it in the `[data-slot='...']` rule.
- When a component genuinely needs more breathing room (e.g. a chart tooltip
  or a modal header), add a local class rather than weakening the globals.

### 16.3 Chart filters

Dashboard charts (`ChartTvl`, `ChartInflows`, `ChartRevenue`, `ChartFees`)
expose at most two filter dropdowns:

- `TimeRangeFilter` — `All Time / 90D / 30D / 7D` (shared `TIME_RANGE_OPTIONS`
  in `lib/utils/date-filter.ts`; used on dashboard charts and vault history).
- `ViewModeFilter` — `Cumulative / 1st derivative / 2nd derivative` (single
  button; hints "Daily amount" / "Change in daily amount"). Used by
  `ChartInflows`, `ChartRevenue`, `ChartFees`, which all render through
  `components/charts/FlowTrendCard.tsx`. Both derivatives are computed **from
  the cumulative series** (`flowViewSeries`), not the API's separate daily
  series, so they always agree with the cumulative line. A missing day carries
  the previous total forward (`fillCumulativeDays` — a jump is not smeared
  across a gap) and the day before the series starts counts as 0 (the first
  day's amount is kept). Treasury revenue only has daily data; its cumulative
  is the running total.
- `SourceModeFilter` — `Total / By Vault / 1st derivative / 2nd derivative`
  (single button). Used by `ChartTvl`; the breakdown option appears only with
  `vaultData`, the two derivative options apply to the total.
- **Live intraday points (do not regress):** DefiLlama's protocol endpoint
  appends a "so far today" snapshot (e.g. `…T20:16:23Z`) after today's
  midnight point on TVL, by-token TVL and the inflows built from them. It is
  tagged **at the source**, `live: true` via `tagLivePoint` in
  `lib/defillama/service.ts`, so no consumer re-guesses it from timestamps.
  Derivative views drop it (`dropLivePoints`) — kept, two points share a day
  and the 1st derivative merged both steps (today showed $50.99 instead of
  $26.58). Latest-value reads (`getLatestTvl`) keep it. The cumulative view is
  one point per day, the live total replacing today's midnight point
  (`onePointPerDay`), so no date appears twice.
- **Gaps:** flow cumulatives carry the total forward (`fillCumulativeDays`);
  level series (TVL) interpolate a missing day linearly (`fillLevelDays`), so
  every day has a derivative point and the 2nd-derivative trend (which looks
  the mean up exactly N days back) has no holes. `cumulativeFromDaily` (treasury
  revenue) **sums** same-day entries.
- **Shared wiring:** `useDerivativeSeries` (`lib/hooks/useDerivativeSeries.ts`)
  holds smoothing state and computes the derivative over the whole series in
  one memo and the range cut in another, so a range change only re-filters.
  `FlowTrendCard` and `ChartTvl` both use it, with `derivativeSeriesLabel`.

Derivative views (`lib/utils/series-derivative.ts`, `TrendLineChart`): the
change is per day (a missing day does not double a step), derivatives are
taken over the **whole** series and then cut to the time range (so the first
in-range day keeps its predecessor). Each point carries a smoothed `trend`,
drawn bold and shown on its own by default:
- Smoothing is a **triangular** N-day average (`triangularTrend`: a trailing
  mean of a trailing mean, 30 → 15 + 16, 7 → 4 + 4). **Do not regress** to a
  plain N-day mean: it steps twice for every large day (entering, and leaving
  N days later) — on TVL's 30D 2nd derivative those steps reached 62% of the
  chart's range vs 6.6% triangular. An EMA was measured too: it only removes
  the exit step and made Fees / Revenue jumpier. Same width and lag either way.
- 1st derivative: triangular N-day average of the daily change.
- 2nd derivative: the **slope of that smoothed 1st derivative**,
  (mₜ − mₜ₋ₙ) / N. **Do not regress** to averaging the raw 2nd derivative: that
  telescopes to (dₜ − dₜ₋ₙ) / N — two single raw days — and flipped sign 57× in
  240 days on Fees (118× on TVL) vs 6× (17×) for the 30D slope.
- N is the **Smoothing 7D | 30D** control above the chart (default **30D**,
  `DEFAULT_SMOOTHING_DAYS`), held per chart card in `useDerivativeSeries`. `trend` is undefined until
  its window is full (2nd derivative: two windows of history).
A **Daily changes** switch (`components/ui/switch.tsx`, derivative views only)
adds each day's actual value faintly underneath, at full scale. Both controls
keep their state across 1st ↔ 2nd derivative on the same chart. With too
little history for a trend the daily values always show and the switch is
disabled. Signed `+$/−$`
labels (`formatSignedCompactUSD`) only when a drawn series goes negative. Derivative options live **in each chart's existing view
dropdown**, not a page-level or settings toggle — keeps the two-control rule.

All of these are `ChartModeFilter` (`components/charts/ChartModeFilter.tsx`):
a small outline button with an icon, a label, and a `ChevronDown`, opening a
popover of options (with an optional hint line). Keep it consistent — don't
regress to a row of inline buttons; it breaks the header density we're aiming
for.

### 16.4 Paginated tables

The vault Holders table (`VaultHolders.tsx`) is back on REST `/positions`; the
transaction tables stay removed (REST has no vault-wide activity list; see
`docs/morpho-rest-migration.md` §4). New paginated tables use 10 rows per page
with the shared `components/ui/pagination-bar.tsx`.

---

## 17. Tests

**Vitest** is configured: `npm test` runs `vitest run`. Before pushing
substantive changes, run `npm test`, `npm run lint`, and `npm run build`.

Tests live next to the code as `lib/**/*.test.ts` (not under `__tests__/`), and
cover pure logic only. Do not call wagmi hooks from tests; mock React Query
hooks at module level. Tests must never hit the network — the Safe token tests
assert declared decimals are *plausible*, and on-chain agreement is verified
out of band, not in CI.

Existing suites worth extending: `lib/utils/rate-limit.test.ts` (client-IP trust
rules — the regression guard for the login bypass), `lib/safe/*.test.ts`
(transfer calldata, token registry, calldata preview decoding),
`lib/config/vaults.test.ts`, `lib/morpho/treasury-statement.test.ts`.

Also covered: `lib/safe/multisend.test.ts` (DelegateCall hazards, MultiSend
decode), `lib/safe/pending-store.test.ts` (import signature merge),
`lib/safe/address-book.test.ts`, `lib/morpho/morpho-app-links.test.ts`
(return-path open redirect), `lib/morpho/cap-decrease-input.test.ts`,
`lib/onchain/v2-rebalance-plan.test.ts` (idle re-anchor, % rounding),
`lib/bots/decode-transaction-vault-calls.test.ts` (Safe `execTransaction`
unwrap), `lib/utils/error-handler.test.ts`,
`lib/api/query-params.test.ts`.

`lib/onchain/allocation-dust.test.ts`, `lib/morpho/send-assets-gate-roster.test.ts`
(source fallback, Cloudflare challenge, page-boundary re-read),
`lib/morpho/oracle-display.test.ts`, `oracle-decode.server.test.ts` (meta oracle
active source), `market-activity-math.test.ts` (collateral at risk, V2 vault
allocation via adapters), `vault-activity.test.ts` (Safe/MultiSend governance
decode, roles, adapter summary).

Still uncovered and high value: `lib/morpho/tx-preview.ts`.

---

## 18. Create Morpho Blue Market

Create-market UI was removed from this dashboard. Use
[muscadine-onchain](https://github.com/Muscadine-Labs/muscadine-onchain):

```bash
npx tsx src/cli.ts blue create-market --loan 0x… --collateral 0x… --oracle 0x… --irm 0x… --lltv …
npx tsx src/cli.ts blue dead-deposit --market 0x… --approve
```

Or Morpho’s curator UI: https://curator.morpho.org/markets/create

Hub still links those Morpho pages (`src/app/curator/page.tsx`). Markets browse stays
at `/markets`. Old `/markets/create` and `/markets/positions` redirect to `/markets`.

---

_Last updated: 2026-11-02. When you change reallocation logic, allocation
list/filters (§5), caps/adapters display, V2 idData/Sentinel (§3.2, §4.2), tx
preview, client fetch/cache (§4.3), src/app/API route paths (§2, §4.7, `next.config.ts`
redirects), Morpho REST reads (§4.4.1, `docs/morpho-rest-migration.md`), Curator markets browser (§4.7),
vault list/sidebar (§4.3.1), vault overview/history (share price in §4.4), risk scoring (§4.5), V2 idle/Blue/Vault V2 adapter display (§3.2.1), pending/emergency
tabs, wallet stack, Multisig Safe (§13), formatting, CCTP status (§14 removed), global
density (§16), brain/MCP (`docs/`), or add a new vault interaction, update Sections 3–6, 4.2–4.7, 9–10,
13–14, 16–18 accordingly, and append `docs/CHANGELOG.md`._
