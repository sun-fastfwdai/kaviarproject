"use client";
/* eslint-disable @next/next/no-img-element -- a saved picture, served from /api/assets */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { DOC_EXT, DOC_MAX, docExt, docMime, docName } from "@/lib/brand/doc-files";
import { deleteDoc, saveDocNote } from "./actions";

export type DocRow = { id: string; name: string; mime: string; size: number; at: string; note: string };

const ACCEPT = [...DOC_EXT].map((e) => `.${e}`).join(",");
const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const kindOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "file").toUpperCase();

/** The file goes to /api/docs, not a Server Action, so it can be larger than 4.4 MB. */
function uploadOne(slug: string, file: File, name: string, onPct: (n: number) => void): Promise<void> {
  const mime = docMime(name, file.type);
  const put = (url: string, method: "PUT" | "POST") => new Promise<string>((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader("Content-Type", mime);
    if (method === "PUT") x.setRequestHeader("x-upsert", "true");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok(x.responseText) : no(new Error(messageOf(x.responseText, x.status))));
    x.onerror = () => no(new Error("The upload didn’t finish. Check your connection."));
    x.send(file);
  });
  return (async () => {
    const meta = { slug, name, mime, size: file.size };
    const r = await fetch("/api/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "start", ...meta }) });
    const j = (await r.json().catch(() => ({}))) as { id?: string; url?: string; error?: string };
    if (!r.ok || !j.id) throw new Error(j.error ?? "The upload couldn’t start.");
    if (j.url) {
      await put(j.url, "PUT");
      const d = await fetch("/api/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "done", id: j.id, ...meta }) });
      const done = (await d.json().catch(() => ({}))) as { error?: string };
      if (!d.ok) throw new Error(done.error ?? "The upload didn’t finish. Try again.");
      return;
    }
    const q = new URLSearchParams({ id: j.id, slug, name });
    const text = await put(`/api/docs?${q}`, "POST");
    const err = (() => { try { return (JSON.parse(text || "{}") as { error?: string }).error; } catch { return "The upload didn’t finish. Try again."; } })();
    if (err) throw new Error(err);
  })();
}

const messageOf = (body: string, status: number) => {
  const err = (() => { try { return (JSON.parse(body) as { error?: string }).error; } catch { return null; } })();
  if (err) return err;
  if (status === 413) return "Keep each file under 50 MB.";
  return "The upload didn’t finish. Try again.";
};

/** Brand · Docs: files the brand keeps, with a note, a download, and a confirmed delete. */
export function DocsView({ slug, docs }: { slug: string; docs: DocRow[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const send = async (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (!files.length || busy) return;
    setErr(null);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const label = files.length === 1 ? "Uploading…" : `Uploading ${i + 1} of ${files.length}`;
      const name = docName(file.name);
      if (!file.size) { setErr("The file was empty."); break; }
      if (!DOC_EXT.has(docExt(name))) { setErr("Use a PDF, Word, PowerPoint, Excel, CSV, image, text, or zip file."); break; }
      if (file.size > DOC_MAX) { setErr(`${name} is over 50 MB.`); break; }
      setBusy(label);
      try {
        await uploadOne(slug, file, name, (pct) => setBusy(files.length === 1 ? `Uploading… ${pct}%` : `${label} · ${pct}%`));
      } catch (e) {
        setErr(e instanceof Error ? e.message : "The upload didn’t finish. Try again.");
        break;
      }
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    router.refresh();
  };

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <h1 className="h2" style={{ fontWeight: 600 }}>Docs</h1>
            <span className="sm i3">{docs.length ? `${docs.length} file${docs.length === 1 ? "" : "s"} saved` : "Decks, sheets, PDFs, and other files for this brand"}</span>
          </div>
          <button type="button" className="btn dark" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            <Icon name="upload" size={13} color="#fff" />{busy ?? "Upload"}
          </button>
          <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => void send(e.target.files)} />
        </div>
        <div
          className="card col g8"
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files); }}
          style={{ padding: docs.length ? 0 : "36px 16px", alignItems: docs.length ? undefined : "center", outline: over ? "2px solid var(--ink)" : undefined }}
        >
          {!docs.length && (
            <>
              <Icon name="file" size={18} />
              <span className="sm i2">Nothing saved yet</span>
              <span className="xs i3">Drop files here, or upload. PDF, Word, PowerPoint, Excel, CSV, images, or a zip — 50 MB each.</span>
            </>
          )}
          {docs.map((d) => (
            <div key={d.id} className="col" style={{ borderBottom: "1px solid var(--line)" }}>
              <div className="row g16" style={{ padding: "14px 16px", alignItems: "center" }}>
                <Icon name={d.mime === "application/pdf" || d.name.toLowerCase().endsWith(".pdf") ? "pdf" : "file"} size={16} />
                <span className="col fill" style={{ minWidth: 0, gap: 6 }}>
                  <span className="sm w5 ell">{d.name}</span>
                  <span className="xs i3">{kindOf(d.name)} · {mb(d.size)} · {when(d.at)}</span>
                  <Note slug={slug} id={d.id} name={d.name} note={d.note} />
                </span>
                <button type="button" className="btn sm" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? "Hide" : "Preview"}</button>
                <a className="btn sm" href={`/api/assets/${d.id}?download=1`}><Icon name="download" size={12} />Download</a>
                <Remove slug={slug} id={d.id} name={d.name} />
              </div>
              {open === d.id && <DocPreview doc={d} />}
            </div>
          ))}
        </div>
        {docs.length > 0 && <span className="xs i3">Drop more files on the list, or upload. 50 MB each.</span>}
        {err && <span className="sm" style={{ color: "var(--red)" }}>{err}</span>}
      </div>
    </div>
  );
}

