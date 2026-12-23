"use client";
import { useCallback, useEffect, useState } from "react";

type Counts = { places: number; websites: number; emails: number; kbeauty: number; highMatch: number; crawled: number; pending: number; beauty: number; maternity: number };
type Job = { id: string; status: string; limit: number; total: number; done: number; failed: number; currentDomain: string | null; lastError: string | null };
type Status = {
  phase?: string;
  error?: string | null;
  crawlerConnected?: boolean;
  tokenPresent?: boolean;
  tokenHint?: string | null;
  db?: Counts;
  job?: Job | null;
  ingest?: { kept?: number; websites?: number; matched?: number } | null;
};
type Row = {
  id: string; name: string; address: string | null; city: string | null; region: string | null; postcode: string | null;
  phone: string | null; website: string | null; domain: string | null;
  emails: string[]; buyerEmails: string[]; instagram: string | null; brands: string[];
  categoryLabels: string[]; productCategories: string[]; segment: string; crawlStatus: string; crawlError: string | null;
  carriesKbeauty: boolean | null; acceptsNewBrands: boolean | null;
  matchScore: number | null; brandScore: number | null; why: string | null;
  priceMin: number | null; priceMax: number | null; pagesCrawled: number | null;
};
const COLS = "minmax(180px, 1.3fr) 90px minmax(160px, 1.1fr) 120px 110px minmax(140px, 1fr) minmax(180px, 1.2fr) minmax(140px, 1fr) 110px minmax(140px, 1fr) minmax(120px, 1fr) 90px 80px 80px 80px 80px minmax(140px, 1fr)";
const HEADS = ["Store", "List", "Address", "City", "Phone", "Website", "Emails", "Buyer emails", "Instagram", "Categories", "Brands", "Products", "Prices", "K-beauty", "New brands", "Crawl", "Score"];
const dash = (value: string | number | null | undefined) => (value == null || value === "" ? "–" : String(value));
const join = (values: string[] | null | undefined) => (values && values.length ? values.join(", ") : "–");
const prices = (row: Row) => (row.priceMin == null && row.priceMax == null ? "–" : `${row.priceMin ?? "?"}–${row.priceMax ?? "?"}`);
const yes = (value: boolean | null) => (value == null ? "–" : value ? "Yes" : "No");
type Brand = { id: string; name: string; slug: string };
type ListPayload = { counts: Counts; rows: Row[]; total: number; page: number; pages: number; brands: Brand[]; error?: string };

const n = (v: number | null | undefined) => (v == null ? "–" : v.toLocaleString("en-US"));

async function readJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!body) throw new Error(res.ok ? "Retail crawl returned an unreadable reply." : res.statusText);
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

