"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { Funnel } from "@/lib/creators/status";
import { assignBriefAction, assignPoolCampaignAction, deleteCampaignAction, launchCampaignAction, searchPoolAction } from "../../actions";
import { BriefForm } from "../brief-form";
import { CampaignSetup } from "../setup";
import { CampaignAgreements } from "../agreements";
import { maskEmail, type CampaignAgreement } from "@/lib/creators/types";
import { NewCampaignButton } from "../new-button";
import { CampaignFunnel, stageKey, type StageKey } from "../funnel";
import { CampaignPosts, type LivePost } from "./posts";

export type CampaignTab = "brief" | "people" | "ops" | "content" | "performance";
export type Lane = "outreach" | "contract" | "seed" | "review";
export type PersonCard = {
  id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue"; waiting?: boolean;
  funnel: Funnel; sentence: string; action: string | null; next: string; inbounds: number;
};
export type DraftCard = { id: string; personId: string; name: string; handle: string; group: string; subject: string; preview: string };
export type WaitingReply = { id: string; name: string; handle: string; preview: string };
export type OpenReply = { id: string; name: string; handle: string; subject: string; messages: { id: string; direction: "inbound" | "outbound"; body: string; at: string }[] };

const TABS: [CampaignTab, string][] = [["brief", "Brief"], ["people", "Creators & budget"], ["ops", "Ops"], ["content", "Content"], ["performance", "Performance"]];
const LANES: [Lane, string, string][] = [
  ["outreach", "Outreach", "Asked, not yet agreed"],
  ["contract", "Contract", "Agreed the fee and the usage"],
  ["seed", "Seeding & shipping", "Product is on its way"],
  ["review", "Content review", "A video is in, or approved"],
];

