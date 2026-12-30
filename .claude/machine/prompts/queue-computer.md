# Make this Windows computer take opened issues

You are on the computer of a teammate who is on the list of queue computers (`.claude/engine.json`, `queue.workers`).
When you finish, this computer takes an issue that somebody opened on GitHub, does it, and puts it on main by itself
(databayt/kun#630). Follow "How to talk" and "Rules" in `setup-windows.md`, in this same folder.

## Tell the person first, and ask if it is all right
- While the switch is on, this computer works on issues by itself. It uses the person's own Claude plan and some of the
  computer's power, and it pushes finished work to databayt's repos with the person's GitHub account.
- It takes nothing when the disk has under 15 GB free, the battery is under 40% off the charger, or the computer is busy.
- The switch is in Kun: Settings, Server mode, "Take tasks while the screen is dark". Off stops new work within two minutes.
  An issue it is already doing is finished first.
Go on only after a yes.

## Steps
1. Install what is missing: Node 24, Git for Windows and GitHub CLI, with winget (steps 1 and 2 of `setup-windows.md`).
2. Bring `%USERPROFILE%\kun` up to date with `git pull --ff-only`; clone it when it is not there. Never remove local changes.
3. Update the Kun app to the newest release (step 4 of `setup-windows.md`). Open it once, and see that it is signed in.
4. GitHub: `gh auth status`, then `gh auth setup-git`. Set the git name and email only if unset, with GitHub's noreply address.
5. From the kun folder run `node .claude/scripts/dispatch/issue-worker.mjs ready`. It changes nothing and prints one line for
   each thing this computer needs. Repair what says MISSING and run it again. Two of them are Abdout's to do, so stop and say so:
   "this GitHub account may not push to it", and "kun lets it read the queue" when the app is signed in.
6. When only the switch is missing, run `node .claude/scripts/dispatch/install.mjs install --load`, then `ready` once more.
7. Wait three minutes. `%USERPROFILE%\.kun\dispatch\runner.log` must say "issue queue: worker started", and
   `%USERPROFILE%\.claude\state\issue-worker.json` must have a time from the last two minutes.

## Finish
Say in a few short sentences: whether `ready` says this computer can take an issue, the version of Kun, and what still
waits for Abdout. For the test Abdout opens one small issue on GitHub by hand; this computer starts it about five minutes later.
