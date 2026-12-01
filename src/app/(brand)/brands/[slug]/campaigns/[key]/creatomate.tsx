"use client";
/* eslint-disable @next/next/no-img-element -- the ad's own versions, served by the app itself */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Preview as PreviewT } from "@creatomate/preview";
import { Icon, type IconName } from "@/components/icon";
import { VARIANTS, VARIANT_KEYS, type Variant } from "@/lib/creative/variants";
import { editorSource, editStatus, saveEdit, startVariants, variantStatus } from "../actions";

/**
 * Creatomate on a campaign's ad: the ad in every shape Meta shows — Story, square and an eight-second video — and the brand's final
 * touch in Creatomate's own editor, opened right here. Renders run on Creatomate; the screen asks every few seconds until each is ready.
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Variants({ slug, planKey, adId, have }: { slug: string; planKey: string; adId: string; have: Partial<Record<Variant, { id: string; video: boolean }>> }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Partial<Record<Variant, boolean>>>({});
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<Partial<Record<Variant, { id: string; video: boolean }>>>({});
  const all = { ...have, ...made }, missing = VARIANT_KEYS.filter((v) => !all[v]), working = Object.values(busy).some(Boolean);
  const make = async () => {
    setErr(null);
    setBusy(Object.fromEntries(missing.map((v) => [v, true])));
    const r = await startVariants(slug, planKey, adId, missing).catch((e: Error) => ({ error: e.message, started: undefined }));
    if (r.error) setErr(r.error);
    const todo = r.started ?? [];
    setBusy(Object.fromEntries(todo.map((x) => [x.variant, true])));
    for (let i = 0; i < 90 && todo.length; i++) {
      await wait(4000);
      for (const x of [...todo]) {
        const s = await variantStatus(slug, planKey, adId, x.variant, x.id).catch((e: Error) => ({ state: "failed" as const, error: e.message, id: undefined }));
        if (s.state === "working") continue;
        todo.splice(todo.indexOf(x), 1);
        setBusy((b) => ({ ...b, [x.variant]: false }));
        if (s.state === "done" && s.id) setMade((m) => ({ ...m, [x.variant]: { id: s.id!, video: x.variant === "video" } }));
        else setErr(s.error ?? "A version didn’t render");
      }
    }
    setBusy({});
    router.refresh();
  };
  return (
    <div className="col g6">
      <span className="row between"><span className="xs i3">Sizes and video</span>
        {missing.length > 0 && <button type="button" className="btn sm" disabled={working} onClick={() => void make()}>{working ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="squares" size={12} />}{working ? "Making…" : `Make ${missing.length === 3 ? "all three" : missing.map((v) => VARIANTS[v].name.split(" ")[0].toLowerCase()).join(" and ")}`}</button>}</span>
      <div className="row g8">
        {VARIANT_KEYS.map((v) => { const x = all[v]; return (
          <a key={v} href={x ? `/api/assets/${x.id}` : undefined} target="_blank" rel="noreferrer" className="col g4" style={{ width: 92, pointerEvents: x ? "auto" : "none" }} title={x ? "Open full size" : undefined}>
            <span style={{ width: 92, height: v === "square" ? 92 : 132, borderRadius: 8, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)", display: "flex", alignItems: "center", justifyContent: "center", alignSelf: "flex-start" }}>
              {x ? (x.video ? <video src={`/api/assets/${x.id}`} muted loop autoPlay playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <img src={`/api/assets/${x.id}?w=480`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />)
                : busy[v] ? <Icon name="spinner" size={14} className="spin" color="#8B8883" /> : <Icon name={v === "video" ? "video" : "image"} size={14} color="#C9C5BF" />}
            </span>
            <span className="xs i2">{VARIANTS[v].name}</span>
          </a>); })}
      </div>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </div>
  );
}

const TOOLS: [("default" | "text" | "rectangle" | "ellipse"), IconName, string][] = [["default", "pointer", "Select and move"], ["text", "pen", "Add text"], ["rectangle", "squares", "Add a box"], ["ellipse", "circle", "Add a circle"]];
type Sel = { id: string; type: string; text?: string; fill?: string; weight?: number };

/**
 * Creatomate's editor in a full-screen sheet, loaded with the ad's picture. The brand drags, resizes, adds words, boxes and circles, and
 * changes the words and colour of what it selects; Save has Creatomate render the result, which becomes the ad's picture.
 */
