"use client";
/* eslint-disable @next/next/no-img-element -- the store's own product pictures */
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import type { Today, Tile } from "@/lib/growth/today";
import { Score } from "@/components/bento";
import { checkNow } from "../optimize/actions";
import { ActionRow } from "./action-card";

/**
 * Today, read in five seconds, top to bottom: how the store is doing (the last 30 days in one row of numbers, each with its trend), what
 * needs the brand (one list, most urgent first, each row one button), what the agents already did, and the month in a few small cards.
 * Autopilot sits at the top right. Every number opens where it comes from; nothing is only there to be read.
 */
const arrow = (d: NonNullable<Tile["delta"]>) => (d.dir === "up" ? "↗" : d.dir === "down" ? "↘" : "→");
const tone = (d?: Tile["delta"]) => (!d || d.good == null ? "var(--ink-3)" : d.good ? "var(--green)" : "var(--red)");

/** A thin trend line for a number: neutral, or green / red when its direction is good or bad news. */
function Spark({ v, color }: { v: number[]; color: string }) {
  if (v.length < 2) return <span style={{ height: 26 }} />;
  const max = Math.max(...v), min = Math.min(...v), span = max - min || 1, W = 100, H = 26;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * W).toFixed(2)},${(H - 3 - ((y - min) / span) * (H - 6)).toFixed(2)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-hidden style={{ display: "block" }}>
    <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>;
}

