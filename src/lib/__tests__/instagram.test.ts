import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/facebook", () => ({
  getFacebookConfig: async () => ({ pageId: "p", token: "TOKEN" }),
}));

import { sendInstagramPost } from "@/lib/instagram";

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}
let calls: Call[];
// status_code replies per container id, consumed in order; the last one repeats.
let statuses: Record<string, Array<{ status_code: string; status?: string }>>;
let nextId: number;
let publishBehaviour: "ok" | "throw" | "graph-error";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.useFakeTimers();
  process.env.INSTAGRAM_USER_ID_MKAN = "IG1";
  calls = [];
  statuses = {};
  nextId = 1;
  publishBehaviour = "ok";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (method === "HEAD") {
        // The CDN serves a .jpg sibling only for slides named *-has-jpeg.
        return new Response(null, { status: url.pathname.includes("has-jpeg") ? 200 : 403 });
      }
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, path: url.pathname, body });
      if (method === "POST" && url.pathname.endsWith("/IG1/media")) {
        return json({ id: `c${nextId++}` });
      }
      if (method === "POST" && url.pathname.endsWith("/IG1/media_publish")) {
        if (publishBehaviour === "throw") throw new Error("network down");
        if (publishBehaviour === "graph-error") {
          return json({ error: { message: "bad creation id" } }, 400);
        }
        return json({ id: "media-99" });
      }
      const id = url.pathname.split("/").pop() as string;
      const queue = statuses[id] ?? [{ status_code: "FINISHED" }];
      const reply = queue.length > 1 ? queue.shift()! : queue[0];
      return json(reply);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const run = async (urls: string[]) => {
  const p = sendInstagramPost("caption", "mkan", urls);
  await vi.advanceTimersByTimeAsync(200_000);
  return p;
};
const posts = () => calls.filter((c) => c.method === "POST");
const publishCalls = () => calls.filter((c) => c.path.endsWith("/media_publish"));

describe("sendInstagramPost", () => {
  it("publishes one image through a single container", async () => {
    const r = await run(["https://cdn/x.jpg"]);
    expect(r).toMatchObject({ ok: true, externalId: "media-99", published: true });
    expect(posts()[0].body).toMatchObject({ image_url: "https://cdn/x.jpg", caption: "caption" });
    expect(posts()[0].body).not.toHaveProperty("is_carousel_item");
    expect(posts().at(-1)!.body).toMatchObject({ creation_id: "c1" });
  });

  it("builds a carousel: children, then the parent, then publish", async () => {
    const r = await run(["https://cdn/1.jpg", "https://cdn/2.jpg", "https://cdn/3.jpg"]);
    expect(r.ok).toBe(true);
    const bodies = posts().map((c) => c.body!);
    expect(bodies.slice(0, 3)).toEqual([
      expect.objectContaining({ image_url: "https://cdn/1.jpg", is_carousel_item: true }),
      expect.objectContaining({ image_url: "https://cdn/2.jpg", is_carousel_item: true }),
      expect.objectContaining({ image_url: "https://cdn/3.jpg", is_carousel_item: true }),
    ]);
    // Graph does not take captions on carousel children.
    expect(bodies[0]).not.toHaveProperty("caption");
    expect(bodies[3]).toMatchObject({ media_type: "CAROUSEL", children: "c1,c2,c3", caption: "caption" });
    expect(bodies[4]).toMatchObject({ creation_id: "c4" });
  });

  it("sends a video carousel child as media_type VIDEO", async () => {
    await run(["https://cdn/1.jpg", "https://cdn/2.mp4"]);
    expect(posts()[1].body).toMatchObject({ media_type: "VIDEO", video_url: "https://cdn/2.mp4", is_carousel_item: true });
  });

  it("publishes a reel only after the container leaves IN_PROGRESS", async () => {
    statuses.c1 = [{ status_code: "IN_PROGRESS" }, { status_code: "IN_PROGRESS" }, { status_code: "FINISHED" }];
    const r = await run(["https://cdn/clip.mp4"]);
    expect(r).toMatchObject({ ok: true, published: true });
    expect(posts()[0].body).toMatchObject({
      media_type: "REELS",
      video_url: "https://cdn/clip.mp4",
      caption: "caption",
      share_to_feed: true,
    });
    const polls = calls.filter((c) => c.method === "GET");
    expect(polls.length).toBe(3);
    expect(publishCalls()).toHaveLength(1);
  });

  it("surfaces ERROR status and never publishes", async () => {
    statuses.c1 = [{ status_code: "ERROR", status: "Error: 2207026 unsupported video" }];
    const r = await run(["https://cdn/clip.mp4"]);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("ERROR");
    expect(r.error).toContain("2207026");
    expect(r.published).toBe(false);
    expect(publishCalls()).toHaveLength(0);
  });

  it("times out while processing without calling media_publish", async () => {
    statuses.c1 = [{ status_code: "IN_PROGRESS" }];
    const r = await run(["https://cdn/clip.mp4"]);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/still processing after 150s/);
    expect(r.published).toBe(false);
    expect(publishCalls()).toHaveLength(0);
  });

  it("refuses more than 10 items by name, sending nothing", async () => {
    const urls = Array.from({ length: 11 }, (_, i) => `https://cdn/${i}.jpg`);
    const r = await run(urls);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/at most 10.*11/);
    expect(calls).toHaveLength(0);
  });

  it("flags an unanswered media_publish as unknown", async () => {
    publishBehaviour = "throw";
    const r = await run(["https://cdn/x.jpg"]);
    expect(r).toMatchObject({ ok: false, published: true, unknown: true });
  });

  it("an explicit Graph refusal at publish is not unknown", async () => {
    publishBehaviour = "graph-error";
    const r = await run(["https://cdn/x.jpg"]);
    expect(r).toMatchObject({ ok: false, error: "bad creation id" });
    expect(r.unknown).toBeUndefined();
  });

  it("never puts the token in a URL or an error", async () => {
    statuses.c1 = [{ status_code: "ERROR" }];
    const r = await run(["https://cdn/clip.mp4"]);
    expect(JSON.stringify(r)).not.toContain("TOKEN");
  });
});

describe("instagramImageUrl", () => {
  it("swaps a CDN png for its jpg sibling", async () => {
    const { instagramImageUrl } = await import("@/lib/instagram");
    expect(instagramImageUrl("https://cdn.databayt.org/balqalam/social/2026-12/dec-s1/01.png")).toBe(
      "https://cdn.databayt.org/balqalam/social/2026-12/dec-s1/01.jpg",
    );
    expect(instagramImageUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(instagramImageUrl("https://cdn.databayt.org/x/reel.mp4")).toBe("https://cdn.databayt.org/x/reel.mp4");
  });
});

describe("PNG on the CDN", () => {
  it("sends the .jpg sibling when it exists, else the PNG itself", async () => {
    const p = sendInstagramPost("cap", "mkan", [
      "https://cdn.databayt.org/b/has-jpeg/01.png",
      "https://cdn.databayt.org/b/plain/02.png",
    ]);
    await vi.runAllTimersAsync();
    expect((await p).ok).toBe(true);
    const urls = calls.filter((c) => c.body?.is_carousel_item).map((c) => c.body?.image_url);
    expect(urls).toEqual([
      "https://cdn.databayt.org/b/has-jpeg/01.jpg",
      "https://cdn.databayt.org/b/plain/02.png",
    ]);
  });
});
