"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { Funnel } from "@/lib/creators/status";
import type { Applicant } from "@/lib/creators/kay";
import { assignBriefAction, assignPoolCampaignAction, deleteCampaignAction, launchCampaignAction, searchPoolAction } from "../../actions";
import { BriefForm } from "../brief-form";
import { CampaignSetup } from "../setup";
import { CampaignAgreements } from "../agreements";
import { maskEmail, type AgreementSigner, type CampaignAgreement } from "@/lib/creators/types";
import { NewCampaignButton } from "../new-button";
import { CampaignFunnel, stageKey, type StageKey } from "../funnel";
import { CampaignPosts, type LivePost } from "./posts";

export type CampaignTab = "overview" | "people" | "ops" | "campaign" | "creator" | "content" | "performance";
export type Lane = "outreach" | "contract" | "seed" | "review";
export type PersonCard = {
  id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue"; waiting?: boolean;
  funnel: Funnel; sentence: string; action: string | null; next: string; inbounds: number; address: string | null;
};
export type DraftCard = { id: string; personId: string; name: string; handle: string; group: string; subject: string; preview: string };
export type WaitingReply = { id: string; name: string; handle: string; preview: string };
export type OpenReply = { id: string; name: string; handle: string; subject: string; messages: { id: string; direction: "inbound" | "outbound"; body: string; at: string }[] };

const TABS: [CampaignTab, string][] = [["overview", "Overview"], ["people", "Creators & budget"], ["campaign", "Campaign brief"], ["creator", "Creator brief"]];
const AFTER_LAUNCH: [CampaignTab, string][] = [["ops", "Ops"], ["content", "Content"], ["performance", "Performance"]];
const LANES: [Lane, string, string][] = [
  ["outreach", "Outreach", "Asked, not yet agreed"],
  ["contract", "Contract", "Agreed the fee and the usage"],
  ["seed", "Seeding & shipping", "Product is on its way"],
  ["review", "Content review", "A video is in, or approved"],
];

