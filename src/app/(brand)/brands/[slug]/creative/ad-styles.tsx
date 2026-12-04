"use client";
/* eslint-disable @next/next/no-img-element -- the ad styles' covers and the brand's own pictures */
import { useMemo, useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icon";
import { passes, totalOf, flagOf, type AdCheck } from "@/lib/creative/rubric";
import { AgentFace } from "@/components/agent";
import { runCheck } from "./shoots/actions";
import { recreateAd } from "../campaigns/ads/actions";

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
  const [open, setOpen] = useState<AdStyle | null>(null);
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
              <button type="button" className="as-card" style={{ aspectRatio: `${w} / ${h}` }} onClick={() => setOpen(s)} aria-label={`Recreate ${s.name}`}>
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
      {open && <Recreate key={open.id} slug={slug} style={open} price={price} products={products} campaigns={campaigns} pick={pick} onClose={() => setOpen(null)} />}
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

function Recreate({ slug, style, price, products, campaigns, pick, onClose }: {
  slug: string; style: AdStyle; price: number | null; products: Product[]; campaigns: Campaign[]; pick: string | null; onClose: () => void;
}) {
  const base = `/brands/${slug}`;
  const usable = products.filter((p) => p.image && /^https:\/\//.test(p.image));
  const [prod, setProd] = useState(() => (usable.find((p) => p.title === pick) ?? usable[0])?.title ?? "");
  const [size, setSize] = useState<Size>(sizeOf(style.ratio));
  const [n, setN] = useState(1);
  const [to, setTo] = useState(""); // "" = Ads, unassigned · "new" = a new campaign Remy sets up · else a campaign's key
  const [step, setStep] = useState<"form" | "making" | "done">("form");
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<{ id: string; check?: AdCheck | null }[]>([]);
  const [made, setMade] = useState<{ size: Size; product: string; home: { key: string; title: string } | null; homeError?: string }>({ size, product: prod, home: null });
  const p = usable.find((x) => x.title === prod) ?? null;
  // Campaigns the ads can join — the brand's own, ones with ads, ones on Meta — this product's first.
  const homes = useMemo(() => {
    const ok = campaigns.filter((c) => c.own || c.ads > 0 || c.onMeta);
    return [...ok.filter((c) => c.product === prod), ...ok.filter((c) => c.product !== prod)];
  }, [campaigns, prod]);
  const where = to === "new" ? "a new campaign" : to ? homes.find((c) => c.key === to)?.title ?? "the campaign" : "Ads";

  const go = async () => {
    if (!p?.image) return;
    const image = p.image;
    setErr(null); setStep("making");
    try {
      const r = await recreateAd(slug, { product: p.title, imageUrl: image, presetId: style.id, aspect: size, n, to: to || null });
      if (!r.ids.length) { setErr(r.error ?? "No picture came back."); setStep("form"); return; }
      setMade({ size, product: p.title, home: r.home ?? null, homeError: r.homeError });
      setOut(r.ids.map((id) => ({ id }))); setErr(r.error ?? null); setStep("done");
      const checks = await Promise.all(r.ids.map((id) => runCheck(slug, id, image, p.title).catch(() => ({ check: undefined }))));
      setOut(r.ids.map((id, i) => ({ id, check: checks[i].check ?? null })));
    } catch (e) { setErr((e as Error).message.slice(0, 160)); setStep("form"); }
  };

  const seg = <T extends string | number>(label: string, value: T, options: [T, string][], set: (v: T) => void) => (
    <div className="col g8"><span className="sm w5">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label} style={{ alignSelf: "flex-start" }}>
        {options.map(([v, name]) => <button key={String(v)} type="button" role="radio" aria-checked={value === v} disabled={step === "making"} className={`o${value === v ? " on" : ""}`} onClick={() => set(v)}>{name}</button>)}
      </div></div>
  );
  const row = (key: string, title: React.ReactNode, sub: string, icon: React.ReactNode, first: boolean) => {
    const on = to === key;
    return (
      <button key={key || "ads"} type="button" role="radio" aria-checked={on} disabled={step === "making"} onClick={() => setTo(key)} className="row g10"
        style={{ padding: "8px 10px", textAlign: "left", background: on ? "var(--tray)" : "#fff", borderTop: first ? undefined : "1px solid var(--line)" }}>
        <span style={{ width: 15, height: 15, borderRadius: 99, flexShrink: 0, boxShadow: on ? "inset 0 0 0 5px var(--ink)" : "inset 0 0 0 1.5px var(--line-2)" }} />
        {icon}
        <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{title}</span><span className="xs i3 ell">{sub}</span></span>
      </button>);
  };
  const doneHref = made.home ? `${base}/campaigns/${encodeURIComponent(made.home.key)}` : `${base}/campaigns/ads`;

  return (
    <Modal icon={<Icon name="repeat" size={16} />} title={`Recreate · ${style.name}`} sub={`${style.group} · the design stays — your product, words and logo go in`} onClose={onClose} width={step === "done" ? 900 : 800}
      footer={step === "done" ? <>
        <span className="fill" />
        <button type="button" className="btn" onClick={() => setStep("form")}><Icon name="repeat" size={13} />Make more</button>
        <Link className="btn dark" href={doneHref}>{made.home ? "Open campaign" : "Open Ads"}<Icon name="arrow-r" size={12} color="#fff" /></Link>
      </> : <>
        <span className="xs i3 fill">{step === "making" ? `You can close this — ${n === 1 ? "it goes" : "they go"} to ${where}` : `${price != null ? `${n} × ${usd(price)} · ` : ""}about two minutes · the product stays exact`}</span>
        <button type="button" className="btn" onClick={onClose}>{step === "making" ? "Close" : "Cancel"}</button>
        <button type="button" className="btn dark" disabled={!p || step === "making"} onClick={go}>
          {step === "making" ? <><Icon name="spinner" size={13} className="spin" color="#fff" />Making…</> : <><Icon name="repeat" size={13} color="#fff" />Recreate{price != null ? ` · ${usd(n * price)}` : ""}</>}</button>
      </>}>
      {step !== "done" ? (
        <div className="row top g20" style={{ flexWrap: "wrap" }}>
          <div style={{ position: "relative", width: Math.min(250, Math.round((400 * dims(style.ratio)[0]) / dims(style.ratio)[1])), flexShrink: 0, aspectRatio: dims(style.ratio).join(" / "), borderRadius: 14, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
            {style.cover && <img src={style.cover} alt={style.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
            {step === "making" && <span className="col g8" style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,.8)", textAlign: "center", padding: 16 }}>
              <Icon name="spinner" size={20} className="spin" /><span className="sm w5">Iris reads the design, then it’s redrawn</span><span className="xs i3">about two minutes</span></span>}
          </div>
          <div className="col g16 fill" style={{ minWidth: 280 }}>
            <div className="col g8">
              <span className="row between"><span className="sm w5">Product</span><span className="xs i3 ell" style={{ maxWidth: 280 }}>{p?.title ?? "No product photo yet"}</span></span>
              {usable.length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(58px, 1fr))", gap: 8, maxHeight: 136, overflowY: "auto", padding: 2 }}>
                {usable.map((x) => (
                  <button key={x.title} type="button" aria-pressed={x.title === prod} title={`${x.title} · ${x.price}`} disabled={step === "making"} onClick={() => setProd(x.title)}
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
            <div className="col g8">
              <span className="sm w5">Goes to</span>
              <div className="col" role="radiogroup" aria-label="Goes to" style={{ borderRadius: 12, boxShadow: "0 0 0 1px var(--line)", overflow: "hidden", maxHeight: 196, overflowY: "auto" }}>
                {row("", "Ads", "No campaign yet — add it to one later", <Icon name="squares" size={14} color="var(--ink-3)" />, true)}
                {row("new", "New campaign", `Remy sets one up for ${prod ? "this product" : "it"} — you approve the budget`, <AgentFace kind="builder" size={16} />, false)}
                {homes.map((c) => row(c.key, c.title, [c.product, `${c.ads} ads`, c.onMeta ? "on Meta" : null].filter(Boolean).join(" · "), <Icon name="megaphone" size={14} color="var(--ink-3)" />, false))}
              </div>
            </div>
            {err && <span className="sm c-amber">{err}</span>}
          </div>
        </div>
      ) : (
        <div className="col g16">
          <div className="row g10" style={{ padding: "10px 12px", borderRadius: 12, background: "var(--tray)", flexWrap: "wrap" }}>
            <Icon name="check-circle" size={15} weight="fill" color="var(--green)" />
            <span className="sm">{out.length === 1 ? "The ad is" : `${out.length} ads are`} in <span className="w5">{made.home ? made.home.title : "Ads · unassigned"}</span>{made.home ? " · to review" : ""}</span>
            <span className="fill" />
            <Link className="lnk sm" href={doneHref}>{made.home ? "Open campaign" : "Open Ads"}</Link>
          </div>
          {made.homeError && <span className="xs c-amber">{made.homeError} They’re in Ads, unassigned.</span>}
          {err && <span className="xs c-amber">{err}</span>}
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(2, Math.min(out.length, 4))}, minmax(0, 1fr))`, gap: 14 }}>
            {out.map((o) => (
              <div key={o.id} className="col g8">
                <div style={{ aspectRatio: frameOf(made.size), borderRadius: 12, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
                  <img src={`/api/assets/${o.id}`} alt={`${made.product} in ${style.name}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                </div>
                <Verdict check={o.check} />
              </div>))}
          </div>
        </div>
      )}
    </Modal>
  );
}
