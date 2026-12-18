"use client";
/* eslint-disable @next/next/no-img-element -- the store's own product pictures */
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import type { Today, Tile } from "@/lib/growth/today";
import { Score } from "@/components/bento";
import { GoogleLogo, MetaLogo } from "@/components/logos";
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

export function TodayView({ slug, t, day, hello }: { slug: string; t: Today; day: string; hello: string }) {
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
        {/* ---- the greeting: Iris, who reads the numbers each morning, and the day */}
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "center" }}>
          <div className="row g14" style={{ minWidth: 0 }}>
            <span className="today-face"><AgentFace kind="analyst" size={40} mood="happy" /></span>
            <div className="col g2" style={{ minWidth: 0 }}>
              <h1 style={{ fontSize: 24, lineHeight: "30px", fontWeight: 600, letterSpacing: "-0.02em" }}>{hello}</h1>
              <span className="row g6 sm i3" style={{ minWidth: 0 }}><span style={{ flexShrink: 0 }}>{day}</span><span aria-hidden>·</span>
                <Rotate lines={[
                  ...(t.more.note ? [<span key="note" className="i1">{t.more.note}</span>] : []),
                  ...(t.pulse ? [<span key="pulse">Yesterday <b className="i1 w5 tnum">{t.pulse.sales}</b> from {t.pulse.orders} order{t.pulse.orders === 1 ? "" : "s"}
                    {t.pulse.delta && <span className="tnum" style={{ color: tone(t.pulse.delta), fontWeight: 600 }}> {arrow(t.pulse.delta)} {t.pulse.delta.text}</span>}</span>] : []),
                  ...(t.actions[0] ? [<span key="next">{t.actions.length + t.later.length} thing{t.actions.length + t.later.length === 1 ? " needs" : "s need"} you · first: <span className="i1">{t.actions[0].title}</span></span>] : []),
                ]} /></span>
            </div>
          </div>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn sm" disabled={busy} onClick={() => go("check", () => checkNow(slug))} title={t.pilot.last ? `Checked ${t.pilot.last}` : "First check within the hour"}>
              <Icon name={doing === "check" ? "spinner" : "refresh"} size={12} className={doing === "check" ? "spin" : undefined} />Check now</button>
          </div>
        </div>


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
              <span className="xs i3">{x.label === "Ad Campaigns" ? "ad campaigns" : x.unit ?? x.label.toLowerCase()}</span>
              {x.sub && <span className="xs" style={{ color: x.tone === "warn" ? "var(--amber)" : "var(--ink-4)" }}>· {x.sub}</span>}
            </Link>))}
        </div>}

        {/* ---- the month in the store */}
        {(score || t.more.sellers.length > 0 || t.more.channels.length > 0 || t.more.week.length > 0 || t.more.rivals) && <div className="col g10">
          <span className="sm w5">Your store this month</span>
          <div className="today-store" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            {score && <Score k={score} />}
            {t.more.sellers.length > 0 && <Block href={`${base}/shopify?tab=products`} title="Best sellers" icon="bag">
              {t.more.sellers.map((x, k) => (
                <span key={x.title} className="row g10" style={{ minWidth: 0 }}>
                  <span style={{ position: "relative", flexShrink: 0 }}>
                    {x.image ? <img src={x.image} alt="" loading="lazy" style={{ width: 34, height: 34, borderRadius: 9, objectFit: "cover", display: "block", background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }} /> : <span style={{ width: 34, height: 34, borderRadius: 9, background: "var(--tray-2)", display: "block" }} />}
                    <span className="rank" data-first={k === 0 || undefined}>{k + 1}</span>
                  </span>
                  <span className="col fill" style={{ minWidth: 0, gap: 4 }}>
                    <span className="row between g8"><span className="xs w5 ell">{x.title}</span><span className="xs tnum i2" style={{ flexShrink: 0 }}>{x.revenue}</span></span>
                    <span style={{ height: 4, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${Math.max(3, x.share)}%`, borderRadius: 99, background: "var(--ink)" }} /></span>
                  </span>
                </span>))}
            </Block>}
            {t.more.channels.length > 0 && <Block href={`${base}/shopify`} title="Where sales come from" icon="split">
              <Podium items={t.more.channels} />
            </Block>}
            {t.more.week.length > 0 && <Block href={`${base}/shopify`} title="When people buy" icon="calendar">
              <span className="sm w5">{t.more.bestDay ?? "Too few orders to say"}</span>
              {(() => { const max = Math.max(...t.more.week.map((x) => x.orders), 1); return (
                <span className="row" style={{ alignItems: "flex-end", gap: 6, height: 52, marginTop: "auto" }}>{t.more.week.map((x) => (
                  <span key={x.day} className="col fill" style={{ alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" }} title={`${x.orders} orders`}>
                    <span style={{ width: "100%", height: `${Math.max(4, (x.orders / max) * 100)}%`, borderRadius: 4, background: x.orders === max && t.more.bestDay !== "Evenly through the week" ? "var(--ink)" : "#D9D6D1" }} />
                    <span style={{ fontSize: 10, color: x.orders === max && t.more.bestDay !== "Evenly through the week" ? "var(--ink)" : "var(--ink-3)", fontWeight: x.orders === max && t.more.bestDay !== "Evenly through the week" ? 600 : 400 }}>{x.day}</span>
                  </span>))}</span>); })()}
            </Block>}
            {t.more.rivals && <Block href={`${base}/competitors`} title="Competitors’ ads" icon="globe">
              {t.more.rivals.best.length > 0 && <Deck cards={t.more.rivals.best} />}
              {t.more.rivals.ads > 0 ? <>
                <span className="row g6" style={{ alignItems: "baseline" }}><span className="tnum" style={{ fontSize: 22, fontWeight: 600 }}>{t.more.rivals.ads.toLocaleString("en-US")}</span><span className="xs i3">running · {t.more.rivals.brands} brand{t.more.rivals.brands === 1 ? "" : "s"} · {t.more.rivals.new30.toLocaleString("en-US")} new in 30 days</span></span>
              </> : <span className="xs i3">Their longest-running ads</span>}
              {t.more.rivals.top && <span className="xs ell" title="The message most of their ads lead with">Most say “{t.more.rivals.top}”</span>}
            </Block>}
          </div>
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

      </div>
    </div>
  );
}

/** One line at a time under the greeting — Iris's reading, yesterday, what needs you — changing every few seconds; still while pointed at. */
function Rotate({ lines }: { lines: React.ReactNode[] }) {
  const [i, setI] = useState(0), [hold, setHold] = useState(false);
  useEffect(() => {
    if (lines.length < 2 || hold || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % lines.length), 5200);
    return () => clearInterval(t);
  }, [lines.length, hold]);
  if (!lines.length) return null;
  return (
    <span className="rotate ell" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} aria-live="polite">
      <span key={i % lines.length} className="rotate-in">{lines[i % lines.length]}</span>
    </span>
  );
}

const CHANNEL_ICON: Record<string, IconName> = { direct: "pointer", email: "msg", other: "globe" };
const logoOf = (key: string) => (key === "meta" ? <MetaLogo size={15} /> : key === "google" ? <GoogleLogo size={15} /> : <Icon name={CHANNEL_ICON[key] ?? "globe"} size={14} color="var(--ink-2)" />);

/** Where sales come from, as a podium: the biggest channel in the middle and tallest, each with its logo; the rest underneath. */
function Podium({ items }: { items: Today["more"]["channels"] }) {
  const top = items.slice(0, 3), order = [top[1], top[0], top[2]].filter((x): x is (typeof top)[number] => Boolean(x)), max = top[0]?.share || 1;
  return (
    <div className="col g8" style={{ marginTop: "auto" }}>
      <div className="row" style={{ alignItems: "flex-end", gap: 8 }}>
        {order.map((c) => {
          const rank = top.indexOf(c) + 1;
          return (
            <div key={c.key} className="col fill" style={{ alignItems: "center", gap: 6, minWidth: 0 }} title={`${c.name} · ${c.share}% of sales`}>
              <span className="podium-logo">{logoOf(c.key)}</span>
              <span className="podium-step" data-first={rank === 1 || undefined} style={{ height: 30 + (c.share / max) * 54 }}>
                <span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{c.share}%</span>
                <span style={{ fontSize: 10, opacity: 0.6 }}>#{rank}</span>
              </span>
              <span className="xs i2 ell" style={{ maxWidth: "100%" }}>{c.name}</span>
            </div>);
        })}
      </div>
      {items.length > 3 && <span className="xs i3 ell">{items.slice(3).map((c) => `${c.name} ${c.share}%`).join(" · ")}</span>}
    </div>
  );
}

/** Competitors' longest-running ads, fanned out like a hand of cards — the longest on top; pointing spreads them. */
function Deck({ cards }: { cards: NonNullable<Today["more"]["rivals"]>["best"] }) {
  const hand = [...cards].reverse(), mid = (hand.length - 1) / 2;
  return (
    <div className="deck" aria-label="Their longest-running ads">
      {hand.map((c, i) => (
        <img key={c.image} src={c.image} alt="" loading="lazy" className="deck-card" title={`${c.page}${c.days != null ? ` · ran ${c.days} days` : ""}`}
          onError={(e) => { e.currentTarget.style.display = "none"; }} style={{ zIndex: i + 1, ["--d" as string]: i - mid }} />))}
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