export function RetailersView() {
  const [status, setStatus] = useState<Status | null>(null);
  const [list, setList] = useState<ListPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  const [q, setQ] = useState("");
  const [email, setEmail] = useState(false);
  const [kbeauty, setKbeauty] = useState(false);
  const [crawlStatus, setCrawlStatus] = useState("all");
  const [segment, setSegment] = useState("all");
  const [brandId, setBrandId] = useState("");
  const [page, setPage] = useState(1);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await readJson<Status>("/api/retail/status");
      setStatus(next);
      if (next.error && next.tokenPresent === false) setError(next.error);
    } catch (err) {
      setStatus({ phase: "idle", error: err instanceof Error ? err.message : String(err), tokenPresent: undefined, crawlerConnected: false });
    }
  }, []);

  const refreshList = useCallback(async () => {
    const params = new URLSearchParams({ q, status: crawlStatus, segment, page: String(page) });
    if (email) params.set("email", "1");
    if (kbeauty) params.set("kbeauty", "1");
    if (brandId) params.set("brand", brandId);
    const next = await readJson<ListPayload>(`/api/retail/places?${params}`);
    setList(next);
  }, [q, email, kbeauty, crawlStatus, segment, brandId, page]);

  useEffect(() => {
    let live = true;
    const tick = () => { if (live && !busy) { void refreshStatus(); void refreshList().catch((err) => setError(err instanceof Error ? err.message : String(err))); } };
    const start = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 8000);
    return () => { live = false; window.clearTimeout(start); window.clearInterval(id); };
  }, [refreshStatus, refreshList, busy]);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    try {
      await work();
      setError(null);
      await refreshStatus();
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const counts = list?.counts ?? status?.db;
  const job = status?.job;
  const running = status?.phase === "running" || status?.phase === "stopping" || job?.status === "running" || job?.status === "stopping";
  const tokenMissing = status?.tokenPresent === false;

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "28px 32px", maxWidth: 1680 }}>
        <div className="col g4">
          <h1 className="h1">Retailers</h1>
          <p className="lead">Discover US beauty and maternity stores from Foursquare, crawl public websites, and match them to a brand. Outreach stays manual.</p>
        </div>

        {tokenMissing && <div className="notice amber" role="status">Set FSQ_PLACES_TOKEN from the Foursquare Places Portal, then ingest.</div>}
        {status?.crawlerConnected === false && <div className="notice amber" role="status">Crawl control is not connected on this deployment. The store list still loads from the database. Crawl and ingest need the local crawler.</div>}
        {error && !tokenMissing && status?.crawlerConnected !== false && <div className="notice red" role="status">{error}</div>}
        {status?.error && status.tokenPresent !== false && status.crawlerConnected !== false && status.error !== error && <div className="notice red" role="status">{status.error}</div>}

        <div className="card col g16" style={{ padding: 16 }}>
          <div className="row between g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
            <div className="row g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
              <span className="sm w5">Retailer crawl</span>
              <span className={`pill${running ? " green" : ""}`}>{status?.phase || "idle"}</span>
              <span className="xs i3">{job ? `${job.done + job.failed} / ${job.total}${job.currentDomain ? ` · ${job.currentDomain}` : ""}` : "The crawl job is off."}</span>
            </div>
            <div className="row g8" style={{ flexWrap: "wrap" }}>
              <button type="button" className="btn" disabled={busy !== null || tokenMissing} onClick={() => void run("ingest", async () => { await readJson("/api/retail/ingest", { method: "POST", body: JSON.stringify({ cap: 10_000, segment: "beauty" }) }); })}>Ingest beauty</button>
              <button type="button" className="btn" disabled={busy !== null || tokenMissing} onClick={() => void run("ingest-maternity", async () => { await readJson("/api/retail/ingest", { method: "POST", body: JSON.stringify({ cap: 10_000, segment: "maternity" }) }); })}>Ingest maternity</button>
              <label className="row g6 sm">Limit <input className="input sm" type="number" min={1} max={10000} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 20)} style={{ width: 72 }} /></label>
              {running ? (
                <button type="button" className="btn" disabled={busy !== null || status?.phase === "stopping"} onClick={() => void run("stop", async () => { await readJson("/api/retail/stop", { method: "POST", body: "{}" }); })}>{status?.phase === "stopping" ? "Stopping…" : "Stop"}</button>
              ) : (
                <button type="button" className="btn dark" disabled={busy !== null} onClick={() => void run("start", async () => { await readJson("/api/retail/start", { method: "POST", body: JSON.stringify({ limit }) }); })}>Crawl sites</button>
              )}
            </div>
          </div>
          <div className="row g12" style={{ flexWrap: "wrap" }}>
            {([["Places", counts?.places], ["Beauty", counts?.beauty], ["Maternity", counts?.maternity], ["Websites", counts?.websites], ["Emails", counts?.emails], ["K-beauty", counts?.kbeauty], ["High match", counts?.highMatch]] as [string, number | undefined][]).map(([label, value]) => (
              <div key={label} className="col g4" style={{ minWidth: 100 }}>
                <span className="xs i3">{label}</span>
                <span className="h1 tnum">{n(value)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g8" style={{ padding: 16, flexWrap: "wrap" }}>
            <input className="input sm" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, city, or domain" aria-label="Search retailers" style={{ width: 240 }} />
            <select className="input sm" value={segment} onChange={(e) => { setSegment(e.target.value); setPage(1); }} aria-label="Store list">
              <option value="all">All lists</option>
              <option value="beauty">Beauty</option>
              <option value="maternity">Maternity</option>
            </select>
            <select className="input sm" value={crawlStatus} onChange={(e) => { setCrawlStatus(e.target.value); setPage(1); }} aria-label="Crawl status">
              <option value="all">All crawl states</option>
              <option value="pending">Pending</option>
              <option value="crawled">Crawled</option>
              <option value="failed">Failed</option>
              <option value="blocked">Blocked</option>
              <option value="skipped">Skipped</option>
            </select>
            <label className="row g6 sm"><input type="checkbox" checked={email} onChange={(e) => { setEmail(e.target.checked); setPage(1); }} /> Email only</label>
            <label className="row g6 sm"><input type="checkbox" checked={kbeauty} onChange={(e) => { setKbeauty(e.target.checked); setPage(1); }} /> K-beauty</label>
            <select className="input sm" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Match brand">
              <option value="">Match a brand</option>
              {(list?.brands ?? []).map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
            </select>
            <button type="button" className="btn sm" disabled={!brandId || busy !== null} onClick={() => void run("match", async () => { await readJson("/api/retail/match", { method: "POST", body: JSON.stringify({ brandId }) }); })}>Score brand</button>
            <a className="btn sm" href={`/api/retail/csv${brandId ? `?brand=${brandId}` : ""}`}>Export CSV</a>
          </div>

          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 2200 }}>
              <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 16px", minHeight: 36, alignItems: "center", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
                {HEADS.map((h) => <span key={h} className="xs i3">{h}</span>)}
              </div>
              {(list?.rows ?? []).map((row) => (
                <div key={row.id} style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "8px 16px", minHeight: 56, alignItems: "start", borderBottom: "1px solid var(--line)" }}>
                  <span className="col" style={{ minWidth: 0 }}>
                    <span className="sm w5">{row.name}</span>
                    <span className="xs i3">{row.domain || "No domain"}</span>
                  </span>
                  <span className="xs">{row.segment}</span>
                  <span className="xs i2">{[row.address, row.postcode].filter(Boolean).join(" ") || "–"}</span>
                  <span className="xs i2">{[row.city, row.region].filter(Boolean).join(", ") || "–"}</span>
                  <span className="xs">{dash(row.phone)}</span>
                  <span className="xs">{row.website ? <a href={row.website} target="_blank" rel="noreferrer">{row.website}</a> : "–"}</span>
                  <span className="xs">{join(row.emails)}</span>
                  <span className="xs">{join(row.buyerEmails)}</span>
                  <span className="xs">{row.instagram ? `@${row.instagram.replace(/^@/, "")}` : "–"}</span>
                  <span className="xs">{join(row.categoryLabels)}</span>
                  <span className="xs">{join(row.brands)}</span>
                  <span className="xs">{join(row.productCategories)}</span>
                  <span className="xs tnum">{prices(row)}</span>
                  <span className="xs">{yes(row.carriesKbeauty)}</span>
                  <span className="xs">{yes(row.acceptsNewBrands)}</span>
                  <span className="xs">{row.crawlStatus}{row.pagesCrawled ? ` · ${row.pagesCrawled}p` : ""}{row.crawlError ? ` · ${row.crawlError}` : ""}</span>
                  <span className="sm tnum">{row.brandScore ?? row.matchScore ?? "–"}{row.why ? <span className="xs i3" style={{ display: "block" }}>{row.why}</span> : null}</span>
                </div>
              ))}
              {list && list.rows.length === 0 && <span className="sm i3" style={{ display: "block", padding: 16 }}>No retailers yet. Ingest Foursquare places to start.</span>}
            </div>
          </div>
          <div className="row between" style={{ padding: "10px 16px" }}>
            <button type="button" className="btn sm" disabled={!list || list.page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>Previous</button>
            <span className="xs i3">{list ? `${list.page} / ${list.pages}` : ""}</span>
            <button type="button" className="btn sm" disabled={!list || list.page >= list.pages} onClick={() => setPage((n) => n + 1)}>Next</button>
          </div>
        </div>
        <p className="xs i3">Place data © Foursquare, Apache 2.0. Crawl only public pages and skip sites that block the bot.</p>
      </div>
    </div>
  );
}
