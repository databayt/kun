import { describe, expect, it } from "vitest";
import { findSecrets, redact, SECRET_PATTERNS } from "./redact";

const planted = {
  anthropic: "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEf",
  openai: "sk-proj-AbCdEfGhIjKlMnOpQrStUv123456",
  github: "ghp_" + "a1B2c3D4e5".repeat(4),
  githubPat: "github_pat_" + "A1b2C3d4E5".repeat(4),
  slack: "xoxb-1234567890-abcdefghij",
  aws: "AKIAIOSFODNN7EXAMPLE",
  google: "AIza" + "SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q".slice(0, 35),
  stripe: "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpM",
  pg: "postgresql://neondb_owner:npg_Sup3rSecret@ep-cool-123.neon.tech/db?sslmode=require",
};

describe("redact", () => {
  for (const [name, secret] of Object.entries(planted)) {
    it(`redacts and finds ${name}`, () => {
      const text = `use this: ${secret} then continue`;
      expect(findSecrets(text).length).toBeGreaterThan(0);
      const r = redact(text);
      expect(r.text).not.toContain(secret);
      expect(r.text).toContain("[redacted]");
      expect(r.count).toBeGreaterThan(0);
      expect(findSecrets(r.text)).toEqual([]);
    });
  }

  it("keeps the user and host of a database url, drops the password", () => {
    const r = redact(planted.pg);
    expect(r.text).toBe("postgresql://neondb_owner:[redacted]@ep-cool-123.neon.tech/db?sslmode=require");
    expect(findSecrets(planted.pg)).toContain("database-url-password");
  });

  it("redacts KEY=value and JSON assignments, keeping the name", () => {
    const r = redact('STRIPE_SECRET_KEY=whsec_abc123def\n{"token": "hunter two", "api_key":"abcdef123456"}\nDATABASE_URL=foo-bar-baz');
    expect(r.text).toBe('STRIPE_SECRET_KEY=[redacted]\n{"token": "[redacted]", "api_key":"[redacted]"}\nDATABASE_URL=[redacted]');
    expect(r.count).toBe(4);
    expect(findSecrets(r.text)).toEqual([]);
  });

  it("redacts a PEM block, also when truncated", () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nIBAAKCAQEA\n-----END RSA PRIVATE KEY-----";
    expect(redact(`k:\n${pem}\nafter`).text).toBe("k:\n[redacted]\nafter");
    expect(redact("-----BEGIN PRIVATE KEY-----\nMIIE").text).toBe("[redacted]");
  });

  it("is idempotent", () => {
    const once = redact(`TOKEN=abcdefgh and ${planted.anthropic} and ${planted.pg}`);
    const twice = redact(once.text);
    expect(twice.text).toBe(once.text);
    expect(twice.count).toBe(0);
  });

  it("leaves ordinary text, Arabic, emails, phones and plain numbers unchanged", () => {
    const texts = [
      "Write a proposal for the school and send it by Friday.",
      "اكتب عرض سعر لمدرسة الإبداع وأرسله إلى د. سمية قبل يوم الخميس",
      "Email ali@example.com or call +250 788 123 456 about the invoice",
      "set max_tokens: 100000 and password reset flow, token budget is low",
      "see https://github.com/databayt/kun/issues/237 and sk-learn docs",
    ];
    for (const t of texts) {
      expect(redact(t)).toEqual({ text: t, count: 0 });
      expect(findSecrets(t)).toEqual([]);
    }
  });

  it("exports the patterns", () => {
    expect(SECRET_PATTERNS.length).toBeGreaterThanOrEqual(10);
  });
});
