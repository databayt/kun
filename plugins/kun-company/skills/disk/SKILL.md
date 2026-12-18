---
name: disk
description: The Mac's disk — status, clean, dry run, archive proposals
when_to_use: "Use when the disk is the topic — free space, a full or low disk, cleaning it, or moving big idle media off it and back. Zero tokens, pure shell (disk.sh). Not /economy (tokens) or /monitor (deploys). Triggers on: disk, low disk, free space, disk full, clean the disk, archive, restore, مساحة القرص, القرص ممتلئ."
argument-hint: "[status|clean|dry-run|archive <path>|restore <path>]"
lane: mechanical
context: fork
model: haiku
effort: low
---

# disk — keep the Mac's disk from filling

> **Mac only.** On Windows or Linux say so and stop: report free space with `df -h ~`, and point to Windows' own Storage settings. Never run `disk.sh` there.

`disk.sh` runs hourly through launchd (`com.databayt.disk`, via `job-run.sh`) and prunes by
how much is free. Thresholds live in `engine.json → devices.hygiene`; this Mac's own override
(`critical_wipe`) is `~/.claude/state/disk/config.json`.

| Free | Tier | Does |
| ---- | ---- | ---- |
| >= 40 GB | ok | reports only |
| < 40 | prune | uv, pnpm, brew, npm caches, idle cf-build copies, idle Cargo `target/`, dormant `node_modules`, Docker cache cap |
| < 20 | aggressive | also trims a `target/` over 8 GB, cuts `*.log` over 100 MB to their last 5 MB, prunes every unused Docker image, fstrim |
| < 10 + `critical_wipe` | critical | whole Cargo `target/`, every cf-build copy, the Docker build cache (on only where the local override says so) |

## Do

- **Status**: `bash ~/.claude/scripts/disk.sh --status` — free GB, tier, top rebuildable and
  non-rebuildable eaters, repos holding work GitHub lacks, archive proposals; writes
  `~/.claude/state/disk/status.json` (aware.md reads it).
- **Clean**: `bash ~/.claude/scripts/disk.sh` (tier decides what runs). **Dry run first** when
  unsure: `disk.sh --dry-run` prints what each tier would remove and deletes nothing.
- **Proposals** ("archive X (N GB)?") are never acted on by the script. Apply one only after
  Abdout says yes.
- **Archive / restore media**: `bash .claude/scripts/disk-vault.sh archive <path>` and
  `... restore <path>`. Only on his yes, one path at a time.

## Never touched

Source files, `.git`, any `.env*`, Docker volumes, `~/farm/assets`,
`~/Library/Application Support/Claude`, `out/`. `disk.sh` refuses these paths itself.

## Repos

Repos are protected by GitHub, not by a Drive backup. The status shows what GitHub does not
have (dirty files, unpushed commits, stashes, no upstream) — commit and push it; never copy
code to Drive.
