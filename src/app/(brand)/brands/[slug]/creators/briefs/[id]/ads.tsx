"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import type { UgcAd, UgcSource } from "@/lib/creators/ugc";
import { copyAsAdAction, publishAdAction, removeAdFileAction } from "../../actions";

const MAX = 500 * 1024 * 1024;
const src = (id: string) => `/api/creator/cut/${id}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * Ads made from this brief's videos. Every cut stays with the team as a draft; publishing one shows it to the brand in its portal.
 */
export function Ads({ slug, briefId, ads, sources, from }: { slug: string; briefId: string; ads: UgcAd[]; sources: UgcSource[]; from: string | null }) {
  const [busy, start] = useTransition();
  const [adding, setAdding] = useState(Boolean(from && sources.some((s) => s.id === from)));
  const [open, setOpen] = useState<UgcAd | null>(null);
  const [del, setDel] = useState<UgcAd | null>(null);
  const live = ads.filter((a) => a.published).length;
  const stats: [number, string][] = [[ads.length, "ads"], [live, "published"], [ads.length - live, "drafts"], [sources.length, "approved videos"]];
  return (
    <div className="col g16">
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <div className="row" style={{ flexWrap: "wrap", rowGap: 6 }}>
          {stats.map(([v, l], i) => <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{v}</span><span className="xs i3">{l}</span></span>)}
        </div>
        <button type="button" className="btn dark sm" disabled={!sources.length} title={sources.length ? undefined : "Approve a creator’s video first"} onClick={() => setAdding(true)}><Icon name="plus" size={12} color="#fff" />Add ad</button>
      </div>

      {!ads.length ? (
        <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
          <span className="sm i2">{sources.length ? "No ads yet" : "No approved videos yet"}</span>
          {sources.length > 0 && <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={12} />Add ad</button>}
        </div>) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
          {ads.map((a) => (
            <div key={a.id} className="col g8" style={{ padding: 8, borderRadius: 14, border: "1px solid var(--line)", background: "#fff" }}>
              <button type="button" onClick={() => setOpen(a)} aria-label={`Play ${a.name}`} style={{ position: "relative", aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "#111", border: 0, padding: 0, cursor: "pointer" }}>
                {a.mime.startsWith("video/") ? <video src={`${src(a.id)}#t=0.5`} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  // eslint-disable-next-line @next/next/no-img-element -- the ad's own file, from storage
                  : <img src={src(a.id)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                <span className={`pill ${a.published ? "green" : ""}`} style={{ position: "absolute", left: 8, top: 8, height: 20, fontSize: 11 }}>{a.published ? "Published" : "Draft"}</span>
              </button>
              <div className="col g2" style={{ padding: "0 4px", minWidth: 0 }}>
                <span className="sm w5 i1 ell">{a.name}</span>
                <span className="xs i3 ell">{a.creator ?? "Uploaded"} · {day(a.published ?? a.createdAt)}</span>
              </div>
              <div className="row g6" style={{ padding: "0 4px 4px" }}>
                <button type="button" className={`btn sm fill${a.published ? "" : " dark"}`} disabled={busy} onClick={() => start(() => publishAdAction(slug, a.id, !a.published))} style={{ justifyContent: "center" }}>{a.published ? "Unpublish" : "Publish to brand"}</button>
                <button type="button" className="btn quiet sm ic" title="Delete ad" aria-label="Delete ad" onClick={() => setDel(a)}><Icon name="trash" size={13} /></button>
              </div>
            </div>))}
        </div>)}

      {adding && <AddAd slug={slug} briefId={briefId} sources={sources} from={from} onClose={() => setAdding(false)} />}
      {open && (
        <Modal icon={<Icon name="play" size={16} />} title={open.name} sub={open.published ? `Published ${day(open.published)}` : "Draft · only the team sees it"} onClose={() => setOpen(null)} width={420}
          footer={<><a className="btn" href={`${src(open.id)}?dl=1`}><Icon name="download" size={13} />Download</a><span className="fill" /><button type="button" className="btn" onClick={() => setOpen(null)}>Close</button></>}>
          {open.mime.startsWith("video/") ? <video src={src(open.id)} controls autoPlay playsInline style={{ width: "100%", maxHeight: "62vh", borderRadius: 10, background: "#111" }} />
            // eslint-disable-next-line @next/next/no-img-element -- the ad's own file, from storage
            : <img src={src(open.id)} alt="" style={{ width: "100%", borderRadius: 10 }} />}
        </Modal>)}
      {del && (
        <Modal icon={<Icon name="trash" size={16} />} title="Delete this ad?" sub={del.published ? "The brand will stop seeing it." : undefined} onClose={() => setDel(null)} width={420}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setDel(null)}>Keep</button><button type="button" className="btn dark" disabled={busy} onClick={() => start(async () => { await removeAdFileAction(slug, del.id); setDel(null); })}>{busy ? "Deleting…" : "Delete"}</button></>}>
          <span className="sm i2">{del.name}</span>
        </Modal>)}
    </div>
  );
}

