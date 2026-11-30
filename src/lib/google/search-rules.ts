/**
 * What a store's own Google Search numbers say to do. Pure (tested): the inputs are Search Console's rows for the last 28 days and the
 * 28 before. Thresholds are for small stores — a few hundred impressions is already a signal — and every action names the page or
 * the search it is about, with the numbers behind it.
 */
export type GscRow = { key: string; clicks: number; impressions: number; ctr: number; position: number };
export type GscPage = GscRow & { prevClicks: number | null };
export type GscTotals = { clicks: number; impressions: number; ctr: number; position: number };
export type GscData = {
  at: string; site: string; start: string; end: string;
  totals: GscTotals; prev: GscTotals | null; queries: GscRow[]; pages: GscPage[];
};

export type GscAction =
  | { kind: "snippet"; page: string; impressions: number; ctr: number; position: number } // shown on page one, rarely clicked
  | { kind: "almost"; query: string; impressions: number; position: number } // just off page one
  | { kind: "losing"; page: string; clicks: number; prevClicks: number }; // clicks fell against the 28 days before

/** Expected click rate at a position on page one — a conservative floor, under typical published curves. */
export const expectedCtr = (position: number) => (position <= 1.5 ? 0.15 : position <= 3 ? 0.07 : position <= 5 ? 0.04 : position <= 10 ? 0.015 : 0);

export function gscActions(d: GscData, limit = 6): GscAction[] {
  const snippet: GscAction[] = d.pages
    .filter((p) => p.impressions >= 150 && p.position <= 10 && p.ctr < expectedCtr(p.position) * 0.6)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 3)
    .map((p) => ({ kind: "snippet", page: p.key, impressions: p.impressions, ctr: p.ctr, position: p.position }));
  const almost: GscAction[] = d.queries
    .filter((q) => q.impressions >= 50 && q.position > 10 && q.position <= 20)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 3)
    .map((q) => ({ kind: "almost", query: q.key, impressions: q.impressions, position: q.position }));
  const losing: GscAction[] = d.pages
    .filter((p) => p.prevClicks != null && p.prevClicks >= 10 && p.clicks < p.prevClicks * 0.7)
    .sort((a, b) => (b.prevClicks! - b.clicks) - (a.prevClicks! - a.clicks)).slice(0, 3)
    .map((p) => ({ kind: "losing", page: p.key, clicks: p.clicks, prevClicks: p.prevClicks! }));
  // Losing clicks first (money already going), then the cheap wins.
  return [...losing, ...snippet, ...almost].slice(0, limit);
}

/** The Search Console property that is this store: the domain property first, then the https site of any of its hosts. */
export function pickSite(sites: { siteUrl: string; permissionLevel: string }[], hosts: string[]): string | null {
  const ok = sites.filter((s) => s.permissionLevel !== "siteUnverifiedUser");
  const bare = hosts.filter(Boolean).map((h) => h.toLowerCase().replace(/^www\./, ""));
  for (const h of bare) { const d = ok.find((s) => s.siteUrl.toLowerCase() === `sc-domain:${h}`); if (d) return d.siteUrl; }
  for (const h of bare) {
    const u = ok.find((s) => [`https://${h}/`, `https://www.${h}/`, `http://${h}/`, `http://www.${h}/`].includes(s.siteUrl.toLowerCase()));
    if (u) return u.siteUrl;
  }
  return null;
}
