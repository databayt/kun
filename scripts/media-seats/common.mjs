// media-seats/common — what every seat adapter shares: the vault CDP address, waiting, the reset-time reader.
import fs from 'fs';
import os from 'os';
import path from 'path';

export const CDP = process.env.KUN_VAULT_CDP || 'http://127.0.0.1:9222';
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const FALLBACK_LIMIT_MINUTES = 75;

// A usage-limit line to an ISO reset time. Handles "Resets 3:02 PM", "try again after 15:02",
// "Resets tomorrow 9 AM", "Resets Dec 5, 3:02 PM", "in 2 hours 10 minutes"; otherwise now + 75 min.
export function parseReset(line, now = new Date()) {
  const fallback = () => new Date(now.getTime() + FALLBACK_LIMIT_MINUTES * 60000).toISOString();
  if (!line) return fallback();
  const s = String(line);
  const rel = s.match(/\bin (?:(\d+)\s*(?:hours?|hrs?|h)\b)?\s*(?:and\s*)?(?:(\d+)\s*(?:minutes?|mins?|m)\b)?/i);
  if (rel && (rel[1] || rel[2])) return new Date(now.getTime() + ((+rel[1] || 0) * 60 + (+rel[2] || 0)) * 60000).toISOString();
  const d = new Date(now);
  let dayShift = /tomorrow/i.test(s) ? 1 : 0;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const md = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i);
  const dm = s.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i);
  let dateSet = false;
  if (md || dm) {
    const mon = months.indexOf((md ? md[1] : dm[2]).toLowerCase());
    const day = +(md ? md[2] : dm[1]);
    d.setMonth(mon, day);
    if (d < now && now - d > 86400000) d.setFullYear(d.getFullYear() + 1);
    dateSet = true;
  }
  let t = s.match(/(\d{1,2})(?::(\d{2}))?\s*([AP])\.?M\b/i);
  let h, mi = 0;
  if (t) {
    h = +t[1] % 12 + (/p/i.test(t[3]) ? 12 : 0);
    mi = +(t[2] || 0);
  } else if ((t = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/))) {
    h = +t[1];
    mi = +t[2];
  } else if (!dateSet && !dayShift) return fallback();
  else h = 9; // "tomorrow" / a bare date with no time: assume a morning
  d.setHours(h, mi, 0, 0);
  if (dayShift) d.setDate(d.getDate() + dayShift);
  else if (!dateSet && d <= now) {
    // a time that only just passed (the page still shows the banner): wake soon, not tomorrow
    if (now - d < 2 * 3600000) return new Date(now.getTime() + 10 * 60000).toISOString();
    d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

// ~/Downloads fallback: Chrome writes the file there when another CDP client reset download behaviour,
// and Playwright's own copy is gone (ENOENT). Used by every seat that saves through the download button.
export async function saveDownload(dl, tmpPrefix) {
  const name = dl.suggestedFilename() || 'image.jpg';
  const tmp = path.join(os.tmpdir(), `${tmpPrefix}-${Date.now()}-${name}`);
  try {
    await dl.saveAs(tmp);
  } catch (err) {
    const fallback = path.join(os.homedir(), 'Downloads', dl.suggestedFilename() || '');
    for (let i = 0; i < 15 && !fs.existsSync(fallback); i++) await wait(1000);
    if (!dl.suggestedFilename() || !fs.existsSync(fallback)) throw err;
    fs.copyFileSync(fallback, tmp);
  }
  return tmp;
}
