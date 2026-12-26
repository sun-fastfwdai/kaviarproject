"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import type { BrandCampaignShown } from "@/lib/creators/brand-view";
import { VideoLibrary, type LivePost } from "@/app/(brand)/brands/[slug]/creators/campaigns/[id]/posts";
import type { BrandParcel } from "@/lib/creators/parcel";
import { addPortalVideo, refreshPortalPosts, removePortalVideo, saveParcelAddress } from "../../actions";
import { SHIP, STAGES, trackUrl } from "@/lib/creators/types";

type Tab = "content" | "shipping" | "ads";
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: iso.length === 10 ? "UTC" : undefined });
type Playing = { src: string; title: string; sub: string; mime: string; download?: string; href?: string; cover?: string | null };

/** One creator campaign as the brand sees it: progress as numbers, the posted videos and the published ads. Who the creators are stays internal. */
export function CampaignView({ slug, id, c, posts, parcels, tab: tab0 }: { slug: string; id: string; c: BrandCampaignShown; posts: LivePost[]; parcels: BrandParcel[] | null; tab: Tab }) {
  const [tab, setTab] = useState<Tab>(tab0);
  const [play, setPlay] = useState<Playing | null>(null);
  const st = STAGES.find((s) => s.key === c.stage)!;
  const tabs: [Tab, string][] = [["content", "Content"], ...(parcels ? [["shipping", "Shipping"] as [Tab, string]] : []), ["ads", "Ads"]];
  const g = c.progress;
  const stats = ([["Creators", g.creators], ["Signed", g.signed], ...(g.delivered != null ? [["Product delivered", g.delivered]] : []), ["Videos approved", g.approved], ["Posted", g.posted]] as [string, number][]);
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <div className="col g8">
          <Link href={`/portal/${slug}/creators`} className="row g4 sm i3" style={{ alignSelf: "flex-start" }}><Icon name="chev-l" size={12} />UGC</Link>
          <div className="row between g12" style={{ flexWrap: "wrap" }}>
            <div className="col g2" style={{ minWidth: 0 }}><h1 className="h1">{c.title}</h1><span className="sm i3">{[c.product, c.due ? `Due ${day(c.due)}` : null].filter(Boolean).join(" · ")}</span></div>
            <span className="row g6 sm" style={{ color: st.color, fontWeight: 500 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: st.dot }} />{st.label}</span>
          </div>
        </div>
        <div className="row" style={{ flexWrap: "wrap", rowGap: 10 }}>
          {stats.map(([l, v], i) => (
            <span key={l} className="col g2" style={{ padding: i ? "0 20px" : "0 20px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="xs i3">{l}</span><span className="tnum" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.03em" }}>{v}</span></span>))}
        </div>
        <div className="col g14" style={{ gap: 14 }}>
          <div className="seg" role="tablist" aria-label="Campaign" style={{ alignSelf: "flex-start" }}>
            {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}
          </div>

          {tab === "content" && <VideoLibrary posts={posts} anonymous addTo={id} onAdd={(campaignId, url) => addPortalVideo(slug, campaignId, url)} onDelete={(postId) => removePortalVideo(slug, postId)} onRefresh={(ids) => refreshPortalPosts(slug, ids)} />}

          {tab === "shipping" && parcels && <Parcels slug={slug} rows={parcels} />}

          {tab === "ads" && (!c.published.length ? <Empty text="No ads yet" /> : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 14 }}>
              {c.published.map((a) => { const src = `/api/creator/cut/${a.id}`; return (
                <button key={a.id} type="button" onClick={() => setPlay({ src, title: a.name, sub: a.published ? `Published ${day(a.published)}` : "Ad", mime: a.mime, download: `${src}?dl=1` })} className="col g8 hv-card" style={{ textAlign: "left", padding: 8, borderRadius: 14, border: "1px solid var(--line)", background: "#fff", cursor: "pointer" }}>
                  <div style={{ aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "#111" }}>
                    {a.mime.startsWith("video/") ? <video src={`${src}#t=0.5`} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      // eslint-disable-next-line @next/next/no-img-element -- the ad's own file, from storage
                      : <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                  </div>
                  <div className="col g2" style={{ padding: "0 4px 4px", minWidth: 0 }}><span className="sm w5 i1 ell">{a.name}</span><span className="xs i3 ell">{a.published ? day(a.published) : "Ad"}</span></div>
                </button>); })}
            </div>))}
        </div>
      </div>

      {play && (
        <Modal icon={<Icon name="play" size={16} />} title={play.title} sub={play.sub} onClose={() => setPlay(null)} width={420}
          footer={<>{play.href && <a className="btn" href={play.href} target="_blank" rel="noreferrer">Open post<Icon name="external" size={13} /></a>}{play.download && <a className="btn" href={play.download}><Icon name="download" size={13} />Download</a>}<span className="fill" /><button type="button" className="btn" onClick={() => setPlay(null)}>Close</button></>}>
          {play.src && play.mime.startsWith("video/") ? <video src={play.src} poster={play.cover ?? undefined} controls autoPlay playsInline style={{ width: "100%", maxHeight: "62vh", borderRadius: 10, background: "#111" }} />
            // eslint-disable-next-line @next/next/no-img-element -- the post's cover, from the platform
            : play.cover ? <img src={play.cover} alt="" style={{ width: "100%", borderRadius: 10 }} />
            // eslint-disable-next-line @next/next/no-img-element -- the file itself, from storage
            : <img src={play.src} alt="" style={{ width: "100%", borderRadius: 10 }} />}
        </Modal>)}
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <div className="card col" style={{ padding: "48px 16px", alignItems: "center" }}><span className="sm i2">{text}</span></div>;

