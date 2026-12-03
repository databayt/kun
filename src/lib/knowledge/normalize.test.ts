import { describe, expect, it } from "vitest";
import { normalizeArabic } from "./normalize";

describe("normalizeArabic", () => {
  it("strips tashkeel and tatweel", () => {
    expect(normalizeArabic("مَدْرَسَةٌ")).toBe("مدرسه");
    expect(normalizeArabic("الـــمدرسة")).toBe("المدرسه");
  });
  it("unifies alef forms, ى and ة", () => {
    expect(normalizeArabic("أحمد إبراهيم آمن")).toBe("احمد ابراهيم امن");
    expect(normalizeArabic("مستشفى")).toBe("مستشفي");
    expect(normalizeArabic("مدرسة")).toBe("مدرسه");
  });
  it("makes variant spellings equal", () => {
    expect(normalizeArabic("إدارة المدرسَة")).toBe(normalizeArabic("اداره المدرسه"));
  });
  it("leaves Latin text, digits and markdown alone", () => {
    expect(normalizeArabic("Hogwarts v2 — `pnpm dev` 24 SAR")).toBe("Hogwarts v2 — `pnpm dev` 24 SAR");
  });
});
