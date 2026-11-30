# The share economy goes on-chain now (amends D-20261129)

**ID**: D-20261130-on-chain-now
**Date**: 2026-11-30
**Decided by**: founder (Abdout)
**Type**: 1 (money custody and payouts on a public chain are hard to reverse)
**Status**: building starts; nothing deployed, nothing holds money
**Amends**: D-20261129-share-economy-on-chain (its conditions 2 to 4 and its watch "no contract code before MRR ≥ $3K")
**Reviewed-by**: 2027-01-15
**Tags**: #share-economy #mathematics #on-chain #governance #points

## Decision

The on-chain ledger and pools are built now, not after the conditions in the 29 November record are met.
Contribution is counted in points from today: every issue carries its rate before the work starts, and a
point is later cashed as a share of that month's money (coin, gold or cash), never at a fixed price.

Abdout, 2026-11-30: "establish the blockchain and smart contracts and the fair compensate of contribution
… we have not yet made profit but can we adopt points system that after can be cached as digital coin or
gold or money." Asked how far and when, he chose **"Full on-chain now"**.

Kun recommended the slower order (proofs first, contracts after revenue and a legal review). The founder
chose otherwise. This record is that choice and what stands in for the gates it sets aside.

## What changes, and what does not

| The 29 November record said | Now |
| --- | --- |
| No contract code before MRR ≥ $3K | Contract code and its tests are written now |
| Legal and Sharia review before any build | The review runs alongside the build, as a Sprint 3 business task. It still gates **paying out** in each country |
| Custody and recovery designed before any build | Designed with the first contract that needs an owner (below) |
| Independent audit before a contract holds a payment | Unchanged in purpose. Until an audit exists, a deposit cap bounds what a bug can cost |
| Pilot order: proofs → pools → payouts | **Unchanged**: `Ledger` (roots only) → `Points` → `Pool` and `NeedsFund` → `Payout` |

## The controls that stand in for the gates

1. Every contract is owned by a multi-signature wallet of the founders. Never one key.
2. Each contract that can hold money has a deposit cap. Only the owners raise it, and it starts small.
3. A pause switch on every contract that moves money.
4. No upgrade proxies. A new version is a new deployment and a migrated root.
5. Payouts to a country open only after the legal check for that country.
6. No private key, seed phrase or wallet secret ever enters an agent session, a file or the repo. The
   owners create the wallets, fund them and sign. An agent prepares transactions and files; it signs nothing.
7. Nothing leaves the owner's machine without his yes for that step: no test network, no deployment, no
   fee. Network fees are a new kind of spend, outside the subscription-only rule, and need their own cap
   in a later record before the first one is paid.

## Open design points (settled before the step each one blocks)

1. **Units and rounding.** Scores are fractional today (a task shared by two people gives 2.5 each) and
   the script rounds floats. A contract cannot reproduce "to the dollar" from floats. The script moves to
   whole units first (milli-points, and cents for money) with one stated rounding rule, and the contract
   mirrors it. Blocks: `Payout`.
2. **Privacy.** The proof lines in the public repo carry GitHub logins and amounts. A claim tree needs
   wallet addresses and the same amounts, so published together they join a person to a wallet. Until
   this is designed, `Ledger` records a month's root and total only: no address, no per-person figure.
   Blocks: `Points` and `Payout`.
3. **Acceptance.** An issue counts when a named closer closes it, and a close by an agent running on the
   owner's token cannot be told from his own. Before any payout reads the ledger, a month's close is
   reviewed and signed by the multi-signature owners. Blocks: `Payout`.
4. **Which chain.** Decided from a dated comparison on databayt/kun#199: cost per write, finality, and
   which stable assets and gold-backed assets can actually be received in Rwanda, Sudan and Saudi
   Arabia. Contracts are written for the EVM so the choice stays open. Blocks: any deployment.

## What only the owners can do

Create the multi-signature wallet and name its owners. Fund a deployer. Sign each deployment and each
month's close. Say yes to the first test network and the first fee.

## Premortem

It fails if a regulator reads a claim on future profit as a security, or if a stable-asset issuer blocks a
teammate's country (Sudan is the likely one): the legal review is the watch, and payouts stay closed per
country until it clears. It fails if an unaudited contract holds more than the cap allows a bug to cost:
the cap is the only bound until an audit. It fails if teammates lose keys: `Points` must let the owners
rebind a wallet. It fails if this takes the sprint away from sales: Sprint 3 is about cash flow, and this
work stays behind it.

## Where it lives

- This record, and D-20261129 which it amends
- kun content/docs/mathematics.mdx section 4, and content/docs/share-economy.mdx
- the spec and the chain comparison: databayt/kun#199
- the reference implementation: .claude/scripts/ledger.mjs (`--test` is the worked example the contracts replay)
- the contracts: kun/contracts/
