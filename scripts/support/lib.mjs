// lib.mjs — shared helpers for the support .mjs tools. No secrets are read from, or written to, the repo.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HOME = os.homedir();
export const HERE = path.dirname(fileURLToPath(import.meta.url));

export function school(name = "alabidae") {
  const f = path.join(HERE, "schools", name + ".json");
  if (!fs.existsSync(f)) throw new Error("unknown school: " + name + " (no schools/" + name + ".json)");
  return { name, ...JSON.parse(fs.readFileSync(f, "utf8")) };
}

// SUPPORT_DATABASE_URL, else the macOS Keychain item cf-hogwarts-DATABASE_URL. Never printed.
export function dbUrl() {
  let u = process.env.SUPPORT_DATABASE_URL || "";
  if (!u) {
    try { u = execFileSync("security", ["find-generic-password", "-s", "cf-hogwarts-DATABASE_URL", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch {}
  }
  u = u.replace(/["\r\n]/g, "").trim();
  if (!u) throw new Error("no database URL: set SUPPORT_DATABASE_URL or store Keychain item cf-hogwarts-DATABASE_URL");
  return u;
}

// pg + bcryptjs resolve from the hogwarts checkout (HOGWARTS_DIR, default ~/hogwarts) — kun has no such deps.
export function hogwartsRequire() {
  const dir = process.env.HOGWARTS_DIR || path.join(HOME, "hogwarts");
  return createRequire(path.join(dir, "package.json"));
}

// Per-school private state, outside the repo.
export function privateDir(schoolName, sub) {
  const d = path.join(HOME, ".cache", "support", schoolName, sub);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
