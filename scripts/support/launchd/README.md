# support launchd plists

Canonical sources for the six support loop jobs (engine.json → jobs "support:*"). kun keeps no other plist
sources in git: the rest live only in ~/Library/LaunchAgents. These are already wrapped by job-run.sh.
Nothing here is loaded automatically. To install (Abdout, when ready):

    for j in ingest sla promote digest ledger bench; do
      cp scripts/support/launchd/com.databayt.support-$j.plist ~/Library/LaunchAgents/
      launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.databayt.support-$j.plist
    done

Remove one: `launchctl bootout gui/$(id -u)/com.databayt.support-<job>`. Run one now:
`bash ~/.claude/bin/job-run.sh support:<job> -- node ~/kun/scripts/support/loop.mjs <job>`.
The jobs are a dry run until engine.json → jobs.$support.live is true.
