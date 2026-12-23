"use client";
import { useCallback, useEffect, useState, type CSSProperties } from "react";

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
type Brand = { id: string; name: string; slug: string };
type ListPayload = { counts: Counts; rows: Row[]; total: number; page: number; pages: number; pageSize?: number; brands: Brand[]; error?: string };

const n = (v: number | null | undefined) => (v == null ? "–" : v.toLocaleString("en-US"));
const dash = (value: string | number | null | undefined) => (value == null || value === "" ? "–" : String(value));
const location = (row: Row) => [row.city, row.region].filter(Boolean).join(", ") || "–";
const street = (row: Row) => [row.address, row.postcode].filter(Boolean).join(" ") || "";
const firstEmail = (row: Row) => row.emails[0] || row.buyerEmails[0] || "";
const extraEmails = (row: Row) => Math.max(0, row.emails.length + row.buyerEmails.length - (firstEmail(row) ? 1 : 0));
const ig = (value: string | null) => (value ? `@${value.replace(/^@/, "")}` : "");
const host = (row: Row) => row.domain || (row.website ? row.website.replace(/^https?:\/\//, "").replace(/\/$/, "") : "");
const scoreOf = (row: Row) => row.brandScore ?? row.matchScore;
const cell: CSSProperties = { padding: "10px 12px", verticalAlign: "top", borderBottom: "1px solid var(--line)", minWidth: 0 };
const head: CSSProperties = { ...cell, padding: "8px 12px", background: "var(--tray)", color: "var(--ink-3)", fontWeight: 500, whiteSpace: "nowrap", textAlign: "left" };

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
  const [openId, setOpenId] = useState<string | null>(null);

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
    const id = window.setInterval(tick, 2500);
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
  const showScore = Boolean(brandId) || (list?.rows ?? []).some((row) => scoreOf(row) != null);
  const pageSize = list?.pageSize ?? 40;
  const colCount = showScore ? 7 : 6;
  const from = list ? (list.page - 1) * pageSize + (list.rows.length ? 1 : 0) : 0;
  const to = list ? (list.page - 1) * pageSize + list.rows.length : 0;

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "28px 32px", maxWidth: 1280 }}>
        <div className="col g4">
          <h1 className="h1">Retailers</h1>
          <p className="lead">US beauty and maternity stores from Foursquare. Open a row for categories and crawl details.</p>
        </div>

        {tokenMissing && <div className="notice amber" role="status">Set FSQ_PLACES_TOKEN from the Foursquare Places Portal, then ingest.</div>}
        {status?.crawlerConnected === false && <div className="notice amber" role="status">Crawl control is not connected. The store list still loads from the database.</div>}
        {error && !tokenMissing && status?.crawlerConnected !== false && <div className="notice red" role="status">{error}</div>}
        {status?.error && status.tokenPresent !== false && status.crawlerConnected !== false && status.error !== error && <div className="notice red" role="status">{status.error}</div>}

        <div className="card col g16" style={{ padding: 16 }}>
          <div className="row between g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
            <div className="row g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
              <span className={`pill${running ? " green" : ""}`}>{status?.phase || "idle"}</span>
              <span className="xs i3">{job ? `${job.done + job.failed} / ${job.total}${job.currentDomain ? ` · ${job.currentDomain}` : ""}` : "Crawl is off."}</span>
            </div>
            <div className="row g8" style={{ flexWrap: "wrap" }}>
              <button type="button" className="btn sm" disabled={busy !== null || tokenMissing} onClick={() => void run("ingest", async () => { await readJson("/api/retail/ingest", { method: "POST", body: JSON.stringify({ cap: 1_000_000, segment: "beauty" }) }); })}>Ingest beauty</button>
              <button type="button" className="btn sm" disabled={busy !== null || tokenMissing} onClick={() => void run("ingest-maternity", async () => { await readJson("/api/retail/ingest", { method: "POST", body: JSON.stringify({ cap: 1_000_000, segment: "maternity" }) }); })}>Ingest maternity</button>
              <label className="row g6 sm">Limit <input className="input sm" type="number" min={1} max={10000} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 20)} style={{ width: 72 }} /></label>
              {running ? (
                <button type="button" className="btn sm" disabled={busy !== null || status?.phase === "stopping"} onClick={() => void run("stop", async () => { await readJson("/api/retail/stop", { method: "POST", body: "{}" }); })}>{status?.phase === "stopping" ? "Stopping…" : "Stop"}</button>
              ) : (
                <button type="button" className="btn dark sm" disabled={busy !== null} onClick={() => void run("start", async () => { await readJson("/api/retail/start", { method: "POST", body: JSON.stringify({ limit }) }); })}>Crawl sites</button>
              )}
            </div>
          </div>
          <div className="row g16" style={{ flexWrap: "wrap" }}>
            {([
              ["Places", counts?.places],
              ["Beauty", counts?.beauty],
              ["Maternity", counts?.maternity],
              ["Websites", counts?.websites],
              ["Emails", counts?.emails],
              ...(counts?.kbeauty ? [["K-beauty", counts.kbeauty] as [string, number]] : []),
              ...(counts?.highMatch ? [["High match", counts.highMatch] as [string, number]] : []),
            ] as [string, number | undefined][]).map(([label, value]) => (
              <div key={label} className="col g4" style={{ minWidth: 88 }}>
                <span className="xs i3">{label}</span>
                <span className="h1 tnum">{n(value)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g8" style={{ padding: 16, flexWrap: "wrap" }}>
            <input className="input sm" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, city, or domain…" aria-label="Search retailers" style={{ width: 240 }} />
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
            <a className="btn sm" href={`/api/retail/csv${brandId ? `?brand=${encodeURIComponent(brandId)}` : ""}`}>Export CSV</a>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: showScore ? "20%" : "24%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: showScore ? "18%" : "20%" }} />
                <col style={{ width: "20%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: showScore ? "9%" : "11%" }} />
                {showScore && <col style={{ width: "8%" }} />}
              </colgroup>
              <thead>
                <tr>
                  <th style={head}>Store</th>
                  <th style={head}>List</th>
                  <th style={head}>Location</th>
                  <th style={head}>Contact</th>
                  <th style={head}>Web</th>
                  <th style={head}>Status</th>
                  {showScore && <th style={head}>Score</th>}
                </tr>
              </thead>
              <tbody>
                {(list?.rows ?? []).map((row) => {
                  const open = openId === row.id;
                  const emailText = firstEmail(row);
                  const more = extraEmails(row);
                  return (
                    <FragmentRow key={row.id} open={open} colSpan={colCount} onToggle={() => setOpenId(open ? null : row.id)} row={row} emailText={emailText} more={more} showScore={showScore} />
                  );
                })}
              </tbody>
            </table>
            {list && list.rows.length === 0 && <span className="sm i3" style={{ display: "block", padding: 16 }}>No retailers match these filters.</span>}
          </div>
          <div className="row between" style={{ padding: "10px 16px" }}>
            <button type="button" className="btn sm" disabled={!list || list.page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>Previous</button>
            <span className="xs i3">{list ? `${from.toLocaleString("en-US")}–${to.toLocaleString("en-US")} of ${list.total.toLocaleString("en-US")}` : ""}</span>
            <button type="button" className="btn sm" disabled={!list || list.page >= list.pages} onClick={() => setPage((n) => n + 1)}>Next</button>
          </div>
        </div>
        <p className="xs i3">Place data © Foursquare, Apache 2.0. Crawl only public pages and skip sites that block the bot.</p>
      </div>
    </div>
  );
}

function FragmentRow({ open, colSpan, onToggle, row, emailText, more, showScore }: {
  open: boolean; colSpan: number; onToggle: () => void; row: Row; emailText: string; more: number; showScore: boolean;
}) {
  return (
    <>
      <tr style={{ background: open ? "var(--tray)" : undefined }}>
        <td style={cell}>
          <button type="button" className="col" onClick={onToggle} aria-expanded={open} aria-controls={`retail-detail-${row.id}`} style={{ background: "none", border: 0, padding: 0, textAlign: "left", cursor: "pointer", minWidth: 0, width: "100%" }}>
            <span className="sm w5 ell">{row.name}</span>
            <span className="xs i3 ell">{row.domain || "No website"}</span>
          </button>
        </td>
        <td style={cell}><span className="xs">{row.segment === "maternity" ? "Maternity" : "Beauty"}</span></td>
        <td style={cell}>
          <span className="xs ell" style={{ display: "block" }}>{location(row)}</span>
          {street(row) ? <span className="xs i3 ell" style={{ display: "block" }}>{street(row)}</span> : null}
        </td>
        <td style={cell}>
          <span className="xs ell" style={{ display: "block" }}>{dash(row.phone)}</span>
          {emailText ? <a className="xs ell" style={{ display: "block" }} href={`mailto:${emailText}`} onClick={(e) => e.stopPropagation()} title={[...row.emails, ...row.buyerEmails].join(", ")}>{emailText}{more ? ` +${more}` : ""}</a> : <span className="xs i3">–</span>}
        </td>
        <td style={cell}>
          {row.website ? <a className="xs ell" style={{ display: "block" }} href={row.website} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={row.website}>{host(row)}</a> : <span className="xs i3">–</span>}
          {ig(row.instagram) ? <span className="xs i3 ell" style={{ display: "block" }}>{ig(row.instagram)}</span> : null}
        </td>
        <td style={cell}><span className="xs">{row.crawlStatus}</span></td>
        {showScore && <td style={cell}><span className="sm tnum">{scoreOf(row) ?? "–"}</span></td>}
      </tr>
      {open && (
        <tr>
          <td id={`retail-detail-${row.id}`} colSpan={colSpan} style={{ ...cell, background: "var(--tray)" }}>
            <div className="row g16" style={{ flexWrap: "wrap" }}>
              <Detail label="Categories" value={row.categoryLabels.join(", ")} />
              <Detail label="Buyer emails" value={row.buyerEmails.join(", ")} />
              <Detail label="Brands" value={row.brands.join(", ")} />
              <Detail label="Products" value={row.productCategories.join(", ")} />
              <Detail label="Prices" value={row.priceMin == null && row.priceMax == null ? "" : `${row.priceMin ?? "?"}–${row.priceMax ?? "?"}`} />
              <Detail label="K-beauty" value={row.carriesKbeauty == null ? "" : row.carriesKbeauty ? "Yes" : "No"} />
              <Detail label="New brands" value={row.acceptsNewBrands == null ? "" : row.acceptsNewBrands ? "Yes" : "No"} />
              <Detail label="Crawl" value={[row.crawlStatus, row.pagesCrawled ? `${row.pagesCrawled} pages` : "", row.crawlError].filter(Boolean).join(" · ")} />
              {row.why ? <Detail label="Why" value={row.why} /> : null}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="col g4" style={{ minWidth: 140, maxWidth: 280 }}>
      <span className="xs i3">{label}</span>
      <span className="xs">{value || "–"}</span>
    </div>
  );
}