/** A new ad: which approved video it comes from, what to call it, and the edited file — or the video as it is. */
function AddAd({ slug, briefId, sources, from, onClose }: { slug: string; briefId: string; sources: UgcSource[]; from: string | null; onClose: () => void }) {
  const router = useRouter(), input = useRef<HTMLInputElement>(null);
  const [busy, start] = useTransition();
  const [source, setSource] = useState(sources.find((s) => s.id === from)?.id ?? sources[0]?.id ?? "");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const put = (url: string, f: File, headers: Record<string, string>) => new Promise<string>((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(url.startsWith("/") ? "POST" : "PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) setPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok(x.responseText) : no(new Error(x.status === 413 ? "That file is too big." : "The upload didn’t finish. Try again.")));
    x.onerror = () => no(new Error("The upload didn’t finish. Check your connection."));
    x.send(f);
  });
  const pick = (f?: File) => {
    if (!f) return;
    setErr(null);
    if (f.size > MAX) return setErr("Keep the file under 500 MB.");
    if (!f.type.startsWith("video/") && !f.type.startsWith("image/")) return setErr("Upload a video or a picture.");
    setFile(f);
    if (!name.trim()) setName(f.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80));
  };
  const save = async () => {
    setErr(null);
    if (!name.trim()) return setErr("Name the ad.");
    if (!file) return start(async () => { const r = await copyAsAdAction(slug, briefId, source, name); if (r.error) setErr(r.error); else { router.refresh(); onClose(); } });
    setPct(0);
    try {
      const meta = { slug, briefId, uploadId: source || null, title: name.trim(), mime: file.type || "video/mp4", size: file.size };
      const r = await fetch("/api/creator/cut", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "start", ...meta }) });
      const j = (await r.json()) as { id?: string; url?: string; error?: string };
      if (!r.ok || !j.id) throw new Error(j.error ?? "The upload couldn’t start.");
      if (j.url) {
        await put(j.url, file, { "Content-Type": meta.mime, "x-upsert": "true" });
        const d = await fetch("/api/creator/cut", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "done", id: j.id, ...meta }) });
        if (!d.ok) throw new Error(((await d.json()) as { error?: string }).error ?? "The upload didn’t finish.");
      } else {
        const q = new URLSearchParams({ id: j.id, slug, briefId, uploadId: source, title: name.trim() });
        const e = (JSON.parse((await put(`/api/creator/cut?${q}`, file, { "Content-Type": meta.mime })) || "{}") as { error?: string }).error;
        if (e) throw new Error(e);
      }
      router.refresh(); onClose();
    } catch (e) { setErr((e as Error).message); setPct(null); }
  };
  const working = busy || pct != null;
  return (
    <Modal icon={<Icon name="plus" size={16} />} title="Add ad" sub="A draft until you publish it" onClose={onClose} width={480}
      footer={<><span className="fill" /><button type="button" className="btn" onClick={onClose} disabled={pct != null}>Cancel</button><button type="button" className="btn dark" disabled={working || !source} onClick={() => void save()}>{pct != null ? `Uploading ${pct}%` : busy ? "Adding…" : file ? "Add ad" : "Use the video as it is"}</button></>}>
      <div className="col g12">
        <div className="col g6"><span className="xs i3">Made from</span><Select label="Made from" value={source} onChange={setSource} items={sources.map((s) => ({ value: s.id, label: s.creator, sub: s.label }))} /></div>
        <label className="col g6"><span className="xs i3">Name</span><div className="input"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Hook A · 9:16" /></div></label>
        <input ref={input} type="file" accept="video/*,image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
        <div className="col g6">
          <span className="xs i3">Edited file · optional</span>
          {file ? (
            <div className="row between g10" style={{ padding: "8px 12px", border: "1px solid var(--line)", borderRadius: 10 }}>
              <span className="sm i1 ell">{file.name}</span>
              {pct == null && <button type="button" className="btn quiet sm" onClick={() => { setFile(null); if (input.current) input.current.value = ""; }}>Remove</button>}
            </div>
          ) : <div><button type="button" className="btn sm" onClick={() => input.current?.click()}><Icon name="upload" size={12} />Choose file</button></div>}
          {pct != null && <div className="prog"><div className="v" style={{ width: `${pct}%` }} /></div>}
        </div>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
