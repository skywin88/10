import type Hls from "hls.js";

const MAX_PREFETCHED_URLS = 80;
const MAX_PLAYLIST_BYTES = 256 * 1024;
const prefetchedUrls = new Set<string>();
let hlsModulePromise: Promise<typeof Hls> | null = null;

/** Nap va cache constructor hls.js mot lan cho toan phien de khong cho dynamic import moi khi vuot. */
export function loadHlsConstructor(): Promise<typeof Hls> {
  if (!hlsModulePromise) {
    hlsModulePromise = import("hls.js")
      .then((mod) => mod.default)
      .catch((err) => {
        hlsModulePromise = null;
        throw err;
      });
  }
  return hlsModulePromise;
}

function rememberPrefetched(url: string): boolean {
  if (prefetchedUrls.has(url)) return false;
  if (prefetchedUrls.size >= MAX_PREFETCHED_URLS) {
    const oldest = prefetchedUrls.values().next().value;
    if (oldest) prefetchedUrls.delete(oldest);
  }
  prefetchedUrls.add(url);
  return true;
}

function resolveFirstPlaylistEntry(playlistText: string, baseUrl: string): string | null {
  const lines = playlistText.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Tai truoc playlist .m3u8 (va segment dau tien) vao HTTP cache cua trinh duyet
 * de khi nguoi dung vuot sang clip/tap tiep theo se phat ngay gan nhu tuc thi.
 */
export async function prefetchHlsStart(rawUrl: string, signal?: AbortSignal): Promise<void> {
  const url = rawUrl.trim();
  if (!url || !rememberPrefetched(url)) return;
  try {
    const isPlaylist = /\.m3u8(?:$|[?#])/i.test(url) || url.includes("/api/stream/clean-m3u8");
    const res = await fetch(url, {
      method: "GET",
      signal,
      credentials: url.startsWith("/") ? "same-origin" : "omit",
    });
    if (!res.ok) {
      prefetchedUrls.delete(url);
      void res.body?.cancel().catch(() => undefined);
      return;
    }
    if (!isPlaylist) {
      // Chi can lam am cache cho chunk dau neu la tep mp4 truc tiep.
      void res.body?.cancel().catch(() => undefined);
      return;
    }
    const contentLength = Number(res.headers.get("content-length") || "0");
    if (contentLength > MAX_PLAYLIST_BYTES) {
      void res.body?.cancel().catch(() => undefined);
      return;
    }
    const text = await res.text();
    if (signal?.aborted) return;

    const firstEntry = resolveFirstPlaylistEntry(text, res.url || url);
    if (!firstEntry) return;
    if (/\.m3u8(?:$|[?#])/i.test(firstEntry) || firstEntry.includes("/api/stream/clean-m3u8")) {
      await prefetchHlsStart(firstEntry, signal);
      return;
    }
    if (!rememberPrefetched(firstEntry)) return;
    const segRes = await fetch(firstEntry, {
      method: "GET",
      signal,
      credentials: firstEntry.startsWith("/") ? "same-origin" : "omit",
    });
    if (!segRes.ok) {
      prefetchedUrls.delete(firstEntry);
    } else {
      await segRes.arrayBuffer().catch(() => undefined);
    }
  } catch {
    prefetchedUrls.delete(url);
  }
}
