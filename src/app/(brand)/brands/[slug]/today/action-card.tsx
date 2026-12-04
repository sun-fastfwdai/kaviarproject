"use client";
/* eslint-disable @next/next/no-img-element -- the ads and products an action is about */
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import type { Action, Viz } from "@/lib/growth/today";
import { makeAds } from "../plan/actions";
import { fix } from "../seo/actions";

/**
 * One thing that needs the brand, as a row of Today's list: who does it, what and why in a line, the evidence small (the ads, days of
 * stock against a restock, money in → money back, you against them), what it's worth, and one button — done right here where it can be.
 */
const WHO = { analyst: "Iris", builder: "Remy", qa: "Otto", catalog: "Cleo" } as const;

/** The evidence, small enough to sit in a row. */
function Evidence({ a }: { a: Action }) {
  if (a.thumbs?.length) return (
    <span className="row" aria-hidden style={{ gap: 4 }}>
      {a.thumbs.slice(0, 4).map((u) => <img key={u} src={u} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }}
        style={{ width: 30, height: 38, borderRadius: 6, objectFit: "cover", background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }} />)}
    </span>);
  const v: Viz | undefined = a.viz;
  if (!v) return null;
  if (v.kind === "flow") return <span className="sm tnum nowrap"><span className="i3">{v.from}</span><span className="i3"> → </span><b className="w5">{v.to}</b><span className="xs i3"> {v.toLabel.split(" · ")[0]}</span></span>;
  if (v.kind === "pair") return <span className="xs tnum nowrap"><span className="i3">{v.a.label}</span> <b className="w5" style={{ color: "var(--amber)" }}>{v.a.value}</b><span className="i3"> · {v.b.label}</span> <b className="w5">{v.b.value}</b></span>;
  if (v.kind === "counts") return <span className="xs i2 tnum nowrap">{v.items.map((x) => `${x.n} ${x.label.toLowerCase()}`).join(" · ")}</span>;
  // Stock: how long it lasts against how long a restock takes, as two thin bars.
  const max = Math.max(...v.rows.map((r) => r.value), 1);
  return (
    <span className="col" style={{ gap: 4, width: 150 }} title={v.rows.map((r) => `${r.label}: ${r.text}`).join(" · ")}>
      {v.rows.map((r) => (
        <span key={r.label} className="row g6">
          <span className="fill" style={{ height: 5, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${Math.max(r.value > 0 ? 4 : 0, (r.value / max) * 100)}%`, borderRadius: 99, background: r.tone === "warn" ? "#E08A5C" : "#9DB8A6" }} /></span>
          <span className="tnum" style={{ fontSize: 11, color: "var(--ink-2)", width: 50, textAlign: "right" }}>{r.text}</span>
        </span>))}
    </span>);
}

export function ActionRow({ slug, a, first = false }: { slug: string; a: Action; first?: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const make = () => { setMsg(null); start(async () => { const r = await makeAds(slug, a.make!); if (r?.error) setMsg({ text: r.error, bad: true }); }); };
  // Save every written fix to the store, then show them where they are listed: Store · Fixed.
  const fixStore = () => { setMsg(null); start(async () => { const r = await fix(slug, "all"); if (r.fields && !r.failed) { router.push(`/brands/${slug}/seo#fixed`); return; } setMsg({ text: r.error ?? (r.failed ? `${r.failed} didn’t save` : "Nothing was saved"), bad: true }); router.refresh(); }); };
  const cls = `btn sm${first ? " dark" : ""}`, ink = first ? "#fff" : undefined;
  const button = a.run === "store-fix" ? <button type="button" className={cls} disabled={busy} onClick={fixStore}>{busy ? <Icon name="spinner" size={12} className="spin" color={ink} /> : <Icon name="check" size={12} color={ink} />}{busy ? "Saving…" : a.cta}</button>
    : a.make ? <button type="button" className={cls} disabled={busy} onClick={make}>{busy && <Icon name="spinner" size={12} className="spin" color={ink} />}{busy ? "Remy is writing…" : a.cta}</button>
    : <Link className={cls} href={a.href ?? `/brands/${slug}`}>{a.cta}<Icon name="arrow-r" size={11} color={ink} /></Link>;
  return (
    <div className="today-row">
      <span title={WHO[a.who]} style={{ display: "flex" }}><AgentFace kind={a.who} size={28} mood={a.urgent ? "worried" : "happy"} /></span>
      <span className="col" style={{ minWidth: 0, gap: 1 }}>
        <span className="sm w5 i1 ell" title={a.title}>{a.title}</span>
        <span className="xs i3 ell" title={a.why}><span className="i2">{a.label ?? a.group}</span> · {a.why}</span>
        {msg && <span className="xs" style={{ color: msg.bad ? "var(--amber)" : "var(--green)" }}>{msg.text}</span>}
      </span>
      <span className="today-ev"><Evidence a={a} /></span>
      <span className="today-tag">{(a.effect || a.urgent) && <span className={`pill ${a.urgent ? "amber" : "green"}`} style={{ height: 22, fontSize: 11 }}>{a.effect ?? "Urgent"}</span>}</span>
      <span style={{ display: "flex", justifyContent: "flex-end" }}>{button}</span>
    </div>
  );
}
