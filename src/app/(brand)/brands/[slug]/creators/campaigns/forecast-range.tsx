"use client";
import { useEffect, useState } from "react";

type Goal = "videos" | "views" | "gmv" | "profit";
type Offer = "gifted" | "paid" | "paid_affiliate" | "";

type Band = { low: number; mid: number; high: number };
type ShortRow = { username: string; name: string; source: "affiliate" | "crawl"; followers: number | null; fee: number; medianPlays: number | null; why: string };
type ForecastOk = {
  directory: true;
  cost: number;
  range: { videos: Band; views: Band; gmv: Band; profit: Band };
  sending: { mailboxes: number; dailySendLimit: number; perDay: number; days: number };
  shortlist?: { rows: ShortRow[]; skippedAi: number; crawlAdded: number };
};
type ForecastEmpty = { directory: false; error: string };

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: n >= 10_000 ? 1 : 0 }).format(n);

function goalBand(goal: Goal, range: ForecastOk["range"]): Band {
  return range[goal];
}

function formatGoal(goal: Goal, n: number): string {
  if (goal === "gmv" || goal === "profit") return money(n);
  if (goal === "views") return compact(n);
  return compact(n);
}

const GOAL_LABEL: Record<Goal, string> = { videos: "Videos", views: "Views", gmv: "GMV", profit: "Profit" };

function requestKey(slug: string, goal: Goal, budget: number, weeks: number, offer: Offer) {
  return `${slug}|${goal}|${budget}|${weeks}|${offer}`;
}

/** Median and 10–90 range for the campaign budget. Empty directory is named, not shown as zero. */
export function CampaignForecastRange({ slug, goal, budget, weeks, offer, product = "" }: {
  slug: string; goal: Goal; budget: number; weeks: number; offer: Offer; product?: string;
}) {
  const [held, setHeld] = useState({ goal, budget, weeks, offer });
  const [data, setData] = useState<ForecastOk | ForecastEmpty | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const key = requestKey(slug, held.goal, held.budget, held.weeks, held.offer);
  const busy = held.budget > 0 && settled !== key;

  useEffect(() => {
    const t = setTimeout(() => setHeld({ goal, budget, weeks, offer }), 400);
    return () => clearTimeout(t);
  }, [goal, budget, weeks, offer]);

  useEffect(() => {
    if (!(held.budget > 0)) return;
    const ac = new AbortController();
    const params = new URLSearchParams({
      goal: held.goal,
      days: String(Math.max(1, held.weeks) * 7),
      budget: String(held.budget),
      offer: held.offer === "gifted" ? "gifted" : "paid",
      product,
    });
    fetch(`/api/brands/${slug}/campaigns/forecast?${params}`, { signal: ac.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null) as ForecastOk | ForecastEmpty | { error?: string } | null;
        if (!res.ok) throw new Error(body && "error" in body && body.error ? body.error : "Forecast failed.");
        if (!body || !("directory" in body)) throw new Error("Forecast failed.");
        setData(body as ForecastOk | ForecastEmpty);
        setErr(null);
      })
      .catch((error: unknown) => {
        if (ac.signal.aborted) return;
        setData(null);
        setErr(error instanceof Error ? error.message : "Forecast failed.");
      })
      .finally(() => {
        if (!ac.signal.aborted) setSettled(key);
      });
    return () => ac.abort();
  }, [slug, held, key, product]);

  if (!(budget > 0)) return <span className="sm i3">Set a budget to see the range</span>;
  if (held.budget !== budget || held.goal !== goal || held.weeks !== weeks || held.offer !== offer || busy) {
    return <span className="sm i3">Reading the directory…</span>;
  }
  if (err) return <span className="sm i3">{err}</span>;
  if (data && data.directory === false) return <span className="sm i3">{data.error}</span>;
  if (!data || data.directory !== true) return <span className="sm i3">Reading the directory…</span>;
  const band = goalBand(goal, data.range);
  const canSend = data.sending.perDay > 0;
  return (
    <div className="col g12">
      {!canSend && <span className="sm i3">No mailbox is connected, so this plan cannot send yet. The contact list still uses the budget.</span>}
      {canSend && (
        <>
          <div className="col g2">
            <span className="xs i3">{GOAL_LABEL[goal]}</span>
            <span className="h3 tnum">{formatGoal(goal, band.mid)}</span>
            <span className="xs i3">10–90: {formatGoal(goal, band.low)} – {formatGoal(goal, band.high)}</span>
          </div>
          <div className="row between"><span className="sm i3">Expected cost</span><span className="sm w5 tnum">{money(data.cost)}</span></div>
        </>
      )}
      <div className="row between"><span className="sm i3">Send limit</span><span className="sm w5 tnum">{data.sending.perDay.toLocaleString("en-US")} / day · {data.sending.days} days</span></div>
      <div className="col g8">
        <span className="sm w5">Who to contact</span>
        <span className="xs i3">
          Ranked by recent median plays, how steady those videos are, and whether the caption matches the product.
          {data.shortlist?.skippedAi ? ` ${data.shortlist.skippedAi} skipped as AI-labeled.` : ""}
          {data.shortlist?.crawlAdded ? ` ${data.shortlist.crawlAdded} crawl creators added where the budget still fits.` : ""}
        </span>
        {!data.shortlist?.rows.length && <span className="sm i3">No creators fit this budget yet.</span>}
        {data.shortlist?.rows.slice(0, 12).map((row) => (
          <div key={`${row.source}:${row.username}`} className="col g2" style={{ paddingTop: 6, borderTop: "1px solid var(--line)" }}>
            <span className="row between g8">
              <span className="sm w5 ell">{row.name}</span>
              <span className="xs i3">{row.source === "crawl" ? "Crawl" : "Affiliate"}</span>
            </span>
            <span className="xs i3">@{row.username} · {row.why}</span>
          </div>
        ))}
        {(data.shortlist?.rows.length ?? 0) > 12 ? <span className="xs i3">{(data.shortlist?.rows.length ?? 0) - 12} more fit this budget.</span> : null}
      </div>
    </div>
  );
}
