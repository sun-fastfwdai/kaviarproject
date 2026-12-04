"use client";
/* eslint-disable @next/next/no-img-element -- the ad styles' covers and the brand's own pictures */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icon";
import { passes, totalOf, flagOf, type AdCheck } from "@/lib/creative/rubric";
import { AgentFace } from "@/components/agent";
import { Compare } from "@/components/compare";
import { runCheck } from "./shoots/actions";
import { drawDesign, readDesign } from "../campaigns/ads/actions";
import { dropKept, jobDismiss, jobEnd, jobOf, jobReopen, jobStart, jobStep, jobWatch, keptValue, useJob, useKept, useReopen } from "@/lib/jobs";

/**
 * Make ads, below the chat: finished static ad styles to recreate with the brand's own product. Each card is a designed ad — its layout,
 * type, colours and graphics stay; the brand's pack, words and logo go in. The brand says where the ads go before they're made: a
 * campaign, a new one Remy sets up, or Ads (unassigned, to add to a campaign later). Otto checks each one out of 100.
 */
export type AdStyle = { id: string; name: string; group: string; ratio: string | null; cover: string | null; made: number; best: number | null };
type Product = { title: string; image: string | null; price: string };
type Campaign = { key: string; title: string; product: string; ads: number; onMeta: boolean; own?: boolean };
type Size = "4:5" | "9:16" | "1:1";

const SIZES: [Size, string][] = [["4:5", "Feed"], ["9:16", "Story"], ["1:1", "Square"]];
const sizeOf = (ratio: string | null): Size => (ratio === "9:16" ? "9:16" : ratio === "1:1" ? "1:1" : "4:5");
const frameOf = (s: Size) => (s === "9:16" ? "9 / 16" : s === "1:1" ? "1 / 1" : "4 / 5");
const usd = (n: number) => `$${n.toFixed(2)}`;
// Each cover is shown whole, in its own shape (2:3, 9:16, 1:1…), so nothing on it is cut.
const dims = (ratio: string | null): [number, number] => { const m = /^(\d+):(\d+)$/.exec(ratio ?? ""); return m ? [Number(m[1]), Number(m[2])] : [3, 4]; };

