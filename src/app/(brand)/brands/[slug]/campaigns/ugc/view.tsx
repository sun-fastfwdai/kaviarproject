"use client";
/* eslint-disable @next/next/no-img-element -- creators' covers, shown from where they live */
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { LivePic, freshPost } from "@/components/live-media";
import { Modal } from "@/components/modal";
import { KIND } from "@/lib/creators/variants-rules";
import type { JobRow, PlanShown, UgcAdRow } from "@/lib/creators/variants";
import { ugcStatusAction } from "./actions";
import { PlanWindow } from "./plan";

type Video = { id: string; creator: string; handle: string; url: string; campaign: string; cover: string | null; views: number | null };
const n = (v: number) => v.toLocaleString("en-US");
const short = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K` : String(v));

async function send(body: Record<string, unknown>): Promise<PlanShown | null> {
  const r = await fetch("/api/ugc-ads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { plan?: PlanShown | null; error?: string };
  if (!r.ok || j.error) throw new Error(j.error ?? "Something went wrong. Try again.");
  return j.plan ?? null;
}
/** Where a video is, in a few words, for its card. */
const STEP: Record<string, string> = { read: "Reading the video", data: "Checking what works", plan: "Planning 10 ads" };
const rowOf = (p: PlanShown): JobRow => {
  const made = p.items.filter((i) => i.state === "made").length, left = p.items.filter((i) => i.state === "waiting" || i.state === "cutting").length;
  return { post: p.post, step: p.step, working: p.working, total: p.items.length, made, picked: made + left, pickedMade: made };
};

/** Ad Campaigns › UGC ads: pick a creator video, see the ads Kaviar plans from it and why, choose which to cut, keep the good ones. */
export function UgcView({ slug, videos, ads, jobs }: { slug: string; videos: Video[]; ads: UgcAdRow[]; jobs: JobRow[] }) {
  const router = useRouter();
  const [plans, setPlans] = useState<Record<string, PlanShown>>({}); // what the server last said about each video looked at here
  const [at, setAt] = useState<string | null>(null); // the video whose plan is open
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<UgcAdRow | null>(null);
  const [busy, start] = useTransition();
  const made = (post: string) => ads.filter((a) => a.post === post).length;
  const kept = ads.filter((a) => a.status === "approved").length;
  const jobOf = (post: string): JobRow | null => (plans[post] ? rowOf(plans[post]) : jobs.find((j) => j.post === post) ?? null);
  const take = (p: PlanShown | null) => { if (p) setPlans((all) => ({ ...all, [p.post]: p })); return p; };

  // Videos being worked on are asked about every few seconds, with the window open or not, so a refresh picks up where it was.
  const live = videos.filter((v) => jobOf(v.id)?.working).map((v) => v.id).join(",");
  useEffect(() => {
    if (!live) return;
    let stop = false;
    const ready = new Map<string, number>();
    const look = async () => {
      for (const post of live.split(",")) {
        const p = await send({ slug, step: "status", post }).catch(() => null);
        if (stop) return;
        if (!p) continue;
        const now = p.items.filter((i) => i.state === "made").length;
        if (!p.working || (ready.has(post) && ready.get(post) !== now)) router.refresh(); // new ads to show below
        ready.set(post, now);
        setPlans((all) => ({ ...all, [post]: p }));
      }
    };
    const t = setInterval(() => void look(), 3000);
    void look();
    return () => { stop = true; clearInterval(t); };
  }, [live, slug, router]);

  const ask = async (body: Record<string, unknown>) => {
    setAsking(true); setErr(null);
    try { take(await send({ slug, ...body })); } catch (e) { setErr((e as Error).message); }
    setAsking(false);
  };
  const look = (v: Video) => { setAt(v.id); void ask({ step: jobOf(v.id) ? "status" : "plan", post: v.id }); };
  const now = at ? videos.find((v) => v.id === at) ?? null : null;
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

        <section className="col g10">
          <span className="sm w5 i1">Creator videos</span>
          {!videos.length ? <div className="card col g6" style={{ padding: "40px 16px", alignItems: "center" }}><span className="sm i2">No live creator videos yet</span><Link className="btn sm" href={`/brands/${slug}/creators/campaigns`}>Creator campaigns</Link></div> : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))", gap: 12 }}>
              {videos.map((v) => {
                const job = jobOf(v.id), count = made(v.id);
                return (
                  <div key={v.id} className="col g8">
                    <a className="as-card" href={v.url} target="_blank" rel="noreferrer" aria-label={`Open ${v.handle} on TikTok`} style={{ aspectRatio: "9 / 14" }}>
                      <LivePic src={v.cover} fresh={freshPost(v.id, "cover")} />
                      {v.views != null && <span className="as-seen"><span><Icon name="play" size={12} color="#fff" weight="fill" />{short(v.views)}</span></span>}
                      {count > 0 && <span className="pill green" style={{ position: "absolute", left: 8, top: 8, height: 20, fontSize: 11 }}>{count} ads</span>}
                    </a>
                    <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{v.creator}</span><span className="xs i3 ell">{v.handle}</span></span>
                    {job?.working ? (
                      <button type="button" className="col g6" onClick={() => look(v)} style={{ textAlign: "left", padding: 0, background: "none", border: 0, cursor: "pointer" }}>
                        <span style={{ width: "100%", height: 4, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${job.step === "cut" ? 50 + (50 * job.pickedMade) / Math.max(1, job.picked) : job.step === "plan" ? 35 : job.step === "data" ? 20 : 8}%`, background: "var(--ink)", transition: "width .4s" }} /></span>
                        <span className="xs i2" style={{ lineHeight: "16px" }}>{job.step === "cut" ? `${job.pickedMade} of ${job.picked} ads ready` : STEP[job.step]}</span>
                      </button>
                    ) : <button type="button" className={`btn sm ${job ? "" : "dark"}`} onClick={() => look(v)} style={{ justifyContent: "center" }}>{!job ? "Make ads" : job.total > job.made ? `See plan, ${job.made} of ${job.total} made` : "See plan"}</button>}
                  </div>);
              })}
            </div>)}
        </section>

        {groups.map((g) => (
          <section key={g.post} id={`ads-${g.post}`} className="col g10">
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

      {now && !open && (
        <PlanWindow key={`${now.id} ${plans[now.id]?.batch ?? ""}`} title={`Ads from ${now.creator}’s video`} sub={[now.handle, now.views != null ? `${n(now.views)} views` : null].filter(Boolean).join(" · ")} plan={plans[now.id] ?? null} busy={asking} err={err}
          onMake={(picks) => void ask({ step: "make", post: now.id, picks })} onAgain={() => void ask({ step: "plan", post: now.id })} onClose={() => { setAt(null); setErr(null); }}
          onSee={() => { setAt(null); requestAnimationFrame(() => document.getElementById(`ads-${now.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })); }}
          onPlay={(v) => v.ad && setOpen(ads.find((a) => a.id === v.ad!.id) ?? { id: v.ad.id, batch: "", post: now.id, handle: now.handle, creator: now.creator, kind: v.kind, name: v.name, seconds: v.seconds, hook: v.hook, why: v.why, video: v.ad.video, cover: v.ad.cover, status: v.ad.status })} />)}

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
