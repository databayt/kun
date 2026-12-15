// sandbox.mjs — where the agent's own test code runs. A report is written by a stranger, the agent reads it, and the agent
// writes the test: so the test is a stranger's code. It gets no network, no keychain, nothing of the home folder but the copy
// of the repo, its packages and node, and it can write only inside the copy.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const q = (p) => JSON.stringify(p);
const names = (kind, list) => list.map((n) => `(${kind} ${q(n)})`).join(" ");

export function profile({ work, modules, node }) {
  return `(version 1)
(allow default)
(deny network*)
(deny mach-lookup ${names("global-name", ["com.apple.SecurityServer", "com.apple.securityd", "com.apple.securityd.xpc", "com.apple.secd", "com.apple.pasteboard.1"])})
(deny process-exec ${names("literal", ["/usr/bin/security", "/usr/bin/osascript", "/usr/bin/open", "/usr/bin/git", "/bin/launchctl"])})
(deny file-read-data ${names("subpath", [os.homedir(), "/Library/Keychains", "/Volumes"])})
(allow file-read-data ${names("subpath", [work, modules, node])})
(deny file-write*)
(allow file-write* ${names("subpath", [work, "/dev"])})
`;
}

/** Runs node with args in the sandbox, with an empty environment. */
export function runNode(work, modules, args, { timeout = 300_000 } = {}) {
  const real = fs.realpathSync(work);
  const node = fs.realpathSync(process.execPath);
  const sb = `${real}.sb`;
  fs.writeFileSync(sb, profile({ work: real, modules: fs.realpathSync(modules), node: path.resolve(node, "../..") }));
  const tmp = path.join(real, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const r = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, node, "--max-old-space-size=3072", ...args], {
    cwd: real, encoding: "utf8", timeout, maxBuffer: 1 << 27, killSignal: "SIGKILL",
    env: { PATH: `${path.dirname(node)}:/usr/bin:/bin`, HOME: tmp, TMPDIR: tmp, CI: "1", NODE_ENV: "test", TZ: "UTC" },
  });
  return { ok: r.status === 0, code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
