"use client";
/* eslint-disable @next/next/no-img-element -- competitor ads, the brand's pictures and its new ads, served by the app itself */
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { Working, type Work } from "@/components/working";
import { mixCombos, mixCount, splitReviews } from "@/lib/growth/mix-rules";
import type { Mix } from "@/lib/growth/plans-rules";
import type { PicturePick, RivalPick } from "@/lib/growth/mix";
import type { AdPlan } from "@/lib/db/schema";
import { passes, totalOf, type AdCheck } from "@/lib/creative/rubric";
import { addRivalShot, mixAds } from "../../actions";

/**
 * Create ads, as Sun drew it: four inputs → the creative director → several ads. The brand picks competitor ads that kept running (their
 * hook and layout), pastes what customers said (the proof), adds its own pictures (the look) and its guidelines; the right-hand column
 * shows exactly which competitor ad and which review each ad will be made from, before anything is paid for. Then Remy writes them,
 * every picture is drawn at once, and Otto checks each — sending back any that fall short, once.
 */
type Props = {
  slug: string; planKey: string; title: string; product: string; image: string | null; back: string; ai: boolean;
  rivals: RivalPick[]; pictures: PicturePick[]; saved: Mix | null; note: string; each: number | null;
};
type Draw = { adId: string; i: number; ref: string | null; state: "wait" | "draw" | "fix" | "done" | "fail"; image?: string; check?: AdCheck | null; error?: string };
const L = (i: number) => String.fromCharCode(65 + i);
const MAX_RIVALS = 4, MAX_REVIEWS = 4, MAX_PICS = 3;

