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

export function BoardsView({ slug, boards }: { slug: string; boards: Board[] }) {
  const base = `/brands/${slug}/creators`, router = useRouter();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState<SavedAd | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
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
            <span className="sm i3">References grouped by the kind of ad: the problem, the proof, the demo, the testimonial. A brief is written from one of these, then assigned to a campaign.</span>
            <span className="row g6" style={{ marginTop: 6, alignItems: "baseline" }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{total}</span><span className="xs i3">saved ads</span></span>
          </div>
          <div className="row g8"><button type="button" className="btn" onClick={() => { setErr(null); setName(""); setAdding(true); }}><Icon name="plus" size={13} />New board</button><Link className="btn dark" href={`${base}/discover`}><Icon name="search" size={13} color="#fff" />Find ads</Link></div>
        </div>

        <div className="row top g12" style={{ overflowX: "auto", paddingBottom: 8 }}>
          {boards.map((b) => (
            <section key={b.id} className="col g10" style={{ flex: "1 1 0", minWidth: 268, padding: 10, borderRadius: 14, background: "var(--tray)", border: "1px solid var(--line)" }}>
              <div className="row between g8" style={{ padding: "2px 4px" }}>
                <span className="row g6"><span className="sm w5 i1">{b.name}</span><span className="xs i3 tnum">{b.ads.length}</span></span>
                {!b.ads.length && boards.length > 1 && <button type="button" className="btn quiet sm ic" title="Remove board" aria-label={`Remove ${b.name}`} disabled={busy} onClick={() => start(() => removeBoardAction(slug, b.id))}><Icon name="trash" size={13} color="#8B8883" /></button>}
              </div>
              {!b.ads.length && <Link href={base} className="col g4 center" style={{ padding: "22px 10px", borderRadius: 10, border: "1.5px dashed var(--line-2)", alignItems: "center", textAlign: "center" }}><Icon name="plus" size={14} color="#8B8883" /><span className="xs i3">Save an ad from Discover</span></Link>}
              {b.ads.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(228px, 1fr))", gap: 10 }}>
              {b.ads.map((a) => (
                <div key={a.id} className="col g8" style={{ minWidth: 0, padding: 8, borderRadius: 12, background: "#fff", border: "1px solid var(--line)" }}>
                  <button type="button" onClick={() => { setErr(null); setOpen(a); }} className="row top g10" style={{ textAlign: "left", cursor: "pointer", background: "none", border: 0, padding: 0 }}>
                    <span style={{ width: 64, flexShrink: 0 }}><AdFace ad={{ ...a.ad, hook: null, text: "" }} radius={8} play={false} /></span>
                    <span className="col g4 fill" style={{ minWidth: 0 }}>
                      <span className="sm w5 i1 ell">{a.ad.brand || "Advertiser"}</span>
                      <span className="xs i2" style={{ lineHeight: "16px", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{a.ad.hook ?? a.ad.text}</span>
                      <span className="row g6 xs i3">{a.ad.days != null && <span className="tnum">{daysLabel(a.ad.days)}</span>}<Platforms list={a.ad.platforms} size={14} /></span>
                    </span>
                  </button>
                  <div className="row g6">
                    {a.briefId ? <Link className="btn sm" href={`${base}/briefs/${a.briefId}`} style={{ flexShrink: 0 }}><Icon name="file" size={12} />Open brief</Link>
                      : <button type="button" className="btn sm" disabled={busy} onClick={() => { setOpen(a); brief(a); }} style={{ flexShrink: 0 }}><Icon name="pen" size={12} />Make brief</button>}
                    <span className="fill" style={{ minWidth: 0, display: "flex" }}><Select size="sm" label="Move to board" width="100%" value={b.id} onChange={(v) => { if (v !== b.id) start(() => moveAdAction(slug, a.id, v)); }} items={boards.map((x) => ({ value: x.id, label: x.name }))} /></span>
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
