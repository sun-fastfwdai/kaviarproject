"use client";
/* eslint-disable @next/next/no-img-element -- the ad styles' covers and the brand's own pictures */
import { useMemo, useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icon";
import { passes, totalOf, flagOf, type AdCheck } from "@/lib/creative/rubric";
import { runCheck, runPreset } from "./shoots/actions";
import { wearPhotos } from "../campaigns/actions";

/**
 * Make ads, below the chat: finished static ad styles to recreate with the brand's own product. Each card is a layout that has been
 * designed already — the product photo goes in, the pack stays exact, the words stay to what the pack says. What comes back is saved
 * in Brand assets, checked by Otto out of 100, and can be put on a campaign's ads from here.
 */
export type AdStyle = { id: string; name: string; group: string; ratio: string | null; cover: string | null; made: number; best: number | null };
type Product = { title: string; image: string | null; price: string };
type Campaign = { key: string; title: string; product: string; ads: number; onMeta: boolean };
type Size = "4:5" | "9:16" | "1:1";

const SIZES: [Size, string][] = [["4:5", "Feed"], ["9:16", "Story"], ["1:1", "Square"]];
const sizeOf = (ratio: string | null): Size => (ratio === "9:16" ? "9:16" : ratio === "1:1" ? "1:1" : "4:5");
// A feed picture is rendered 3:4 — the nearest the image service makes to 4:5.
const frameOf = (s: Size) => (s === "9:16" ? "9 / 16" : s === "1:1" ? "1 / 1" : "3 / 4");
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
  const [step, setStep] = useState<"form" | "making" | "done">("form");
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<{ id: string; check?: AdCheck | null }[]>([]);
  const [made, setMade] = useState<{ size: Size; product: string }>({ size, product: prod });
  const [use, setUse] = useState<string[] | null>(null); // pictures picked for a campaign; null = the ones Otto passed
  const p = usable.find((x) => x.title === prod) ?? null;
  // A campaign whose ads aren't on Meta yet can take new pictures — this product's first.
  const open = useMemo(() => {
    const ok = campaigns.filter((c) => c.ads > 0 && !c.onMeta);
    return [...ok.filter((c) => c.product === made.product), ...ok.filter((c) => c.product !== made.product)];
  }, [campaigns, made.product]);
  const [camp, setCamp] = useState("");
  const [wear, setWear] = useState<{ busy?: boolean; done?: { key: string; title: string }; error?: string }>({});
  const target = open.find((c) => c.key === camp) ?? open[0] ?? null;
  const chosen = use ?? out.filter((o) => o.check === undefined || o.check === null || passes(o.check)).map((o) => o.id);

  const go = async () => {
    if (!p?.image) return;
    const image = p.image;
    setErr(null); setStep("making"); setUse(null); setWear({}); setMade({ size, product: p.title });
    try {
      const r = await runPreset(slug, { product: p.title, imageUrl: image, presetId: style.id, aspect: size, n });
      if (!r.ids?.length) { setErr(r.error ?? "No picture came back."); setStep("form"); return; }
      const ids = r.ids;
      setOut(ids.map((id) => ({ id }))); setErr(r.error ?? null); setStep("done");
      const checks = await Promise.all(ids.map((id) => runCheck(slug, id, image, p.title).catch(() => ({ check: undefined }))));
      setOut(ids.map((id, i) => ({ id, check: checks[i].check ?? null })));
    } catch (e) { setErr((e as Error).message.slice(0, 160)); setStep("form"); }
  };
  const put = async () => {
    if (!target || !chosen.length) return;
    setWear({ busy: true });
    const r = await wearPhotos(slug, target.key, chosen).catch((e: Error) => ({ error: e.message.slice(0, 160) }));
    setWear(r.error ? { error: r.error } : { done: { key: target.key, title: target.title } });
  };
  const toggle = (id: string) => setUse((cur) => { const now = cur ?? chosen; return now.includes(id) ? now.filter((x) => x !== id) : [...now, id]; });

  const seg = <T extends string | number>(label: string, value: T, options: [T, string][], set: (v: T) => void) => (
    <div className="col g8"><span className="sm w5">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label} style={{ alignSelf: "flex-start" }}>
        {options.map(([v, name]) => <button key={String(v)} type="button" role="radio" aria-checked={value === v} disabled={step === "making"} className={`o${value === v ? " on" : ""}`} onClick={() => set(v)}>{name}</button>)}
      </div></div>
  );

  return (
    <Modal icon={<Icon name="repeat" size={16} />} title={`Recreate · ${style.name}`} sub={`${style.group} · your product goes in, the layout stays`} onClose={onClose} width={step === "done" ? 900 : 780}
      footer={step === "done" ? <>
        <span className="fill" />
        <Link className="btn" href={`${base}/assets?open=${out[0]?.id ?? ""}`}><Icon name="image" size={13} />Open in Brand assets</Link>
        <button type="button" className="btn" onClick={() => setStep("form")}><Icon name="repeat" size={13} />Make more</button>
        <button type="button" className="btn dark" onClick={onClose}>Done</button>
      </> : <>
        <span className="xs i3 fill">{step === "making" ? "You can close this — the pictures land in Brand assets" : `${price != null ? `${n} × ${usd(price)} · ` : ""}about a minute · the product stays exact`}</span>
        <button type="button" className="btn" onClick={onClose}>{step === "making" ? "Close" : "Cancel"}</button>
        <button type="button" className="btn dark" disabled={!p || step === "making"} onClick={go}>
          {step === "making" ? <><Icon name="spinner" size={13} className="spin" color="#fff" />Making…</> : <><Icon name="repeat" size={13} color="#fff" />Recreate{price != null ? ` · ${usd(n * price)}` : ""}</>}</button>
      </>}>
      {step !== "done" ? (
        <div className="row top g20" style={{ flexWrap: "wrap" }}>
          <div style={{ position: "relative", width: Math.min(250, Math.round((400 * dims(style.ratio)[0]) / dims(style.ratio)[1])), flexShrink: 0, aspectRatio: dims(style.ratio).join(" / "), borderRadius: 14, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
            {style.cover && <img src={style.cover} alt={style.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
            {step === "making" && <span className="col g8" style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,.78)", textAlign: "center", padding: 16 }}>
              <Icon name="spinner" size={20} className="spin" /><span className="sm w5">Making {n === 1 ? "it" : `${n} pictures`}</span><span className="xs i3">about a minute</span></span>}
          </div>
          <div className="col g18 fill" style={{ minWidth: 260 }}>
            <div className="col g8">
              <span className="row between"><span className="sm w5">Product</span><span className="xs i3 ell" style={{ maxWidth: 280 }}>{p?.title ?? "No product photo yet"}</span></span>
              {usable.length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(62px, 1fr))", gap: 8, maxHeight: 214, overflowY: "auto", padding: 2 }}>
                {usable.map((x) => (
                  <button key={x.title} type="button" aria-pressed={x.title === prod} title={`${x.title} · ${x.price}`} disabled={step === "making"} onClick={() => setProd(x.title)}
                    style={{ position: "relative", aspectRatio: "1 / 1", borderRadius: 10, overflow: "hidden", padding: 0, background: "#fff", boxShadow: x.title === prod ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)" }}>
                    <img src={x.image ?? ""} alt={x.title} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                    {x.title === prod && <span style={{ position: "absolute", right: 4, top: 4, width: 16, height: 16, borderRadius: 99, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={9} color="#fff" /></span>}
                  </button>))}
              </div> : <span className="sm i3">The store’s products need a photo first.</span>}
            </div>
            {seg("Size", size, SIZES.map(([v, name]) => [v, `${name} ${v}`] as [Size, string]), setSize)}
            {seg("How many", n, [[1, "1"], [2, "2"], [4, "4"]], setN)}
            {err && <span className="sm c-amber">{err}</span>}
          </div>
        </div>
      ) : (
        <div className="col g16">
          {err && <span className="xs c-amber">{err}</span>}
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(2, Math.min(out.length, 4))}, minmax(0, 1fr))`, gap: 14 }}>
            {out.map((o) => {
              const on = chosen.includes(o.id);
              return (
                <div key={o.id} className="col g8">
                  <button type="button" aria-pressed={on} title={on ? "Picked for a campaign — press to leave it out" : "Press to pick it for a campaign"} onClick={() => toggle(o.id)}
                    style={{ position: "relative", aspectRatio: frameOf(made.size), borderRadius: 12, overflow: "hidden", padding: 0, background: "var(--tray)", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)" }}>
                    <img src={`/api/assets/${o.id}`} alt={`${made.product} in ${style.name}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                    <span style={{ position: "absolute", right: 8, top: 8, width: 22, height: 22, borderRadius: 99, background: on ? "var(--ink)" : "rgba(255,255,255,.9)", boxShadow: on ? "none" : "0 0 0 1px var(--line-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {on && <Icon name="check" size={12} color="#fff" />}</span>
                  </button>
                  <Verdict check={o.check} />
                  <Link className="lnk xs i2" href={`${base}/assets?open=${o.id}`}>Open</Link>
                </div>);
            })}
          </div>
          {open.length > 0 && (
            <div className="row g10" style={{ padding: "10px 12px", borderRadius: 12, background: "var(--tray)", flexWrap: "wrap" }}>
              <Icon name="megaphone" size={14} />
              <span className="sm">Put {chosen.length === 1 ? "it" : `these ${chosen.length}`} on</span>
              <select value={target?.key ?? ""} onChange={(e) => { setCamp(e.target.value); setWear({}); }} aria-label="Campaign" className="sm"
                style={{ height: 32, maxWidth: 320, padding: "0 8px", borderRadius: 8, border: "1px solid var(--line-2)", background: "#fff", font: "inherit" }}>
                {open.map((c) => <option key={c.key} value={c.key}>{c.title} · {c.ads} ads</option>)}
              </select>
              <span className="fill" />
              {wear.done ? <Link className="btn sm" href={`${base}/campaigns/${encodeURIComponent(wear.done.key)}`}><Icon name="check" size={12} />On its ads · open the campaign<Icon name="arrow-r" size={11} /></Link>
                : <button type="button" className="btn dark sm" disabled={!chosen.length || wear.busy} onClick={put}>{wear.busy ? <Icon name="spinner" size={12} className="spin" color="#fff" /> : null}Put on its ads</button>}
              {wear.error && <span className="xs c-amber" style={{ flexBasis: "100%" }}>{wear.error}</span>}
            </div>)}
        </div>
      )}
    </Modal>
  );
}
