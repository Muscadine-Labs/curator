# Curator TODO

Running task list for agents and humans. Work **Today** top-to-bottom unless directed otherwise. **Later** is out of scope unless asked. Log finished work under **Done** and in `docs/CHANGELOG.md`.

## Today

- **Midnight adapter** (USDC Prime, USDC Frontier, WETH Prime; live, no loans yet). Showing it is done. Pulling repaid money back is done. The adapter's own timelocks, the fixed rate in the APY and a low-cash warning are done. Submitting fixed-rate market caps is built (Caps tab); three per USDC vault are pending, executable Jan 1, 2027 from 22:52 UTC, and none is submitted on WETH Prime. Plan: `docs/midnight-adapter.md`.

- **Watch Morpho `inception` sampling.** It turns monthly for older history (2024 vaults and markets are already monthly). The treasury statement, vault history and Allocation history assume daily points. Check point spacing on mvUSDC V1 and the V2 vaults now and then (still daily 2026-12-24); see `docs/morpho-rest-migration.md` (History sampling).

- **Deploy the Morpho REST migration before Jan 31, 2027** (GraphQL shuts down then). Merged to `main` 2026-12-25, but Vercel is blocking deployments; endpoint map and gaps (vault txs, allocation moves, USD history; holders, market activity and bad debt came back on new REST routes 2026-12-17): `docs/morpho-rest-migration.md`.
