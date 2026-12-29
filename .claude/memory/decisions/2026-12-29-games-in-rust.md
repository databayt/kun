# Games are built in Rust, on our own small engine

**ID**: D-20261229-games-in-rust
**Date**: 2026-12-29
**Decided by**: founder
**Type**: 2 (reversible)
**Status**: executed

## Decision

Games are written in native Rust. One small engine of our own (`sajiyah/game`) keeps the rules apart from the window, so the same
game runs as a Mac app, on a page and in a lab an agent plays. macroquad gives the Mac window only; the page has a thin binding of its own.

## Expected outcome

- **Success**: the second game reuses the core, the lab and the page binding with no change to the first; the page's file stays under 200 KB compressed.
- **Failure**: more time goes into the engine than into games, or nobody but an agent can change a game.
- **Probability of success**: 0.75. The first game came out at 27 KB, and one log gives the same game on a Mac and in wasm. What is not proven: a second game, and a phone in a child's hand.

## Alternatives rejected

- **TypeScript, as the playroom's other games**: works, and those stay. It gives no native app and no fixed frame to test against.
- **Bevy**: a far larger build on this Mac, and more engine than a flat game needs. Look again for 3D.
- **Do nothing**: the agent would go on writing games it can not play.

## Reviewed by

2027-01-12: has a second game started on the same core?
