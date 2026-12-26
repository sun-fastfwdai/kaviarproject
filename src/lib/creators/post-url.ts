export type LiveLink = { url: string; platform: "tiktok" | "instagram"; handle: string | null; video: string | null };

const hostOf = (hostname: string) => hostname.replace(/^www\./, "").toLowerCase();
const onHost = (hostname: string, root: string) => hostname === root || hostname.endsWith(`.${root}`);

/** A TikTok or Instagram video link, with the handle and video id when the URL itself has them. */
export function parseLiveLink(raw: string): LiveLink | { error: string } {
  const text = raw.trim();
  let u: URL;
  try { u = new URL(text); } catch { return { error: "Paste the full link, starting with https://" }; }
  if (u.protocol === "http:") u.protocol = "https:";
  if (u.protocol !== "https:") return { error: "Paste the full link, starting with https://" };
  const host = hostOf(u.hostname);
  const tiktok = onHost(host, "tiktok.com"), instagram = onHost(host, "instagram.com");
  if (!tiktok && !instagram) return { error: "Paste a TikTok or Instagram video link." };
  const path = u.pathname.replace(/\/+$/, "");
  const handle = tiktok ? /^\/@([^/]+)/i.exec(path)?.[1] ?? null : /^\/([A-Za-z0-9._]+)\/(?:reel|reels|p|tv)\//i.exec(path)?.[1] ?? null;
  const video = tiktok ? /\/video\/(\d{5,30})/.exec(path)?.[1] ?? null : /\/(?:reel|reels|p|tv)\/([^/]+)/i.exec(path)?.[1] ?? null;
  const who = handle && !/^(reel|reels|p|tv|stories)$/i.test(handle) ? handle.replace(/^@/, "") : null;
  return { url: u.toString(), platform: tiktok ? "tiktok" : "instagram", handle: who, video };
}

/** The video itself. Tracking query strings are ignored, so one post is not shown twice. */
export function videoKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/** Keep the first row for each video. Rows without a URL are kept. */
export function uniqueVideos<T>(rows: T[], urlOf: (row: T) => string | null | undefined, scopeOf?: (row: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const url = urlOf(row);
    const key = url ? `${scopeOf?.(row) ?? ""}|${videoKey(url)}` : "";
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(row);
  }
  return out;
}
