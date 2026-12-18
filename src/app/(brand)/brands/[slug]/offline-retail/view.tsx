"use client";
import { useState } from "react";
import { money, num, roas } from "@/lib/format";
import type { BriefAudience, BriefKind, BrokerBrief, OfflineFacts } from "@/lib/retail/offline-types";
import { draftOfflineBrief, saveOfflineBrief } from "./actions";

const KINDS: { id: BriefKind; label: string }[] = [{ id: "brand", label: "Brand" }, { id: "product", label: "Product" }];
const PEOPLE: { id: BriefAudience; label: string }[] = [{ id: "brokers", label: "Brokers" }, { id: "buyers", label: "Buyers" }, { id: "both", label: "Both" }];

function Stat({ label, value }: { label: string; value: string }) {
  return <span className="col g2" style={{ minWidth: 108 }}><span className="xs i3">{label}</span><span className="tnum" style={{ fontSize: 18, fontWeight: 600 }}>{value}</span></span>;
}

/** The metrics, then the brief the team sends to brokers and buyers. */
export function OfflineRetail({ slug, facts, briefs: initial }: { slug: string; facts: OfflineFacts; briefs: BrokerBrief[] }) {
  const [kind, setKind] = useState<BriefKind>("brand");
  const [audience, setAudience] = useState<BriefAudience>("both");
  const [product, setProduct] = useState(facts.products[0]?.title ?? "");
  const [id, setId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [briefs, setBriefs] = useState(initial);
  const [busy, setBusy] = useState<"write" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const write = async () => {
    setBusy("write");
    setError(null);
    const r = await draftOfflineBrief(slug, { kind, audience, product });
    setBusy(null);
    if ("error" in r) { setError(r.error); return; }
    setTitle(r.title);
    setBody(r.body);
    setId(null);
  };
  const save = async () => {
    setBusy("save");
    setError(null);
    const r = await saveOfflineBrief(slug, { id: id ?? crypto.randomUUID(), kind, audience, product: kind === "product" ? product : "", title, body, at: new Date().toISOString() });
    setBusy(null);
    if ("error" in r) { setError(r.error); return; }
    setBriefs(r.briefs);
    setId(r.briefs[0]?.id ?? id);
  };
  const open = (b: BrokerBrief) => { setId(b.id); setKind(b.kind); setAudience(b.audience); setProduct(b.product); setTitle(b.title); setBody(b.body); setError(null); };

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "28px 32px 64px", maxWidth: 980 }}>
        <div className="col g4">
          <h1 className="h1">Offline Retail</h1>
          <p className="sm i3">A product or brand brief for brokers and buyers, written from {facts.brand}’s own numbers.</p>
        </div>

        <div className="card col g12" style={{ padding: 16 }}>
          <span className="xs i3">Last 90 days, plus creator posts and saved reviews</span>
          <div className="row g16" style={{ flexWrap: "wrap" }}>
            <Stat label="Revenue" value={money(facts.revenue90, facts.currency)} />
            <Stat label="Orders" value={num(facts.orders90)} />
            <Stat label="Ad spend" value={money(facts.spend90, facts.currency)} />
            <Stat label="ROAS" value={roas(facts.roas)} />
            <Stat label="New customers" value={num(facts.newCustomers)} />
            <Stat label="Creator views" value={num(facts.views)} />
            <Stat label="Reviews" value={num(facts.reviews.store + facts.reviews.amazon + facts.reviews.tiktok + facts.reviews.social)} />
          </div>
          {facts.what && <p className="sm i2" style={{ margin: 0 }}>{facts.what}</p>}
          {!!facts.products.length && <span className="xs i3">Selling now: {facts.products.slice(0, 4).map((p) => `${p.title}${p.sold30 ? ` · ${num(p.sold30)} in 30 days` : ""}`).join("  ·  ")}</span>}
        </div>

        <div className="card col g14" style={{ padding: 16 }}>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            {KINDS.map((k) => <button key={k.id} type="button" className={`btn sm${kind === k.id ? " dark" : ""}`} onClick={() => setKind(k.id)}>{k.label}</button>)}
            <span className="xs i3" style={{ marginLeft: 8 }}>for</span>
            {PEOPLE.map((k) => <button key={k.id} type="button" className={`btn sm${audience === k.id ? " dark" : ""}`} onClick={() => setAudience(k.id)}>{k.label}</button>)}
          </div>
          {kind === "product" && (
            facts.products.length ? (
              <label className="col g4"><span className="label">Product</span>
                <select className="input" value={product} onChange={(e) => setProduct(e.target.value)}>{facts.products.map((p) => <option key={p.title} value={p.title}>{p.title}</option>)}</select>
              </label>
            ) : (
              <label className="col g4"><span className="label">Product</span><input className="input" value={product} onChange={(e) => setProduct(e.target.value)} placeholder="Product name" /></label>
            )
          )}
          <div className="row g8">
            <button type="button" className="btn dark sm" disabled={busy != null} onClick={() => void write()}>{busy === "write" ? "Writing…" : "Write from the metrics"}</button>
            <button type="button" className="btn sm" disabled={busy != null || !title.trim() || !body.trim()} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save brief"}</button>
          </div>
          {error && <div className="notice red" role="alert">{error}</div>}
          <label className="col g4"><span className="label">Title</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The line a buyer sees first" /></label>
          <label className="col g4"><span className="label">Brief</span>
            <textarea className="input" value={body} onChange={(e) => setBody(e.target.value)} rows={14} placeholder="Write from the metrics, or let Kaviar draft it. Numbers that are not in yet stay out." style={{ height: "auto", padding: 12, lineHeight: 1.5 }} />
          </label>
        </div>

        {!!briefs.length && (
          <div className="col g8">
            <span className="sm w5">Saved briefs</span>
            {briefs.map((b) => (
              <button key={b.id} type="button" className="card row between g12" onClick={() => open(b)} style={{ padding: "12px 14px", textAlign: "left" }}>
                <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{b.title}</span><span className="xs i3">{b.kind === "product" && b.product ? `${b.product} · ` : "Brand · "}{b.audience}</span></span>
                <span className="xs i3">{new Date(b.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
