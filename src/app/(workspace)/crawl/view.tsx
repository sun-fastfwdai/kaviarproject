"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EnrichPanel } from "./enrich";

type CrawlSnap = {
  available?: boolean;
  phase?: string;
  stopReason?: string | null;
  error?: string | null;
  logs?: string[];
  current?: { seed?: string | null; index?: number; requestsUsed?: number; maxRequests?: number } | null;
};

type HarvestWindow = { id: string; label: string; since: string; until: string; accounts: number; ugc: number; contact: number; seeds: number; requests: number };
type HarvestDay = { day: string; accounts: number; ugc: number; email: number };
type HarvestMetro = { label: string; [period: string]: unknown };
type Harvest = { windows?: HarvestWindow[]; days?: HarvestDay[]; metros?: HarvestMetro[] };

type Status = {
  phase?: string;
  logs?: string[];
  current?: CrawlSnap["current"];
  crawls?: Record<string, CrawlSnap>;
  db?: { total?: number; ugc?: number; withEmail?: number; us?: number };
  quota?: number | null;
  quotaError?: string | null;
  tikhubKeyHint?: string | null;
  harvest?: Harvest | null;
  memo?: string | null;
  recentSeeds?: { username: string; status: string; pages_done: number; accounts_new: number; note: string | null }[];
  error?: string;
  startErrors?: string[];
};

const PERIODS = [
  { id: "1d", label: "1 day" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "365d", label: "1 year" },
  { id: "all", label: "All" },
] as const;

const n = (v: number | null | undefined) => (v == null ? "–" : v.toLocaleString("en-US"));
const phaseOf = (crawl: CrawlSnap | undefined) => (crawl?.available === false ? "No crawler" : crawl?.phase || "idle");

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => null) as (Status & { error?: string }) | null;
  if (!body) throw new Error(res.ok ? "Crawl control returned an unreadable reply." : res.statusText);
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