/** Where each creator's product goes. The brand can correct an address until the parcel leaves. Creators are numbers here, never names. */
function Parcels({ slug, rows }: { slug: string; rows: BrandParcel[] }) {
  const [edit, setEdit] = useState<BrandParcel | null>(null);
  if (!rows.length) return <Empty text="No addresses yet" />;
  return (
    <div className="card col" style={{ overflow: "hidden" }}>
      {rows.map((r, i) => {
        const s = SHIP[r.status], track = trackUrl(r.carrier, r.tracking);
        return (
          <div key={r.id} className="row g16" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--line)" : undefined, flexWrap: "wrap", alignItems: "flex-start" }}>
            <span className="sm w5 i1" style={{ width: 96, flexShrink: 0 }}>{r.label}</span>
            <span className={`sm fill ${r.address ? "i2" : "i3"}`} style={{ minWidth: 200, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.address ?? "No address yet"}</span>
            <span className="row g10">
              {r.tracking && (track ? <a className="sm" href={track} target="_blank" rel="noreferrer">{r.tracking}</a> : <span className="sm i3">{r.tracking}</span>)}
              <span className={`pill ${s.tone}`}>{s.label}</span>
              {!r.locked && <button type="button" className="btn sm" onClick={() => setEdit(r)}>{r.address ? "Edit" : "Add"}</button>}
            </span>
          </div>);
      })}
      {edit && <AddressModal slug={slug} parcel={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function AddressModal({ slug, parcel, onClose }: { slug: string; parcel: BrandParcel; onClose: () => void }) {
  const [text, setText] = useState(parcel.address ?? ""), [err, setErr] = useState<string | null>(null), [busy, start] = useTransition();
  const save = () => start(async () => { setErr(null); const r = await saveParcelAddress(slug, parcel.id, text); if (r.error) setErr(r.error); else onClose(); });
  return (
    <Modal icon={<Icon name="box" size={16} />} title={`Ship to ${parcel.label}`} onClose={onClose} width={460}
      footer={<><span className="fill" /><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="btn dark" disabled={busy || text.trim().length < 8 || text.trim() === (parcel.address ?? "")} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="col g12">
        <label className="col g6"><span className="label">Address</span><textarea className="input" rows={4} maxLength={400} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Street, city, postal code, country" style={{ padding: "10px 12px", lineHeight: "20px", height: "auto", resize: "vertical" }} /></label>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