export function CreateAds({ slug, planKey, title, product, image, back, ai, rivals: all, pictures, saved, note: firstNote, each }: Props) {
  const router = useRouter();
  const [extra, setExtra] = useState<RivalPick[]>([]); // screenshots added on this page
  const rivals = [...extra, ...all];
  const proven = rivals.filter((r) => r.proven).length;
  const [only, setOnly] = useState(proven > 0);
  const [picked, setPicked] = useState<string[]>((saved?.rivals ?? []).filter((id) => all.some((r) => r.id === id)).slice(0, MAX_RIVALS));
  const [reviews, setReviews] = useState<string[]>((saved?.reviews ?? []).slice(0, MAX_REVIEWS));
  const [draft, setDraft] = useState("");
  const [pics, setPics] = useState<string[]>((saved?.pictures ?? []).filter((id) => pictures.some((x) => x.id === id)).slice(0, MAX_PICS));
  const [note, setNote] = useState(firstNote);
  const [count, setCount] = useState<number | null>(null); // null: one per pairing
  const [phase, setPhase] = useState<"pick" | "write" | "draw" | "done">("pick");
  const [draws, setDraws] = useState<Draw[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const clear = useCallback(() => setWork(null), []);

  const chosen = picked.map((id) => rivals.find((r) => r.id === id)).filter((r): r is RivalPick => Boolean(r));
  const n = count ?? mixCount(chosen.length, reviews.length), combos = mixCombos(chosen.length, reviews.length, n);
  const list = rivals.filter((r) => !only || r.proven || picked.includes(r.id) || r.id.startsWith("asset:"));
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((v) => v !== id) : x.length >= MAX_RIVALS ? x : [...x, id]));
  const addReviews = () => { const add = splitReviews(draft); if (!add.length) return; setReviews((x) => [...x, ...add.filter((v) => !x.includes(v))].slice(0, MAX_REVIEWS)); setDraft(""); };
  const busy = phase === "write" || phase === "draw";
  const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(v);

  const upload = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setUploading(true); setErr(null);
    const fd = new FormData(); fd.set("file", f); fd.set("competitor", "");
    const r = await addRivalShot(slug, fd).catch((e: Error) => ({ error: e.message, id: undefined }));
    setUploading(false);
    if (r.error || !r.id) { setErr(r.error ?? "Couldn’t add it"); return; }
    const asset = r.id.slice(6);
    setExtra((x) => [{ id: r.id!, page: "Added by you", text: "", title: null, days: null, running: false, reach: null, asset, kind: "image", proven: false }, ...x]);
    setPicked((x) => (x.length >= MAX_RIVALS ? x : [...x, r.id!]));
  };

  // One request an ad, all at once; Otto's check comes back with each, and an ad he sends back is drawn once more with his fixes.
  const draw = (plan: AdPlan, d: Draw, revise?: string[]) => fetch("/api/campaign-ads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, key: planKey, plan, i: d.i, ref: d.ref, revise }) })
    .then((r) => r.json() as Promise<{ error?: string; image?: string; check?: AdCheck | null }>).catch((e: Error) => ({ error: e.message, image: undefined, check: undefined }));
  const make = async () => {
    setErr(null); setPhase("write");
    setWork({ who: "builder", what: `Remy is writing ${n} ads from your picks`, usually: "About a minute or two", since: Date.now() });
    const r = await mixAds(slug, planKey, { rivals: picked, reviews, pictures: pics, note, count: n }).catch((e: Error) => ({ error: e.message, plan: undefined, items: undefined }));
    if (r.error || !r.plan || !r.items?.length) { setErr(r.error ?? "The ads didn’t come back — try again."); setWork({ done: r.error ?? "The ads didn’t come back", bad: true }); setPhase("pick"); return; }
    const plan = r.plan, start = r.items.map((x) => ({ ...x, state: "draw" as const }));
    setDraws(start); setPhase("draw");
    setWork({ who: "builder", what: `Drawing ${start.length} ads at once`, usually: "Usually two to four minutes", since: Date.now() });
    const set = (k: number, v: Partial<Draw>) => setDraws((x) => x.map((d, j) => (j === k ? { ...d, ...v } : d)));
    await Promise.all(start.map(async (d, k) => {
      let out = await draw(plan, d);
      if (!out.error && out.check && !passes(out.check) && out.check.fixes?.length) {
        set(k, { state: "fix", image: out.image, check: out.check });
        const again = await draw(plan, d, out.check.fixes);
        if (!again.error) out = again;
      }
      set(k, out.error ? { state: "fail", error: out.error } : { state: "done", image: out.image, check: out.check ?? null });
    }));
    setPhase("done");
    setWork({ done: "Your ads are ready — say yes or no to each on the campaign" });
    router.refresh();
  };

  return (
    <div className="scroll" style={{ padding: "22px 24px 96px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="row g12" style={{ minWidth: 0 }}>
            {image && <img src={image} alt="" width={44} height={44} style={{ borderRadius: 10, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} />}
            <span className="col" style={{ minWidth: 0 }}><h1 className="h2" style={{ fontWeight: 600 }}>Create ads</h1><span className="xs i3 ell">{title} · {product}</span></span>
          </div>
          <Link className="btn quiet" href={back}>{phase === "done" ? "Back" : "Cancel"}</Link>
        </div>

        {/* ---- the pipeline: what goes in, who works on it, what comes out */}
        <div className="card" style={{ padding: 16, gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
            {([["megaphone", "Competitor ads", chosen.length ? `${chosen.length} picked` : "None — optional", chosen.length > 0, "hook · layout"],
              ["msg", "What customers say", reviews.length ? `${reviews.length} review${reviews.length === 1 ? "" : "s"}` : "None — optional", reviews.length > 0, "proof"],
              ["image", "Your pictures", `Product photo${pics.length ? ` + ${pics.length}` : ""}`, true, "look"],
              ["file", "Guidelines", note.trim() ? "Set" : "None — optional", Boolean(note.trim()), "rules"]] as const).map(([ic, k, v, on, use]) => (
              <div key={k} className="col g2" style={{ padding: "10px 12px", borderRadius: 12, background: on ? "#fff" : "var(--tray)", boxShadow: on ? "0 0 0 1.5px var(--ink)" : "0 0 0 1px var(--line)" }}>
                <span className="row g6 xs i3"><Icon name={ic} size={12} />{k}</span>
                <span className="sm w5">{v}</span>
                <span className="xs i3">gives the {use}</span>
              </div>))}
          </div>
          <div style={{ textAlign: "center", lineHeight: "12px", color: "var(--ink-4)" }}>↓</div>
          <div className="row g12" style={{ padding: "10px 14px", borderRadius: 12, background: "#121212", color: "#fff", flexWrap: "wrap" }}>
            <span className="row" style={{ flexShrink: 0 }}><AgentFace kind="analyst" size={26} /><span style={{ marginLeft: -6 }}><AgentFace kind="builder" size={26} /></span></span>
            <span className="col fill" style={{ minWidth: 200 }}><span className="sm w5">Creative director · Iris and Remy</span><span className="xs" style={{ color: "rgba(255,255,255,.6)" }}>Audience · angle · hook · words · layout, one recipe an ad</span></span>
          </div>
          <div style={{ textAlign: "center", lineHeight: "12px", color: "var(--ink-4)" }}>↓</div>
          <div className="row g10" style={{ padding: "10px 14px", borderRadius: 12, background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)", flexWrap: "wrap" }}>
            <span className="sm w5">{n} ad{n === 1 ? "" : "s"} to test</span><span className="xs i3">drawn by GPT Image · Otto checks each against your product · you approve</span>
          </div>
        </div>

        {err && <div className="row g8 sm" style={{ padding: "10px 14px", borderRadius: 12, background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" />{err}</div>}

        <div className="row top g16" style={{ flexWrap: "wrap" }}>
          {/* ---- the picks */}
          <div className="col g16 fill" style={{ minWidth: 320, flexBasis: 560 }}>
            <div className="card" style={{ padding: 16, gap: 12 }}>
              <div className="row between g10" style={{ flexWrap: "wrap" }}>
                <span className="col"><span className="h3" style={{ fontWeight: 600 }}>1 · Winning competitor ads</span><span className="xs i3">Each ad you make borrows one’s hook and layout — never its words</span></span>
                <span className="row g8">
                  {proven > 0 && <div className="seg">{([[true, "Ran 30+ days"], [false, "All"]] as const).map(([v, t]) => <button key={t} type="button" className={`o${only === v ? " on" : ""}`} onClick={() => setOnly(v)}>{t}</button>)}</div>}
                  <button type="button" className="btn sm" disabled={uploading || busy} onClick={() => file.current?.click()}>{uploading ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="upload" size={12} />}Add a screenshot</button>
                  <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
                </span>
              </div>
              {list.length === 0 ? <div className="col g6" style={{ padding: "20px 0", alignItems: "center" }}>
                <span className="sm i2">No competitor ads yet</span>
                <Link className="btn sm" href={`/brands/${slug}/competitors`}>Read your competitors’ ads<Icon name="arrow-r" size={11} /></Link>
              </div> : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10 }}>
                {list.slice(0, 40).map((r) => { const at = picked.indexOf(r.id), on = at >= 0; return (
                  <button key={r.id} type="button" disabled={busy || (!on && picked.length >= MAX_RIVALS)} onClick={() => toggle(r.id)} className="col" title={r.text || r.page}
                    style={{ textAlign: "left", borderRadius: 12, overflow: "hidden", background: "#fff", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)", opacity: !on && picked.length >= MAX_RIVALS ? 0.5 : 1, position: "relative" }}>
                    <span style={{ aspectRatio: "4 / 5", width: "100%", background: "var(--tray)", display: "block", overflow: "hidden" }}>
                      {r.asset ? <img src={`/api/assets/${r.asset}?w=480`} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                        : <span style={{ display: "-webkit-box", WebkitLineClamp: 8, WebkitBoxOrient: "vertical", overflow: "hidden", padding: 12, fontSize: 13, lineHeight: "18px", fontWeight: 600, color: "var(--ink)" }}>{r.title ? `${r.title}. ` : ""}{r.text}</span>}
                    </span>
                    <span className="col" style={{ padding: "8px 10px", gap: 2 }}>
                      <span className="xs w5 ell">{r.page}</span>
                      <span className="xs tnum" style={{ color: r.proven ? "var(--green)" : "var(--ink-3)" }}>{r.days != null ? `${r.running ? "Running" : "Ran"} ${r.days} days` : r.id.startsWith("asset:") ? "Your screenshot" : "–"}</span>
                    </span>
                    {on && <span style={{ position: "absolute", top: 8, right: 8, width: 24, height: 24, borderRadius: 99, background: "var(--ink)", color: "#fff", fontSize: 12, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>{L(at)}</span>}
                  </button>); })}
              </div>}
            </div>

            <div className="card" style={{ padding: 16, gap: 10 }}>
              <span className="col"><span className="h3" style={{ fontWeight: 600 }}>2 · What customers say</span><span className="xs i3">Their exact words become the proof — never changed, never made up</span></span>
              {reviews.map((v, i) => (
                <div key={v} className="row top g10" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--tray)" }}>
                  <span className="tnum xs w5" style={{ width: 18, height: 18, borderRadius: 99, background: "#fff", boxShadow: "0 0 0 1px var(--line)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>{i + 1}</span>
                  <span className="sm fill">“{v}”</span>
                  <button type="button" className="btn quiet sm ic" aria-label="Remove" disabled={busy} onClick={() => setReviews((x) => x.filter((y) => y !== v))}><Icon name="x" size={11} /></button>
                </div>))}
              {reviews.length < MAX_REVIEWS && <div className="row top g8">
                <textarea className="input" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={busy} rows={2} placeholder="Paste reviews — one per line" style={{ height: "auto", padding: "8px 10px", flex: 1, resize: "vertical", font: "inherit" }} />
                <button type="button" className="btn" disabled={busy || !splitReviews(draft).length} onClick={addReviews}>Add</button>
              </div>}
            </div>

            <div className="card" style={{ padding: 16, gap: 10 }}>
              <span className="col"><span className="h3" style={{ fontWeight: 600 }}>3 · Your pictures</span><span className="xs i3">The product photo is always used; pick up to {MAX_PICS} more for the look</span></span>
              <div className="row g8" style={{ flexWrap: "wrap" }}>
                {image && <span style={{ position: "relative" }}><img src={image} alt="" style={{ width: 76, height: 76, borderRadius: 10, objectFit: "cover", boxShadow: "0 0 0 2px var(--ink)" }} /><span style={{ position: "absolute", left: 4, bottom: 4, padding: "0 4px", borderRadius: 4, fontSize: 10, lineHeight: "14px", background: "rgba(18,18,18,.8)", color: "#fff" }}>Product</span></span>}
                {pictures.map((x) => { const on = pics.includes(x.id); return (
                  <button key={x.id} type="button" title={x.name} disabled={busy || (!on && pics.length >= MAX_PICS)} onClick={() => setPics((v) => (on ? v.filter((y) => y !== x.id) : [...v, x.id]))} style={{ position: "relative", borderRadius: 10, opacity: !on && pics.length >= MAX_PICS ? 0.5 : 1 }}>
                    <img src={`/api/assets/${x.id}?w=480`} alt="" loading="lazy" style={{ width: 76, height: 76, borderRadius: 10, objectFit: "cover", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)", display: "block" }} />
                    {on && <span style={{ position: "absolute", top: 4, right: 4, width: 18, height: 18, borderRadius: 99, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={10} color="#fff" /></span>}
                  </button>); })}
                {!pictures.length && <Link className="btn quiet sm" href={`/brands/${slug}/assets`}>Add pictures in Brand assets<Icon name="arrow-r" size={11} /></Link>}
              </div>
            </div>

            <div className="card" style={{ padding: 16, gap: 10 }}>
              <span className="col"><span className="h3" style={{ fontWeight: 600 }}>4 · Guidelines</span><span className="xs i3">Optional</span></span>
              <textarea className="input" value={note} onChange={(e) => setNote(e.target.value.slice(0, 600))} disabled={busy} rows={3} placeholder="Words to use or avoid, an offer, the tone" style={{ height: "auto", padding: "8px 10px", resize: "vertical", font: "inherit" }} />
            </div>
          </div>

          {/* ---- the mix: which competitor ad and which review each ad is made from — and, once made, the ads */}
          <div className="card" style={{ width: 360, maxWidth: "100%", padding: 16, gap: 12, position: "sticky", top: 0 }}>
            <div className="row between g8"><span className="h3" style={{ fontWeight: 600 }}>{phase === "pick" ? "The mix" : "Your ads"}</span>
              {phase === "pick" && <div className="seg">{[2, 3, 4, 6].map((k) => <button key={k} type="button" className={`o${n === k ? " on" : ""}`} onClick={() => setCount(k)}>{k}</button>)}</div>}</div>
            {phase === "pick" ? <div className="col g6">
              {combos.map((c, i) => { const r = c.rival != null ? chosen[c.rival] : null; return (
                <div key={i} className="row g10" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--tray)" }}>
                  <span className="xs w5 i3 tnum" style={{ width: 34, flexShrink: 0 }}>Ad {i + 1}</span>
                  {r ? <span className="row g6" style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ width: 22, height: 22, borderRadius: 99, background: "var(--ink)", color: "#fff", fontSize: 11, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{L(c.rival!)}</span>
                    <span className="xs ell" style={{ minWidth: 0 }}>{r.page}{r.days != null ? ` · ${r.days}d` : ""}</span></span>
                    : <span className="xs i3" style={{ flex: 1 }}>Remy’s own angle</span>}
                  {c.review != null && <span className="row g4 xs i2" style={{ flexShrink: 0 }}><Icon name="msg" size={11} />Review {c.review + 1}</span>}
                </div>); })}
              {each != null && <span className="xs i3 tnum" style={{ paddingTop: 4 }}>About {usd(each * n)} for {n} pictures{proven ? "" : ""}</span>}
              {!ai && <span className="xs" style={{ color: "var(--red)" }}>Remy needs the Claude API key</span>}
              <button type="button" className="btn dark lg" style={{ marginTop: 4 }} disabled={!ai || !image} onClick={() => void make()}>Create {n} ads</button>
            </div> : <div className="col g10">
              {phase === "write" && <div className="row g10 sm i2" style={{ padding: "8px 0" }}><Icon name="spinner" size={14} className="spin" />Remy is writing them, then Iris plans each picture</div>}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {draws.map((d, k) => (
                  <div key={d.adId} className="col" style={{ borderRadius: 10, overflow: "hidden", boxShadow: "0 0 0 1px var(--line)" }}>
                    <span style={{ aspectRatio: "4 / 5", background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
                      {d.image ? <img src={`${d.image}?w=480`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", opacity: d.state === "fix" ? 0.45 : 1 }} /> : d.state === "fail" ? <Icon name="warning-circle" size={18} color="#C8423B" /> : <Icon name="spinner" size={18} className="spin" color="#8B8883" />}
                      {d.state === "fix" && <span className="row g4 xs w5" style={{ position: "absolute", padding: "4px 8px", borderRadius: 6, background: "#fff" }}><Icon name="spinner" size={11} className="spin" />Otto sent it back</span>}
                    </span>
                    <span className="row between g6 xs" style={{ padding: "6px 8px" }}><span className="i3">Ad {k + 1}</span>
                      {d.state === "done" && d.check?.scores ? <span className="tnum w5" style={{ color: passes(d.check) ? "var(--green)" : "var(--amber)" }}>Otto {totalOf(d.check.scores)}</span> : d.state === "fail" ? <span style={{ color: "var(--red)" }} title={d.error}>Not drawn</span> : d.state === "done" ? <span className="i3">Drawn</span> : <span className="i3">Drawing…</span>}</span>
                  </div>))}
              </div>
              {phase === "done" && <>
                {draws.some((d) => d.state === "fail") && <span className="xs i2">An ad that wasn’t drawn keeps the product photo — redraw it from the studio</span>}
                <button type="button" className="btn dark lg" onClick={() => router.push(back)}>Review them in the campaign<Icon name="arrow-r" size={12} color="#fff" /></button>
              </>}
            </div>}
          </div>
        </div>
      </div>
      <Working work={work} onClear={clear} />
    </div>
  );
}
