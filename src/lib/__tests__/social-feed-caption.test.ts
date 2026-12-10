import { describe, expect, it } from "vitest";

import { checkCraft } from "@/lib/craft";
import { checkCraft as checkMjs } from "../../../scripts/lib/craft.mjs";
import { socialCaption } from "@/lib/social-publish";

// Facebook and Instagram bodies never carry a link; they end with the brand's
// WhatsApp number as plain text. Other channels keep their links.

const WA =
  "https://wa.me/249504559207?text=" +
  encodeURIComponent("أريد تجربة النظام لمدرستي (DEC-V1-FB)").repeat(3);
const BODY = `ليلة النتيجة ليلة عادية.\n\nللتواصل:\n${WA}\n\n(قصة تمثيلية.)`;

describe("socialCaption", () => {
  it("strips a long wa.me link and appends the number", () => {
    const out = socialCaption("balqalam", "facebook", BODY);
    expect(out).not.toMatch(/https?:|wa\.me|%/);
    expect(out).not.toMatch(/للتواصل:/);
    expect(out).not.toMatch(/\n{3,}/);
    expect(out.endsWith("\n\nواتساب: +250 780 984 777")).toBe(true);
    expect(out).toContain("(قصة تمثيلية.)");
  });
  it("handles schemeless wa.me and instagram", () => {
    const out = socialCaption("balqalam", "instagram", "راسلنا wa.me/249504559207 الآن");
    expect(out).not.toMatch(/wa\.me/);
    expect(out).toContain("واتساب: +250 780 984 777");
  });
  it("does not duplicate the number", () => {
    const out = socialCaption("balqalam", "facebook", "كلمنا على 0780984777");
    expect(out).toBe("كلمنا على 0780984777");
    const spaced = socialCaption("balqalam", "facebook", "كلمنا 0780 984 777");
    expect(spaced.match(/984/g)).toHaveLength(1);
  });
  it("adds no number line for a brand without one", () => {
    const out = socialCaption("sijillee", "facebook", "نص https://mkan.databayt.org/x");
    expect(out).toBe("نص");
  });
  it("keeps links on other channels", () => {
    const out = socialCaption("balqalam", "linkedin", "see https://balqalam.com/a");
    expect(out).toContain("https://balqalam.com/a");
    expect(out).toContain("utm_source=linkedin");
    expect(out).not.toContain("واتساب");
  });
});

describe("feed caption lint warnings", () => {
  const rules = (ar: string, channel: string) =>
    checkCraft({ ar, channel }).map((f) => f.rule);

  it("fires caption-long over 300 chars on facebook/instagram only", () => {
    const long = "كلمة ".repeat(70);
    expect(rules(long, "facebook")).toContain("caption-long");
    expect(rules(long, "instagram")).toContain("caption-long");
    expect(rules(long, "linkedin")).not.toContain("caption-long");
  });
  it("fires on a hook over 125 chars", () => {
    const hook = "ا".repeat(126);
    expect(rules(`${hook}\nسطر`, "facebook")).toContain("hook-too-long-for-feed");
    expect(rules(`قصير\n${hook}`, "facebook")).not.toContain("hook-too-long-for-feed");
  });
  it("fires on any URL and stays a warning", () => {
    for (const t of ["https://x.com/a", "wa.me/249504559207", "balqalam.com/a"]) {
      const f = checkCraft({ ar: `نص ${t}`, channel: "facebook" }).find(
        (x) => x.rule === "link-in-feed-caption",
      );
      expect(f?.severity).toBe("warn");
    }
    expect(rules("نص https://x.com/a", "x")).not.toContain("link-in-feed-caption");
  });
  it("matches the .mjs mirror", () => {
    const ar = `${"ا".repeat(130)}\n${"كلمة ".repeat(70)} wa.me/1`;
    expect(checkCraft({ ar, channel: "facebook" })).toEqual(
      checkMjs({ ar, channel: "facebook" }),
    );
  });
});
