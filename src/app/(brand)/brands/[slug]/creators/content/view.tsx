"use client";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import type { ContentRow } from "@/lib/creators/data";
import { clock } from "@/lib/creators/types";
import { reviewAction } from "../actions";

const TONE = { review: "amber", changes: "", approved: "green" } as const, LABEL = { review: "To review", changes: "Changes asked", approved: "Approved" } as const;
const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`);
const src = (id: string) => `/api/creator/file/${id}`;

export function ContentView({ slug, rows, brief }: { slug: string; rows: ContentRow[]; brief: string | null }) {
  const base = `/brands/${slug}/creators`;
  const [tab, setTab] = useState<"review" | "changes" | "approved" | "all">(rows.some((r) => r.status === "review") ? "review" : "all");
  const [open, setOpen] = useState<ContentRow | null>(null);
  const scoped = brief ? rows.filter((r) => r.briefId === brief) : rows;
  const shown = scoped.filter((r) => tab === "all" || r.status === tab);
  const n = (k: "review" | "changes" | "approved") => scoped.filter((r) => r.status === k).length;
  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="col g2">
          <h1 className="h2" style={{ fontWeight: 600 }}>Content Library</h1>
          <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
            {([[n("review"), "to review", n("review") ? "var(--amber)" : null], [n("changes"), "changes asked", null], [n("approved"), "approved", n("approved") ? "var(--green)" : null]] as [number, string, string | null][]).map(([v, l, c], i) => (
              <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600, color: c ?? "var(--ink)" }}>{v}</span><span className="xs i3">{l}</span></span>))}
          </div>
        </div>
        <div className="row g8" style={{ flexWrap: "wrap" }}>
          <div className="seg" role="tablist" aria-label="Which videos">
            {([["review", "To review"], ["changes", "Changes asked"], ["approved", "Approved"], ["all", "All"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{l}<span className="tnum" style={{ color: "var(--ink-3)" }}>{k === "all" ? scoped.length : n(k)}</span></button>)}
          </div>
          {brief && <Link className="btn quiet sm" href={`${base}/content`}><Icon name="x" size={11} />One brief · show all</Link>}
        </div>

        {!shown.length ? (
          <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
            <span className="sm i2">{scoped.length ? "Nothing here" : "No videos yet"}</span>
            {!scoped.length && <Link className="btn sm" href={`${base}/briefs`}>See briefs<Icon name="arrow-r" size={12} /></Link>}
          </div>) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
            {shown.map((r) => (
              <button key={r.id} type="button" onClick={() => setOpen(r)} className="col g8 hv-card" style={{ textAlign: "left", padding: 8, borderRadius: 14, border: "1px solid var(--line)", background: "#fff", cursor: "pointer" }}>
                <div style={{ position: "relative", aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "#111" }}>
                  {r.mime.startsWith("video/") ? <video src={`${src(r.id)}#t=0.5`} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span className="row center" style={{ height: "100%" }}><Icon name="file" size={22} color="#8B8883" /></span>}
                  <span className={`pill ${TONE[r.status]}`} style={{ position: "absolute", left: 8, top: 8, height: 20, fontSize: 11 }}>{LABEL[r.status]}</span>
                  {r.version > 1 && <span className="tnum" style={{ position: "absolute", right: 8, top: 8, padding: "2px 6px", borderRadius: 6, background: "rgba(18,18,18,.72)", color: "#fff", fontSize: 11 }}>v{r.version}</span>}
                </div>
                <div className="col g2" style={{ padding: "0 4px 4px", minWidth: 0 }}>
                  <span className="sm w5 i1 ell">{r.creator}</span>
                  <span className="xs i3 ell">{r.brief} · {r.deliverable}</span>
                </div>
              </button>))}
          </div>)}
      </div>
      {open && <ContentReview key={open.id} slug={slug} row={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One video: play it, pin notes to moments, then approve or ask for changes. Used here and on a campaign’s Content tab. */
export function ContentReview({ slug, row, onClose }: { slug: string; row: ContentRow; onClose: () => void }) {
  const base = `/brands/${slug}`;
  const video = useRef<HTMLVideoElement>(null);
  const [busy, start] = useTransition();
  const [notes, setNotes] = useState<{ t: number | null; text: string }[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ done: "approved" | "changes"; assetId?: string } | null>(null);
  const add = () => { if (!text.trim()) return; const t = video.current && video.current.currentTime > 0.3 ? Math.round(video.current.currentTime) : null; setNotes((n) => [...n, { t, text: text.trim() }]); setText(""); };
  const seek = (t: number | null) => { if (t != null && video.current) { video.current.currentTime = t; void video.current.pause(); } };
  const send = (approve: boolean) => start(async () => { setErr(null); const r = await reviewAction(slug, row.id, approve ? { approve: true } : { approve: false, notes }); if ("error" in r) setErr(r.error); else setDone(r); });
  const open = row.status === "review" && !done;
  return (
    <Modal icon={<Icon name="video" size={16} />} title={row.creator} sub={`${row.brief} · ${row.deliverable}${row.version > 1 ? ` · version ${row.version}` : ""}`} onClose={onClose} width={860}
      footer={done ? <>
        <span className="row g6 sm" style={{ color: done.done === "approved" ? "var(--green)" : "var(--ink-2)" }}><Icon name="check" size={13} />{done.done === "approved" ? (done.assetId ? "Approved · saved to the brand’s files" : "Approved") : "Changes asked · the creator sees your notes"}</span>
        <span className="fill" />
        {done.done === "approved" && done.assetId ? <Link className="btn" href={`${base}/assets`}>Brand assets<Icon name="arrow-r" size={13} /></Link> : null}
        {done.done === "approved" ? <Link className="btn dark" href={`${base}/creators/briefs/${row.briefId}?tab=ads&from=${row.id}`}>Make ads<Icon name="arrow-r" size={13} color="#fff" /></Link> : <button type="button" className="btn dark" onClick={onClose}>Done</button>}
      </> : open ? <>
        <span className="xs i3">{row.mime === "text/uri-list" ? "Sent as a link" : mb(row.size)}</span><span className="fill" />
        <button type="button" className="btn" disabled={busy || !notes.length} onClick={() => send(false)}>Ask for changes{notes.length ? ` · ${notes.length}` : ""}</button>
        <button type="button" className="btn dark" disabled={busy} onClick={() => send(true)}><Icon name="check" size={13} color="#fff" />Approve</button>
      </> : <><span className={`pill ${TONE[row.status]}`} style={{ height: 22 }}>{LABEL[row.status]}</span><span className="fill" /><Link className="btn" href={`${base}/creators/briefs/${row.briefId}?tab=creators`}>Open brief<Icon name="arrow-r" size={13} /></Link>{row.status === "approved" && row.slot >= 0 && <Link className="btn dark" href={`${base}/creators/briefs/${row.briefId}?tab=ads&from=${row.id}`}>Make ads<Icon name="arrow-r" size={13} color="#fff" /></Link>}</>}>
      <div className="row top g16" style={{ flexWrap: "wrap" }}>
        <div style={{ width: 300, flexShrink: 0, borderRadius: 12, overflow: "hidden", background: "#111", aspectRatio: "9 / 16" }}>
          {row.mime.startsWith("video/") ? <video ref={video} src={src(row.id)} controls playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <a className="col center g8 sm" href={src(row.id)} target={row.mime === "text/uri-list" ? "_blank" : undefined} rel="noreferrer" style={{ height: "100%", color: "#fff", padding: 16, textAlign: "center" }}><Icon name={row.mime === "text/uri-list" ? "link" : "download"} size={18} color="#fff" />{row.mime === "text/uri-list" ? <><span className="w5">Open video link</span><span className="xs" style={{ opacity: 0.7, wordBreak: "break-all" }}>{row.name}</span></> : row.name}</a>}
        </div>
        <div className="col g12 fill" style={{ minWidth: 280 }}>
          {row.note && <div className="col g4"><span className="xs i3">From {row.creator.split(" ")[0]}</span><span className="sm i1" style={{ lineHeight: "20px" }}>{row.note}</span></div>}
          <div className="col g6">
            <span className="xs i3">Notes</span>
            {![...row.notes, ...notes].length && <span className="sm i3">{open ? "Pause the video where something should change, then write a note." : "No notes"}</span>}
            {[...row.notes.map((x) => ({ ...x, old: true })), ...notes.map((x) => ({ ...x, old: false, by: "" }))].length > 0 && (
              <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
                {row.notes.map((x, i) => <div key={`o${i}`} className="row top g10 sm" style={{ padding: "7px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}><button type="button" className="tnum xs lnk" onClick={() => seek(x.t)} style={{ width: 34, flexShrink: 0, paddingTop: 2, textAlign: "left", color: "var(--ink-3)", background: "none", border: 0, cursor: x.t != null ? "pointer" : "default" }}>{x.t != null ? clock(x.t) : "—"}</button><span className="i2 fill" style={{ lineHeight: "19px" }}>{x.text}</span><span className="xs i3">{x.by}</span></div>)}
                {notes.map((x, i) => <div key={`n${i}`} className="row top g10 sm" style={{ padding: "7px 12px", borderTop: i || row.notes.length ? "1px solid var(--line)" : undefined }}><button type="button" className="tnum xs" onClick={() => seek(x.t)} style={{ width: 34, flexShrink: 0, paddingTop: 2, textAlign: "left", color: "var(--ink)", fontWeight: 500, background: "none", border: 0, cursor: x.t != null ? "pointer" : "default" }}>{x.t != null ? clock(x.t) : "—"}</button><span className="i1 fill" style={{ lineHeight: "19px" }}>{x.text}</span><button type="button" className="btn quiet sm ic" aria-label="Remove note" onClick={() => setNotes((n) => n.filter((_, k) => k !== i))}><Icon name="x" size={11} /></button></div>)}
              </div>)}
          </div>
          {open && (
            <form className="row g8" onSubmit={(e) => { e.preventDefault(); add(); }}>
              <div className="input fill"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Note at this moment of the video" aria-label="Note" maxLength={500} /></div>
              <button className="btn" disabled={!text.trim()}>Add note</button>
            </form>)}
          {err && <div className="notice red" role="alert">{err}</div>}
        </div>
      </div>
    </Modal>
  );
}
