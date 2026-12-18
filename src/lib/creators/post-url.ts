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
