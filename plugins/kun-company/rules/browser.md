# Browser — one setup, and it is silent

Abdout does not want pages flying across his screen. There are exactly two browsers, and
neither takes focus:

| Need                                                            | Use                                                                                               | How                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A public or local page: QA, `see`, `flow`, `watch`, screenshots | `browser` MCP                                                                                     | headless, a fresh profile each session                   |
| A page behind a login: errands, dashboards, portals             | `chrome-devtools` MCP on the session Chrome (:9222)                                               | `new_page` with `background: true`; never `bringToFront` |
| A script that needs a login                                     | `scripts/lib/vault-page.mjs` → `quietPage()`                                                      | a hidden page: no tab, no focus                          |
| The TikTok jobs (mkan `tt:*`)                                   | their own headless Chrome on :9223 (`chrome-tiktok-run.sh`, launchd `com.databayt.tiktok-chrome`) | one profile, no window; sign in with `pnpm tt:login`     |

- The session Chrome is also the browser he works in. Open your own page; never navigate or
  close one of his tabs.
- Bring a window to the front only when a person must act (a CAPTCHA, a code) or for a
  recording: `bash ~/.claude/bin/chrome-debug.sh 9222 <url>`, and say that you did.
- Computer use and Claude in Chrome move the real pointer and windows. Use them only when he
  asks for them by name.
- Do not add a second logged-in browser or a project-level `browser` server.
  `/mcp-doctor` repairs the two that exist.

TikTok left the vault on 2026-11-30. The vault is a person's browser with two profiles, and
`contexts()[0]` follows whichever one he used last. On 11-23 the jobs slid out of the signed-in
profile and asked for a QR scan every day. A job that needs a long-lived login and runs many times
a day gets a Chrome of its own: `chrome-tiktok-*.sh` is the pattern.
