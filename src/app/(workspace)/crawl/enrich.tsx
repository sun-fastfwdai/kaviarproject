"use client";
import { useCallback, useEffect, useState } from "react";

type Source = "crawl" | "affiliate";
type Row = {
  creatorId: string;
  username: string;
  name: string;
  followers: number | null;
  hasEmail: boolean;
  pulledAt: string | null;
  labeledAt: string | null;
  category: string;
  tags: string[];
  keywords: string[];
  city: string;
  metro: string;
  region: string;
  videosSeen: number;
};
type Job = {
  id: string;
  source: Source;
  status: string;
  total: number;
  done: number;
  failed: number;
  currentUsername: string | null;
  lastError: string | null;
  concurrency: number;
};
type Payload = {
  counts: { total: number; enriched: number; email: number };
  rows: Row[];
  total: number;
  toEnrich: number;
  page: number;
  pages: number;
  job: Job | null;
  error?: string;
};

const when = (value: string | null) => (value ? new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Never");

export function EnrichPanel() {
  const [source, setSource] = useState<Source>("crawl");
  const [enriched, setEnriched] = useState<"all" | "yes" | "no">("no");
  const [emailOnly, setEmailOnly] = useState(true);
  const [before, setBefore] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [workers, setWorkers] = useState(48);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ source, enriched, email: emailOnly ? "1" : "0", page: "1" });
    if (q.trim()) params.set("q", q.trim());
    if (before) params.set("before", new Date(before).toISOString());
    const res = await fetch(`/api/crawl/enrich?${params}`);
    const body = await res.json() as Payload;
    if (!res.ok) throw new Error(body.error || res.statusText);
    setData(body);
    setJob(body.job);
    if (body.job?.concurrency) setWorkers(Math.max(1, Math.min(48, body.job.concurrency)));
    setError(null);
  }, [source, enriched, emailOnly, before, q]);

  useEffect(() => {
    let live = true;
    let inflight = false;
    const tick = () => {
      if (!live || inflight) return;
      inflight = true;
      void load().catch((err) => setError(err instanceof Error ? err.message : String(err))).finally(() => { inflight = false; });
    };
    tick();
    const id = window.setInterval(tick, 8000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [load]);

  useEffect(() => {
    let live = true;
    let inflight = false;
    const tick = async () => {
      if (!live || inflight) return;
      inflight = true;
      try {
        const res = await fetch("/api/crawl/enrich?job=1");
        const body = await res.json() as { job?: Job | null; error?: string };
        if (!live || !res.ok) return;
        setJob(body.job ?? null);
        if (body.job?.concurrency) setWorkers(Math.max(1, Math.min(48, body.job.concurrency)));
      } catch {
        /* The full list refresh reports load errors. */
      } finally {
        inflight = false;
      }
    };
    void tick();
    const id = window.setInterval(() => { void tick(); }, 5000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, []);

  const running = job?.status === "queued" || job?.status === "running" || job?.status === "stopping";
  const finished = (job?.done ?? 0) + (job?.failed ?? 0);
  const toEnrich = data?.toEnrich ?? 0;
  const total = job?.total || toEnrich;
  const pct = total > 0 ? Math.min(100, Math.round((finished / total) * 100)) : 0;
  const stopped = job?.status === "done" && total > 0 && finished < total;

  const start = async () => {
    setBusy(true);
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/crawl/enrich", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source, q: q.trim(), emailOnly, enriched, before: before ? new Date(before).toISOString() : null, concurrency: workers }),
      });
      const body = await res.json() as { job?: Job | null; error?: string };
      if (!res.ok) throw new Error(body.error || res.statusText);
      if (body.job) setJob(body.job);
      void load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setStarting(false);
    }
  };

  const scale = async (next: number) => {
    const value = Math.max(1, Math.min(48, Math.floor(next) || 16));
    setWorkers(value);
    if (!running) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/crawl/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "scale", concurrency: value }) });
      const body = await res.json().catch(() => ({})) as { job?: Job | null; error?: string };
      if (!res.ok) throw new Error(body.error || res.statusText);
      if (body.job) setJob(body.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/crawl/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "stop" }) });
      const body = await res.json().catch(() => ({})) as { job?: Job | null; error?: string };
      if (!res.ok) throw new Error(body.error || res.statusText);
      if (body.job) setJob(body.job);
      void load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ overflow: "hidden" }}>
      <div className="row between" style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div className="col g2">
          <span className="sm w5">Page enrich</span>
          <span className="xs i3">Pull recent videos, save caption data, and label creators already in the database.</span>
        </div>
        <span className="seg" role="tablist" aria-label="Creator source">
          {(["crawl", "affiliate"] as const).map((item) => (
            <button key={item} type="button" role="tab" aria-selected={source === item} className={`o${source === item ? " on" : ""}`} onClick={() => setSource(item)}>{item === "crawl" ? "Crawl" : "Affiliate"}</button>
          ))}
        </span>
      </div>

      <div className="row g12" style={{ padding: 16, flexWrap: "wrap" }}>
        {([["Creators", data?.counts.total], ["Enriched", data?.counts.enriched], ["With email", data?.counts.email], ["To enrich", data?.toEnrich]] as [string, number | undefined][]).map(([label, value]) => (
          <div key={label} className="col g4" style={{ minWidth: 100 }}>
            <span className="xs i3">{label}</span>
            <span className="h1 tnum">{value == null ? "–" : value.toLocaleString("en-US")}</span>
          </div>
        ))}
      </div>

      <div className="row g8" style={{ padding: "0 16px 12px", flexWrap: "wrap" }}>
        <input className="input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search handle or keyword" aria-label="Search handle or keyword" style={{ width: 220 }} />
        <select className="input sm" value={enriched} onChange={(e) => setEnriched(e.target.value as "all" | "yes" | "no")} aria-label="Enrich status">
          <option value="no">Not enriched</option>
          <option value="yes">Enriched</option>
          <option value="all">All</option>
        </select>
        <label className="row g6 sm"><input type="checkbox" checked={emailOnly} onChange={(e) => setEmailOnly(e.target.checked)} /> Email only</label>
        <label className="row g6 sm">Last enrich before <input className="input sm" type="date" value={before} onChange={(e) => setBefore(e.target.value)} /></label>
        <label className="row g6 sm">Workers <input className="input sm" type="number" min={1} max={48} value={workers} onChange={(e) => setWorkers(Math.max(1, Math.min(48, Number(e.target.value) || 48)))} onBlur={() => void scale(workers)} aria-label="Workers" style={{ width: 72 }} /></label>
        {running || starting ? (
          <button type="button" className="btn sm" disabled={busy || job?.status === "stopping" || starting} onClick={() => void stop()}>{job?.status === "stopping" ? "Stopping…" : "Stop"}</button>
        ) : (
          <button type="button" className="btn dark sm" disabled={busy || !toEnrich} onClick={() => void start()}>Enrich {toEnrich ? toEnrich.toLocaleString("en-US") : ""}</button>
        )}
      </div>

      {(starting || job) && (
        <div className="col g8" style={{ margin: "0 16px 12px", padding: 12, border: "1px solid var(--line)", borderRadius: 10 }} role="status">
          <div className="row between g12">
            <span className="sm w5">{starting && !running ? "Starting enrich…" : job?.status === "stopping" ? "Stopping" : job?.status === "queued" ? "Queued" : job?.status === "running" ? "Enriching" : stopped ? "Stopped" : job?.status === "done" ? "Done" : job?.status === "failed" ? "Failed" : "Enrich"}</span>
            <span className="sm tnum">{finished} / {total}</span>
          </div>
          <div style={{ height: 8, borderRadius: 99, background: "var(--tray)", overflow: "hidden" }}>
            <div style={{ width: `${starting && !finished ? 8 : pct}%`, height: 8, background: job?.status === "failed" ? "var(--red)" : "var(--ink)" }} />
          </div>
          <span className="xs i3">
            {job?.currentUsername ? `Now @${job.currentUsername}` : starting ? "Picking creators for this filter." : stopped ? "This run stopped before every creator finished." : job?.status === "done" ? "This run is finished." : "Waiting for the next creator."}
            {job?.concurrency ? ` · ${job.concurrency} workers` : ""}
            {job?.failed ? ` · ${job.failed} failed` : ""}
            {job?.lastError ? ` · ${job.lastError}` : ""}
          </span>
        </div>
      )}

      {!data && !error && <div className="xs i3" style={{ padding: "0 16px 12px" }}>Loading creators…</div>}
      {error && <div className="notice red" role="alert" style={{ margin: "0 16px 12px" }}>{error}</div>}

      <div style={{ overflowX: "auto" }}>
        <div style={{ minWidth: 760 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1.4fr) 90px 80px 90px 140px minmax(160px, 1.2fr)", gap: 10, padding: "0 16px", minHeight: 36, alignItems: "center", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
            {["Creator", "Followers", "Email", "Videos", "Last enrich", "Label"].map((h) => <span key={h} className="xs i3">{h}</span>)}
          </div>
          {(data?.rows ?? []).map((row) => (
            <div key={row.creatorId} style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1.4fr) 90px 80px 90px 140px minmax(160px, 1.2fr)", gap: 10, padding: "0 16px", minHeight: 48, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
              <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{row.name || row.username}</span><span className="xs i3 ell">@{row.username}</span></span>
              <span className="sm tnum">{row.followers == null ? "–" : row.followers.toLocaleString("en-US")}</span>
              <span className="sm">{row.hasEmail ? "Yes" : "No"}</span>
              <span className="sm tnum">{row.pulledAt ? row.videosSeen : "–"}</span>
              <span className="xs i2">{when(row.pulledAt)}</span>
              <span className="col" style={{ minWidth: 0 }} title={[row.city, row.metro, row.region, ...(row.tags ?? []), ...(row.keywords ?? [])].filter(Boolean).join(", ") || undefined}><span className="xs">{row.labeledAt && row.tags?.length ? row.category || "Labeled" : "Not labeled"}</span>{row.city || row.metro || row.region ? <span className="xs i3 ell">{[row.city, row.metro, row.region].filter(Boolean).join(" · ")}</span> : null}{row.tags?.length ? <span className="xs i3 ell">{row.tags.join(", ")}</span> : null}{row.keywords?.length ? <span className="xs i3 ell">{row.keywords.slice(0, 8).join(", ")}</span> : null}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