function DocPreview({ doc }: { doc: DocRow }) {
  const ext = docExt(doc.name);
  const src = `/api/assets/${doc.id}`;
  if (ext === "pdf" || doc.mime === "application/pdf") return <iframe title={doc.name} src={src} style={{ width: "100%", height: 640, border: 0, borderTop: "1px solid var(--line)", background: "#fff" }} />;
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext) || doc.mime.startsWith("image/")) return <img src={src} alt={doc.name} style={{ maxWidth: "100%", maxHeight: 640, objectFit: "contain", background: "#fff", borderTop: "1px solid var(--line)" }} />;
  if (ext === "xlsx") return <SheetPreview id={doc.id} />;
  if (["txt", "csv", "md"].includes(ext)) return <TextPreview id={doc.id} />;
  return <span className="sm i3" style={{ padding: "0 16px 14px" }}>This file doesn’t preview here. Download it to open it.</span>;
}

type Sheet = { name: string; rows: string[][]; images: { row: number; col: number; file: string }[] };

function SheetPreview({ id }: { id: string }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [tab, setTab] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    fetch(`/api/docs/preview?id=${id}`).then(async (r) => {
      const j = await r.json() as { sheets?: Sheet[]; error?: string };
      if (stop) return;
      if (!r.ok || !j.sheets?.length) setErr(j.error ?? "This sheet couldn’t be read.");
      else setSheets(j.sheets);
    }).catch(() => { if (!stop) setErr("This sheet couldn’t be read."); });
    return () => { stop = true; };
  }, [id]);
  if (err) return <span className="sm i3" style={{ padding: "0 16px 14px" }}>{err}</span>;
  if (!sheets) return <span className="sm i3" style={{ padding: "0 16px 14px" }}>Opening the sheet…</span>;
  const sheet = sheets[Math.min(tab, sheets.length - 1)];
  const photos = new Map(sheet.images.map((image) => [`${image.row}:${image.col}`, image.file]));
  const head = sheet.rows.reduce((best, row, i) => (row.filter(Boolean).length > (sheet.rows[best]?.filter(Boolean).length ?? 0) ? i : best), 0);
  return (
    <div className="col g8" style={{ padding: "4px 16px 16px", minWidth: 0 }}>
      {sheets.length > 1 && (
        <span className="row g6" style={{ flexWrap: "wrap" }}>
          {sheets.map((s, i) => <button key={s.name} type="button" className={`btn sm${i === tab ? "" : " quiet"}`} onClick={() => setTab(i)}>{s.name}</button>)}
        </span>
      )}
      <div style={{ overflow: "auto", maxHeight: 560, width: "100%", border: "1px solid var(--line)", borderRadius: 8, background: "#fff" }}>
        <table style={{ borderCollapse: "collapse", width: "max-content", minWidth: "100%", fontSize: 12 }}>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r} style={{ background: r === head ? "var(--tray-2)" : undefined }}>
                {row.map((cell, c) => {
                  const file = photos.get(`${r}:${c}`);
                  return (
                    <td key={c} style={{ padding: "6px 8px", borderBottom: "1px solid var(--line)", borderRight: "1px solid var(--line)", verticalAlign: "middle", fontWeight: r === head ? 600 : 400, minWidth: file ? 64 : undefined, maxWidth: 280 }}>
                      {file ? <img src={`/api/docs/preview?id=${id}&file=${encodeURIComponent(file)}`} alt="" style={{ width: 48, height: 48, objectFit: "contain", display: "block" }} /> : cell}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TextPreview({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    fetch(`/api/assets/${id}`).then((r) => r.text()).then((t) => { if (!stop) setText(t.slice(0, 8000)); }).catch(() => { if (!stop) setText("This file couldn’t be read."); });
    return () => { stop = true; };
  }, [id]);
  if (text == null) return <span className="sm i3" style={{ padding: "0 16px 14px" }}>Opening…</span>;
  return <pre className="sm" style={{ margin: "0 16px 14px", whiteSpace: "pre-wrap", maxHeight: 480, overflow: "auto" }}>{text}</pre>;
}

function Note({ slug, id, name, note }: { slug: string; id: string; name: string; note: string }) {
  const [v, setV] = useState(note);
  const [saved, setSaved] = useState(note);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const dirty = v.trim() !== saved;
  const save = () => start(async () => {
    setErr(null);
    const r = await saveDocNote(slug, id, v);
    if (r.error) { setErr(r.error); return; }
    setSaved(v.trim());
    setV(v.trim());
  });
  return (
    <span className="row g8" style={{ alignItems: "center" }}>
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a note" aria-label={`Note for ${name}`} maxLength={400}
        style={{ flex: 1, minWidth: 0, height: 28, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "transparent", font: "inherit", fontSize: 12, color: "inherit" }} />
      {dirty && <button type="button" className="btn sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>}
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </span>
  );
}

function Remove({ slug, id, name }: { slug: string; id: string; name: string }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const remove = () => start(async () => {
    setErr(null);
    const r = await deleteDoc(slug, id);
    if (r.error) { setErr(r.error); return; }
    setAsk(false);
    router.refresh();
  });
  if (!ask) return <button type="button" className="btn quiet sm" onClick={() => setAsk(true)}>Delete</button>;
  return (
    <span className="col g6" style={{ alignItems: "flex-end", maxWidth: 240 }}>
      <span className="xs i2" style={{ textAlign: "right" }}>Delete {name}? This can’t be undone.</span>
      <span className="row g6">
        <button type="button" className="btn sm" disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Delete"}</button>
        <button type="button" className="btn quiet sm" disabled={busy} onClick={() => { setAsk(false); setErr(null); }}>Keep</button>
      </span>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </span>
  );
}
