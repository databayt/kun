# contracts

The first on-chain piece of the contribution ledger: `Ledger`, which records once a month the
root of that month's proof lines and their total. No money, no contributor addresses.

The root and the proofs come from `.claude/scripts/ledger.mjs` (`close --month YYYY-MM`). The
tests replay that script's own functions against the contract.

    cd contracts && pnpm install && pnpm test

Tests run on Hardhat's in-process network only. **Nothing here deploys**: there is no deploy
script, no network entry, no key and no `.env`. The owners (a multi-signature wallet) deploy and
sign, later, after their own yes for that step. See `.claude/memory/decisions/2026-11-30-on-chain-now.md`.