export function CrawlView() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState(200);
  const [continuous, setContinuous] = useState(true);
  const [tikhub, setTikhub] = useState("");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("30d");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async (recount = false) => {
    try {
      const next = await api(`/api/graph/status${recount ? "?refresh=1" : ""}`);
      setStatus(next);
      setError(next.error || next.quotaError || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    let live = true;
    const tick = () => { if (live && !busy) void refresh(); };
    const start = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 8000);
    return () => {
      live = false;
      window.clearTimeout(start);
      window.clearInterval(id);
    };
  }, [refresh, busy]);

  const crawls: Record<string, CrawlSnap | undefined> = {
    tiktok: status?.crawls?.tiktok ?? { phase: status?.phase, current: status?.current, logs: status?.logs },
    instagram: status?.crawls?.instagram,
    youtube: status?.crawls?.youtube,
  };
  const running = crawls.tiktok?.current ? crawls.tiktok : undefined;
  const seeds = status?.recentSeeds ?? [];
  const harvest = status?.harvest;
  const windowId = period === "all" ? "365d" : period;
  const slice = harvest?.windows?.find((w) => w.id === windowId) ?? null;
  const days = useMemo(() => {
    const rows = harvest?.days ?? [];
    const since = period === "all" ? "" : slice?.since ?? "";
    return rows.filter((d) => d.accounts > 0 && (!since || d.day >= since)).slice().reverse();
  }, [harvest, period, slice]);
  const metros = (harvest?.metros ?? []).filter((m) => {
    const cell = m[windowId] as { accounts?: number } | undefined;
    return (cell?.accounts ?? 0) > 0;
  });

  const start = async () => {
    setBusy("start");
    try {
      const body = await api("/api/graph/start", { method: "POST", body: JSON.stringify({ platforms: ["tiktok"], maxRequests: budget, continuous }) });
      setError((body.startErrors ?? []).join(" · ") || null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const stop = async (platform: string) => {
    setBusy(`stop-${platform}`);
    try {
      await api("/api/graph/stop", { method: "POST", body: JSON.stringify({ platforms: [platform] }) });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const saveKey = async () => {
    const apiKey = tikhub.trim();
    if (!apiKey) { setError("Paste a TikHub token."); return; }
    setBusy("key");
    try {
      await api("/api/graph/tikhub-key", { method: "POST", body: JSON.stringify({ apiKey }) });
      setTikhub("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const recount = async () => {
    setBusy("recount");
    try { await refresh(true); } finally { setBusy(null); }
  };

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "28px 32px", maxWidth: 1040 }}>
        <div className="col g4">
          <h1 className="h1">Creators</h1>
          <p className="lead">Turn the TikTok following crawl on or off. Off finishes the page already in flight.</p>
        </div>

        <div className="card col g16" style={{ padding: 16 }}>
          {(() => {
            const crawl = crawls.tiktok;
            const phase = phaseOf(crawl);
            const live = crawl?.current;
            const on = phase === "running" || phase === "stopping";
            const line = live
              ? `${live.seed ? `@${live.seed}` : "Picking a seed"} · session ${live.index ?? "–"} · ${live.requestsUsed ?? 0} / ${live.maxRequests ?? 0}`
              : crawl?.stopReason ? `Last stop: ${crawl.stopReason}` : "The crawl job is off.";
            return (
              <div className="row between g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
                <div className="row g12" style={{ alignItems: "center", flexWrap: "wrap" }}>
                  <span className="sm w5">TikTok crawl</span>
                  <span className={`pill${phase === "running" ? " green" : phase === "stopping" ? " amber" : ""}`}>{phase === "idle" ? "off" : phase}</span>
                  <span className="xs i3">{line}{status?.quota != null && live ? ` · TikHub left ${n(status.quota)}` : ""}</span>
                </div>
                <div className="row g8">
                  <button type="button" className="btn dark" disabled={on || busy !== null} onClick={() => void start()}>Turn on</button>
                  <button type="button" className="btn" disabled={phase !== "running" || busy !== null} onClick={() => void stop("tiktok")}>Turn off</button>
                </div>
              </div>
            );
          })()}
          <div className="row g12" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
            <label className="col g6">
              <span className="label">Session budget</span>
              <div className="input" style={{ width: 120 }}><input type="number" min={1} max={5000} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 200)} /></div>
            </label>
            <label className="row g8" style={{ height: 36 }}>
              <input type="checkbox" checked={continuous} onChange={(e) => setContinuous(e.target.checked)} />
              <span className="sm">Start the next session when the budget ends</span>
            </label>
          </div>
          <div className="row g12" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
            <label className="col g6 fill" style={{ minWidth: 240 }}>
              <span className="label">TikHub token</span>
              <div className="input"><input type="password" autoComplete="new-password" value={tikhub} onChange={(e) => setTikhub(e.target.value)} placeholder="Paste a new token" /></div>
            </label>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void saveKey()}>Apply</button>
            <span className="xs i3">{status?.tikhubKeyHint ? `In use · …${status.tikhubKeyHint}` : ""}</span>
          </div>
          {error && <div className="notice red" role="status">{error}</div>}
        </div>

        <div className="card">
          <div className="row g12" style={{ padding: 16, flexWrap: "wrap" }}>
            {([["Accounts", status?.db?.total], ["UGC", status?.db?.ugc], ["Email", status?.db?.withEmail], ["United States", status?.db?.us], [running ? "Session requests" : "TikHub left", running?.current ? `${running.current.requestsUsed ?? 0} / ${running.current.maxRequests ?? 0}` : status?.quota]] as [string, string | number | null | undefined][]).map(([label, value]) => (
              <div key={label} className="col g4" style={{ minWidth: 120 }}>
                <span className="xs i3">{label}</span>
                <span className="h1 tnum">{typeof value === "number" || value == null ? n(value) : value}</span>
              </div>
            ))}
          </div>
          <div className="row between" style={{ padding: "0 16px 16px", alignItems: "center" }}>
            <span className="xs i3">Account totals and harvest counts scan the tables, so they stay until you recount.</span>
            <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void recount()}>{busy === "recount" ? "Counting…" : "Recount"}</button>
          </div>
        </div>

        <div className="card col g12" style={{ padding: 16 }}>
          <span className="sm w5">Harvest memo</span>
          <p className="xs i3">The note the crawl agent reads. It changes when a session rewrites the playbook.</p>
          <pre className="xs" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{status?.memo || "None"}</pre>
        </div>

        <div className="card col g12" style={{ padding: 16 }}>
          <span className="sm w5">Harvest</span>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            {PERIODS.map((p) => (
              <button key={p.id} type="button" className={`btn sm${period === p.id ? " dark" : ""}`} onClick={() => setPeriod(p.id)}>{p.label}</button>
            ))}
          </div>
          <p className="xs i3">{slice ? `TikTok crawl · ${period === "all" ? "all" : `${slice.since} – ${slice.until}`} · first seen` : "Harvest counts are not loaded yet. Recount to fill them."}</p>
          {slice && (
            <div className="row g12" style={{ flexWrap: "wrap" }}>
              {([["New", slice.accounts], ["UGC", slice.ugc], ["Contactable", slice.contact], ["Seeds", slice.seeds], ["Requests", slice.requests]] as [string, number][]).map(([label, value]) => (
                <div key={label} className="col g4" style={{ minWidth: 100 }}>
                  <span className="xs i3">{label}</span>
                  <span className="h2 tnum">{n(value)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="col g8">
            <span className="sm w5">City</span>
            <div style={{ overflowX: "auto" }}>
              <table className="sm" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["City", "New", "UGC", "Contactable"].map((h) => <th key={h} style={{ textAlign: h === "City" ? "left" : "right", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>{h}</th>)}</tr></thead>
                <tbody>
                  {metros.length ? metros.map((m) => {
                    const cell = (m[windowId] as { accounts?: number; ugc?: number; contact?: number } | undefined) ?? {};
                    return <tr key={m.label}><td style={{ padding: "6px 0" }}>{m.label}</td><td className="tnum" style={{ textAlign: "right" }}>{n(cell.accounts)}</td><td className="tnum" style={{ textAlign: "right" }}>{n(cell.ugc)}</td><td className="tnum" style={{ textAlign: "right" }}>{n(cell.contact)}</td></tr>;
                  }) : <tr><td colSpan={4} className="i3" style={{ padding: "10px 0" }}>No accounts in this period</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="col g8">
            <span className="xs i3">{days.length ? `${days.length} day${days.length === 1 ? "" : "s"} with new accounts` : "No days with new accounts in this period"}</span>
            <div style={{ overflowX: "auto" }}>
              <table className="sm" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["Date", "New", "UGC", "Email"].map((h) => <th key={h} style={{ textAlign: h === "Date" ? "left" : "right", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>{h}</th>)}</tr></thead>
                <tbody>
                  {days.length ? days.map((d) => (
                    <tr key={d.day}><td style={{ padding: "6px 0" }}>{d.day}</td><td className="tnum" style={{ textAlign: "right" }}>{n(d.accounts)}</td><td className="tnum" style={{ textAlign: "right" }}>{n(d.ugc)}</td><td className="tnum" style={{ textAlign: "right" }}>{n(d.email)}</td></tr>
                  )) : <tr><td colSpan={4} className="i3" style={{ padding: "10px 0" }}>None</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="card col g8" style={{ padding: 16 }}>
          <span className="sm w5">Log</span>
          <pre className="xs" style={{ margin: 0, maxHeight: 280, overflow: "auto", whiteSpace: "pre-wrap" }}>{(crawls.tiktok?.logs ?? []).join("\n") || "Idle"}</pre>
        </div>

        <div className="card">
          <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
            <span className="sm w5">Recent seeds</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="sm" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Account", "Status", "Pages", "New", "Note"].map((h) => <th key={h} style={{ textAlign: h === "Pages" || h === "New" ? "right" : "left", padding: "8px 16px", borderBottom: "1px solid var(--line)" }}>{h}</th>)}</tr></thead>
              <tbody>
                {seeds.length ? seeds.map((r) => (
                  <tr key={r.username}>
                    <td style={{ padding: "8px 16px" }}>@{r.username}</td>
                    <td style={{ padding: "8px 16px" }}>{r.status}</td>
                    <td className="tnum" style={{ padding: "8px 16px", textAlign: "right" }}>{r.pages_done}</td>
                    <td className="tnum" style={{ padding: "8px 16px", textAlign: "right" }}>{r.accounts_new}</td>
                    <td className="xs i3" style={{ padding: "8px 16px" }}>{r.note || ""}</td>
                  </tr>
                )) : <tr><td colSpan={5} className="i3" style={{ padding: 16 }}>None</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <EnrichPanel />
      </div>
    </div>
  );
}
