"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import type { Board, SavedAd } from "@/lib/creators/data";
import { AdFace, ReadFacts, Said, daysLabel } from "@/components/creators/ad";
import { Platforms } from "../discover-view";
import { addBoardAction, makeBrief, moveAdAction, removeAdAction, removeBoardAction } from "../actions";
import { StudioTabs } from "../studio-tabs";

export function BoardsView({ slug, boards: saved }: { slug: string; boards: Board[] }) {
  const base = `/brands/${slug}/creators`, router = useRouter();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState<SavedAd | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A card can be dragged onto another board. It moves at once, and the save follows.
  const [moved, setMoved] = useState<Record<string, string>>({}); // saved ad → the board it was just put on
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const all = saved.flatMap((b) => b.ads.map((a) => ({ a, at: moved[a.id] ?? b.id })));
  const boards = saved.map((b) => ({ ...b, ads: all.filter((x) => x.at === b.id).map((x) => x.a) }));
  const move = (id: string, to: string) => {
    if (all.find((x) => x.a.id === id)?.at === to) return;
    setMoved((m) => ({ ...m, [id]: to }));
    start(() => moveAdAction(slug, id, to));
  };
  const total = boards.reduce((n, b) => n + b.ads.length, 0);
  const brief = (a: SavedAd) => {
    setErr(null);
    setWriting(true);
    start(async () => {
      try {
        const r = await makeBrief(slug, a.ad);
        if ("error" in r) setErr(r.error);
        else router.push(`${base}/briefs/${r.id}`);
      } catch {
        setErr("The brief couldn’t be written. Try again.");
      } finally {
        setWriting(false);
      }
    });
  };

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <StudioTabs slug={slug} tab="boards" />
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Boards</h1>
            <span className="row g6" style={{ marginTop: 6, alignItems: "baseline" }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{total}</span><span className="xs i3">saved ads</span></span>
          </div>
          <div className="row g8"><button type="button" className="btn" onClick={() => { setErr(null); setName(""); setAdding(true); }}><Icon name="plus" size={13} />New board</button><Link className="btn dark" href={`${base}/discover`}><Icon name="search" size={13} color="#fff" />Find ads</Link></div>
        </div>

        <div className="row top g12" style={{ overflowX: "auto", paddingBottom: 8 }}>
          {boards.map((b) => (
            <section key={b.id} className="col g10" aria-label={b.name}
              onDragOver={(e) => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== b.id) setOver(b.id); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === b.id ? null : o)); }}
              onDrop={(e) => { e.preventDefault(); const id = drag ?? e.dataTransfer.getData("text/plain"); setDrag(null); setOver(null); if (id) move(id, b.id); }}
              style={{ flex: "1 1 0", minWidth: 268, padding: 10, borderRadius: 14, background: drag && over === b.id ? "var(--tray-2)" : "var(--tray)", border: `1px solid ${drag && over === b.id ? "var(--ink)" : "var(--line)"}`, transition: "background .12s, border-color .12s" }}>
              <div className="row between g8" style={{ padding: "2px 4px" }}>
                <span className="row g6"><span className="sm w5 i1">{b.name}</span><span className="xs i3 tnum">{b.ads.length}</span></span>
                {!b.ads.length && boards.length > 1 && <button type="button" className="btn quiet sm ic" title="Remove board" aria-label={`Remove ${b.name}`} disabled={busy} onClick={() => start(() => removeBoardAction(slug, b.id))}><Icon name="trash" size={13} color="#8B8883" /></button>}
              </div>
              {!b.ads.length && (drag
                ? <div className="col g4 center" style={{ padding: "22px 10px", borderRadius: 10, border: `1.5px dashed ${over === b.id ? "var(--ink)" : "var(--line-2)"}`, alignItems: "center", textAlign: "center" }}><Icon name="plus" size={14} color="#8B8883" /><span className="xs i3">Drop here</span></div>
                : <Link href={base} className="col g4 center" style={{ padding: "22px 10px", borderRadius: 10, border: "1.5px dashed var(--line-2)", alignItems: "center", textAlign: "center" }}><Icon name="plus" size={14} color="#8B8883" /><span className="xs i3">Save an ad from Discover</span></Link>)}
              {b.ads.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(228px, 1fr))", gap: 10 }}>
              {b.ads.map((a) => (
                <div key={a.id} className="col g8" draggable={boards.length > 1}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", a.id); e.dataTransfer.effectAllowed = "move"; setDrag(a.id); }}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                  style={{ minWidth: 0, padding: 8, borderRadius: 12, background: "#fff", border: "1px solid var(--line)", opacity: drag === a.id ? 0.45 : 1, cursor: boards.length > 1 ? "grab" : undefined }}>
                  <div role="button" tabIndex={0} onClick={() => { setErr(null); setOpen(a); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setErr(null); setOpen(a); } }} className="row top g10" style={{ textAlign: "left", cursor: "pointer" }}>
                    <span style={{ width: 64, flexShrink: 0 }}><AdFace ad={{ ...a.ad, hook: null, text: "" }} radius={8} play={false} /></span>
                    <span className="col g4 fill" style={{ minWidth: 0 }}>
                      {a.ad.brand && <span className="sm w5 i1 ell">{a.ad.brand}</span>}
                      <span className={a.ad.brand ? "xs i2" : "sm i1"} style={{ lineHeight: a.ad.brand ? "16px" : "18px", display: "-webkit-box", WebkitLineClamp: a.ad.brand ? 2 : 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{a.ad.hook ?? a.ad.text}</span>
                      <span className="row g6 xs i3">{a.ad.days != null && <span className="tnum">{daysLabel(a.ad.days)}</span>}<Platforms list={a.ad.platforms} size={14} /></span>
                    </span>
                  </div>
                  <div className="row g6">
                    {a.briefId ? <Link className="btn sm" href={`${base}/briefs/${a.briefId}`} style={{ flexShrink: 0 }}><Icon name="file" size={12} />Open brief</Link>
                      : <button type="button" className="btn sm" disabled={busy} onClick={() => { setOpen(a); brief(a); }} style={{ flexShrink: 0 }}><Icon name="pen" size={12} />Make brief</button>}
                    <span className="fill" style={{ minWidth: 0, display: "flex" }}><Select size="sm" label="Move to board" width="100%" value={b.id} onChange={(v) => move(a.id, v)} items={boards.map((x) => ({ value: x.id, label: x.name }))} /></span>
                  </div>
                </div>))}
              </div>}
            </section>))}
        </div>
      </div>

      {open && (
        <Modal icon={<Icon name="megaphone" size={16} />} title={open.ad.brand || "Ad"} sub={[open.ad.kinds.join(" · "), open.ad.days != null ? `Running ${daysLabel(open.ad.days)}` : null].filter(Boolean).join(" · ") || undefined} onClose={() => { setWriting(false); setOpen(null); }} width={760}
          footer={writing ? <span className="row g8 sm i2"><Icon name="spinner" size={14} className="spin" />Remy is writing the brief…</span> : <>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => start(async () => { await removeAdAction(slug, open.id); setOpen(null); })}><Icon name="trash" size={13} />Remove</button>
            <span className="fill" />
            {open.briefId ? <Link className="btn dark" href={`${base}/briefs/${open.briefId}`}>Open brief<Icon name="arrow-r" size={13} color="#fff" /></Link> : <button type="button" className="btn dark" disabled={busy} onClick={() => brief(open)}><Icon name="pen" size={13} color="#fff" />Make brief</button>}
          </>}>
          <div className="row top g16" style={{ flexWrap: "wrap" }}>
            <div style={{ width: 240, flexShrink: 0 }}><AdFace ad={open.ad} controls /></div>
            <div className="col g12 fill" style={{ minWidth: 260 }}>
              {open.ad.hook && <div className="col g4"><span className="xs i3">Opens with</span><span className="i1" style={{ fontSize: 16, lineHeight: "22px", fontWeight: 500 }}>{open.ad.hook}</span></div>}
              <ReadFacts read={open.ad.read} />
              {open.ad.transcript && <div className="col g6"><span className="xs i3">What it says</span><Said transcript={open.ad.transcript} /></div>}
              {open.ad.text && <div className="col g4"><span className="xs i3">Caption</span><span className="sm i2" style={{ lineHeight: "20px" }}>{open.ad.text}</span></div>}
              {err && <div className="notice red" role="alert">{err}</div>}
            </div>
          </div>
        </Modal>)}

      {adding && (
        <Modal icon={<Icon name="squares" size={16} />} title="New board" onClose={() => setAdding(false)} width={400}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy || !name.trim()} onClick={() => start(async () => { const r = await addBoardAction(slug, name); if (r.error) setErr(r.error); else setAdding(false); })}>Add board</button></>}>
          <label className="col g6"><span className="label">Name</span><div className="input"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Founder story" maxLength={40} autoFocus /></div></label>
          {err && <div className="notice red" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        </Modal>)}
    </div>
  );
}
