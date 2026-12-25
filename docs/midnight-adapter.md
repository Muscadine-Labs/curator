# Midnight adapter: plan and status

Morpho's Midnight adapter lets a Vault V2 lend at a **fixed rate until a set date**. It is being added to every Muscadine vault except cbBTC. This page is the plan for Curator and the app ([Muscadine-Labs/app](https://github.com/Muscadine-Labs/app)): what is live, what the code does now, what is next.

Morpho docs: [deploy a Midnight adapter](https://docs.morpho.org/curate/tutorials-v2/deploy-midnight-adapter/), [liquidity curation](https://docs.morpho.org/curate/tutorials-v2/liquidity-curation/).

## Go-live (read on chain 2026-12-24)

| Vault | Midnight adapter | Can lend role | `addAdapter` and caps executable (UTC) |
| ----- | ---------------- | ------------- | -------------------------------------- |
| mpUSDC | `0xFAEE7630168d6812B223276EDeAb641eaC887179` | executable now | Dec 25, 15:50 |
| mfUSDC | `0xa93a142eb80CFaF1C35319e34CB12Ed8803ef7D6` | executable now | Dec 25, 15:56 |
| mpWETH | `0x0B573afEc36b3Ec16bB4Cd8751282864CD08bd66` | executable now | Dec 25, 16:04 |
| mpcbBTC | none | – | – |

Nothing takes effect until someone accepts each pending action (Timelocks tab).

**Before the first loan:**

- [ ] Accept the allocator role, `addAdapter`, and the adapter and duration caps.
- [ ] **Submit fixed-rate market (family) caps.** None is pending, and a loan needs a positive cap on its adapter, its loan terms, each collateral token, and every duration it reaches. Until a family cap clears the timelock the adapter cannot lend. Collateral caps are shared with Blue, so only new tokens need one.
- [ ] Check the mpWETH 30-day cap: 5 WETH, above the adapter cap of 1 WETH and the 1 WETH caps on shorter durations. Harmless (the adapter cap binds), but it looks like a typo.

Adapter settings: loans up to 200 days, up to 100 markets, lowest rate about 4% (USDC) and 1% (WETH), highest sell rate 0. The duration cap tiers are 3, 7, 14, 30, 60, 90, 180 and 365 days; with a 200-day limit the 365-day tier can never be reached.

## How it differs from the Blue adapter

- **The vault's `allocate` reverts.** Loans are bought and sold as Midnight offers (allocator, in Morpho's Markets app). So it is never a Rebalance target, and never a liquidity adapter: deposits would revert.
- **Cash only as borrowers repay.** `deallocate(adapter, abi.encode(market), assets)` only returns money borrowers have repaid. `forceDeallocate` means the caller buys the loans at face value, so it is not a cash exit. REST `/withdrawal-options` lists it as `force_deallocatable_assets`; never show that as liquidity.
- **Two amounts.** Caps count **face value** (owed at maturity, booked `allocation(id)`). `realAssets()` is the value today: `credit / (1 + rate × time left)`. Show the value; compare caps with face value.
- **Duration caps are checked by the adapter, not the vault.** The vault's `allocation(id)` and REST `allocated_assets` for them are **always 0**, also on a funded adapter. Usage comes from the loans (`midnightDurationExposure`).

| Cap | `idData` |
| --- | -------- |
| Adapter | `abi.encode("this", adapter)` (same as Blue) |
| Collateral | `abi.encode("collateralToken", token)` (shared with Blue) |
| Family: one set of loan terms, all maturities, all Midnight adapters of the vault | `abi.encode("collateralParams/rcfThreshold/liquidatorGate/enterGate", (address token, uint256 lltv, uint256 liquidationCursor, address oracle)[], uint256, address, address)` |
| Duration: loans with at least this much time left | `abi.encode("this/duration", adapter, uint256 seconds)` |

Reads: REST `/v0/vaults-v2/{v}/allocations` (`adapter_kind: "midnight"`; duration and family caps are in `unscoped_caps` as `cap_type: "unknown"` with `cap_data`), `/v0/midnight/users/{adapter}/positions?chain_ids=` (plain address, no chain prefix), `/v0/midnight/markets?market_ids=`. Fixtures in `fixtures-midnight.json` come from a funded Ethereum vault; no Midnight adapter on Base held a loan on 2026-12-24.

## Phase 1: see it (this change)

Curator:

- [x] Adapter named in Adapters, Caps, Allocation, Risk, Sentinel (`MidnightAdapter`).
- [x] Allocation tab: read-only panel per adapter with each loan (`MidnightAdapterPanel`), rate, next maturity, adapter limits. Not in Rebalance.
- [x] Family and duration caps decoded, listed, with real usage. Sentinel can decrease them: the bytes are used only when they hash to the cap id, else no write is built.
- [x] A cap nobody can decode is listed as Unrecognized instead of dropped.
- [x] Pending changes name the cap ("Loans due in 30 days or more").
- [x] Value from `realAssets()` on chain. Risk tab says "not scored"; vault grade unchanged.

App:

- [x] Allocation table: a row per loan, **Fixed**, with its due date. If the loans cannot be read, one row with the adapter's total.
- [x] Caps ("Fixed-rate loan length") and pending changes in plain words.
- [x] Force withdraw skips the adapter (test, and checked against the three real adapters).

## Phase 2: manage it (Curator)

- [x] **Pull repaid money back** (2026-12-25): `deallocate` per loan, wallet or Safe, on Allocation (allocators) and Sentinel (sentinels). Amount = min(market `withdrawable(id)`, the adapter's own credit). Not tied to maturity: early repayments can be pulled back too, and a matured loan may still be unpaid. `data` is the market from Midnight's `toMarket(id)`, used only when it hashes back to the market id. Simulated on a live funded Ethereum vault: the exact repaid amount succeeds from an allocator and a sentinel; one unit more, or any other caller, reverts.
- [ ] Adapter timelocks: pending changes on the adapter itself (`increaseMaxTtm`, rate limits, `setForceSellable`, …) with revoke. The Timelocks tab only reads the vault.
- [ ] Warn when cash for withdrawals gets low as loans grow, and list upcoming maturities.
- [ ] Headline APY: include the fixed rate. Today a vault with a funded Midnight adapter falls back to Morpho's 6-hour average, in both repos.
- [ ] Risk grade for a loan: LTV room, oracle freshness, time left, overdue or bad debt.
- [ ] Allocation history chart: Blue markets only today.

## Phase 3: set it up (Curator)

- [ ] Build and submit family caps from a Midnight market (exact `idData`, Curator Safe).
- [ ] Adapter limits: submit and accept.
- [ ] Buying and selling stays in Morpho's Markets app unless that proves too limited.
