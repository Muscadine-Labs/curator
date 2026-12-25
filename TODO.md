# Curator TODO

Running task list for agents and humans. Work **Today** top-to-bottom unless directed otherwise. **Later** is out of scope unless asked. Log finished work under **Done** and in `docs/CHANGELOG.md`.

## Today

- **Midnight adapter** (USDC Prime, USDC Frontier, WETH Prime; caps executable Dec 25, 2026 from 15:50 UTC). Showing it is done. Pulling repaid money back is done. Submitting fixed-rate market caps is built (Caps tab); none has been submitted yet, and the timelock is 7 days, so the vaults cannot lend until then. Plan: `docs/midnight-adapter.md`.

- **Watch Morpho `inception` sampling.** It turns monthly for older history (2024 vaults and markets are already monthly). The treasury statement, vault history and Allocation history assume daily points. Check point spacing on mvUSDC V1 and the V2 vaults now and then (still daily 2026-12-24); see `docs/morpho-rest-migration.md` (History sampling).

- **Migrate Morpho GraphQL → REST before Jan 31, 2027** (GraphQL shuts down then; production still reads it until the REST PR merges). Done on its branch; endpoint map and gaps (vault txs, allocation moves, USD history; holders, market activity and bad debt came back on new REST routes 2026-12-17): `docs/morpho-rest-migration.md`.
- Also on the vault pages, next to the Basescan and Morpho links, link each vault's Morpho Curator page, such as https://curator.morpho.org/vaults/8453/0x… (`morphoCuratorVaultHref` in `lib/morpho/morpho-app-links.ts` already builds it).
