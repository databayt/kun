// Download a publicly reachable media URL into memory — for lanes whose upload
// API wants the bytes (LinkedIn Images, X media upload), unlike Graph which
// pulls the URL itself. Images only; videos stream (see youtube.ts).

export interface FetchedMedia {
  bytes: Uint8Array;
  contentType: string;
}

export async function fetchImageBytes(
  url: string,
  maxBytes = 5 * 1024 * 1024,
): Promise<
  { ok: true; media: FetchedMedia } | { ok: false; error: string }
> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { ok: false, error: `media fetch answered ${res.status}` };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      return {
        ok: false,
        error: `image is ${bytes.byteLength} bytes, over the ${maxBytes} byte limit`,
      };
    }
    return {
      ok: true,
      media: {
        bytes,
        contentType: res.headers.get("content-type")?.split(";")[0] || "image/jpeg",
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "media fetch failed",
    };
  }
}