export function AdStyles({ slug, styles, price, products, campaigns, pick }: {
  slug: string; styles: AdStyle[]; price: number | null; products: Product[]; campaigns: Campaign[]; pick: string | null;
}) {
  const [group, setGroup] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [chosen, setOpen] = useState<{ style: AdStyle; job: string } | null>(null);
  // The agent dock asks for a recreate the brand left: its window opens again on it.
  const re = useReopen(), reJob = re?.startsWith("rc:") ? jobOf(re) : null, reStyle = reJob ? styles.find((x) => x.id === reJob.meta?.style) ?? null : null;
  const open = chosen ?? (re && reStyle ? { style: reStyle, job: re } : null);
  const close = () => { setOpen(null); if (re) jobReopen(null); };
  const groups = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of styles) m.set(s.group, (m.get(s.group) ?? 0) + 1);
    return [...m];
  }, [styles]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return styles.filter((s) => (!group || s.group === group) && (!t || s.name.toLowerCase().includes(t) || s.group.toLowerCase().includes(t)));
  }, [styles, group, q]);
  const chip = (label: string, n: number, on: boolean, click: () => void) => (
    <button key={label} type="button" aria-pressed={on} onClick={click} className="row g6 sm" style={{ height: 32, padding: "0 12px", borderRadius: 99, flexShrink: 0, background: on ? "var(--ink)" : "#fff", color: on ? "#fff" : "var(--ink)", border: `1px solid ${on ? "var(--ink)" : "var(--line)"}` }}>
      {label}<span style={{ opacity: 0.55 }}>{n}</span></button>
  );

  return (
    <section className="col g14" aria-label="Static ads" style={{ width: "100%", maxWidth: 1280, paddingTop: 36 }}>
      <div className="row g12" style={{ flexWrap: "wrap" }}>
        <span className="row g8"><h2 className="h2">Static ads</h2><span className="sm i3">{styles.length}</span></span>
        <span className="fill" />
        <label className="row g8" style={{ height: 34, width: 240, padding: "0 12px", borderRadius: 99, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
          <Icon name="search" size={13} color="#8A8782" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search static ads" className="fill sm" style={{ border: 0, outline: "none", background: "transparent", font: "inherit", minWidth: 0 }} />
        </label>
      </div>
      {groups.length > 1 && <div className="row g6" style={{ overflowX: "auto", padding: 2, margin: -2 }}>
        {chip("All", styles.length, !group, () => setGroup(null))}
        {groups.map(([g, n]) => chip(g, n, group === g, () => setGroup(group === g ? null : g)))}
      </div>}
      <div style={{ columnWidth: 208, columnGap: 14 }}>
        {shown.map((s) => {
          const [w, h] = dims(s.ratio);
          return (
            <div key={s.id} className="col g4" style={{ breakInside: "avoid", marginBottom: 18 }}>
              <button type="button" className="as-card" style={{ aspectRatio: `${w} / ${h}` }} onClick={() => setOpen({ style: s, job: `rc:${s.id}:${Date.now().toString(36)}` })} aria-label={`Recreate ${s.name}`}>
                {s.cover ? <img src={s.cover} alt="" loading="lazy" />
                  : <span className="col" style={{ height: "100%", alignItems: "center", justifyContent: "center" }}><Icon name="image" size={22} color="#B5B2AC" /></span>}
                <span className="as-foot"><span className="as-go"><Icon name="repeat" size={13} />Recreate</span></span>
              </button>
              <span className="row g6" style={{ paddingTop: 4 }}><span className="sm w5 i1 ell fill">{s.name}</span>{s.ratio && <span className="xs i3">{s.ratio}</span>}</span>
              <span className="xs i3 ell" title={s.made ? `Made ${s.made}× for this brand${s.best != null ? ` · Otto’s best ${s.best} of 100` : ""}` : undefined}>
                {s.group}{s.made > 0 ? ` · ${s.made} made${s.best != null ? ` · best ${s.best}` : ""}` : ""}</span>
            </div>);
        })}
      </div>
      {!shown.length && <span className="sm i3" style={{ padding: "8px 2px" }}>Nothing matches “{q}”</span>}
      {open && <Recreate key={open.job} job={open.job} slug={slug} style={open.style} price={price} products={products} campaigns={campaigns} pick={pick} onClose={close} />}
    </section>
  );
}

/** Otto's verdict on one result: checking, its score out of 100, or what held it back. */
function Verdict({ check }: { check: AdCheck | null | undefined }) {
  if (check === undefined) return <span className="row g6 xs i3"><Icon name="spinner" size={11} className="spin" />Otto is checking</span>;
  if (check === null) return <span className="xs i3">Otto couldn’t check it</span>;
  const ok = passes(check), score = check.scores ? totalOf(check.scores) : null, flag = ok ? null : flagOf(check);
  const label = score != null ? `${score} of 100` : ok ? "Passes" : flag;
  return (
    <span className="col g2">
      <span className={`row g6 xs w5 ${ok ? "c-green" : "c-amber"}`}><Icon name={ok ? "check-circle" : "warning-circle"} size={12} />
        {label}{flag && flag !== label ? ` · ${flag}` : ""}</span>
      <span className="xs i3" style={{ lineHeight: "15px" }}>{check.note}</span>
    </span>
  );
}

type Where = "" | "new" | "camp"; // Ads · a new campaign · one of the brand's campaigns
type Stage = "where" | "what" | "making" | "done";
type Made = { size: Size; product: string; home: { key: string; title: string } | null; homeError?: string; ids: string[] };

/**
 * Recreate in two steps, like a short form: first where the ads go (Ads, a new campaign Remy sets up, or one of the brand's campaigns —
 * searched by name), then the product, the size and how many. While it is made the window shows each step; it can be closed — the work
 * goes on (lib/jobs), the agent dock shows it, and pressing the dock opens this window again where it is.
 */
function Recreate({ job, slug, style, price, products, campaigns, pick, onClose }: {
  job: string; slug: string; style: AdStyle; price: number | null; products: Product[]; campaigns: Campaign[]; pick: string | null; onClose: () => void;
}) {
  const base = `/brands/${slug}`, k = `${job}:`;
  const usable = products.filter((p) => p.image && /^https:\/\//.test(p.image));
  const [stage, setStage] = useKept<Stage>(`${k}stage`, "where");
  const [where, setWhere] = useKept<Where>(`${k}where`, "");
  const [camp, setCamp] = useKept<string>(`${k}camp`, "");
  const [q, setQ] = useState("");
  const [prod, setProd] = useKept(`${k}prod`, (usable.find((p) => p.title === pick) ?? usable[0])?.title ?? "");
  const [size, setSize] = useKept<Size>(`${k}size`, sizeOf(style.ratio));
  const [n, setN] = useKept(`${k}n`, 1);
  const [err, setErr] = useKept<string | null>(`${k}err`, null);
  const [made, setMade] = useKept<Made | null>(`${k}made`, null);
  const [checks, setChecks] = useKept<Record<string, AdCheck | null>>(`${k}checks`, {});
  const run = useJob(job);
  // This window shows the work while it's open; closed, the dock does. Closed after the end, nothing of it is kept.
  useEffect(() => {
    jobWatch(job, 1);
    return () => {
      jobWatch(job, -1);
      if (keptValue<Stage>(`${k}stage`) !== "making") { dropKept(k); if (jobOf(job)?.end) jobDismiss(job); }
    };
  }, [job, k]);

  // Campaigns the ads can join — the brand's own, ones with ads, ones on Meta — found by name or product.
  const homes = useMemo(() => campaigns.filter((c) => c.own || c.ads > 0 || c.onMeta), [campaigns]);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = t ? homes.filter((c) => `${c.title} ${c.product}`.toLowerCase().includes(t)) : homes;
    return [...list.filter((c) => c.product === pick), ...list.filter((c) => c.product !== pick)];
  }, [homes, q, pick]);
  const target = where === "camp" ? homes.find((c) => c.key === camp) ?? null : null;
  const whereName = where === "new" ? "A new campaign" : target ? target.title : "Ads";
  const p = usable.find((x) => x.title === prod) ?? null;
  const next = () => {
    // A campaign sells one product: it's picked for the ad, and stays changeable.
    if (target && usable.some((x) => x.title === target.product)) setProd(target.product);
    setStage("what");
  };

  const go = async () => {
    if (!p?.image) return;
    const image = p.image, product = p.title, to = where === "camp" ? camp : where === "new" ? "new" : null, count = n, aspect = size;
    jobStart({ id: job, who: "builder", title: `Recreating ${style.name}`, href: `${base}/campaigns/new`, meta: { style: style.id }, steps: [
      { key: "read", label: "Iris reads the design and writes your words", state: "run", note: "type, colours, logo" },
      { key: "draw", label: count === 1 ? "Drawing it with your pack and logo" : `Drawing ${count} with your pack and logo`, state: "wait" },
      { key: "file", label: `Putting ${count === 1 ? "it" : "them"} in ${whereName}`, state: "wait" },
      { key: "check", label: "Otto checks each one", state: "wait" },
    ] });
    setErr(null); setStage("making");
    const read = await readDesign(slug, { product, imageUrl: image, presetId: style.id, aspect }).catch(() => ({ spec: null, error: undefined }));
    if (read.error && !read.spec) { setErr(read.error); setStage("what"); jobEnd(job, { text: read.error, bad: true }); return; }
    jobStep(job, "read", { state: "done", note: read.spec ? `${read.spec.blocks.length} blocks of type` : "the style’s own preset" });
    jobStep(job, "draw", { state: "run" }); jobStep(job, "file", { state: "run" });
    const r = await drawDesign(slug, { product, imageUrl: image, presetId: style.id, aspect, n: count, spec: read.spec, to })
      .catch((e: Error) => ({ ids: [] as string[], adIds: [] as string[], error: e.message.slice(0, 160), home: undefined, homeError: undefined }));
    if (!r.ids.length) { setErr(r.error ?? "No picture came back."); setStage("what"); jobEnd(job, { text: r.error ?? "No picture came back", bad: true }); return; }
    const home = r.home ?? null, href = home ? `${base}/campaigns/${encodeURIComponent(home.key)}` : `${base}/campaigns/ads`;
    jobStep(job, "draw", { state: "done", note: `${r.ids.length} made` });
    jobStep(job, "file", { state: r.homeError ? "fail" : "done", note: home?.title ?? "Ads · unassigned" });
    setMade({ size: aspect, product, home, homeError: r.homeError, ids: r.ids }); setErr(r.error ?? null); setStage("done");
    jobStep(job, "check", { state: "run" });
    const got = await Promise.all(r.ids.map((id) => runCheck(slug, id, image, product).then((x) => x.check ?? null, () => null)));
    setChecks(Object.fromEntries(r.ids.map((id, i) => [id, got[i]])));
    const passed = got.filter((c) => c && passes(c)).length;
    jobStep(job, "check", { state: "done", note: `${passed} of ${r.ids.length} passed` });
    jobEnd(job, { text: `${r.ids.length === 1 ? "Your ad is" : `${r.ids.length} ads are`} in ${home?.title ?? "Ads"}`, href });
  };

  const choice = (v: Where, title: string, sub: string, icon: React.ReactNode) => {
    const on = where === v;
    return (
      <button type="button" role="radio" aria-checked={on} onClick={() => setWhere(v)} className="row g12"
        style={{ padding: "12px 14px", borderRadius: 12, textAlign: "left", background: on ? "var(--tray)" : "#fff", boxShadow: on ? "0 0 0 1.5px var(--ink)" : "0 0 0 1px var(--line)" }}>
        <span style={{ width: 32, height: 32, borderRadius: 9, background: on ? "#fff" : "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{icon}</span>
        <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{title}</span><span className="xs i3">{sub}</span></span>
        <span style={{ width: 16, height: 16, borderRadius: 99, flexShrink: 0, boxShadow: on ? "inset 0 0 0 5px var(--ink)" : "inset 0 0 0 1.5px var(--line-2)" }} />
      </button>);
  };
  const seg = <T extends string | number>(label: string, value: T, options: [T, string][], set: (v: T) => void) => (
    <div className="col g8"><span className="sm w5">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label} style={{ alignSelf: "flex-start" }}>
        {options.map(([v, name]) => <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={`o${value === v ? " on" : ""}`} onClick={() => set(v)}>{name}</button>)}
      </div></div>
  );
  const doneHref = made?.home ? `${base}/campaigns/${encodeURIComponent(made.home.key)}` : `${base}/campaigns/ads`;
  const steps: [Stage, string][] = [["where", "Where it goes"], ["what", "Product and size"]];
  const at = stage === "where" ? 0 : 1;

  return (
    <Modal icon={<Icon name="repeat" size={16} />} title={`Recreate · ${style.name}`} sub={`${style.group} · the design stays — your product, words and logo go in`} onClose={onClose} width={stage === "done" ? 900 : 800}
      footer={stage === "done" ? <>
        <span className="fill" />
        <button type="button" className="btn" onClick={() => setStage("what")}><Icon name="repeat" size={13} />Make more</button>
        <Link className="btn dark" href={doneHref}>{made?.home ? "Open campaign" : "Open Ads"}<Icon name="arrow-r" size={12} color="#fff" /></Link>
      </> : stage === "making" ? <>
        <span className="xs i3 fill">You can close this — Remy keeps going, bottom right</span>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </> : stage === "where" ? <>
        <span className="fill" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn dark" disabled={where === "camp" && !target} onClick={next}>Next<Icon name="arrow-r" size={12} color="#fff" /></button>
      </> : <>
        <span className="xs i3 fill">{price != null ? `${n} × ${usd(price)} · ` : ""}about two minutes · the product stays exact</span>
        <button type="button" className="btn" onClick={() => setStage("where")}><Icon name="arrow-l" size={12} />Back</button>
        <button type="button" className="btn dark" disabled={!p} onClick={go}><Icon name="repeat" size={13} color="#fff" />Recreate{price != null ? ` · ${usd(n * price)}` : ""}</button>
      </>}>
      {stage !== "done" ? (
        <div className="row top g20" style={{ flexWrap: "wrap" }}>
          <div style={{ position: "relative", width: Math.min(250, Math.round((400 * dims(style.ratio)[0]) / dims(style.ratio)[1])), flexShrink: 0, aspectRatio: dims(style.ratio).join(" / "), borderRadius: 14, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
            {style.cover && <img src={style.cover} alt={style.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
          </div>
          <div className="col g16 fill" style={{ minWidth: 300 }}>
            {stage !== "making" && (
              <div className="row g8" aria-label="Steps">
                {steps.map(([s, label], i) => (
                  <button key={s} type="button" disabled={i > at} onClick={() => setStage(s)} className="row g6" style={{ padding: 0, background: "none", border: 0, cursor: i < at ? "pointer" : "default" }}>
                    <span className="tnum" style={{ width: 20, height: 20, borderRadius: 99, fontSize: 11, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", background: i <= at ? "var(--ink)" : "var(--tray)", color: i <= at ? "#fff" : "var(--ink-3)" }}>
                      {i < at ? <Icon name="check" size={11} color="#fff" /> : i + 1}</span>
                    <span className={`sm ${i === at ? "w5 i1" : "i3"}`}>{label}</span>
                    {i < steps.length - 1 && <span style={{ width: 28, height: 1, background: "var(--line-2)", marginLeft: 4 }} />}
                  </button>))}
              </div>)}

            {stage === "where" && (
              <div className="col g10" role="radiogroup" aria-label="Where it goes">
                {choice("", "Ads", "No campaign yet — add it to one later", <Icon name="squares" size={15} color="var(--ink-2)" />)}
                {choice("new", "New campaign", "Remy sets it up for the product — you approve the budget", <AgentFace kind="builder" size={18} />)}
                {choice("camp", "A campaign you have", homes.length ? `${homes.length} to choose from` : "None yet", <Icon name="megaphone" size={15} color="var(--ink-2)" />)}
                {where === "camp" && homes.length > 0 && (
                  <div className="col" style={{ borderRadius: 12, boxShadow: "0 0 0 1px var(--line)", overflow: "hidden" }}>
                    <label className="row g8" style={{ height: 38, padding: "0 12px", borderBottom: "1px solid var(--line)" }}>
                      <Icon name="search" size={13} color="#8A8782" />
                      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search campaigns" aria-label="Search campaigns" className="fill sm" style={{ border: 0, outline: "none", background: "transparent", font: "inherit", minWidth: 0 }} />
                    </label>
                    <div className="col" role="radiogroup" aria-label="Campaign" style={{ maxHeight: 188, overflowY: "auto" }}>
                      {found.map((c, i) => {
                        const on = camp === c.key;
                        return (
                          <button key={c.key} type="button" role="radio" aria-checked={on} onClick={() => setCamp(c.key)} className="row g10"
                            style={{ padding: "9px 12px", textAlign: "left", background: on ? "var(--tray)" : "#fff", borderTop: i ? "1px solid var(--line)" : undefined }}>
                            <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{c.title}</span>
                              <span className="xs i3 ell">{[c.product, `${c.ads} ads`, c.onMeta ? "on Meta" : null].filter(Boolean).join(" · ")}</span></span>
                            {on && <Icon name="check" size={14} />}
                          </button>);
                      })}
                      {!found.length && <span className="sm i3" style={{ padding: "12px" }}>Nothing matches “{q}”</span>}
                    </div>
                  </div>)}
              </div>)}

            {stage === "what" && <>
              <div className="row g8" style={{ padding: "8px 12px", borderRadius: 10, background: "var(--tray)" }}>
                <span className="xs i3">Goes to</span><span className="sm w5 ell fill">{whereName}</span>
                <button type="button" className="lnk xs" onClick={() => setStage("where")}>Change</button>
              </div>
              <div className="col g8">
                <span className="row between"><span className="sm w5">Product</span><span className="xs i3 ell" style={{ maxWidth: 280 }}>{p?.title ?? "No product photo yet"}</span></span>
                {usable.length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(58px, 1fr))", gap: 8, maxHeight: 136, overflowY: "auto", padding: 2 }}>
                  {usable.map((x) => (
                    <button key={x.title} type="button" aria-pressed={x.title === prod} title={`${x.title} · ${x.price}`} onClick={() => setProd(x.title)}
                      style={{ position: "relative", aspectRatio: "1 / 1", borderRadius: 10, overflow: "hidden", padding: 0, background: "#fff", boxShadow: x.title === prod ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)" }}>
                      <img src={x.image ?? ""} alt={x.title} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                      {x.title === prod && <span style={{ position: "absolute", right: 4, top: 4, width: 16, height: 16, borderRadius: 99, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={9} color="#fff" /></span>}
                    </button>))}
                </div> : <span className="sm i3">The store’s products need a photo first.</span>}
              </div>
              <div className="row g20" style={{ flexWrap: "wrap" }}>
                {seg("Size", size, SIZES.map(([v, name]) => [v, `${name} ${v}`] as [Size, string]), setSize)}
                {seg("How many", n, [[1, "1"], [2, "2"], [4, "4"]], setN)}
              </div>
            </>}

            {stage === "making" && (
              <div className="col g12">
                <span className="row g8"><AgentFace kind="builder" size={20} mood="focus" /><span className="sm w5">Recreating it for {prod}</span></span>
                <div className="col g10" style={{ padding: "12px 14px", borderRadius: 12, background: "var(--tray)" }}>
                  {(run?.steps ?? []).map((s) => (
                    <span key={s.key} className="row g10 sm" style={{ color: s.state === "wait" ? "var(--ink-3)" : "var(--ink)" }}>
                      <span style={{ width: 16, display: "flex", justifyContent: "center" }}>
                        {s.state === "run" ? <Icon name="spinner" size={13} className="spin" /> : s.state === "done" ? <Icon name="check" size={13} color="var(--green)" /> : s.state === "fail" ? <Icon name="x" size={13} color="var(--amber)" /> : <span style={{ width: 6, height: 6, borderRadius: 99, background: "var(--line-2)" }} />}</span>
                      <span className="fill">{s.label}</span>{s.note && <span className="xs i3">{s.note}</span>}
                    </span>))}
                </div>
              </div>)}
            {err && stage !== "making" && <span className="sm c-amber">{err}</span>}
          </div>
        </div>
      ) : made && (
        <div className="col g16">
          <div className="row g10" style={{ padding: "10px 12px", borderRadius: 12, background: "var(--tray)", flexWrap: "wrap" }}>
            <Icon name="check-circle" size={15} weight="fill" color="var(--green)" />
            <span className="sm">{made.ids.length === 1 ? "The ad is" : `${made.ids.length} ads are`} in <span className="w5">{made.home ? made.home.title : "Ads · unassigned"}</span>{made.home ? " · to review" : ""}</span>
            <span className="fill" />
            <Link className="lnk sm" href={doneHref}>{made.home ? "Open campaign" : "Open Ads"}</Link>
          </div>
          {made.homeError && <span className="xs c-amber">{made.homeError} They’re in Ads, unassigned.</span>}
          {err && <span className="xs c-amber">{err}</span>}
          <div style={{ display: "grid", gridTemplateColumns: made.ids.length === 1 ? "minmax(0, 380px)" : `repeat(${Math.max(2, Math.min(made.ids.length, 4))}, minmax(0, 1fr))`, gap: 14, justifyContent: made.ids.length === 1 ? "center" : undefined }}>
            {made.ids.map((id) => (
              <div key={id} className="col g8">
                {made.ids.length === 1 && style.cover ? <Compare before={style.cover} after={`/api/assets/${id}`} labels={["Template", "Yours"]} ratio={frameOf(made.size)} />
                  : <div style={{ aspectRatio: frameOf(made.size), borderRadius: 12, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
                    <img src={`/api/assets/${id}`} alt={`${made.product} in ${style.name}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  </div>}
                <Verdict check={id in checks ? checks[id] : undefined} />
              </div>))}
          </div>
        </div>
      )}
    </Modal>
  );
}
