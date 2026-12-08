#!/usr/bin/env node

/**
 * kun bus — the chat bus from a shell, for agents without MCP (same calls as the bus_* tools of kun-seats).
 *
 *   kun bus targets [--json]
 *   kun bus ask <target> "<prompt>" [--mode work] [--ratio 16:9] [--wait <s>] [--json]    (prompt "-" = stdin)
 *   kun bus result <id> [--json]
 *   kun bus post "<title>" "<body>"                                                       (body "-" = stdin)
 *
 * <target> is agent:<id> (a bare id is an agent) or image:<id>. mode is review (read-only) by default.
 * Exit (as `kun ask`): 0 answer · 1 error or refused (do not retry) · 2 still pending (id printed) · 75 login / limit / busy.
 */

import fs from 'fs';
import { pathToFileURL } from 'url';
import { busAsk, busResult, busPost, targets } from './lib.mjs';

export async function cli(argv, { out = console.log, err = console.error } = {}) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--json') a.json = true;
    else if (['--mode', '--ratio', '--wait'].includes(k)) { a[k.slice(2)] = argv[++i]; if (a[k.slice(2)] === undefined) throw new Error(`${k} needs a value`); }
    else a._.push(k);
  }
  const arg = (v) => (v === '-' ? fs.readFileSync(0, 'utf8') : v);
  const show = (r) => {
    if (r.pending) { err(`bus: still running${r.target ? ` (${r.target})` : ''}${r.note ? `: ${r.note}` : ''}; fetch it later with: kun bus result ${r.id}`); return 2; }
    if (a.json) out(JSON.stringify(r));
    else if (!r.ok) err(`bus: ${r.error}`);
    else if (r.kind === 'image') out(r.files.join('\n') || r.text);
    else if (r.wrapped) out(r.wrapped);
    else out('sent');
    return r.ok ? 0 : r.parked ? 75 : 1;
  };
  const [cmd, ...rest] = a._;
  if (cmd === 'targets') {
    const t = targets();
    if (!t.ok) { err(`bus: ${t.error}`); return 1; }
    if (a.json) out(JSON.stringify({ agents: t.agents, images: t.images }));
    else {
      for (const x of t.agents) out(`agent:${x.id}\t${x.name}\t${(x.modes || []).join('|')}`);
      for (const x of t.images) out(`image:${x.id}\t${x.name}`);
    }
    return 0;
  }
  if (cmd === 'ask' && rest[0]) {
    return show(await busAsk({ target: rest[0], prompt: arg(rest.slice(1).join(' ')), mode: a.mode, ratio: a.ratio, waitMs: Number(a.wait ?? 100) * 1000 }));
  }
  if (cmd === 'result' && rest[0]) return show(busResult(rest[0]));
  if (cmd === 'post' && rest.length >= 2) return show(await busPost({ title: rest[0], body: arg(rest.slice(1).join(' ')) }));
  throw new Error('usage: bus targets | ask <target> "<prompt>" [--mode work] [--ratio 16:9] [--wait <s>] | result <id> | post "<title>" "<body>"   [--json]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`bus: ${e.message}`); process.exit(1); });
}
