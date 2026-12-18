#!/usr/bin/env node
// land.mjs — the person's half of proved work (databayt/kun#427): apply the patch, run its check, close the task.
//
//   kun-dispatch land kun#493            apply the patch in this machine's checkout and run the check; commits nothing
//   kun-dispatch landed kun#493 <sha>    the commit is on main: close the task, which credits its parent issue
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { parseBrief, patchFile, realGh, repoCwd } from "./lib.mjs";

export function parseRef(ref = "") {
  const m = /^(?:databayt\/)?([A-Za-z0-9_.-]+)#(\d+)$/.exec(ref);
  if (!m) throw new Error("name the task like kun#493");
  return { repo: m[1], n: Number(m[2]) };
}

export function land(ref, { gh = realGh, cwdOf = repoCwd, patchOf = patchFile, log = console.log } = {}) {
  const { repo, n } = parseRef(ref);
  const patch = patchOf(repo, n);
  if (!fs.existsSync(patch)) throw new Error(`no patch at ${patch}: it is on the machine that ran the task`);
  const cwd = cwdOf(repo === "kun" ? null : repo);
  if (!cwd) throw new Error(`no checkout of ${repo} here`);
  const { cfg } = parseBrief(JSON.parse(gh(["issue", "view", String(n), "--repo", `databayt/${repo}`, "--json", "body"])).body);
  const git = (...a) => execFileSync("git", a, { cwd, encoding: "utf8" });
  // a file somebody is in the middle of changing is not ours to write on
  const files = git("apply", "--numstat", patch).split("\n").filter(Boolean).map((l) => l.split("\t")[2]);
  const busy = git("status", "--porcelain", "--", ...files).trim();
  if (busy) throw new Error(`these files have uncommitted changes, so nothing was applied:\n${busy}`);
  git("apply", "--3way", patch);
  log(git("diff", "HEAD", "--stat", "--", ...files).trim());
  const r = spawnSync("bash", ["-c", cfg.check], { cwd, encoding: "utf8" });
  log(`check: ${cfg.check}\n${(r.stdout + r.stderr).trim().split("\n").slice(-8).join("\n")}\n→ ${r.status === 0 ? "pass" : `FAIL (${r.status})`}`);
  log(`Read it: git -C ${cwd} diff HEAD -- ${files.join(" ")}\nCommit those paths, push, then: kun-dispatch landed ${repo}#${n} <sha>`);
  return { ok: r.status === 0, files };
}

export function landed(ref, sha, { gh = realGh } = {}) {
  const { repo, n } = parseRef(ref);
  if (!/^[0-9a-f]{7,40}$/.test(sha || "")) throw new Error("give the commit that landed it");
  const { status } = JSON.parse(gh(["api", `repos/databayt/${repo}/compare/${sha}...main`]));
  if (!["ahead", "identical"].includes(status)) throw new Error(`${sha} is not on main of ${repo}`);
  gh(["issue", "comment", String(n), "--repo", `databayt/${repo}`, "--body", `Read and landed in ${sha}.`]);
  try { gh(["issue", "edit", String(n), "--repo", `databayt/${repo}`, "--add-label", "done", "--remove-label", "status:review"]); } catch {}
  gh(["issue", "close", String(n), "--repo", `databayt/${repo}`, "--reason", "completed"]);
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [verb, ref, sha] = process.argv.slice(2);
  try { if (verb === "landed") { landed(ref, sha); console.log(`${ref}: closed`); } else if (!land(ref).ok) process.exit(1); } catch (e) { console.error(e.message); process.exit(1); }
}
