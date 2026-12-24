"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { Funnel } from "@/lib/creators/status";
import type { Applicant } from "@/lib/creators/kay";
import { assignBriefAction, assignPoolCampaignAction, launchCampaignAction, searchPoolAction } from "../../actions";
import { BriefForm } from "../brief-form";
import { CampaignSetup } from "../setup";
import { CampaignForecastRange } from "../forecast-range";
import { CampaignAgreements } from "../agreements";
import { maskEmail, type AgreementSigner, type CampaignAgreement } from "@/lib/creators/types";
import { CampaignFunnel, type StageKey } from "../funnel";
import { opsQuery } from "../stage";
import { OpsBar } from "../outreach";
import { CampaignPosts, type LivePost } from "./posts";
import { CampaignChat, type Ask } from "./chat";
import { CreatorBriefRead } from "./creator-brief";
import { ReviewModal } from "../outreach";
import type { CampaignBriefView } from "@/lib/creators/kay";
import type { ContentRow } from "@/lib/creators/data";
import { ContentReview } from "../../content/view";

export type CampaignTab = "overview" | "people" | "ops" | "campaign" | "creator" | "content" | "performance";
export type Lane = "outreach" | "contract" | "seed" | "review";
export type PersonCard = {
  id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue"; waiting?: boolean;
  funnel: Funnel; sentence: string; action: string | null; next: string; inbounds: number; address: string | null; queued?: boolean; replyQueued?: boolean; drafted?: boolean;
};
export type DraftCard = { id: string; personId: string; name: string; handle: string; group: string; intent: string; subject: string; preview: string };
export type WaitingReply = { id: string; name: string; handle: string; preview: string };
export type OpenReply = { id: string; name: string; handle: string; subject: string; messages: { id: string; direction: "inbound" | "outbound"; body: string; at: string }[]; draft?: { id: string; subject: string; body: string } | null };

const TABS: [CampaignTab, string][] = [["overview", "Overview"], ["people", "Creators & budget"], ["campaign", "Campaign brief"], ["creator", "Creator brief"]];
const LIVE_TABS: [CampaignTab, string][] = [["ops", "Ops"], ["people", "Creators"], ["campaign", "Campaign brief"], ["creator", "Creator brief"], ["content", "Content"], ["performance", "Performance"]];
const LANES: [Lane, string, string][] = [
  ["outreach", "Outreach", "Asked, not yet agreed"],
  ["contract", "Contract", "Agreed the fee and the usage"],
  ["seed", "Seeding & shipping", "Product is on its way"],
  ["review", "Content review", "A video is in, or approved"],
];

