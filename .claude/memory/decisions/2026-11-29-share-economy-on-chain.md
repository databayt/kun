# Share economy goes on-chain (direction, not yet executing)

**ID**: D-20261129-share-economy-on-chain
**Date**: 2026-11-29
**Decided by**: founder (Abdout)
**Type**: 1 (money custody and payouts on a public chain are hard to reverse)
**Status**: direction set — nothing built; gated on the conditions below
**Amends**: docs/SHARE-ECONOMY-MODEL.md "Not crypto tokenomics" · content/docs/share-economy(.ar).mdx "Not on-chain"
**Reviewed-by**: 2027-03-01
**Tags**: #share-economy #mathematics #on-chain #governance

## Decision

The share economy moves from *structural* smart contracts (license, ledger, custody) to **real ones**:
the contribution ledger (issue, price, contributor, closing commit, CU) is written to a public chain,
and smart contracts hold the Community Pool and Needs Fund and pay CU-weighted shares. Presented as a
vision on /docs/mathematics (the Kun app's Mathematics tab).

## Why

Abdout, 2026-11-29: Mathematics is "a very visionary idea that involves blockchain and smart contracts
and the evidence-based single source of truth, GitHub issues, and the shared economy and the fair
compensation of contribution and added value". Asked how far: **full on-chain**.

## Conditions before any build (in order)

1. Reconcile with the contract (/docs/share-economy says *not on-chain*): this record is the amendment; the
   contract text changes only when step 2 clears.
2. Legal: entity + jurisdiction for on-chain custody and payouts (Databayt Ltd, Rwanda, TIN 157332933), tax
   and reporting, Sharia review of the instrument.
3. Custody and recovery: key holders, lost-key recovery, contract upgrade path.
4. Independent audit of every contract before it holds a payment.
5. Pilot order: ledger proofs only (no money) → pools → payouts.

## Premortem

It fails if it ships before revenue (the Drive: cash flow first — a payout contract with nothing to pay is
cost with no return), if a contract bug or lost key loses pooled money, or if a regulator reads CU claims
as a security. Watch: no contract code before MRR ≥ $3K (the contributor-agreement trigger) and step 2.

## Where it lives

- kun content/docs/mathematics.mdx + mathematics.ar.mdx (vision, marked not built)
- spec issue databayt/kun#199 ("spec: on-chain contribution ledger and payouts")
- prior art: docs/repositories/distributed-computer.md (Hogwarts Coin R&D track)
