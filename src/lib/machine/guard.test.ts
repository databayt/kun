import { describe, expect, it } from "vitest";
import { COMMISSION, CRM_ID, refusePublic } from "./guard";

// The same cases as the self-test in .claude/scripts/lib/public-guard.mjs — keep the two in step.
const allowedCases: [string, string][] = [
  ["plain sentence", "Send the follow-up list to the schools."],
  ["ISO dates", "Sprint 3 runs 2026-12-06 to 2026-12-19."],
  ["issue refs", "After hogwarts#412 and #7, see databayt/kun#201."],
  [
    "sha256 hash",
    "sha256: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  ],
  ["short commit sha", "Fixed in 47319f3."],
  ["price", "Quote 24 SAR per student, 6,000 SAR minimum."],
  [
    "CDN link",
    "See https://cdn.databayt.org/catalog/grade-1/book.pdf for the file.",
  ],
  ["UUID", "Record 3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14 is the school."],
  [
    "CRM id with long digit tail",
    "crm=twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-123456789012",
  ],
  [
    "databayt email",
    "Ask hi@databayt.org or 12345+abdout@users.noreply.github.com.",
  ],
  ["one blockquote line", "> a single quoted line is fine"],
  ["Arabic text", "قائمة المتابعة اليومية للمدارس"],
  [
    "the kun block itself",
    "Sprint 3 · sales · Hogwarts: schools that pay.\n<!-- kun: task=s3-sales-1; repos=; items=; after=; formula=sales.followup.today; weight=2; due=; crm=twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14 -->",
  ],
  ["a dated heading with time", "Meeting on 2026-11-30 at 10:42."],
  ["env var name without value", "Set GITHUB_TOKEN in the environment."],
];

const refusedCases: [string, string, string?][] = [
  ["international phone", "Call +249 91 234 5678 today."],
  ["compact international phone", "WhatsApp +250788123456"],
  ["local nine-digit run", "Number is 0912345678."],
  ["spaced local phone", "Call 0912 345 678."],
  ["private email", "Mail ahmed@gmail.com about it."],
  ["blockquote of two lines", "> hello\n> how are you"],
  ["whatsapp bracket stamp", "[12/11/2026, 10:42] Ahmed: ok"],
  ["whatsapp dash stamp", "12/11/2026, 10:42 - Ahmed: ok"],
  ["github token", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789"],
  ["sk key", "key sk-ant-abcdefghijklmnopqrstuvwxyz0123"],
  ["aws key", "AKIAIOSFODNN7EXAMPLE"],
  ["private key header", "-----BEGIN RSA PRIVATE KEY-----"],
  ["name=value secret", "STRIPE_SECRET=abcdefghijklmnop"],
  ["commission in title", "x", "Agree commission with the broker"],
  ["arabic commission", "نسبة عمولة ١٠٪"],
  ["revenue share", "a 10% of the first-year revenue deal"],
];

describe("refusePublic", () => {
  it.each(allowedCases)("passes: %s", (_n, body) => {
    expect(refusePublic({ title: "A title", body })).toBeNull();
  });
  it.each(refusedCases)("refuses: %s", (_n, body, title) => {
    expect(typeof refusePublic({ title: title ?? "A title", body })).toBe(
      "string",
    );
  });
  it("never echoes the value in full", () => {
    const r = refusePublic({ title: "", body: "Call +249 91 234 5678" });
    expect(r).not.toBeNull();
    expect(r).not.toContain("249 91 234 5678");
  });
  it("masks to the first and last two characters", () => {
    expect(refusePublic({ body: "Mail ahmed@gmail.com about it." })).toBe(
      "It has an email address (ah…om); only databayt.org addresses may be public.",
    );
  });
  it("answers null with no arguments", () => {
    expect(refusePublic()).toBeNull();
  });
  it("CRM_ID shape", () => {
    expect(
      CRM_ID.test("twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14"),
    ).toBe(true);
    expect(CRM_ID.test("twenty:Company:abc")).toBe(false);
    expect(CRM_ID.test("Acme School")).toBe(false);
    expect(COMMISSION.test("Commission")).toBe(true);
  });
});