export function CampaignBoard(p: {
  slug: string; id: string; brand: string; campaigns: { id: string; title: string; product: string | null }[]; tab: CampaignTab; title: string; status: string; statusTone: "" | "green" | "amber"; product: string | null; goal: string; angle: string; linked: { id: string; title: string } | null; briefs: { id: string; title: string; product: string | null }[];
  due: string | null; feeLabel: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  brief: CampaignBriefView | null;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; label: string; status: "review" | "changes" | "approved"; mime: string }[];
  videos: ContentRow[];
  video: string | null;
  posts: LivePost[];
  replies: WaitingReply[]; open: OpenReply | null;
  drafts: DraftCard[]; queued: number; replyQueued: number; stage: StageKey; queue: "first" | "reply" | null; roster: PersonCard[]; applicants: Applicant[]; agentOn: boolean;
  form: Omit<Parameters<typeof BriefForm>[0], "slug" | "campaignId" | "catalog" | "brand"> | null;
  products: { name: string; image: string | null }[]; weeks: number; offer: "" | "gifted" | "paid" | "paid_affiliate"; fee: number | null;
  agreements: CampaignAgreement[]; agreed: number; assigned: number; agreedBy: Record<string, boolean>; signers: AgreementSigner[];
  chat: { role: "user" | "assistant"; text: string }[];
  asks: Ask[];
  openReview: boolean;
}) {
  const router = useRouter();
  const [reviewing, setReviewing] = useState(false);
  const [reviewFirst, setReviewFirst] = useState<string | null>(null);
  const go = (tab: CampaignTab) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=${tab}`);
  const people = Object.values(p.lanes).reduce((n, xs) => n + xs.length, 0);
  const base = `/brands/${p.slug}/creators`;
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const assign = (id: string) => start(async () => { setErr(null); const r = await assignBriefAction(p.slug, p.id, id || null); if (r.error) setErr(r.error); else router.refresh(); });
  const join = p.agreements.filter((a) => !a.area);
  const goalLabel = ({ videos: "Videos", views: "Views", gmv: "GMV", profit: "Profit" } as Record<string, string>)[p.goal] ?? p.goal;
  const planDone = Boolean(p.product && p.goal && p.offer && p.weeks > 0 && Number(p.budget.replace(/[^0-9.]/g, "")) > 0);
  const briefDone = Boolean(p.form?.ready);
  const agreementsDone = join.length > 0;
  const creatorBriefDone = Boolean(p.linked);
  const creatorsDone = people > 0;
  const firstEmailDone = p.drafts.length > 0 || p.queued > 0;
  const ready = planDone && briefDone && agreementsDone && creatorBriefDone && creatorsDone && firstEmailDone;
  const launched = p.status === "live" || p.status === "complete";
  const tabs: [CampaignTab, string][] = launched ? LIVE_TABS : TABS;
  // What waits on a person, counted onto the tab where it is done.
  const waits = (tab: CampaignTab) => p.asks.filter((ask) => ask.tab === tab).reduce((n, ask) => n + ask.n, 0);
  const closeReview = () => {
    setReviewing(false);
    // "Review" from Kaya's panel opens this window by address; leaving it takes that out of the address, so it stays closed.
    if (p.openReview) router.replace(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&${p.queue ? `queue=${p.queue}` : `stage=${p.stage}`}`, { scroll: false });
  };
  const budgetN = Number(p.budget.replace(/[^0-9.]/g, "")) || 0;
  const forecastGoal = p.goal === "views" || p.goal === "gmv" || p.goal === "profit" ? p.goal : "videos";
  const budgetBuys = budgetN > 0 ? (
    <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
      <span className="sm w5">What this budget buys</span>
      <CampaignForecastRange slug={p.slug} goal={forecastGoal} budget={budgetN} weeks={p.weeks} offer={p.offer} product={p.product ?? ""} />
    </div>
  ) : null;
  return (
    <div className="row" style={{ flex: 1, minHeight: 0, alignItems: "stretch" }}>
      <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16 fill" style={{ minWidth: 0 }}>
        <div className="row between g12" style={{ alignItems: "center" }}>
          <span className="row g8" style={{ alignItems: "center" }}>
            <Select label="Campaign" variant="chip" size="sm" width={220} value={p.id} items={p.campaigns.map((c) => ({ value: c.id, label: c.title, sub: c.product ?? undefined }))} onChange={(id) => router.push(`/brands/${p.slug}/creators/campaigns/${id}?tab=${p.tab}`)} />
            <span className={`pill ${p.statusTone}`}>{p.status === "live" && <span className="dot green" style={{ width: 6, height: 6 }} />}{p.status.charAt(0).toUpperCase() + p.status.slice(1)}</span>
          </span>
          {launched && <OpsBar slug={p.slug} id={p.id} agentOn={p.agentOn} drafts={p.drafts.length} onReview={() => { setReviewing(true); if (p.tab !== "ops") go("ops"); }} />}
        </div>

        <div className="tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={p.tab === k} onClick={() => go(k)} className={`tab${p.tab === k ? " on" : ""}`}>
              {label}
              {launched && waits(k) > 0 ? <span className="nb" role="img" aria-label={`${waits(k)} waiting on you`}>{waits(k)}</span> : launched && k === "people" && people > 0 ? <span className="n">{people}</span> : null}
            </button>
          ))}
        </div>

        {p.tab === "overview" && (
          <div className="card" style={{ maxWidth: 720, alignItems: "stretch" }}>
            {([
              ["Creators & budget", planDone ? [goalLabel, p.weeks ? `${p.weeks} weeks` : "", p.budget].filter(Boolean).join(" · ") : "Goal, timeline, and budget are not set", "people"],
              ["Campaign brief", [briefDone ? (p.form?.objective || "Confirmed") : "Not confirmed", agreementsDone ? `${p.agreed} of ${p.assigned} agreed to usage rights` : "Usage rights not saved"].join(" · "), "campaign"],
              ["Creator brief", p.linked?.title ?? "Not assigned", "creator"],
              ...(!launched ? [["First email", p.drafts.length ? `${p.drafts.length} ready to read${p.queued ? ` · ${p.queued} approved` : ""}` : p.queued ? `${p.queued} approved` : "The first email is not written yet", "overview"] as [string, string, CampaignTab]] : []),
              ...(launched ? [["Content", `${p.uploads.length} files`, "content"], ["Performance", `${p.approved} approved`, "performance"]] as [string, string, CampaignTab][] : []),
            ] as [string, string, CampaignTab][]).map(([label, detail, tab], i) => (
              <div key={label} className="row between g12" style={{ padding: "12px 14px", borderTop: i ? "1px solid var(--line)" : undefined }}>
                <span className="col g2 fill" style={{ minWidth: 0 }}><span className="sm w5">{label}</span><span className="xs i3 ell">{detail}</span></span>
                {label === "First email"
                  ? <button type="button" className="btn quiet sm" disabled={!p.drafts.length} onClick={() => { setReviewFirst(p.drafts[0]?.id ?? null); setReviewing(true); }}>Approve</button>
                  : <button type="button" className="btn quiet sm" onClick={() => go(tab)}>Open</button>}
              </div>
            ))}
            {!launched && p.drafts.map((draft) => (
              <div key={draft.id} className="row between g12" style={{ padding: "12px 14px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
                <span className="col g2 fill" style={{ minWidth: 0 }}>
                  <span className="xs i3">First email · {draft.name}</span>
                  <span className="sm w5 ell">{draft.subject}</span>
                  <span className="xs i3 ell">{draft.preview}</span>
                </span>
                <button type="button" className="btn sm" onClick={() => { setReviewFirst(draft.id); setReviewing(true); }}>Approve</button>
              </div>
            ))}
            <div className="row between g12" style={{ padding: "12px 14px", borderTop: "1px solid var(--line)" }}>
              <span className="xs i3">{p.status === "live" ? "Live" : ready ? "Ready" : "Not ready"}</span>
              <LaunchBar slug={p.slug} id={p.id} live={p.status === "live"} missing={[planDone ? "" : "plan", briefDone ? "" : "brief", agreementsDone ? "" : "usage rights", creatorBriefDone ? "" : "creator brief", creatorsDone ? "" : "creators", firstEmailDone ? "" : "first email"].filter(Boolean)} />
            </div>
          </div>
        )}

        {p.tab === "overview" && budgetBuys}

        {p.tab === "people" && (
          <div className="col g16">
            {!launched && <CampaignSetup slug={p.slug} id={p.id} chosen={p.form?.products ?? []} name={p.title} goal={p.goal} budget={Number(p.budget.replace(/[^0-9.]/g, "")) || null} weeks={p.weeks} offer={p.offer} fee={p.fee} live={p.status === "live"} />}
            {launched && budgetBuys}
            <div className="col g8" style={{ maxWidth: 720 }}>
              <div className="col g4">
                <span className="sm w5">{launched ? "Creators" : "Creator list"}</span>
                <span className="xs i3">{launched ? "On this campaign." : `Pick creators for ${goalLabel || "this goal"}${p.weeks ? `, ${p.weeks} weeks` : ""}${Number(p.budget.replace(/[^0-9.]/g, "")) > 0 ? `, ${p.budget}` : ""}${(p.form?.products.length ?? 0) > 0 ? `. Promoting ${p.form?.products.join(", ")}.` : ". Choose products on the campaign brief first."}`}</span>
              </div>
              {!launched && <CreatorFind slug={p.slug} campaignId={p.id} />}
              <div className="card col" style={{ overflow: "hidden" }}>
                <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
                  <span className="sm w5">{people} {people === 1 ? "creator" : "creators"}{launched ? "" : ` · ${p.budget} booked`}</span>
                </div>
                {!people && <span className="sm i3" style={{ padding: 16 }}>{launched ? "No creators on this campaign." : "No creators yet. Search above and add them to the list."}</span>}
                {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
                  <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                    <span className="col fill" style={{ minWidth: 0 }}>{c.waiting && launched ? <Link className="sm w5 ell" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&${opsQuery(c, p.ships)}&reply=${c.id}`}>{c.name}</Link> : <span className="sm w5 ell">{c.name}</span>}<span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
                    {join.length > 0 && c.id in p.agreedBy && <span className={`pill ${p.agreedBy[c.id] ? "green" : ""}`}>{p.agreedBy[c.id] ? "Agreed" : "Not agreed"}</span>}
                    <span className={`pill ${c.waiting ? "amber" : c.tone}`}>{c.waiting ? "Needs a reply" : c.status}</span>
                    <span className="sm tnum" style={{ width: 64, textAlign: "right" }}>{c.fee}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {p.tab === "ops" && launched && (
          <CampaignFunnel slug={p.slug} id={p.id} ships={p.ships} stage={p.stage} queue={p.queue} queued={p.queued} replyQueued={p.replyQueued} roster={p.roster} drafts={p.drafts} open={p.open} applicants={p.applicants} openReview={p.openReview || reviewing} onReviewClose={closeReview} />
        )}

        {p.tab === "campaign" && (
          <div className="col g16" style={{ maxWidth: 720 }}>
            {p.form && <BriefForm {...p.form} slug={p.slug} campaignId={p.id} catalog={p.products} brand={p.brand} />}
            <CampaignAgreements slug={p.slug} id={p.id} items={join} agreed={p.agreed} people={p.assigned} brand={p.brand} offer={p.offer} />
          </div>
        )}

        {p.tab === "creator" && (
          <div className="col g16" style={{ maxWidth: 840 }}>
            <div className="row between top g16" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="col g4 fill" style={{ minWidth: 220 }}>
                <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em" }}>{p.brief?.title ?? "No creator brief"}</span>
                {(p.brief?.product || !p.brief) && <span className="sm i3">{p.brief?.product ?? "Assign the brief creators film from."}</span>}
              </div>
              <div className="col g8" style={{ width: 280, maxWidth: "100%" }}>
                {p.briefs.length
                  ? <Select label="Brief" width="100%" disabled={busy} placeholder="Assign a brief" value={p.linked?.id ?? ""} onChange={assign} items={[...(p.linked ? [{ value: "", label: "No brief" }] : []), ...p.briefs.map((b) => ({ value: b.id, label: b.title, sub: b.product ?? undefined }))]} />
                  : <span className="sm i3">No creator briefs yet</span>}
                <span className="row g8">
                  {p.linked && <Link className="btn sm" href={p.briefHref}>Edit brief<Icon name="arrow-r" size={12} /></Link>}
                  <Link className="btn sm" href={base}>Make a brief<Icon name="arrow-r" size={12} /></Link>
                </span>
              </div>
            </div>
            {err && <div className="notice red" role="alert">{err}</div>}
            {p.brief && <CreatorBriefRead brief={p.brief} />}
          </div>
        )}

        {p.tab === "content" && launched && <ContentPile slug={p.slug} uploads={p.uploads} videos={p.videos} video={p.video} href={p.linked ? `${base}/content?brief=${p.linked.id}` : `${base}/content`} />}

        {p.tab === "performance" && launched && <CampaignPosts slug={p.slug} campaignId={p.id} posts={p.posts} liveOnly />}
      </div>
      </div>
      {launched && (
        <div style={{ display: "flex", flexShrink: 0, minHeight: 0 }}>
          <CampaignChat key={p.id} campaignId={p.id} lines={p.chat} asks={p.asks} on={p.agentOn} />
        </div>
      )}
      {!launched && reviewing && <ReviewModal slug={p.slug} items={p.drafts} first={reviewFirst} onClose={() => { setReviewing(false); setReviewFirst(null); }} />}
    </div>
  );
}

const FILE = (id: string) => `/api/creator/file/${id}`;
const PILE = { review: ["To review", "amber"], changes: ["Changes asked", ""], approved: ["Approved", "green"] } as const;

function ContentPile({ slug, uploads, videos, video, href }: { slug: string; uploads: { id: string; creator: string; name: string; label: string; status: "review" | "changes" | "approved"; mime: string }[]; videos: ContentRow[]; video: string | null; href: string }) {
  const [which, setWhich] = useState<"all" | "review" | "changes" | "approved">(uploads.some((u) => u.status === "review") ? "review" : "all");
  // A video the team still has to review opens straight away when Kaya's "Review video" brought you here.
  const [open, setOpen] = useState<ContentRow | null>(videos.find((v) => v.id === video && v.status === "review") ?? null);
  const n = (k: "review" | "changes" | "approved") => uploads.filter((u) => u.status === k).length;
  const shown = uploads.filter((u) => which === "all" || u.status === which);
  return (
    <div className="col g16">
      <div className="card" style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {([["Files", uploads.length, ""], ["To review", n("review"), "var(--amber)"], ["Changes", n("changes"), ""], ["Approved", n("approved"), "var(--green)"]] as [string, number, string][]).map(([label, value, color], i) => (
          <span key={label} className="col g2" style={{ flex: "1 1 120px", padding: "14px 16px", borderLeft: i ? "1px solid var(--line)" : undefined }}>
            <span className="xs i3">{label}</span>
            <span className="tnum" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.03em", color: color || "var(--ink)" }}>{value}</span>
          </span>
        ))}
      </div>
      {uploads.length > 0 && (
        <div className="seg" role="tablist" aria-label="Which videos" style={{ alignSelf: "flex-start" }}>
          {([["all", "All", uploads.length], ["review", "To review", n("review")], ["changes", "Changes asked", n("changes")], ["approved", "Approved", n("approved")]] as const).map(([k, label, count]) => (
            <button key={k} type="button" role="tab" aria-selected={which === k} className={`o${which === k ? " on" : ""}`} onClick={() => setWhich(k)}>{label}<span className="tnum" style={{ color: "var(--ink-3)" }}>{count}</span></button>
          ))}
        </div>
      )}
      {!shown.length ? (
        <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
          <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="video" size={16} color="#8B8883" /></span>
          <span className="sm i2">{uploads.length ? "Nothing in this pile" : "No videos in yet"}</span>
          <span className="xs i3">{uploads.length ? "Try another filter." : "A cut shows up here once a creator sends it."}</span>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 14 }}>
          {shown.map((u) => {
            const [label, tone] = PILE[u.status];
            return (
              <a key={u.id} href={FILE(u.id)} target="_blank" rel="noreferrer" onClick={(e) => { const row = videos.find((v) => v.id === u.id); if (row) { e.preventDefault(); setOpen(row); } }} className="col g8 hv-card" style={{ textDecoration: "none", color: "inherit", padding: 8, borderRadius: 14, border: "1px solid var(--line)", background: "#fff" }}>
                <span style={{ position: "relative", display: "block", aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "#111" }}>
                  {u.mime.startsWith("video/")
                    ? <video src={`${FILE(u.id)}#t=0.5`} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                    : <span className="row center" style={{ height: "100%" }}><Icon name="file" size={22} color="#8B8883" /></span>}
                  <span className={`pill ${tone}`} style={{ position: "absolute", left: 8, top: 8, height: 20, fontSize: 11 }}>{label}</span>
                </span>
                <span className="col g2" style={{ padding: "0 4px 4px", minWidth: 0 }}>
                  <span className="sm w5 ell">{u.creator || u.name}</span>
                  <span className="xs i3 ell">{u.label}</span>
                </span>
              </a>
            );
          })}
        </div>
      )}
      <Link className="btn sm" href={href} style={{ alignSelf: "flex-start" }}>Content Library<Icon name="arrow-r" size={12} /></Link>
      {open && <ContentReview key={open.id} slug={slug} row={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CreatorFind({ slug, campaignId }: { slug: string; campaignId: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<{ id: string; name: string; email: string; handle: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const search = () => start(async () => {
    setErr(null);
    const r = await searchPoolAction(slug, q);
    if ("error" in r) setErr(r.error);
    else setRows(r.rows);
  });
  const assign = (id: string) => start(async () => {
    setErr(null);
    const r = await assignPoolCampaignAction(slug, id, campaignId);
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <div className="card col g10" style={{ padding: 16, maxWidth: 720 }}>
      <form className="row g8" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <label className="input sm fill"><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, handle, email" aria-label="Find a creator" /></label>
        <button type="submit" className="btn sm" disabled={busy}>Search</button>
      </form>
      {err && <div className="notice red" role="alert">{err}</div>}
      {rows.map((c) => (
        <div key={c.id} className="row between g10">
          <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{c.name}</span><span className="xs i3 ell">{c.handle ? `@${c.handle}` : c.email ? maskEmail(c.email) : "No email"}</span></span>
          <button type="button" className="btn sm" disabled={busy} onClick={() => assign(c.id)}>Assign</button>
        </div>
      ))}
    </div>
  );
}

function LaunchBar({ slug, id, live, missing }: { slug: string; id: string; live: boolean; missing: string[] }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const go = () => start(async () => {
    setErr(null);
    const r = await launchCampaignAction(slug, id);
    if (r.error) setErr(r.error);
    else router.push(`/brands/${slug}/creators/campaigns/${id}?tab=ops`);
  });
  return (
    <span className="row g8">
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      {live ? <span className="pill green" style={{ height: 22 }}>Live</span> : <button type="button" className="btn dark sm" disabled={busy || missing.length > 0} onClick={go}>{busy ? "Launching…" : "Launch"}</button>}
    </span>
  );
}
