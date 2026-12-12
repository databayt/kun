// fingerprint.mjs — the body fingerprint of an auto-queued issue (databayt/kun#376).
//
// sprint.mjs writes `fp=<hex12>` into an issue's `<!-- kun: ... -->` marker when it files the issue;
// gabriel.mjs recomputes it from the live issue. They match only while title and body (the marker
// itself left out) are as the engine wrote them, so an edit by anyone sends the issue back to the
// normal "yes" path. Pure; node built-ins only.
import { createHash } from "node:crypto"

export const MARKER_RE = /<!--\s*kun:[\s\S]*?-->/gi
// The text the fingerprint covers: the body without any kun marker, CRLF folded, trimmed.
export const stripMarker = (body) => String(body ?? "").replace(MARKER_RE, "").replace(/\r\n/g, "\n").trim()
// sha256(title + "\n" + body-without-marker), first 12 hex.
export const bodyFp = (title, body) => createHash("sha256").update(String(title ?? "").trim() + "\n" + stripMarker(body)).digest("hex").slice(0, 12)
// fp= from the kun marker of a body, or null.
export const fpOf = (body) => {
  const m = /<!--\s*kun:([\s\S]*?)-->/i.exec(body ?? "")
  return m ? (/(?:^|;)\s*fp=([0-9a-f]{12})\b/i.exec(m[1])?.[1] ?? null) : null
}
