"use client";
/* eslint-disable @next/next/no-img-element -- creators' covers, shown from where they live */
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import type { UgcAdRow } from "@/lib/creators/variants";
import { ugcStatusAction } from "./actions";

type Video = { id: string; creator: string; handle: string; url: string; campaign: string; cover: string | null; views: number | null };
const KIND: Record<UgcAdRow["kind"], string> = { opening: "New opening", message: "New message", short: "Shorter cut", best: "Best moments" };
const n = (v: number) => v.toLocaleString("en-US");
const short = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K` : String(v));

async function step(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await fetch("/api/ugc-ads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || j.error) throw new Error(String(j.error ?? "Something went wrong. Try again."));
  return j;
}

/** Ad Campaigns › UGC ads: pick a creator video, Kaviar cuts ten ads from it; keep the good ones and put them in a campaign from Ads. */
export function UgcView({ slug, videos, ads }: { slug: string; videos: Video[]; ads: UgcAdRow[] }) {
  const router = useRouter();
  const [job, setJob] = useState<{ post: string; label: string; done: number; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<UgcAdRow | null>(null);
  const [busy, start] = useTransition();
  const made = (post: string) => ads.filter((a) => a.post === post).length;
  const kept = ads.filter((a) => a.status === "approved").length;

  const make = async (v: Video) => {
    if (job) return;
    setErr(null);
    setJob({ post: v.id, label: "Reading the video and planning the ads", done: 0, total: 10 });
    try {
      const s = await step({ slug, step: "start", post: v.id }) as { batch: string; names: string[] };
      for (let i = 0; i < s.names.length; i++) {
        setJob({ post: v.id, label: `Cutting ${i + 1} of ${s.names.length}: ${s.names[i]}`, done: i, total: s.names.length });
        await step({ slug, step: "cut", batch: s.batch, i }).catch((e: Error) => setErr(e.message));
        if (i % 3 === 2) router.refresh();
      }
    } catch (e) { setErr((e as Error).message); }
    setJob(null);
    router.refresh();
  };
  const set = (id: string, status: "approved" | "rejected" | "review") => start(async () => { await ugcStatusAction(slug, id, status); router.refresh(); });
  const groups = [...new Set(ads.map((a) => a.post))].map((post) => ({ post, list: ads.filter((a) => a.post === post), video: videos.find((v) => v.id === post) }));

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g20">
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>UGC ads</h1>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {([[videos.length, "creator videos"], [ads.length, "ads"], [kept, "kept"]] as [number, string][]).map(([v, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{n(v)}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          {kept > 0 && <Link className="btn" href={`/brands/${slug}/campaigns/ads`}><Icon name="megaphone" size={13} />Put in a campaign</Link>}
        </div>
        {err && <div className="notice red" role="alert">{err}</div>}

        <section className="col g10">
          <span className="sm w5 i1">Creator videos</span>
          {!videos.length ? <div className="card col g6" style={{ padding: "40px 16px", alignItems: "center" }}><span className="sm i2">No live creator videos yet</span><Link className="btn sm" href={`/brands/${slug}/creators/campaigns`}>Creator campaigns</Link></div> : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))", gap: 12 }}>
              {videos.map((v) => {
                const mine = job?.post === v.id, count = made(v.id);
                return (
                  <div key={v.id} className="col g8">
                    <a className="as-card" href={v.url} target="_blank" rel="noreferrer" aria-label={`Open ${v.handle} on TikTok`} style={{ aspectRatio: "9 / 14" }}>
                      {v.cover ? <img src={v.cover} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : null}
                      {v.views != null && <span className="as-seen"><span><Icon name="play" size={12} color="#fff" weight="fill" />{short(v.views)}</span></span>}
                      {count > 0 && <span className="pill green" style={{ position: "absolute", left: 8, top: 8, height: 20, fontSize: 11 }}>{count} ads</span>}
                    </a>
                    <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{v.creator}</span><span className="xs i3 ell">{v.handle}</span></span>
                    {mine ? (
                      <span className="col g6">
                        <span style={{ height: 4, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${Math.max(6, (job.done / job.total) * 100)}%`, background: "var(--ink)", transition: "width .4s" }} /></span>
                        <span className="xs i2" style={{ lineHeight: "16px" }}><Icon name="spinner" size={11} className="spin" /> {job.label}</span>
                      </span>
                    ) : <button type="button" className={`btn sm ${count ? "" : "dark"}`} disabled={Boolean(job)} onClick={() => make(v)} style={{ justifyContent: "center" }}><Icon name="sparkle" size={12} color={count ? undefined : "#fff"} />{count ? "Make 10 more" : "Make 10 ads"}</button>}
                  </div>);
              })}
            </div>)}
        </section>

        {groups.map((g) => (
          <section key={g.post} className="col g10">
            <span className="row g8" style={{ alignItems: "baseline" }}><span className="sm w5 i1">{g.video?.creator ?? g.list[0].creator}</span><span className="xs i3">{g.list[0].handle} · {g.list.length} ads</span></span>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))", gap: 12 }}>
              {g.list.map((a) => (
                <div key={a.id} className="col g6">
                  <button type="button" className="as-card" onClick={() => setOpen(a)} aria-label={`Play ${a.name}`} style={{ aspectRatio: "9 / 16" }}>
                    {a.cover ? <img src={`${a.cover}?w=480`} alt="" loading="lazy" /> : <video src={`${a.video}#t=0.6`} preload="metadata" muted playsInline tabIndex={-1} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
                    <span className="as-seen"><span><Icon name="play" size={12} color="#fff" weight="fill" />{a.seconds}s</span></span>
                    {a.status === "approved" && <span title="Kept" style={{ position: "absolute", right: 8, top: 8, width: 22, height: 22, borderRadius: 99, background: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={11} color="#fff" weight="bold" /></span>}
                  </button>
                  <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{a.name}</span><span className="xs i3 ell">{KIND[a.kind] ?? "Ad"}</span></span>
                  <span className="row g6">
                    {a.status === "approved" ? <button type="button" className="btn sm fill" disabled={busy} onClick={() => set(a.id, "review")} style={{ justifyContent: "center" }}><Icon name="check" size={12} color="var(--green)" />Kept</button>
                      : <button type="button" className="btn dark sm fill" disabled={busy} onClick={() => set(a.id, "approved")} style={{ justifyContent: "center" }}>Keep</button>}
                    <button type="button" className="btn quiet sm ic" title="Remove" aria-label="Remove" disabled={busy} onClick={() => set(a.id, "rejected")}><Icon name="trash" size={13} /></button>
                  </span>
                </div>))}
            </div>
          </section>))}
      </div>

      {open && (
        <Modal icon={<Icon name="play" size={16} />} title={open.name} sub={[KIND[open.kind], `${open.seconds}s`, open.handle].join(" · ")} onClose={() => setOpen(null)} width={440}
          footer={<><a className="btn" href={`${open.video}?dl=1`}><Icon name="download" size={13} />Download</a><span className="fill" />
            {open.status === "approved" ? <button type="button" className="btn" disabled={busy} onClick={() => { set(open.id, "review"); setOpen(null); }}>Undo keep</button>
              : <button type="button" className="btn dark" disabled={busy} onClick={() => { set(open.id, "approved"); setOpen(null); }}>Keep</button>}</>}>
          <video src={open.video} controls autoPlay playsInline style={{ width: "100%", maxHeight: "62vh", borderRadius: 10, background: "#111" }} />
          {open.why && <span className="sm i2" style={{ lineHeight: "20px" }}>{open.why}</span>}
        </Modal>)}
    </div>
  );
}