export function Editor({ slug, planKey, adId, onClose }: { slug: string; planKey: string; adId: string; onClose: () => void }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const pv = useRef<PreviewT | null>(null);
  const [ready, setReady] = useState(false);
  const [tool, setTool] = useState<"default" | "text" | "rectangle" | "ellipse">("default");
  const [sel, setSel] = useState<Sel | null>(null);
  const [state, setState] = useState<{ undo: boolean; redo: boolean }>({ undo: false, redo: false });
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const pickSel = useCallback((ids: string[]) => {
    const p = pv.current;
    if (!p || ids.length !== 1) { setSel(null); return; }
    const e = p.findElement((x) => x.source.id === ids[0]);
    const s = e?.source as Record<string, unknown> | undefined;
    setSel(s ? { id: ids[0], type: String(s.type), text: typeof s.text === "string" ? s.text : undefined, fill: typeof s.fill_color === "string" ? s.fill_color : undefined, weight: typeof s.font_weight === "number" ? s.font_weight : undefined } : null);
  }, []);

  useEffect(() => {
    let gone = false;
    (async () => {
      const r = await editorSource(slug, planKey, adId).catch((e: Error) => ({ error: e.message, source: undefined, token: undefined }));
      if (gone) return;
      if (r.error || !r.source || !r.token || !box.current) { setErr(r.error ?? "The editor couldn’t open."); return; }
      const { Preview } = await import("@creatomate/preview");
      if (gone || !box.current) return;
      const p = new Preview(box.current, "interactive", r.token);
      pv.current = p;
      p.onReady = async () => { try { await p.setSource(r.source!); setReady(true); } catch (e) { setErr((e as Error).message || "The editor couldn’t load the ad."); } };
      p.onToolChange = (t) => setTool(t === "pen" ? "default" : t);
      p.onActiveElementsChange = (ids) => pickSel(ids);
      p.onStateChange = (s) => setState({ undo: s.undo, redo: s.redo });
    })();
    return () => { gone = true; pv.current?.dispose(); pv.current = null; };
  }, [slug, planKey, adId, pickSel]);

  // A change to what is selected: its words, colour or weight, written into the design and kept as one undo step.
  const change = async (patch: Partial<Record<"text" | "fill_color" | "font_weight", string | number>>) => {
    const p = pv.current;
    if (!p || !sel) return;
    const src = structuredClone(p.getSource()) as { elements?: Record<string, unknown>[] };
    const walk = (els: Record<string, unknown>[] | undefined): boolean => {
      for (const el of els ?? []) { if (el.id === sel.id) { Object.assign(el, patch); return true; } if (walk(el.elements as Record<string, unknown>[] | undefined)) return true; }
      return false;
    };
    if (!walk(src.elements)) return;
    await p.setSource(src, true);
    setSel((s) => (s ? { ...s, ...(patch.text != null ? { text: String(patch.text) } : {}), ...(patch.fill_color ? { fill: String(patch.fill_color) } : {}), ...(patch.font_weight ? { weight: Number(patch.font_weight) } : {}) } : s));
  };
  const save = async () => {
    const p = pv.current;
    if (!p) return;
    setErr(null); setSaving("Rendering on Creatomate…");
    const r = await saveEdit(slug, planKey, adId, p.getSource()).catch((e: Error) => ({ error: e.message, id: undefined }));
    if (r.error || !r.id) { setErr(r.error ?? "Couldn’t save"); setSaving(null); return; }
    for (let i = 0; i < 60; i++) {
      await wait(3000);
      const s = await editStatus(slug, planKey, adId, r.id).catch((e: Error) => ({ state: "failed" as const, error: e.message }));
      if (s.state === "working") continue;
      if (s.state === "done") { router.refresh(); onClose(); return; }
      setErr(s.error ?? "Couldn’t save"); break;
    }
    setSaving(null);
  };

  return (
    <div className="fx" role="dialog" aria-modal="true" aria-label="Edit the ad" style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(18,18,18,.55)", display: "flex", alignItems: "stretch", justifyContent: "center", padding: 24 }}>
      <div className="col" style={{ width: "min(1180px, 100%)", background: "#fff", borderRadius: 16, overflow: "hidden", boxShadow: "0 24px 64px rgba(18,18,18,.3)" }}>
        <div className="row g10" style={{ height: 54, padding: "0 14px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
          <span className="sm w5">Final touch</span><span className="xs i3">Creatomate editor · 4:5 feed ad</span>
          <span className="fill" />
          <div className="row g2" style={{ padding: 3, borderRadius: 9, background: "var(--tray)" }}>
            {TOOLS.map(([t, ic, label]) => <button key={t} type="button" title={label} aria-label={label} aria-pressed={tool === t} disabled={!ready} onClick={() => { setTool(t); void pv.current?.setTool(t); }}
              style={{ width: 32, height: 28, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", ...(tool === t ? { background: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,.08)" } : {}) }}><Icon name={ic} size={14} color={tool === t ? "#121212" : "#8B8883"} /></button>)}
          </div>
          <button type="button" className="btn quiet sm ic" title="Undo" aria-label="Undo" disabled={!state.undo} onClick={() => void pv.current?.undo()}><Icon name="undo" size={14} /></button>
          <button type="button" className="btn quiet sm ic" title="Redo" aria-label="Redo" disabled={!state.redo} onClick={() => void pv.current?.redo()}><Icon name="redo" size={14} /></button>
          <span style={{ width: 1, height: 22, background: "var(--line)" }} />
          <button type="button" className="btn quiet" onClick={onClose} disabled={Boolean(saving)}>Cancel</button>
          <button type="button" className="btn dark" disabled={!ready || Boolean(saving)} onClick={() => void save()}>{saving && <Icon name="spinner" size={13} className="spin" color="#fff" />}{saving ? "Saving…" : "Save to the ad"}</button>
        </div>
        <div className="row fill" style={{ minHeight: 0, alignItems: "stretch" }}>
          <div className="fill" style={{ position: "relative", background: "#F3F2EF", minWidth: 0 }}>
            <div ref={box} style={{ position: "absolute", inset: 20 }} />
            {!ready && !err && <span className="row g8 sm i2" style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}><Icon name="spinner" size={14} className="spin" />Opening the editor…</span>}
          </div>
          <div className="col g12" style={{ width: 280, borderLeft: "1px solid var(--line)", padding: 16, flexShrink: 0 }}>
            {err && <span className="sm" style={{ color: "var(--red)" }}>{err}</span>}
            {saving && <span className="sm i2">{saving}</span>}
            {!sel ? <span className="sm i3">Select something on the ad to change it, or pick a tool above to add words or shapes. Drag to move, pull a corner to resize.</span> : <>
              <span className="xs i3">{sel.type === "text" ? "Words" : sel.type === "image" ? "Picture" : "Shape"}</span>
              {sel.type === "text" && <textarea className="input" value={sel.text ?? ""} rows={3} onChange={(e) => void change({ text: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical", font: "inherit" }} />}
              {(sel.type === "text" || sel.type === "shape") && <label className="row g8 sm"><span className="i2" style={{ width: 60 }}>Colour</span>
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(sel.fill ?? "") ? sel.fill : "#121212"} onChange={(e) => void change({ fill_color: e.target.value })} style={{ width: 36, height: 28, border: 0, background: "none" }} /></label>}
              {sel.type === "text" && <div className="seg">{([[400, "Regular"], [700, "Bold"]] as const).map(([w, t]) => <button key={w} type="button" className={`o${(sel.weight ?? 400) === w ? " on" : ""}`} onClick={() => void change({ font_weight: w })}>{t}</button>)}</div>}
            </>}
          </div>
        </div>
      </div>
    </div>
  );
}
