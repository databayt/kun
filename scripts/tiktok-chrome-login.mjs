#!/usr/bin/env node
// The one human step of the TikTok Studio lane (kun#362): sign a brand's own TikTok Chrome in to its TikTok account.
//
//   node scripts/tiktok-chrome-login.mjs --brand balqalam [--status]
//
// The brand's Chrome is headless (no window, no focus). A person has to type a password, solve a CAPTCHA or scan a
// QR once, so this stops the headless Chrome, opens the SAME profile with a VISIBLE window on the SAME port, waits until
// TikTok's `sessionid` cookie shows up, closes the window, and starts the headless Chrome again — then checks the
// login survived the restart. It touches only this brand's profile and port (never mkan's :9223, never the vault :9222).
// This is the only moment a window comes to the front; it is meant to be run by a person, on the Mac.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { brandChrome, cdpCall, cdpUp, sleep, tiktokSignedIn } from "./lib/tiktok-cdp.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const brand = (() => {
  const i = argv.indexOf("--brand");
  return i >= 0 ? argv[i + 1] : (argv.find((a) => a.startsWith("--brand="))?.slice(8) ?? "balqalam");
})();
let chrome;
try {
  chrome = brandChrome(brand);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(2);
}
const { port, profile, label } = chrome;
const uid = process.getuid();
const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const CHROME_APP = "Google Chrome";

const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 });
  } catch {
    return null;
  }
};
const agentLoaded = () => sh("launchctl", ["print", `gui/${uid}/${label}`]) !== null;

async function waitDown() {
  for (let i = 0; i < 20 && (await cdpUp(port)); i++) await sleep(1_000);
}

async function main() {
  if (flag("status")) {
    const up = await cdpUp(port);
    console.log(`${brand} Chrome (:${port}): ${up ? ((await tiktokSignedIn(port).catch(() => false)) ? "up, signed in" : "up, SIGNED OUT") : "down"}; agent ${agentLoaded() ? "loaded" : "not loaded"}`);
    return 0;
  }
  if (await cdpUp(port) && (await tiktokSignedIn(port).catch(() => false))) {
    console.log(`already signed in — the ${brand} Chrome has a live TikTok session. Nothing to do.`);
    return 0;
  }

  // 1. The headless Chrome goes away so the visible one can take the profile.
  const wasLoaded = agentLoaded();
  if (wasLoaded) sh("launchctl", ["bootout", `gui/${uid}/${label}`]);
  sh("pkill", ["-f", `--user-data-dir=${profile}`]);
  await waitDown();
  if (await cdpUp(port)) throw new Error(`something still answers on :${port}; stop it and try again`);

  // 2. The visible one: same profile, same port.
  mkdirSync(profile, { recursive: true });
  spawn(
    "open",
    ["-n", "-a", CHROME_APP, "--args", `--remote-debugging-port=${port}`, "--remote-allow-origins=*", `--user-data-dir=${profile}`, "--profile-directory=Default", "--no-first-run", "--no-default-browser-check", "--password-store=basic", "https://www.tiktok.com/login"],
    { stdio: "ignore", detached: true },
  ).unref();
  console.log(`A Chrome window opened on TikTok's login page (profile ${profile}).\nSign in to the ${brand} TikTok account there — password, CAPTCHA or QR, whatever it asks. Waiting up to 10 minutes…`);

  let signedIn = false;
  for (const end = Date.now() + 10 * 60_000; Date.now() < end; ) {
    await sleep(3_000);
    if (await cdpUp(port)) signedIn = await tiktokSignedIn(port).catch(() => false);
    if (signedIn) break;
  }
  if (!signedIn) {
    console.error("✗ no sign-in seen within 10 minutes. The window is left open; run this again when ready.");
    return 1;
  }
  console.log("✓ signed in. Giving TikTok a few seconds to settle, then closing the window…");
  await sleep(8_000);
  await cdpCall(port, "Browser.close").catch(() => {});
  await waitDown();

  // 3. Back to headless, and prove the login survived the restart.
  if (wasLoaded || existsSync(plist)) {
    if (!sh("launchctl", ["bootstrap", `gui/${uid}`, plist])) sh("launchctl", ["kickstart", "-k", `gui/${uid}/${label}`]);
    for (let i = 0; i < 30 && !(await cdpUp(port)); i++) await sleep(2_000);
    if (!(await cdpUp(port))) {
      console.error(`✗ signed in, but the headless Chrome did not come back on :${port} — check ~/.claude/chrome-tiktok-balqalam.log`);
      return 1;
    }
    if (!(await tiktokSignedIn(port).catch(() => false))) {
      console.error("✗ the headless Chrome started signed OUT — the session cookie did not persist; try once more.");
      return 1;
    }
    console.log(`✅ ${brand} Chrome is headless again on :${port} and signed in. The sender can post.`);
  } else {
    console.log(`✅ signed in and the window is closed. The headless agent is not installed yet: cp scripts/launchd/${label}.plist ~/Library/LaunchAgents/ && launchctl bootstrap gui/${uid} ~/Library/LaunchAgents/${label}.plist`);
  }
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  },
);
