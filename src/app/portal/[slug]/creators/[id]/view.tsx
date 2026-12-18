"use client";
import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import type { BrandCampaignView, BrandCreator } from "@/lib/creators/brand-view";
import { VideoLibrary, type LivePost } from "@/app/(brand)/brands/[slug]/creators/campaigns/[id]/posts";
import { refreshPortalPosts } from "../../actions";
import { SHIP, STAGES, followersShort } from "@/lib/creators/types";

type Tab = "creators" | "content" | "ads";
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: iso.length === 10 ? "UTC" : undefined });
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
/** Where a creator is, in the brand's words. */
const WHERE: Record<BrandCreator["status"], [string, string]> = { sent: ["Invited", ""], opened: ["Viewed", "blue"], accepted: ["Filming", "blue"], changes: ["Revising", "amber"], submitted: ["In review", "amber"], approved: ["Approved", "green"], declined: ["Declined", ""] };
type Playing = { src: string; title: string; sub: string; mime: string; download?: string; href?: string; cover?: string | null };

export function CampaignView({ slug, c, posts, tab: tab0 }: { slug: string; c: BrandCampaignView; posts: LivePost[]; tab: Tab }) {
  const [tab, setTab] = useState<Tab>(tab0);
  const [play, setPlay] = useState<Playing | null>(null);
  const st = STAGES.find((s) => s.key === c.stage)!;
  const tabs: [Tab, string][] = [["content", "Content"], ["creators", "Creators"], ["ads", "Ads"]];
  const cols = `minmax(220px, 1fr) 110px${c.ships ? " 120px" : ""} 130px`;
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <div className="col g8">
          <Link href={`/portal/${slug}/creators`} className="row g4 sm i3" style={{ alignSelf: "flex-start" }}><Icon name="chev-l" size={12} />UGC Creators</Link>
          <div className="row between g12" style={{ flexWrap: "wrap" }}>
            <div className="col g2" style={{ minWidth: 0 }}><h1 className="h1">{c.title}</h1><span className="sm i3">{[c.product, c.due ? `Due ${day(c.due)}` : null].filter(Boolean).join(" · ")}</span></div>
            <span className="row g6 sm" style={{ color: st.color, fontWeight: 500 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: st.dot }} />{st.label}</span>
          </div>
        </div>
        <div className="col g14" style={{ gap: 14 }}>
          <div className="seg" role="tablist" aria-label="Campaign" style={{ alignSelf: "flex-start" }}>
            {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}
          </div>

          {tab === "creators" && (
            <div className="card" style={{ overflow: "hidden" }}>
              <div style={{ overflowX: "auto" }}><div style={{ minWidth: c.ships ? 640 : 520 }}>
                <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "0 16px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
                  {["Creator", "Agreement", ...(c.ships ? ["Product"] : []), "Status"].map((h) => <span key={h} className="xs i3">{h}</span>)}
                </div>
                {!c.creators.length && <div className="sm i3" style={{ padding: 16 }}>No creators on this campaign yet.</div>}
                {c.creators.map((p) => { const [label, tone] = WHERE[p.status]; return (
                  <div key={p.id} style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "10px 16px", minHeight: 60, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                    <span className="row g10" style={{ minWidth: 0 }}>
                      <span className="av l" style={{ background: "#6B6862" }}>{initials(p.name)}</span>
                      <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{p.name}</span><span className="xs i3 ell tnum">{p.handle ? `@${p.handle.replace(/^@/, "")}${p.followers != null ? ` · ${followersShort(p.followers)}` : ""}` : "—"}</span></span>
                    </span>
                    <span className="row g6 sm">{p.signed ? <><Icon name="check" size={12} color="var(--green)" weight="bold" /><span className="i1">Signed</span></> : <span className="i4">—</span>}</span>
                    {c.ships && <span className="sm" style={{ color: p.shipping === "delivered" ? "var(--green)" : p.shipping ? "var(--ink)" : "var(--ink-4)" }}>{p.shipping ? SHIP[p.shipping].label : "—"}</span>}
                    <span><span className={`pill ${tone}`} style={{ height: 22 }}>{label}</span></span>
                  </div>); })}
              </div></div>
            </div>)}

          {tab === "content" && <VideoLibrary posts={posts} onRefresh={(ids) => refreshPortalPosts(slug, ids)} />}

          {tab === "ads" && (!c.published.length ? <Empty text="No ads yet" /> : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 14 }}>
              {c.published.map((a) => { const src = `/api/creator/cut/${a.id}`; return (
                <button key={a.id} type="button" onClick={() => setPlay({ src, title: a.name, sub: a.creator ? `From ${a.creator}` : "Ad", mime: a.mime, download: `${src}?dl=1` })} className="col g8 hv-card" style={{ textAlign: "left", padding: 8, borderRadius: 14, border: "1px solid var(--line)", background: "#fff", cursor: "pointer" }}>
                  <div style={{ aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "#111" }}>
                    {a.mime.startsWith("video/") ? <video src={`${src}#t=0.5`} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      // eslint-disable-next-line @next/next/no-img-element -- the ad's own file, from storage
                      : <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                  </div>
                  <div className="col g2" style={{ padding: "0 4px 4px", minWidth: 0 }}><span className="sm w5 i1 ell">{a.name}</span><span className="xs i3 ell">{a.creator ?? "Ad"}{a.published ? ` · ${day(a.published)}` : ""}</span></div>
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
