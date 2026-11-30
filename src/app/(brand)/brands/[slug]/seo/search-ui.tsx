import { Icon } from "@/components/icon";
import { ago, num, pct } from "@/lib/format";
import { pctDelta } from "@/lib/growth/trend";
import type { SearchConsole } from "@/lib/google/search-console";
import type { GscAction } from "@/lib/google/search-rules";

/**
 * Store › Health · Google Search: the store's real searches from its own Search Console — clicks, how often it was shown, the share
 * that clicked and where it ranks, against the 28 days before — and the few things those numbers say to do. Each action names the
 * page or the search and opens where it is changed.
 */
const path = (u: string) => { try { const x = new URL(u); return x.pathname === "/" ? x.hostname : x.pathname; } catch { return u; } };
const handleOf = (u: string) => /\/products\/([^/?#]+)/.exec(u)?.[1]?.toLowerCase() ?? null;

function Delta({ now, was, down = false }: { now: number; was: number | null | undefined; down?: boolean }) {
  const d = pctDelta(now, was ?? 0, !down);
  if (!d) return null;
  return <span className={`xs w5 ${d.good == null ? "i3" : d.good ? "c-green" : "c-red"}`}>{d.dir === "down" ? "−" : d.dir === "up" ? "+" : ""}{d.text}</span>;
}

function ActionRow({ a, edit }: { a: GscAction; edit: (page: string) => string | null }) {
  const [icon, title, what, nums, href, label] =
    a.kind === "losing" ? ["trend-down", "Losing clicks", path(a.page), `${num(a.prevClicks)} → ${num(a.clicks)} clicks`, edit(a.page) ?? a.page, edit(a.page) ? "Edit in Shopify" : "Open page"]
    : a.kind === "snippet" ? ["search", "Shown on page one, rarely clicked — rewrite its title and description", path(a.page), `${num(a.impressions)} views · ${pct(a.ctr)} clicked · #${a.position.toFixed(1)}`, edit(a.page) ?? a.page, edit(a.page) ? "Edit in Shopify" : "Open page"]
    : ["target", "Just off page one — a better page for this search can win it", `“${a.query}”`, `${num(a.impressions)} views · #${a.position.toFixed(1)}`, `https://www.google.com/search?q=${encodeURIComponent(a.query)}`, "See who ranks"];
  return (
    <div className="row g10" style={{ padding: "9px 0", borderTop: "1px solid var(--line)" }}>
      <span style={{ width: 30, height: 30, borderRadius: 8, background: a.kind === "losing" ? "#FBEDE6" : "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Icon name={icon as "search"} size={14} color={a.kind === "losing" ? "#B4532A" : "#8B8883"} /></span>
      <span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}>
        <span className="sm w5 i1 ell">{what}</span>
        <span className="xs i3 ell">{title} · {nums}</span>
      </span>
      <a className="btn sm" href={href} target="_blank" rel="noreferrer">{label}<Icon name="external" size={11} /></a>
    </div>
  );
}

export function SearchCard({ g, slug, admin, products }: { g: SearchConsole; slug: string; admin: string | null; products: Record<string, number> }) {
  if (!g.configured) return null;
  const connect = `/api/google/connect?brand=${slug}`;
  const head = (right: React.ReactNode) => (
    <div className="row between g12" style={{ flexWrap: "wrap" }}>
      <span className="row g8"><span className="h3">Google Search</span>{g.data && <span className="xs i3">{g.data.start} – {g.data.end} · {ago(new Date(g.data.at))}</span>}</span>
      {right}
    </div>
  );
  const shell = (body: React.ReactNode) => <div id="search" className="card col g12" style={{ padding: "14px 16px", scrollMarginTop: 16 }}>{body}</div>;

  if (!g.status || g.status === "disconnected") return shell(<>
    {head(<a className="btn dark sm" href={connect}><Icon name="globe" size={12} color="#fff" />Connect Search Console</a>)}
    <span className="sm i3">What people type into Google to find the store, which pages show up, and which to fix first — from the store’s own Search Console.</span>
  </>);
  if (g.status === "needs_reauth") return shell(<>
    {head(<a className="btn dark sm" href={connect}>Sign in again</a>)}
    <span className="sm c-amber">{g.error ?? "Google sign-in has expired"}</span>
  </>);
  if (!g.site) return shell(<>
    {head(<a className="btn sm" href={connect}>Use another Google account</a>)}
    <span className="sm i2">This Google account has no Search Console property for the store{g.sites.length ? ` (it has ${g.sites.slice(0, 3).map((s) => s.replace(/^sc-domain:/, "")).join(", ")})` : ""}.</span>
    <a className="lnk sm" href="https://search.google.com/search-console/welcome" target="_blank" rel="noreferrer">Add the store in Search Console ↗</a>
  </>);
  if (!g.data) return shell(<>{head(<span className="xs i3 row g6"><Icon name="spinner" size={12} className="spin" />Reading Google’s numbers</span>)}</>);

  const d = g.data, t = d.totals, p = d.prev;
  const edit = (u: string) => { const h = handleOf(u), id = h ? products[h] : undefined; return admin && id ? `${admin}/products/${id}` : null; };
  const tile = (label: string, value: string, delta: React.ReactNode) => (
    <div className="col g2" style={{ flex: "1 1 120px" }}><span className="xs i3">{label}</span><span className="row g6" style={{ alignItems: "baseline" }}><span className="h3 tnum">{value}</span>{delta}</span></div>
  );
  return shell(<>
    {head(<a className="xs i3 lnk" href={`https://search.google.com/search-console?resource_id=${encodeURIComponent(d.site)}`} target="_blank" rel="noreferrer">{d.site.replace(/^sc-domain:/, "")} ↗</a>)}
    <div className="row g16" style={{ flexWrap: "wrap" }}>
      {tile("Clicks · 28 days", num(t.clicks), <Delta now={t.clicks} was={p?.clicks} />)}
      {tile("Shown in Google", num(t.impressions), <Delta now={t.impressions} was={p?.impressions} />)}
      {tile("Clicked", pct(t.ctr), <Delta now={t.ctr} was={p?.ctr} />)}
      {tile("Average position", t.position ? `#${t.position.toFixed(1)}` : "—", <Delta now={t.position} was={p?.position} down />)}
    </div>
    {g.actions.length > 0 && <div className="col"><span className="xs i3" style={{ fontWeight: 500, paddingBottom: 2 }}>Do these first</span>{g.actions.map((a, i) => <ActionRow key={i} a={a} edit={edit} />)}</div>}
    {d.queries.length > 0 && <div className="col g4">
      <span className="xs i3" style={{ fontWeight: 500 }}>What people searched</span>
      <div className="col">
        {d.queries.slice(0, 8).map((q) => (
          <div key={q.key} className="row g10" style={{ height: 30, borderTop: "1px solid var(--line)" }}>
            <span className="sm i1 fill ell">{q.key}</span>
            <span className="xs i2 tnum" style={{ width: 70, textAlign: "right" }}>{num(q.clicks)} clicks</span>
            <span className="xs i3 tnum" style={{ width: 80, textAlign: "right" }}>{num(q.impressions)} shown</span>
            <span className="xs i3 tnum" style={{ width: 44, textAlign: "right" }}>#{q.position.toFixed(1)}</span>
          </div>))}
      </div>
    </div>}
  </>);
}