export function CampaignBoard(p: {
  slug: string; id: string; campaigns: { id: string; title: string; product: string | null }[]; tab: CampaignTab; title: string; status: string; statusTone: "" | "green" | "amber"; product: string | null; goal: string; angle: string; hooks: string[]; linked: { id: string; title: string } | null; briefs: { id: string; title: string; product: string | null }[];
  due: string | null; feeLabel: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; status: string }[];
  posts: LivePost[];
  replies: WaitingReply[]; open: OpenReply | null;
  drafts: DraftCard[]; stage: StageKey; roster: PersonCard[];
  form: Omit<Parameters<typeof BriefForm>[0], "slug" | "campaignId"> | null;
  products: string[]; weeks: number; offer: "" | "gifted" | "paid" | "paid_affiliate"; fee: number | null;
  agreements: CampaignAgreement[]; agreed: number; assigned: number; agreedBy: Record<string, boolean>;
}) {
  const router = useRouter();
  const go = (tab: CampaignTab) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=${tab}`);
  const people = Object.values(p.lanes).reduce((n, xs) => n + xs.length, 0);
  const base = `/brands/${p.slug}/creators`;
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const assign = (id: string) => start(async () => { setErr(null); const r = await assignBriefAction(p.slug, p.id, id || null); if (r.error) setErr(r.error); else router.refresh(); });
  const addHref = p.linked ? `${base}/briefs/${p.linked.id}?tab=creators` : `${base}/campaigns/${p.id}?tab=brief`;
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
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={p.tab === k} onClick={() => go(k)} className={`tab${p.tab === k ? " on" : ""}`}>{label}</button>
          ))}
        </div>

        {p.tab === "brief" && (
          <div className="col g16">
            <CampaignSetup slug={p.slug} id={p.id} products={p.products} name={p.title} product={p.product ?? ""} goal={p.goal} budget={Number(p.budget.replace(/[^0-9.]/g, "")) || null} weeks={p.weeks} offer={p.offer} fee={p.fee} live={p.status === "live"} />
            <Step n={1} title="Campaign brief and form" done={Boolean(p.form?.ready)}>
              <span className="xs i3">Save the brief, then confirm it. Confirming opens the signup form.</span>
              {p.form && <BriefForm slug={p.slug} campaignId={p.id} {...p.form} />}
            </Step>
            <Step n={2} title="Agreements" done={p.agreements.length > 0}>
              <CampaignAgreements slug={p.slug} id={p.id} items={p.agreements} agreed={p.agreed} people={p.assigned} />
            </Step>
            <Step n={3} title="Creator brief" done={Boolean(p.linked)}>
              <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
                <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div className="col g6 fill" style={{ minWidth: 240 }}>
                    <span className="label">Assign one you already have</span>
                    {p.briefs.length
                      ? <Select label="Brief" width="100%" disabled={busy} placeholder="Assign a brief" value={p.linked?.id ?? ""} onChange={assign} items={[...(p.linked ? [{ value: "", label: "No brief" }] : []), ...p.briefs.map((b) => ({ value: b.id, label: b.title, sub: b.product ?? undefined }))]} />
                      : <span className="sm i3">No creator briefs yet</span>}
                  </div>
                  {p.linked ? <Link className="btn" href={p.briefHref}>Open brief<Icon name="arrow-r" size={12} /></Link> : <Link className="btn" href={base}>Make a brief<Icon name="arrow-r" size={12} /></Link>}
                </div>
                {err && <div className="notice red" role="alert">{err}</div>}
                {!!p.hooks.length && <div className="col g4"><span className="xs i3">Opening lines</span>{p.hooks.map((h) => <span key={h} className="sm">{h}</span>)}</div>}
              </div>
            </Step>
            <Step n={4} title="Creators" done={people > 0}>
              <CreatorFind slug={p.slug} campaignId={p.id} />
              <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
                <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
                  <span className="sm w5">{people} assigned</span>
                  {p.linked && <Link className="btn sm" href={addHref}>Open the brief</Link>}
                </div>
                {!people && <span className="sm i3" style={{ padding: 16 }}>No creators yet. Search above and assign them.</span>}
                {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
                  <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                    <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{c.name}</span><span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
                    <span className={`pill ${c.tone}`}>{c.status}</span>
                  </div>
                ))}
              </div>
            </Step>
            <LaunchBar slug={p.slug} id={p.id} live={p.status === "live"} ready={Boolean(p.form?.ready)} brief={Boolean(p.linked)} creators={people > 0} />
          </div>
        )}

        {p.tab === "people" && (
          <div className="col g12">
            <CampaignAgreements slug={p.slug} id={p.id} items={p.agreements} agreed={p.agreed} people={p.assigned} />
            <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
              <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
                <span className="sm w5">{people} creators · {p.budget} booked</span>
                <Link className="btn sm" href={addHref}>{p.linked ? "Add creators" : "Assign a brief"}</Link>
              </div>
              {!people && <span className="sm i3" style={{ padding: 16 }}>No creators yet</span>}
              {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
                <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                  <span className="col fill" style={{ minWidth: 0 }}>{c.waiting ? <Link className="sm w5 ell" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&stage=${stageKey(c, p.ships)}&reply=${c.id}`}>{c.name}</Link> : <span className="sm w5 ell">{c.name}</span>}<span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
                  {p.agreements.length > 0 && c.id in p.agreedBy && <span className={`pill ${p.agreedBy[c.id] ? "green" : ""}`}>{p.agreedBy[c.id] ? "Agreed" : "Not agreed"}</span>}
                  <span className={`pill ${c.waiting ? "amber" : c.tone}`}>{c.waiting ? "Needs a reply" : c.status}</span>
                  <span className="sm tnum" style={{ width: 64, textAlign: "right" }}>{c.fee}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {p.tab === "ops" && (
          <CampaignFunnel slug={p.slug} id={p.id} ships={p.ships} stage={p.stage} roster={p.roster} drafts={p.drafts} open={p.open} />
        )}

        {p.tab === "content" && (
          <div className="col g12">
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

        {p.tab === "performance" && (
          <div className="col g12">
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
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const remove = () => start(async () => {
    setErr(null);
    const r = await deleteCampaignAction(slug, id);
    if (r.error) { setErr(r.error); return; }
    router.push(`/brands/${slug}/creators/campaigns`);
  });
  if (!ask) return <button type="button" className="btn sm" onClick={() => setAsk(true)}>Delete</button>;
  return (
    <span className="row g6">
      <span className="xs i3">Delete {name}?</span>
      <button type="button" className="btn sm" disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Delete"}</button>
      <button type="button" className="btn quiet sm" onClick={() => setAsk(false)}>Cancel</button>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </span>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <div className="col g8">
      <span className="row g8"><span className="sm w5">{n}. {title}</span>{done && <span className="pill green" style={{ height: 20 }}>Done</span>}</span>
      {children}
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

function LaunchBar({ slug, id, live, ready, brief, creators }: { slug: string; id: string; live: boolean; ready: boolean; brief: boolean; creators: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const go = () => start(async () => {
    setErr(null);
    const r = await launchCampaignAction(slug, id);
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  const missing = [ready ? "" : "Confirm the form", brief ? "" : "Assign a creator brief", creators ? "" : "Assign a creator"].filter(Boolean);
  return (
    <div className="card col g10" style={{ padding: 16, maxWidth: 720 }}>
      <span className="sm w5">5. Launch</span>
      {live ? <span className="pill green" style={{ height: 22, alignSelf: "flex-start" }}>Live</span> : <span className="xs i3">{missing.length ? missing.join(" · ") : "Ready to launch."}</span>}
      {err && <div className="notice red" role="alert">{err}</div>}
      {!live && <button type="button" className="btn dark" style={{ alignSelf: "flex-start" }} disabled={busy || missing.length > 0} onClick={go}>{busy ? "Launching…" : "Launch"}<Icon name="arrow-r" size={12} color="#fff" /></button>}
    </div>
  );
}