export function TodayView({ slug, t, day }: { slug: string; t: Today; day: string }) {
  const base = `/brands/${slug}`;
  const [more, setMore] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [busy, start] = useTransition();
  const router = useRouter();
  const [doing, setDoing] = useState<string | null>(null);
  const go = (what: string, f: () => Promise<unknown>) => { setDoing(what); start(async () => { await f(); router.refresh(); setDoing(null); }); };

  // The money, with a trend each; the rest of the board (campaigns, customers, stock, the store's score) as one line of numbers.
  const empty = (v: string) => /^(\$0|0|0×|0%|—|–|-)$/.test(v.trim());
  const money = t.status.filter((x) => x.spark && !(t.quiet && empty(x.value)));
  const state = t.status.filter((x) => !x.spark && x.kind !== "score"), score = t.status.find((x) => x.kind === "score") ?? null;
  // What the agents finished, in one line until opened: who, how many, the latest.
  const byWho = [...new Set(t.done.map((d) => d.who))];
  const list = [...t.actions, ...(more ? t.later : [])];

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g18">
        {/* ---- the day, and Autopilot */}
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g2" style={{ minWidth: 0 }}>
            <h1 className="h2" style={{ fontWeight: 600 }}>Today</h1>
            <span className="sm i3">{day}{t.pulse && <> · yesterday <b className="i1 w5 tnum">{t.pulse.sales}</b> from {t.pulse.orders} order{t.pulse.orders === 1 ? "" : "s"}
              {t.pulse.delta && <span className="tnum" style={{ color: tone(t.pulse.delta), fontWeight: 600 }}> {arrow(t.pulse.delta)} {t.pulse.delta.text}</span>}</>}</span>
          </div>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn sm" disabled={busy} onClick={() => go("check", () => checkNow(slug))} title={t.pilot.last ? `Checked ${t.pilot.last}` : "First check within the hour"}>
              <Icon name={doing === "check" ? "spinner" : "refresh"} size={12} className={doing === "check" ? "spin" : undefined} />Check now</button>
            {t.pilot.waiting > 0 && <Link href={`${base}/performance#autopilot`} className="btn dark sm">Decide {t.pilot.waiting}<Icon name="arrow-r" size={11} color="#fff" /></Link>}
          </div>
        </div>

        {t.more.note && <div className="row g10" style={{ padding: "10px 14px", borderRadius: 12, background: "var(--tray)" }}>
          <AgentFace kind="analyst" size={20} /><span className="sm i1 ell fill" title={t.more.note}>{t.more.note}</span></div>}

        {/* ---- the last 30 days */}
        {money.length > 0 && <div className="card" style={{ overflow: "hidden" }}>
          <div className="row between" style={{ padding: "10px 16px", borderBottom: "1px solid var(--line)" }}>
            <span className="sm w5">Last 30 days</span><span className="xs i3">against the 30 days before</span>
          </div>
          <div className="today-kpis">
            {money.map((x) => (
              <Link key={x.label} href={x.href} className="today-kpi" title={x.hint}>
                <span className="xs i3 ell">{x.label.replace(/ · last 30 days$/, "")}</span>
                <span className="tnum ell" style={{ fontSize: 22, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.015em" }}>{x.value}</span>
                <span className="xs tnum" style={{ color: tone(x.delta), minHeight: 16 }}>{x.delta ? `${arrow(x.delta)} ${x.delta.text}` : ""}</span>
                <Spark v={x.spark ?? []} color={tone(x.delta) === "var(--ink-3)" ? "#B5B2AC" : tone(x.delta)} />
              </Link>))}
          </div>
        </div>}

        {state.length > 0 && <div className="row" style={{ flexWrap: "wrap", rowGap: 6, marginTop: -4 }}>
          {state.map((x, i) => (
            <Link key={x.label} href={x.href} title={x.hint}
              style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}>
              <span className="tnum" style={{ fontSize: 15, fontWeight: 600, color: x.tone === "warn" ? "var(--amber)" : "var(--ink)" }}>{x.value}</span>
              <span className="xs i3">{x.label === "Campaigns" ? "campaigns" : x.unit ?? x.label.toLowerCase()}</span>
              {x.sub && <span className="xs" style={{ color: x.tone === "warn" ? "var(--amber)" : "var(--ink-4)" }}>· {x.sub}</span>}
            </Link>))}
        </div>}

        {/* ---- what needs the brand */}
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g8" style={{ padding: "10px 16px", borderBottom: "1px solid var(--line)" }}>
            <span className="sm w5">Needs you</span>
            {t.actions.length + t.later.length > 0 && <span className="tnum xs i3">{t.actions.length + t.later.length}</span>}
          </div>
          {list.length ? list.map((a, i) => <ActionRow key={a.key} slug={slug} a={a} first={i === 0} />) : (
            <div className="row g12" style={{ padding: "18px 16px" }}><AgentFace kind="catalog" size={30} mood="happy" />
              <span className="col"><span className="sm w5">Nothing needs you today</span><span className="xs i3">Kaviar is watching stock, orders and ads</span></span></div>)}
          {t.later.length > 0 && <button type="button" className="today-more" onClick={() => setMore((v) => !v)}>
            {more ? "Show fewer" : `${t.later.length} more`}<Icon name="chev-d" size={12} style={{ transform: more ? "rotate(180deg)" : undefined }} /></button>}
        </div>

        {/* ---- what the agents finished */}
        {t.done.length > 0 && <div className="card" style={{ overflow: "hidden" }}>
          <button type="button" className="row g10 today-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((v) => !v)}>
            <span className="row" aria-hidden>{byWho.map((w, i) => <span key={w} style={{ marginLeft: i ? -6 : 0, borderRadius: 99, boxShadow: "0 0 0 2px #fff", display: "flex" }}><AgentFace kind={w} size={20} mood="happy" /></span>)}</span>
            <span className="sm w5">Done for you</span>
            <span className="xs i3 tnum">{t.done.length} in 7 days</span>
            {!doneOpen && <span className="xs i3 ell fill" style={{ minWidth: 0 }}>· latest: {t.done[0].text} · {t.done[0].when}</span>}
            {doneOpen && <span className="fill" />}
            <Icon name="chev-d" size={13} color="var(--ink-3)" style={{ transform: doneOpen ? "rotate(180deg)" : undefined, transition: "transform .2s" }} />
          </button>
          {doneOpen && t.done.map((d, i) => (
            <Link key={`${d.at}-${i}`} href={d.href} className="row g12 today-done" style={{ borderTop: "1px solid var(--line)" }}>
              <AgentFace kind={d.who} size={22} mood="happy" />
              <span className="col fill" style={{ minWidth: 0 }}><span className="sm i1 ell">{d.text}</span>{d.sub && <span className="xs i3 ell" title={d.sub}>{d.sub}</span>}</span>
              <span className="xs i3 tnum" style={{ flexShrink: 0 }}>{d.when}</span><Icon name="chev-r" size={12} color="var(--ink-4)" />
            </Link>))}
        </div>}

        {/* ---- the month in the store */}
        {(score || t.more.sellers.length > 0 || t.more.channels.length > 0 || t.more.week.length > 0 || t.more.rivals) && <div className="col g10">
          <span className="sm w5">Your store this month</span>
          <div className="today-store" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            {score && <Score k={score} />}
            {t.more.sellers.length > 0 && <Block href={`${base}/shopify?tab=products`} title="Best sellers" icon="bag">
              {t.more.sellers.map((x) => (
                <span key={x.title} className="row g10" style={{ minWidth: 0 }}>
                  {x.image ? <img src={x.image} alt="" loading="lazy" style={{ width: 28, height: 28, borderRadius: 7, objectFit: "cover", flexShrink: 0, background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }} /> : <span style={{ width: 28, height: 28, borderRadius: 7, background: "var(--tray-2)", flexShrink: 0 }} />}
                  <span className="col fill" style={{ minWidth: 0, gap: 4 }}>
                    <span className="row between g8"><span className="xs w5 ell">{x.title}</span><span className="xs tnum i2" style={{ flexShrink: 0 }}>{x.revenue}</span></span>
                    <span style={{ height: 4, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${Math.max(3, x.share)}%`, borderRadius: 99, background: "var(--ink)" }} /></span>
                  </span>
                </span>))}
            </Block>}
            {t.more.channels.length > 0 && <Block href={`${base}/shopify`} title="Where sales come from" icon="split">
              <span className="row" style={{ height: 8, borderRadius: 99, overflow: "hidden", gap: 2 }}>{t.more.channels.map((c) => <span key={c.name} style={{ width: `${Math.max(2, c.share)}%`, background: c.color }} />)}</span>
              <span className="col g4">{t.more.channels.slice(0, 4).map((c) => <span key={c.name} className="row g8 xs"><span style={{ width: 8, height: 8, borderRadius: 3, background: c.color, flexShrink: 0 }} /><span className="i2 ell fill">{c.name}</span><span className="tnum w5">{c.share}%</span></span>)}</span>
            </Block>}
            {t.more.week.length > 0 && <Block href={`${base}/shopify`} title="When people buy" icon="calendar">
              <span className="sm w5">{t.more.bestDay ?? "Too few orders to say"}</span>
              {(() => { const max = Math.max(...t.more.week.map((x) => x.orders), 1); return (
                <span className="row" style={{ alignItems: "flex-end", gap: 6, height: 52, marginTop: "auto" }}>{t.more.week.map((x) => (
                  <span key={x.day} className="col fill" style={{ alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" }} title={`${x.orders} orders`}>
                    <span style={{ width: "100%", height: `${Math.max(4, (x.orders / max) * 100)}%`, borderRadius: 4, background: x.orders === max && t.more.bestDay !== "Evenly through the week" ? "var(--ink)" : "#D9D6D1" }} />
                    <span style={{ fontSize: 10, color: "var(--ink-3)" }}>{x.day}</span>
                  </span>))}</span>); })()}
            </Block>}
            {t.more.rivals && <Block href={`${base}/competitors`} title="Competitors’ ads" icon="globe">
              <span className="row g6" style={{ alignItems: "baseline" }}><span className="tnum" style={{ fontSize: 22, fontWeight: 600 }}>{t.more.rivals.ads.toLocaleString("en-US")}</span><span className="xs i3">running · {t.more.rivals.brands} brand{t.more.rivals.brands === 1 ? "" : "s"}</span></span>
              <span className="xs i3 tnum">{t.more.rivals.new30.toLocaleString("en-US")} new in 30 days</span>
              {t.more.rivals.top && <span className="xs ell" style={{ marginTop: "auto" }} title="The message most of their ads lead with">Most say “{t.more.rivals.top}”</span>}
            </Block>}
          </div>
        </div>}
      </div>
    </div>
  );
}

function Block({ href, title, icon, children }: { href: string; title: string; icon: IconName; children: React.ReactNode }) {
  return (
    <Link href={href} className="today-block">
      <span className="row between g8"><span className="xs w5 i2">{title}</span><Icon name={icon} size={14} color="#8B8883" /></span>
      {children}
    </Link>
  );
}
