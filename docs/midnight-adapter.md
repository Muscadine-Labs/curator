# Midnight adapter: plan and status

Morpho's Midnight adapter lets a Vault V2 lend at a **fixed rate until a set date**. It is being added to every Muscadine vault except cbBTC. This page is the plan for Curator and the app ([Muscadine-Labs/app](https://github.com/Muscadine-Labs/app)): what is live, what the code does now, what is next.

Morpho docs: [deploy a Midnight adapter](https://docs.morpho.org/curate/tutorials-v2/deploy-midnight-adapter/), [liquidity curation](https://docs.morpho.org/curate/tutorials-v2/liquidity-curation/).

## Go-live (executed; read from REST 2026-12-28)

| Vault | Midnight adapter | Can lend role | `addAdapter` and adapter caps | Market (family) caps (UTC) |
| ----- | ---------------- | ------------- | ----------------------------- | -------------------------- |
| mpUSDC | `0xFAEE7630168d6812B223276EDeAb641eaC887179` | granted | accepted | pending, Jan 1, 22:52 |
| mfUSDC | `0xa93a142eb80CFaF1C35319e34CB12Ed8803ef7D6` | granted | accepted | pending, Jan 1, 22:58 |
| mpWETH | `0x0B573afEc36b3Ec16bB4Cd8751282864CD08bd66` | granted | accepted | none submitted |
| mpcbBTC | none | – | – | – |

Nothing takes effect until someone accepts each pending action (Timelocks tab).

**Before the first loan:**

- [x] Accept the allocator role, `addAdapter`, and the adapter and duration caps.
- [ ] **Submit fixed-rate market (family) caps** (Caps tab, **Add a fixed-rate market cap**). Three are pending on each USDC vault and none on mpWETH, the timelock is 7 days, and a loan needs a positive cap on its adapter, its loan terms, each collateral token, and every duration it reaches. Until a family cap is accepted the adapter cannot lend.
- [ ] **Include the loan token's own collateral cap.** Most listed loans also accept the loan token as collateral (USDC 98% on a USDC loan), and it is pending on both USDC vaults with the family caps. mpWETH has none. The form asks for it.
- [x] The mpWETH 30-day cap is 1 WETH, like the shorter durations (it was 5).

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
- [x] Adapter timelocks: pending changes on the adapter itself (`increaseMaxTtm`, rate limits, `setForceSellable`, …), Accept and Revoke on Timelocks, Revoke on Sentinel, and the adapter's delays. Morpho REST has no adapter queue, so submissions come from the Curator Safe's newest 100 executed transactions (needs `NEXT_PUBLIC_SAFE_API_KEY`) and `executableAt` on chain says which are still pending. Submit → wait → accept, and curator revoke, simulated on Base 2026-12-25.
- [x] Warn when users can withdraw less than 10% of the vault, and show what is due in the next 30 days (`MidnightAdapterPanel`).
- [x] Headline APY: include the fixed rate, in both repos. A loan earns `rate / (1 + rate × time left)`, compounded (`midnightAdapterApy`): 5.759% against 5.759% measured from `realAssets()` on a live Ethereum adapter, 2026-12-25. An unreadable loan list or unknown rate still falls back to Morpho's 6-hour average.
- [ ] Risk grade for a loan: LTV room, oracle freshness, time left, overdue or bad debt.
- [ ] Allocation history chart: Blue markets only today.

## Phase 3: set it up (Curator)

- [x] **Submit market caps** (2026-12-25): `MidnightCapForm` on the Caps tab, `midnight-caps.ts`. One vault `multicall` of `submit(increase…Cap)` for the loan terms and the collateral tokens they need, from the Curator Safe or the curator wallet. Terms are used only when they hash to their own market id. **REST returns some markets' collaterals in the wrong order** (34 of 1,834); Midnight keeps them sorted by token address, and the order changes the cap id, so sort before encoding. `market_family_id` in REST is not the cap id. Checked: cap ids equal the adapters' own `ids(market)`; submit, 7 days, accept simulated on Base for 18 loan terms across the three vaults.
- [ ] Adapter limits: submit and accept.
- Links: Morpho's app for Midnight is [markets.morpho.org](https://markets.morpho.org/); a market is `https://markets.morpho.org/fixed/{chain}/{marketId}`. app.morpho.org has no page for it. Both repos already link there (`morphoMidnightMarketHref` in Curator, `getMorphoMarketUrl` in the app; checked 2026-12-25).
- [ ] Buying and selling stays in Morpho's Markets app unless that proves too limited.
