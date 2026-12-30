---
name: game
description: Games in Rust, from a one-page brief to a game an agent has played in the lab
when_to_use: "Use when a game is the thing being made or changed: a new game, a rule, a level, how it feels, or playing one to judge it. The page around it is /block. Triggers on: game, build a game, playtest, tune the jump, game engine, لعبة, ألعاب."
argument-hint: "plan <idea> | build <part> | play <game> | tune <what feels wrong>"
lane: build
effort: medium
---

# Game

A game is a value that a pad moves one frame at a time. The rules are Rust and know nothing of a window, a clock or a page,
so an agent, a test, a Mac window and a browser all play the same one. The engine is in `sajiyah/game`; read its README first.

## The loop

1. **Brief.** One page, before any code: name, age, the first ten seconds, the levels, what is ours, where it is shown. The owner says yes.
2. **Numbers.** Every speed, time and size goes in `spec.toml` with where it came from: measured, from a manual, or `chosen`. The build fails without a source.
3. **One rule at a time**, each with a test that plays it by buttons.
4. **Play it in the lab** (below) and look at a picture.
5. **Compare.** The same log before and after a change: from which frame is it another game, and is that what was wanted?
6. **A person plays it.** Until then every handover says "not yet played by a person", and the game is on no public list.

## The lab

The `game` MCP server (`sajiyah/.mcp.json`). Time stands still between calls; 60 frames are a second.

| Tool              | For                                                                     |
| ----------------- | ----------------------------------------------------------------------- |
| `start`           | a game and a seed: the same seed is the same game                       |
| `press`, `step`   | hold buttons for some frames, or let time pass                          |
| `state`           | everything that decides what comes next, as text, and the log to return |
| `frame`           | a picture. Look before saying how anything looks                        |
| `replay`          | play a log and stay on its last frame                                   |
| `diff`            | one log with the numbers as they are and with some turned               |
| `tune`            | list the numbers, or turn one until the next start                      |

With no server: `cargo run -p lab -- play <game> <seed> "<log>" out.png` in `sajiyah/game`.

## 3D: Bevy draws, the core decides

Flat games stay on our own engine. A game that needs 3D uses Bevy 0.20 as its renderer, in its own crate and its own workspace, so Bevy stays out of
the lock file and profiles the lab and the page use. The first one is `sajiyah/game/village3d`: copy its shape and read its README.

- **The rules stay in `core`.** Bevy reads the state and draws it. Its physics, clock and random numbers never decide anything, so the lab, `replay` and `diff` still work.
- **Pins:** `bevy = "=0.20.1"` with `bevy_remote` and `png`; `bevy_brp_extras = "=0.24.1"`. They move together. Rust 1.97.1 or later, for that crate only.
- **The agent's hands:** the `bevy` server (`bevy_brp_mcp`) starts with the sajiyah folder. Run the game with `--features dev -- unseen <room>`, press with `brp_extras_send_keys`, look with `brp_extras_screenshot` and the camera's id, and read state, hash and log from `village3d::play::Told`. A new computer needs `cargo install bevy_brp_mcp --version 0.24.1 --locked` first.
- **`BrpExtrasPlugin` goes behind a `dev` feature.** It opens port 15702 with no password, so no build a person receives may carry it.
- **Light:** the standard renderer. Solari, the ray tracer, runs on a Mac but has no denoiser there. Do not plan a look around it.
- **On a page:** Bevy's own small example is 5 to 13 MB of wasm, against our 200 KB limit. A 3D game is a Mac app unless the owner accepts the weight.
- **Before the first build:** 8 GB free. It takes about 9 minutes and 2 GB in `target/` with debug information off, longer when the Mac is busy. Other sessions can fill the disk meanwhile, so watch it and stop under a floor. `cargo clean` after.
- **Prove it with a log:** `village3d play <room> <seed> "<log>" out.png` must say the same hash as `lab play` with the same words.
- **Draw logs with no window.** It works with the screen locked and nothing jumps on it. A screenshot must ask for the camera's own target, `scale_factor` included, or it comes out black; wait until no pipeline is waiting, not for some frames.

Proven 2026-12-30: a whole recorded game ends in the same hash in the lab and under Bevy. A fresh agent with only these tools lit all three
houses of room 1, and its live game replayed to the same hash in the lab. Not yet played by a person (kun#625).

## Who does what

Opus plans, judges what it felt like and reads the diff. A sonnet agent builds from a written brief that names the files, the
rule and the test. A fresh agent that has not read the code plays it: what confuses it will confuse a child. No Fable in subagents.

## Rules

- **Never the fun from an agent.** An agent's round proves the rules. Only a person can say it is fun.
- **A known game lends its rules, never its name, art, sound or code.** Measure it from its manual and from watching. Nobody who builds opens its file or a disassembly, and no one downloads one.
- **No chance outside the seed**, no time outside the frame, no floating point in what decides the game: they differ between machines.
- **For children:** nothing is counted, kept or sent. No one is told they lost. The end is calm.
- **Page build** after any change: `node scripts/game.mjs` in sajiyah, and commit what it writes. A test fails when it was forgotten.
- `target/` passes a gigabyte: `cargo clean` when the work is done.
