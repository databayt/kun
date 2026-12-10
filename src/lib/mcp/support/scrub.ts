// Redacting scrub for support text that leaves the building through the MCP. Ported in spirit from hogwarts
// src/lib/support/scrub.ts (which only judges); here it REWRITES, because a case is shown, not rejected.
// Conservative on purpose: a masked number costs a lookup, a leaked one costs a school's trust.
import { asciiDigits } from "./normalize";

const SECRET_PARAM = /[?&#](?:[\w-]*(?:token|key|sig|signature|secret|password|pass|otp|pin|code|auth|credential)[\w-]*|x-amz-[\w-]+)=/i;
const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// A digit run with the separators people write in phone numbers / ids.
const NUM_RUN = /\+?\d(?:[\d\s\-().]*\d)?/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// PIN / password / OTP spoken of in words, then 4-8 digits close by.
const PIN_WORD = /((?:\bpin\b|\bpasscode\b|\bpassword\b|\botp\b|\bcode\b|رمز|كلم[ةه]\s+(?:ال)?مرور|الرقم\s+السري|كود)[^\d\n]{0,25})(\d{4,8})(?!\d)/giu;

/** Remove phones, emails, PINs/OTPs, national ids and token-bearing URLs. Pure; never throws. */
export function scrubText(input: unknown): string {
  if (typeof input !== "string" || !input) return "";
  let t = asciiDigits(input);
  t = t.replace(URL_RE, (u) => (SECRET_PARAM.test(u) || /\/(?:reset|verify|invite|magic|login)[\w/-]*\/[\w-]{16,}/i.test(u) ? "[link]" : u));
  t = t.replace(EMAIL, "[email]");
  t = t.replace(PIN_WORD, (_m, lead: string) => `${lead}[pin]`);
  t = t.replace(NUM_RUN, (run) => {
    const r = run.trim();
    if (ISO_DATE.test(r)) return run;
    const digits = r.replace(/\D/g, "").length;
    const lead = run.slice(0, run.indexOf(r));
    const tail = run.slice(lead.length + r.length);
    if (digits >= 11 && !r.startsWith("+") && !/[\s\-().]/.test(r)) return `${lead}[id]${tail}`; // a long bare run: national id / card
    if (digits >= (r.startsWith("+") ? 8 : 8)) return `${lead}[phone]${tail}`; // 05xxxxxxxx, +249…, +966…
    if (digits >= 5 && digits <= 7 && !/[\s\-().]/.test(r)) return `${lead}[code]${tail}`; // a login code
    return run;
  });
  return t;
}