export function CampaignBoard(p: {
  slug: string; id: string; brand: string; campaigns: { id: string; title: string; product: string | null }[]; tab: CampaignTab; title: string; status: string; statusTone: "" | "green" | "amber"; product: string | null; goal: string; angle: string; hooks: string[]; linked: { id: string; title: string } | null; briefs: { id: string; title: string; product: string | null }[];
  due: string | null; feeLabel: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; status: string }[];
  posts: LivePost[];
  replies: WaitingReply[]; open: OpenReply | null;
  drafts: DraftCard[]; stage: StageKey; roster: PersonCard[]; applicants: Applicant[]; agentOn: boolean;
  form: Omit<Parameters<typeof BriefForm>[0], "slug" | "campaignId" | "catalog" | "brand"> | null;
  products: { name: string; image: string | null }[]; weeks: number; offer: "" | "gifted" | "paid" | "paid_affiliate"; fee: number | null;
  agreements: CampaignAgreement[]; agreed: number; assigned: number; agreedBy: Record<string, boolean>; signers: AgreementSigner[];
}) {
  const router = useRouter();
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
  const ready = planDone && briefDone && agreementsDone && creatorBriefDone && creatorsDone;
  const launched = p.status === "live" || p.status === "complete";
  const tabs: [CampaignTab, string][] = launched ? [...TABS.slice(0, 2), ...AFTER_LAUNCH.slice(0, 1), ...TABS.slice(2), ...AFTER_LAUNCH.slice(1)] : TABS;
  const creatorBrief = (
    <div className="card col g12" style={{ padding: 16, maxWidth: 720, alignItems: "stretch" }}>
      {p.briefs.length
        ? <Select label="Brief" width="100%" disabled={busy} placeholder="Assign a brief" value={p.linked?.id ?? ""} onChange={assign} items={[...(p.linked ? [{ value: "", label: "No brief" }] : []), ...p.briefs.map((b) => ({ value: b.id, label: b.title, sub: b.product ?? undefined }))]} />
        : <span className="sm i3">No creator briefs yet</span>}
      <span className="row g8">
        {p.linked && <Link className="btn sm" href={p.briefHref}>Open brief<Icon name="arrow-r" size={12} /></Link>}
        <Link className="btn sm" href={base}>Make a brief<Icon name="arrow-r" size={12} /></Link>
      </span>
      {err && <div className="notice red" role="alert">{err}</div>}
      {!!p.hooks.length && <div className="col g4">{p.hooks.map((h) => <span key={h} className="sm i2">{h}</span>)}</div>}
    </div>
  );
  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g16" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <span className="row g8" style={{ flexWrap: "wrap" }}>
              <Select label="Campaign" variant="chip" size="sm" width={220} value={p.id} items={p.campaigns.map((c) => ({ value: c.id, label: c.title, sub: c.product ?? undefined }))} onChange={(id) => router.push(`/brands/${p.slug}/creators/campaigns/${id}?tab=${p.tab}`)} />
              <span className={`pill ${p.statusTone}`}>{p.status}</span>
            </span>
          </div>
          <div className="row g16" style={{ alignItems: "flex-end" }}>
            {[["Budget", p.budget], ["Fee", p.feeLabel], ["Due", p.due ?? "—"], ["Product", p.product || "—"]].map(([k, v]) => (
              <span key={k} className="col g2" style={{ minWidth: 72 }}><span className="xs i3">{k}</span><span className="sm w5 tnum">{v}</span></span>
            ))}
            <DeleteCampaign slug={p.slug} id={p.id} name={p.title} />
            <NewCampaignButton slug={p.slug} label="New" small />
          </div>
        </div>

        <div className="tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={p.tab === k} onClick={() => go(k)} className={`tab${p.tab === k ? " on" : ""}`}>{label}</button>
          ))}
        </div>

        {p.tab === "overview" && (
          <div className="card" style={{ maxWidth: 720, alignItems: "stretch" }}>
            {([
              ["Creators & budget", planDone ? [goalLabel, p.weeks ? `${p.weeks} weeks` : "", p.budget].filter(Boolean).join(" · ") : "Goal, timeline, and budget are not set", "people"],
              ["Campaign brief", [briefDone ? (p.form?.objective || "Confirmed") : "Not confirmed", agreementsDone ? `${p.agreed} of ${p.assigned} agreed to usage rights` : "Usage rights not saved"].join(" · "), "campaign"],
              ["Creator brief", p.linked?.title ?? "Not assigned", "creator"],
              ...(launched ? [["Content", `${p.uploads.length} files`, "content"], ["Performance", `${p.approved} approved`, "performance"]] as [string, string, CampaignTab][] : []),
            ] as [string, string, CampaignTab][]).map(([label, detail, tab], i) => (
              <div key={label} className="row between g12" style={{ padding: "12px 14px", borderTop: i ? "1px solid var(--line)" : undefined }}>
                <span className="col g2 fill" style={{ minWidth: 0 }}><span className="sm w5">{label}</span><span className="xs i3 ell">{detail}</span></span>
                <button type="button" className="btn quiet sm" onClick={() => go(tab)}>Open</button>
              </div>
            ))}
            <div className="row between g12" style={{ padding: "12px 14px", borderTop: "1px solid var(--line)" }}>
              <span className="xs i3">{p.status === "live" ? "Live" : ready ? "Ready" : "Not ready"}</span>
              <LaunchBar slug={p.slug} id={p.id} live={p.status === "live"} missing={[planDone ? "" : "plan", briefDone ? "" : "brief", agreementsDone ? "" : "usage rights", creatorBriefDone ? "" : "creator brief", creatorsDone ? "" : "creators"].filter(Boolean)} />
            </div>
          </div>
        )}

        {p.tab === "people" && (
          <div className="col g16">
            <CampaignSetup slug={p.slug} id={p.id} chosen={p.form?.products ?? []} name={p.title} goal={p.goal} budget={Number(p.budget.replace(/[^0-9.]/g, "")) || null} weeks={p.weeks} offer={p.offer} fee={p.fee} live={p.status === "live"} />
            <div className="col g8" style={{ maxWidth: 720 }}>
              <div className="col g4">
                <span className="sm w5">Creator list</span>
                <span className="xs i3">{launched ? "On this campaign." : `Pick creators for ${goalLabel || "this goal"}${p.weeks ? `, ${p.weeks} weeks` : ""}${Number(p.budget.replace(/[^0-9.]/g, "")) > 0 ? `, ${p.budget}` : ""}${(p.form?.products.length ?? 0) > 0 ? `. Promoting ${p.form?.products.join(", ")}.` : ". Choose products on the campaign brief first."}`}</span>
              </div>
              {!launched && <CreatorFind slug={p.slug} campaignId={p.id} />}
              <div className="card col" style={{ overflow: "hidden" }}>
                <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
                  <span className="sm w5">{people} {people === 1 ? "creator" : "creators"} · {p.budget} booked</span>
                </div>
                {!people && <span className="sm i3" style={{ padding: 16 }}>{launched ? "No creators on this campaign." : "No creators yet. Search above and add them to the list."}</span>}
                {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
                  <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                    <span className="col fill" style={{ minWidth: 0 }}>{c.waiting && launched ? <Link className="sm w5 ell" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&stage=${stageKey(c, p.ships)}&reply=${c.id}`}>{c.name}</Link> : <span className="sm w5 ell">{c.name}</span>}<span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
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
          <CampaignFunnel slug={p.slug} id={p.id} ships={p.ships} stage={p.stage} roster={p.roster} drafts={p.drafts} open={p.open} applicants={p.applicants} agentOn={p.agentOn} />
        )}

        {p.tab === "campaign" && (
          <div className="col g16" style={{ maxWidth: 720 }}>
            {p.form && <BriefForm {...p.form} slug={p.slug} campaignId={p.id} catalog={p.products} brand={p.brand} />}
            <CampaignAgreements slug={p.slug} id={p.id} items={join} agreed={p.agreed} people={p.assigned} brand={p.brand} offer={p.offer} />
          </div>
        )}

        {p.tab === "creator" && creatorBrief}

        {p.tab === "content" && launched && (
          <div className="col g16">
            <CampaignPosts slug={p.slug} campaignId={p.id} posts={p.posts} />
            {p.uploads.length > 0 && (
              <div className="card col" style={{ overflow: "hidden" }}>
                {p.uploads.map((u) => (
                  <div key={u.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                    <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{u.name}</span><span className="xs i3">{u.creator}</span></span>
                    <span className="pill">{u.status}</span>
                  </div>
                ))}
                <Link className="btn sm" href={p.linked ? `${base}/content?brief=${p.linked.id}` : `${base}/content`} style={{ margin: 12, alignSelf: "flex-start" }}>Content Library<Icon name="arrow-r" size={12} /></Link>
              </div>
            )}
          </div>
        )}

        {p.tab === "performance" && launched && (
          <div className="col g16">
            <div className="row g16" style={{ flexWrap: "wrap" }}>
              {[["Creators", String(people)], ["Approved", String(p.approved)], ["In review", String(p.review)], ["Usage", `${p.usage === "ads" ? "Ads" : "Organic"}${p.usageDays ? ` · ${p.usageDays} days` : ""}`]].map(([k, v]) => (
                <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="tnum" style={{ fontSize: 18, fontWeight: 600 }}>{v}</span></span>))}
            </div>
            <CampaignPosts slug={p.slug} campaignId={p.id} posts={p.posts} />
          </div>
        )}
      </div>
    </div>
  );
}

function DeleteCampaign({ slug, id, name }: { slug: string; id: string; name: string }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ready = typed.trim() === name.trim();
  const close = () => { setAsk(false); setTyped(""); setErr(null); };
  const remove = () => {
    if (!ready) return;
    start(async () => {
      setErr(null);
      const r = await deleteCampaignAction(slug, id, typed.trim());
      if (r.error) { setErr(r.error); return; }
      router.push(`/brands/${slug}/creators/campaigns`);
    });
  };
  if (!ask) return <button type="button" className="btn sm" onClick={() => setAsk(true)}>Delete</button>;
  return (
    <span className="col g6" style={{ width: 220 }}>
      <span className="xs i3">Type “{name}” to delete it.</span>
      <input value={typed} autoFocus maxLength={80} placeholder="Campaign name" aria-label={`Type ${name} to delete`}
        onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") remove(); }}
        style={{ width: "100%", height: 28, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "transparent", font: "inherit", fontSize: 12, color: "inherit" }} />
      <span className="row g6">
        <button type="button" className="btn sm" disabled={!ready || busy} onClick={remove}>{busy ? "Deleting…" : "Delete"}</button>
        <button type="button" className="btn quiet sm" disabled={busy} onClick={close}>Keep</button>
      </span>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </span>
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
    else router.refresh();
  });
  return (
    <span className="row g8">
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      {live ? <span className="pill green" style={{ height: 22 }}>Live</span> : <button type="button" className="btn dark sm" disabled={busy || missing.length > 0} onClick={go}>{busy ? "Launching…" : "Launch"}</button>}
    </span>
  );
}
