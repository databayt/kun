// Serves the Kun desktop-app installer at https://kun.databayt.org/install-app.ps1
//   irm https://kun.databayt.org/install-app.ps1 | iex
// Single source of truth: web/install-app.ps1, bundled as a string at build time by
// scripts/gen-bundle.mjs (src/generated/kun-bundle.ts) - Workers have no filesystem.
// Root path, never locale-prefixed. Distinct from /install and /install.ps1, which
// provision the whole engine (and install the app first).

import { INSTALL_APP_PS1 as SCRIPT } from "@/generated/kun-bundle";

export function GET() {
  return new Response(SCRIPT, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
