"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icon";
import type { CustomerReview, ReviewChannel } from "@/lib/growth/reviews-rules";
import { refreshCustomerReviews } from "./actions";

const FILTERS: { id: ReviewChannel | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "store", label: "Store" },
  { id: "amazon", label: "Amazon" },
  { id: "tiktok", label: "TikTok" },
  { id: "social", label: "Social" },
];

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Stars({ n }: { n: number | null }) {
  if (!n) return null;
  const full = Math.max(0, Math.min(5, Math.round(n)));
  return <span className="xs" aria-label={`${full} of 5 stars`} style={{ letterSpacing: 1 }}><span style={{ color: "#C8963E" }}>{"★★★★★".slice(0, full)}</span><span style={{ color: "var(--ink-4)" }}>{"★★★★★".slice(full)}</span></span>;
}

/** One list of customer reviews, filtered by where they were said. */
export function ReviewsView({ slug, reviews: initial, at: at0, look }: { slug: string; reviews: CustomerReview[]; at: string | null; look: boolean }) {
  const [reviews, setReviews] = useState(initial);
  const [at, setAt] = useState(at0);
  const [filter, setFilter] = useState<ReviewChannel | "all">("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await refreshCustomerReviews(slug);
      if (r.error) setError(r.error);
      setReviews(r.reviews);
      setAt(r.at);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!look || started.current) return;
    started.current = true;
    void run();
    // The first visit starts the reading. A saved list is shown as it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = reviews.filter((r) => filter === "all" || r.channel === filter);
  const count = (id: ReviewChannel | "all") => (id === "all" ? reviews.length : reviews.filter((r) => r.channel === id).length);
  const other = reviews.some((r) => r.channel === "web");
  const filters = other ? [...FILTERS, { id: "web" as const, label: "Other" }] : FILTERS;

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "28px 32px 64px", maxWidth: 980 }}>
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <h1 className="h1">Customer Reviews</h1>
            <p className="sm i3">What customers say on the store, Amazon, TikTok, and social, in one list.</p>
          </div>
          <span className="row g8" style={{ alignItems: "center" }}>
            {at && <span className="xs i3">Updated {when(at)}</span>}
            <button type="button" className="btn sm" disabled={busy} onClick={() => void run()}>{busy ? "Reading…" : "Refresh"}</button>
          </span>
        </div>

        <div className="row g8" style={{ flexWrap: "wrap" }}>
          {filters.map((f) => (
            <button key={f.id} type="button" className={`btn sm${filter === f.id ? " dark" : ""}`} onClick={() => setFilter(f.id)}>
              {f.label} <span className="tnum" style={{ opacity: 0.7 }}>{count(f.id)}</span>
            </button>
          ))}
        </div>

        {error && <div className="notice red" role="alert">{error}</div>}
        {busy && !shown.length && <div className="card" style={{ padding: 20 }}><span className="sm i3">Reading the store, Amazon, TikTok, and social.</span></div>}
        {!busy && !shown.length && (
          <div className="card col g6" style={{ padding: 28, alignItems: "flex-start" }}>
            <Icon name="star" size={18} color="#8B8883" />
            <span className="sm w5">{reviews.length ? "No reviews in this place" : "No customer reviews yet"}</span>
            <span className="sm i3">{reviews.length ? "Try another filter." : "Refresh looks on the store, Amazon, TikTok, and social."}</span>
          </div>
        )}
        {!!shown.length && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
            {shown.map((r) => (
              <article key={`${r.channel}-${r.text.slice(0, 40)}`} className="card col g8" style={{ padding: 16 }}>
                <div className="row between g8">
                  <span className="xs i3">{r.source}</span>
                  <Stars n={r.stars} />
                </div>
                <p className="sm i1" style={{ margin: 0 }}>“{r.text}”</p>
                {r.url && <a className="lnk xs i2" href={r.url} target="_blank" rel="noreferrer">Open<Icon name="external" size={11} /></a>}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
