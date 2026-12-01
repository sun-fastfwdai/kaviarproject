"use client";
/* eslint-disable @next/next/no-img-element -- product photos, the brand's ads and competitor ads, served by the app itself */
import { useCallback, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { Modal } from "@/components/modal";
import { Combo } from "@/components/combo";
import { Working, type Work } from "@/components/working";
import type { PlanAd, PlanExtras } from "@/lib/growth/plans";
import { REASON_NAME, type MixSource, type PlanCard } from "@/lib/growth/plans-rules";
import { passes, totalOf } from "@/lib/creative/rubric";
import { COUNTRIES, countriesIn } from "@/lib/meta/place-rules";
import { PER_COUNTRY, type PlaceAdvice } from "@/lib/meta/places-rules";
import type { Ready } from "@/lib/meta/place";
import type { Results } from "@/lib/queries/growth";
import { decide } from "../../optimize/actions";
import { setAdStatus } from "../../creative/actions";
import { approvePlanFor, changeBudgetOnMeta, deleteOwnPlan, metaCheck, placeStep, sendPictures, setPlanBudget, switchPlan } from "../actions";
import { Editor, Variants } from "./creatomate";

/**
 * One campaign, laid out the way an ad platform shows it: its name and delivery, its settings, what this campaign alone has brought back,
 * and its ads in a table — each ad with its own results, opened one at a time to see the whole ad and where it came from. Ads are made
 * on the Create ads page and approved, published and switched on from here. No forecasts: only what has happened.
 */
type Props = {
  slug: string; currency: string; plan: PlanCard; ads: PlanAd[]; results: PlanExtras["results"];
  adStats: Record<string, Results & { status: string | null }>; made: Record<string, MixSource>; changes: PlanExtras["pilot"]["changes"];
  variants: PlanExtras["variants"]; ct: { ready: boolean; editor: boolean }; // Creatomate: rendering, and its editor
};
const AUDIENCE = { warm: "Your buyers", lookalike: "People like your buyers", cold: "New people" } as const;
/** What Meta says about one ad, in plain words. */
const META_STATE: Record<string, [string, string]> = {
  ACTIVE: ["Active", "var(--green)"], PAUSED: ["Paused", "var(--ink-2)"], CAMPAIGN_PAUSED: ["Paused", "var(--ink-2)"], ADSET_PAUSED: ["Paused", "var(--ink-2)"],
  PENDING_REVIEW: ["In Meta’s review", "var(--amber)"], IN_PROCESS: ["In Meta’s review", "var(--amber)"], DISAPPROVED: ["Rejected by Meta", "var(--red)"], WITH_ISSUES: ["Has issues", "var(--red)"],
};
const COLS = "minmax(260px, 3fr) 120px 52px 80px 60px 88px 64px 150px";

export function PlanView({ slug, currency, plan: p, ads, results, adStats, made, changes, variants, ct }: Props) {
  const base = `/brands/${slug}`, router = useRouter(), create = `${base}/campaigns/${encodeURIComponent(p.key)}/create`;
  const [busy, start] = useTransition();
  const [doing, setDoing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [confirm, setConfirm] = useState<false | "place" | "on" | "off" | "budget">(false);
  const [open, setOpen] = useState<PlanAd | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [check, setCheck] = useState<{ ready: Ready | null; link: string | null; advice: PlaceAdvice | null } | "asking" | null>(null);
  const [sending, setSending] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [pick, setPick] = useState<{ page?: string; pixel?: string; country: string }>({ country: p.meta?.country ?? "US" });
  const [daily, setDaily] = useState(String(Math.round(p.budget / Math.max(1, p.days))));
  const [days, setDays] = useState(p.days);
  const clear = useCallback(() => setWork(null), []);
  const usd = (v: number, cents = false) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: cents ? 2 : 0 }).format(v);
  const go = (what: string, f: () => Promise<{ error?: string } | void>, done?: string) => { setDoing(what); setErr(null); start(async () => { const r = await f(); if (r && r.error) setErr(r.error); else { router.refresh(); if (done) setWork({ done }); } setDoing(null); }); };
  const spin = (k: string, c?: string) => doing === k && <Icon name="spinner" size={13} className="spin" color={c} />;

  const okAds = ads.filter((x) => x.status === "approved"), toReview = ads.filter((x) => x.status === "review");
  const placedN = okAds.filter((x) => p.meta?.placed?.[x.id]).length, unplaced = p.meta ? okAds.length - placedN : 0;
  const running = results?.status === "ACTIVE";
  const perDay = p.meta?.daily ?? p.budget / Math.max(1, p.days);
  const manager = p.meta ? `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${p.meta.account}&selected_campaign_ids=${p.meta.campaignId}` : null;
  const status = p.meta ? (running ? ["Active", "#34C77B", "var(--green)"] : ["Paused", "#B5B2AC", "var(--ink-2)"]) : toReview.length ? ["Ads to review", "#E9B949", "var(--amber)"] : okAds.length ? ["Ready to publish", "#4C7BD9", "var(--blue)"] : p.stage === "suggested" && p.reason !== "own" ? ["Recommended", "#121212", "var(--ink)"] : ["Draft", "#D9D6D1", "var(--ink-3)"];
  const country = (k: string) => COUNTRIES.find(([c]) => c === k)?.[1] ?? k;
  const date = (v: string) => new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric" });

  const openPlace = () => {
    setErr(null); setConfirm("place"); setCheck("asking");
    metaCheck(slug, p.key).then((r) => { setCheck({ ready: r.ready, link: r.link, advice: r.advice }); setPick((x) => ({ country: r.country, page: x.page ?? r.ready?.pages[0]?.id, pixel: x.pixel ?? r.ready?.pixels[0]?.id })); }).catch(() => setCheck({ ready: null, link: null, advice: null }));
  };
  // Otto puts it on Meta piece by piece — the campaign, the ad set, each ad — and the dock says which piece he is on. All of it paused.
  const launch = () => {
    setConfirm(false); setErr(null); setDoing("launch");
    const say = (what: string) => setWork({ who: "qa", what: `Otto · ${what}`, usually: "Meta takes a few seconds for each piece", since: Date.now() });
    say(p.meta ? (p.meta.adset ? "Placing the ads on Meta" : "Making the ad set") : "Making the campaign on Meta, paused");
    start(async () => {
      if (!p.approvedAt) await approvePlanFor(slug, p.key, p.budget, p.days);
      for (let i = 0; i < 16; i++) {
        const r = await placeStep(slug, p.key, pick);
        if (r.error) { setWork({ done: r.error, bad: true }); setErr(r.error); router.refresh(); break; }
        if (r.done) { router.refresh(); setWork({ done: `${r.placed} ad${r.placed === 1 ? " is" : "s are"} on Meta, paused — switch the campaign on when you’re ready` }); break; }
        say(r.next ?? "Placing the ads on Meta"); router.refresh();
      }
      setDoing(null);
    });
  };
  const flip = (on: boolean) => { setConfirm(false); setErr(null); setDoing("switch"); setWork({ who: "qa", what: on ? "Otto · Switching the campaign on" : "Otto · Pausing the campaign", usually: "A few seconds", since: Date.now() });
    start(async () => { const r = await switchPlan(slug, p.key, on); if (r.error) { setWork({ done: r.error, bad: true }); setErr(r.error); } else { router.refresh(); setWork({ done: on ? `It’s running — ${usd(perDay)} a day for ${p.days} days` : "Paused on Meta. Nothing more is spent." }); } setDoing(null); }); };
  const review = (id: string, s: "approved" | "rejected" | "review") => go(id, () => setAdStatus(slug, id, s));
  const saveBudget = () => {
    const total = (Number(daily) || 0) * days;
    if (p.meta) { setConfirm(false); setWork({ who: "qa", what: "Otto · Changing the budget on Meta", usually: "A few seconds", since: Date.now() }); go("budget", () => changeBudgetOnMeta(slug, p.key, total, days), `Meta now has ${usd(total / days)} a day for this campaign`); }
    else { setConfirm(false); go("budget", () => setPlanBudget(slug, p.key, total, days), `Budget saved — ${usd(total / days)} a day for ${days} days`); }
  };

  // The one next step, as an ad platform's main button.
  const main = !ads.length ? <Link className="btn dark" href={create}><Icon name="plus" size={13} color="#fff" />Create ads</Link>
    : !p.meta && okAds.length ? <button type="button" className="btn dark" disabled={busy} onClick={openPlace}>{spin("launch", "#fff") || <Icon name="facebook" size={13} color="#fff" />}Publish to Meta</button>
    : p.meta && unplaced > 0 ? <button type="button" className="btn dark" disabled={busy} onClick={openPlace}>{spin("launch", "#fff") || <Icon name="facebook" size={13} color="#fff" />}Add {unplaced} ad{unplaced === 1 ? "" : "s"} to Meta</button>
    : null;
  const ret = results && results.spend > 0 ? results.revenue / results.spend : null;

  return (
    <div className="scroll" style={{ padding: "22px 24px 96px" }}>
      <div className="col g16">
        {/* ---- the campaign: what it is, its delivery, and the one thing to do next */}
        <div className="row between g16" style={{ flexWrap: "wrap", alignItems: "center" }}>
          <div className="row g12" style={{ minWidth: 0 }}>
            {p.image ? <img src={p.image} alt="" width={52} height={52} style={{ borderRadius: 12, objectFit: "cover", flexShrink: 0, background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }} />
              : <span style={{ width: 52, height: 52, borderRadius: 12, background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="megaphone" size={18} color="#8B8883" /></span>}
            <div className="col g4" style={{ minWidth: 0 }}>
              <span className="row g10" style={{ flexWrap: "wrap" }}>
                <h1 className="h2" style={{ fontWeight: 600 }}>{p.title}</h1>
                <span className="row g6 sm w5" style={{ color: status[2] }}><span style={{ width: 7, height: 7, borderRadius: 99, background: status[1] }} />{status[0]}</span>
              </span>
              <span className="row g6 xs i3" style={{ flexWrap: "wrap" }}>
                {p.reason !== "own" && <span style={{ padding: "0 6px", borderRadius: 4, lineHeight: "18px", background: p.urgent ? "var(--amber-bg)" : "var(--tray-2)", color: p.urgent ? "var(--amber)" : "var(--ink-2)" }}>{REASON_NAME[p.reason]}{p.when ? ` · ${p.when}` : ""}</span>}
                <span>{p.c.product}</span>
              </span>
            </div>
          </div>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            {p.meta && placedN > 0 && <button type="button" role="switch" aria-checked={running} className="row g8 btn" disabled={busy} onClick={() => setConfirm(running ? "off" : "on")}>
              {spin("switch") || <span className={`switch${running ? " on" : ""}`} aria-hidden style={{ width: 28, height: 16, padding: 2, background: running ? "#34C77B" : undefined }}><span className="k" style={{ width: 12, height: 12 }} /></span>}{running ? "On" : "Off"}</button>}
            {manager && <a className="btn" href={manager} target="_blank" rel="noreferrer">Ads Manager<Icon name="external" size={12} /></a>}
            {main}
          </div>
        </div>

        {err && <div className="row g8 sm" style={{ padding: "10px 14px", borderRadius: 12, background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" />{err}</div>}

        {/* ---- its settings, as an ad platform lists them */}
        <div className="card" style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {([
            ["Budget", <>{usd(perDay)} a day · {p.days} days</>, <button key="e" type="button" className="btn quiet sm" onClick={() => { setDaily(String(Math.round(perDay))); setDays(p.days); setConfirm("budget"); }}><Icon name="pencil" size={11} />Edit</button>],
            ["Audience", <>{AUDIENCE[p.c.kind]}{p.c.audience ? <span className="i3"> · {p.c.audience.toLocaleString("en-US")}</span> : null}</>, null],
            ["Shown in", p.meta?.country ? countriesIn(p.meta.country).map(country).join(", ") : <span className="i3">Chosen when you publish</span>, null],
            ["Schedule", p.meta?.onAt ? <>{date(p.meta.onAt)}{p.meta.until ? ` – ${date(p.meta.until)}` : ""}</> : <span className="i3">Not started</span>, null],
          ] as const).map(([k, v, extra], i) => (
            <div key={k} className="col g2" style={{ flex: "1 1 200px", padding: "12px 16px", borderLeft: i ? "1px solid var(--line)" : undefined, minWidth: 0 }}>
              <span className="row between g8"><span className="xs i3">{k}</span>{extra}</span>
              <span className="sm w5 tnum ell">{v}</span>
            </div>))}
        </div>

        {/* ---- what this campaign alone has brought back — real numbers since it started */}
        {p.meta && results && <div className="card" style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {([
            ["Spent", usd(results.spend), null],
            ["Sales", usd(results.revenue), "Shopify orders from this campaign’s ads"],
            ["Orders", String(results.orders), null],
            ["Return", ret == null ? "–" : `${ret.toFixed(2)}×`, "Sales ÷ spent"],
            ["Cost per order", results.orders ? usd(results.spend / results.orders, true) : "–", null],
            ["Clicks", results.clicks.toLocaleString("en-US"), results.impressions ? `${((results.clicks / results.impressions) * 100).toFixed(1)}% of ${results.impressions.toLocaleString("en-US")} views` : null],
          ] as const).map(([k, v, t], i) => (
            <div key={k} className="col g2" style={{ flex: "1 1 140px", padding: "12px 16px", borderLeft: i ? "1px solid var(--line)" : undefined }} title={t ?? undefined}>
              <span className="xs i3">{k}{i === 0 ? " · since it started" : ""}</span>
              <span className="tnum" style={{ fontSize: 22, lineHeight: "28px", fontWeight: 600, color: k === "Return" && ret != null ? (ret >= 1 ? "var(--green)" : "var(--red)") : "var(--ink)" }}>{v}</span>
            </div>))}
        </div>}

        {/* ---- what Autopilot found for this campaign: one yes or no each */}
        {changes.length > 0 && <div className="card">
          {changes.map((c, i) => (
            <div key={c.id} className="row g12" style={{ padding: "10px 16px", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <AgentFace kind="qa" size={22} />
              <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{c.title}</span><span className="xs i3 ell" title={c.why}>{c.before && c.after ? `${c.before} → ${c.after} · ` : ""}{c.why}</span></span>
              <button type="button" className="btn dark sm" disabled={busy} onClick={() => go(c.id, () => decide(slug, [c.id], "approved"), "Change approved")}>{spin(c.id, "#fff")}Approve</button>
              <button type="button" className="btn quiet sm" disabled={busy} onClick={() => go(c.id, () => decide(slug, [c.id], "skipped"))}>Skip</button>
            </div>))}
        </div>}

        {/* ---- its ads, each with its own results */}
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row between g10" style={{ padding: "10px 12px 10px 16px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <span className="row g8"><span className="h3" style={{ fontWeight: 600 }}>Ads</span><span className="xs i3 tnum">{ads.length}</span></span>
            <span className="row g6">
              {toReview.length > 1 && <button type="button" className="btn sm" disabled={busy} onClick={() => go("all", async () => { for (const x of toReview) await setAdStatus(slug, x.id, "approved"); }, `${toReview.length} ads approved`)}>{spin("all") || <Icon name="check" size={12} />}Approve all {toReview.length}</button>}
              {ads.length > 0 && p.ads && <Link className="btn quiet sm" href={`${base}/creative/${p.ads.batchId}`}><Icon name="pencil" size={11} />Edit in studio</Link>}
              {ads.length > 0 && <Link className="btn dark sm" href={create}><Icon name="plus" size={12} color="#fff" />Create ads</Link>}
            </span>
          </div>
          {ads.length === 0 ? (
            <div className="col g10" style={{ padding: "36px 16px", alignItems: "center", textAlign: "center" }}>
              <span className="row g6">{(["builder", "analyst", "qa"] as const).map((k) => <AgentFace key={k} kind={k} size={28} />)}</span>
              <span className="h3" style={{ fontWeight: 600 }}>No ads yet</span>
              <span className="sm i3" style={{ maxWidth: 420 }}>Pick competitor ads that kept running and what your customers say — Remy mixes them into ads for this campaign</span>
              <Link className="btn dark" href={create}><Icon name="plus" size={13} color="#fff" />Create ads</Link>
            </div>
          ) : <div style={{ overflowX: "auto" }}><div style={{ minWidth: 940 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 16px", minHeight: 34, alignItems: "center", background: "var(--tray)", borderBottom: "1px solid var(--line)" }}>
              {["Ad", "Status", "Otto", "Spent", "Orders", "Sales", "Return", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 2 && i <= 6 ? "right" : "left" }} title={h === "Otto" ? "Otto’s score for the picture, out of 100 — 85 passes" : undefined}>{h}</span>)}
            </div>
            {ads.map((a) => {
              const st = adStats[a.id], on = p.meta?.placed?.[a.id], src = made[a.id], score = a.check?.scores ? totalOf(a.check.scores) : null, r = st && st.spend > 0 ? st.revenue / st.spend : null;
              const [label, color] = on ? META_STATE[st?.status ?? ""] ?? ["On Meta", "var(--ink-2)"] : a.status === "review" ? ["To review", "var(--amber)"] : p.meta ? ["Not on Meta yet", "var(--blue)"] : ["Approved", "var(--green)"];
              return (
                <div key={a.id} className="hv" style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "8px 16px", alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                  <button type="button" className="row g12" style={{ minWidth: 0, textAlign: "left" }} onClick={() => setOpen(a)}>
                    <span style={{ width: 48, height: 60, borderRadius: 8, overflow: "hidden", flexShrink: 0, background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }}>{a.image && <img src={a.image.startsWith("/api/assets/") ? `${a.image}?w=480` : a.image} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}</span>
                    <span className="col g2" style={{ minWidth: 0 }}>
                      <span className="sm w5 ell" style={{ color: "var(--ink)" }}>{a.headline || a.hook}</span>
                      <span className="xs i3 ell" title={src?.rival ? `${src.rival.page}: ${src.rival.text}` : a.why}>{src?.rival ? `From ${src.rival.page}${src.rival.days != null ? ` · ran ${src.rival.days} days` : ""}${src.review ? " + a review" : ""}` : src?.review ? "From a customer review" : a.hook}</span>
                    </span>
                  </button>
                  <span className="xs w5" style={{ color }}>{label}</span>
                  <span className="sm tnum w5" style={{ textAlign: "right", color: score == null ? "var(--ink-3)" : passes(a.check) ? "var(--green)" : "var(--amber)" }} title={a.check?.note}>{score ?? "–"}</span>
                  <span className="sm tnum" style={{ textAlign: "right" }}>{st ? usd(st.spend) : <span className="i3">–</span>}</span>
                  <span className="sm tnum" style={{ textAlign: "right" }}>{st ? st.orders : <span className="i3">–</span>}</span>
                  <span className="sm tnum w5" style={{ textAlign: "right" }}>{st ? usd(st.revenue) : <span className="i3">–</span>}</span>
                  <span className="sm tnum w5" style={{ textAlign: "right", color: r == null ? "var(--ink-3)" : r >= 1 ? "var(--green)" : "var(--red)" }}>{r == null ? "–" : `${r.toFixed(2)}×`}</span>
                  <span className="row g4" style={{ justifyContent: "flex-end" }}>
                    {a.status === "review" ? <>
                      <button type="button" className="btn dark sm" disabled={busy} onClick={() => review(a.id, "approved")}>{spin(a.id, "#fff") || <Icon name="check" size={11} color="#fff" />}Approve</button>
                      <button type="button" className="btn quiet sm ic" disabled={busy} aria-label="Reject" title="Reject" onClick={() => review(a.id, "rejected")}><Icon name="x" size={12} /></button>
                    </> : <button type="button" className="btn quiet sm" onClick={() => setOpen(a)}>View<Icon name="arrow-r" size={11} /></button>}
                  </span>
                </div>); })}
          </div></div>}
        </div>

        {p.reason === "own" && !ads.length && !p.meta && <button type="button" className="btn quiet sm" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => start(async () => { await deleteOwnPlan(slug, p.key); router.push(`${base}/campaigns`); })}>Delete this campaign</button>}
      </div>

      {open && (() => {
        const a = ads.find((x) => x.id === open.id) ?? open, st = adStats[a.id], src = made[a.id], on = p.meta?.placed?.[a.id], c = a.check;
        const r = st && st.spend > 0 ? st.revenue / st.spend : null;
        return (
          <Modal icon={<AgentFace kind="builder" size={18} />} title={a.headline || a.hook} sub={a.status === "review" ? "Waiting for your yes" : on ? "On Meta" : "Approved"} onClose={() => setOpen(null)} width={820}
            footer={<>{ct.editor && !on ? <button type="button" className="btn" style={{ marginRight: "auto" }} onClick={() => { setEditing(a.id); setOpen(null); }}><Icon name="pencil" size={12} />Final touch</button>
                : p.ads && <Link className="btn quiet" href={`${base}/creative/${p.ads.batchId}`} style={{ marginRight: "auto" }}><Icon name="pencil" size={12} />Edit in studio</Link>}
              {a.status === "review" ? <><button type="button" className="btn" disabled={busy} onClick={() => { review(a.id, "rejected"); setOpen(null); }}>Reject</button><button type="button" className="btn dark" disabled={busy} onClick={() => { review(a.id, "approved"); setOpen(null); }}><Icon name="check" size={12} color="#fff" />Approve</button></>
                : <button type="button" className="btn dark" onClick={() => setOpen(null)}>Close</button>}</>}>
            <div className="row top g20" style={{ flexWrap: "wrap" }}>
              <div style={{ width: 300, maxWidth: "100%", aspectRatio: "4 / 5", borderRadius: 12, overflow: "hidden", background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)", flexShrink: 0 }}>
                {a.image && <img src={a.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
              </div>
              <div className="col g14 fill" style={{ minWidth: 260 }}>
                <div className="col g6">
                  <span className="xs i3">Primary text</span><span className="sm" style={{ whiteSpace: "pre-wrap" }}>{a.text}</span>
                  <span className="row g8 sm" style={{ paddingTop: 4 }}><span className="w5">{a.headline || a.hook}</span><span className="pill" style={{ height: 22 }}>{a.cta}</span></span>
                </div>
                {st && <div className="col g6"><span className="xs i3">Results since it started</span>
                  <div className="row g8" style={{ flexWrap: "wrap" }}>{([["Spent", usd(st.spend)], ["Views", st.impressions.toLocaleString("en-US")], ["Clicks", `${st.clicks.toLocaleString("en-US")}${st.impressions ? ` · ${((st.clicks / st.impressions) * 100).toFixed(1)}%` : ""}`], ["Orders", String(st.orders)], ["Sales", usd(st.revenue)], ["Return", r == null ? "–" : `${r.toFixed(2)}×`]] as const).map(([k, v]) => (
                    <span key={k} className="col" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--tray)", minWidth: 92 }}><span className="xs i3">{k}</span><span className="sm w5 tnum">{v}</span></span>))}</div></div>}
                {(src?.rival || src?.review) && <div className="col g6"><span className="xs i3">Made from</span>
                  {src.rival && <span className="row top g10" style={{ padding: 10, borderRadius: 10, background: "var(--tray)" }}>
                    {src.rival.asset ? <img src={`/api/assets/${src.rival.asset}?w=480`} alt="" style={{ width: 44, height: 55, borderRadius: 6, objectFit: "cover", flexShrink: 0 }} /> : <Icon name="megaphone" size={16} color="#8B8883" style={{ marginTop: 2 }} />}
                    <span className="col" style={{ minWidth: 0 }}><span className="xs w5">{src.rival.page}{src.rival.days != null ? ` · ran ${src.rival.days} days` : ""}</span><span className="xs i3" style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{src.rival.text}</span><span className="xs i2">Its hook and layout</span></span></span>}
                  {src.review && <span className="col" style={{ padding: 10, borderRadius: 10, background: "var(--tray)" }}><span className="xs i2">“{src.review}”</span><span className="xs i3">A customer’s words — the proof</span></span>}
                </div>}
                {ct.ready && a.image && <Variants slug={slug} planKey={p.key} adId={a.id} have={variants[a.id] ?? {}} />}
                {c?.scores && <div className="row g10" style={{ padding: 10, borderRadius: 10, background: passes(c) ? "var(--green-bg)" : "var(--amber-bg)" }}>
                  <AgentFace kind="qa" size={22} /><span className="col fill"><span className="sm w5 tnum" style={{ color: passes(c) ? "var(--green)" : "var(--amber)" }}>Otto · {totalOf(c.scores)} of 100</span>{c.note && <span className="xs i2">{c.note}</span>}</span></div>}
              </div>
            </div>
          </Modal>);
      })()}

      {confirm === "budget" && (() => { const total = (Number(daily) || 0) * days; return (
        <Modal icon={<Icon name="receipt" size={16} />} title="Budget" sub={p.meta ? (running ? "It is running — the new amount applies from now" : "It is paused — nothing is spent until you switch it on") : undefined} onClose={() => setConfirm(false)} width={440}
          footer={<><button type="button" className="btn quiet" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy || total < 50 || days < 3} onClick={saveBudget}>{p.meta ? "Change it on Meta" : "Save"}</button></>}>
          <div className="col g12">
            <div className="row g10" style={{ alignItems: "flex-end" }}>
              <label className="col g4 fill"><span className="xs i2 w5">Daily budget</span>
                <span className="input"><span className="i3">$</span><input inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} autoFocus style={{ border: 0, outline: 0, background: "transparent", font: "inherit", width: "100%" }} /><span className="xs i3">a day</span></span></label>
              <div className="col g4"><span className="xs i2 w5">Run for</span><div className="seg">{[7, 14, 28].map((d) => <button key={d} type="button" className={`o${days === d ? " on" : ""}`} style={{ height: 32 }} onClick={() => setDays(d)}>{d} days</button>)}</div></div>
            </div>
            <span className="xs tnum" style={{ color: total >= 50 ? "var(--ink-3)" : "var(--red)" }}>{total >= 50 ? `${usd(total)} in all` : `At least ${usd(50)} in all`}</span>
          </div>
        </Modal>); })()}

      {confirm === "place" && (() => {
        const got = check && check !== "asking" ? check : null, r = got?.ready ?? null, asking = !got, page = r?.pages.find((x) => x.id === pick.page) ?? r?.pages[0], pixel = r?.pixels.find((x) => x.id === pick.pixel) ?? r?.pixels[0];
        const stop = asking ? null : !r ? "Meta isn’t connected — connect it in Settings › Integrations." : !r.account.ok ? r.account.note : !page ? "Kaviar can’t see a Facebook Page on this ad account. Reconnect Meta in Settings › Integrations and include your Page." : !pixel ? "This ad account has no Meta pixel, so purchases can’t be counted. Add the Facebook & Instagram app in Shopify." : !got?.link ? "Kaviar doesn’t know this product’s page on your store yet — run a sync in Settings." : r.dry && !r.dry.ok ? r.dry.note : null;
        const row = (k: string, v: React.ReactNode) => <span key={k} className="row between g12 sm" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", minHeight: 40 }}><span className="i3" style={{ flexShrink: 0 }}>{k}</span><span className="w5 ell" style={{ maxWidth: 440, textAlign: "right" }}>{v}</span></span>;
        const picked = countriesIn(pick.country), advice = got?.advice ?? null, set = (list: string[]) => setPick({ ...pick, country: list.join(",") });
        return (
          <Modal icon={<Icon name="facebook" size={16} />} title={p.meta ? "Add the ads to Meta" : "Publish to Meta"} sub="Everything is made paused. Nothing is spent until you switch it on." onClose={() => setConfirm(false)} width={600}
            footer={<><button type="button" className="btn quiet" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="btn dark" disabled={asking || Boolean(stop)} onClick={launch}>{asking && <Icon name="spinner" size={13} className="spin" color="#fff" />}{asking ? "Asking Meta…" : p.approvedAt ? "Publish, paused" : `Approve ${usd(perDay)} a day and publish, paused`}</button></>}>
            <div className="col">
              {row("Budget", `${usd(perDay)} a day · ${p.days} days`)}
              {row("Ads", `${okAds.length} approved${placedN ? ` · ${placedN} already there` : ""}`)}
              {!asking && r && <>
                {row("Shown as", r.pages.length > 1 ? <select className="input" style={{ height: 30, fontSize: 13 }} value={page?.id} onChange={(e) => setPick({ ...pick, page: e.target.value })} aria-label="Facebook Page">{r.pages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : page ? <span className="row g6" style={{ justifyContent: "flex-end" }}><Icon name="check" size={12} color="#1F7A52" />{page.name}</span> : <span style={{ color: "var(--red)" }}>No Page found</span>)}
                {row("Purchases counted by", pixel ? <span className="row g6" style={{ justifyContent: "flex-end" }}><Icon name="check" size={12} color="#1F7A52" />{pixel.name}</span> : <span style={{ color: "var(--red)" }}>No pixel found</span>)}
                {r.dry && row("Meta’s check", r.dry.ok ? <span className="row g6" style={{ justifyContent: "flex-end", color: "var(--green)" }}><Icon name="check" size={12} color="#1F7A52" />Accepts it</span> : <span style={{ color: "var(--red)" }}>Refused</span>)}
              </>}
              {!p.meta?.adset && <div className="col g8" style={{ paddingTop: 12 }}>
                <span className="row between"><span className="xs i2 w5">Shown to people in</span>{asking && <span className="row g6 xs i3"><Icon name="spinner" size={11} className="spin" />Iris is choosing</span>}</span>
                {!asking && <div className="row g6" style={{ flexWrap: "wrap" }}>{picked.map((k) => (
                  <span key={k} className="row g6 sm w5" style={{ height: 30, padding: picked.length > 1 ? "0 6px 0 10px" : "0 10px", borderRadius: 8, background: "var(--tray)" }}>{country(k)}
                    {picked.length > 1 && <button type="button" aria-label={`Remove ${country(k)}`} onClick={() => set(picked.filter((c) => c !== k))} style={{ width: 20, height: 20, borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="x" size={10} color="#8B8883" /></button>}</span>))}</div>}
                {advice && advice.places.length > 0 && <span className="row g6 xs i3"><AgentFace kind="analyst" size={16} />Iris’s pick · {advice.picks.map(country).join(", ")}</span>}
                {!asking && picked.length < 10 && <Combo label="Add a country" placeholder="Add another country" searchText="Search countries" value="" onChange={(v) => set([...picked, v])}
                  items={COUNTRIES.filter(([k]) => !picked.includes(k)).map(([k, n]) => ({ value: k, label: n, icon: "globe" as const, sub: advice?.places.find((x) => x.code === k)?.why.join(" · ") || "Meta finds the likely buyers there" }))} />}
                {!asking && picked.length > 1 && <span className="xs" style={{ color: perDay / picked.length < PER_COUNTRY ? "var(--amber)" : "var(--ink-3)" }}>One budget across {picked.length} countries — about {usd(perDay / picked.length)} a day each</span>}
              </div>}
              {stop && <span className="row top g8 sm" style={{ marginTop: 12, padding: "10px 12px", borderRadius: 12, background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" style={{ marginTop: 2, flexShrink: 0 }} /><span>{stop}</span></span>}
              {stop && p.meta?.adset && r?.dry && !r.dry.ok && <div className="row g8" style={{ marginTop: 10, flexWrap: "wrap" }}>
                <button type="button" className="btn sm" disabled={sending} onClick={() => { setSending(true); setSentNote(null); sendPictures(slug, p.key).then((x) => setSentNote(x.error ? `${x.sent} of ${x.total} sent · ${x.error}` : `${x.sent} picture${x.sent === 1 ? " is" : "s are"} in the ad account’s media library on Meta`)).catch((e: Error) => setSentNote(e.message.slice(0, 160))).finally(() => setSending(false)); }}>
                  {sending && <Icon name="spinner" size={12} className="spin" />}{sending ? "Sending…" : "Send the pictures to Meta’s library"}</button>
                {sentNote && <span className="xs i2" style={{ width: "100%" }}>{sentNote}</span>}
              </div>}
            </div>
          </Modal>);
      })()}
      {(confirm === "on" || confirm === "off") && p.meta && <Modal icon={<Icon name={confirm === "on" ? "play" : "pause"} size={16} />} title={confirm === "on" ? "Switch this campaign on" : "Pause this campaign"} sub={confirm === "on" ? "This is the step that spends money" : "Meta stops showing its ads. You can switch it on again."} onClose={() => setConfirm(false)} width={440}
        footer={<><button type="button" className="btn quiet" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="btn dark" onClick={() => flip(confirm === "on")}>{confirm === "on" ? `Start spending ${usd(perDay)} a day` : "Pause it"}</button></>}>
        {confirm === "on" ? <div className="col">
          {([["Spends", `${usd(perDay)} a day`], ["For", `${p.days} days · about ${usd(p.budget)} in all`], ["Then", "Meta stops it by itself"], ["Ads", `${placedN} on Meta`]] as const).map(([k, v]) => (
            <span key={k} className="row between g12 sm" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}><span className="i3">{k}</span><span className="w5">{v}</span></span>))}
        </div> : <span className="sm i2">{results ? `${usd(results.spend)} spent so far.` : "Nothing more is spent after this."}</span>}
      </Modal>}
      {editing && <Editor slug={slug} planKey={p.key} adId={editing} onClose={() => setEditing(null)} />}
      <Working work={work} onClear={clear} />
    </div>
  );
}
