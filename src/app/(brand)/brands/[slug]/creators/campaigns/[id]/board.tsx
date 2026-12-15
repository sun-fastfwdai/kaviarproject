"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { Funnel } from "@/lib/creators/status";
import { assignBriefAction } from "../../actions";
import { BriefForm } from "../brief-form";
import { CampaignFunnel, stageKey, type StageKey } from "../funnel";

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
  due: string | null; fee: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; status: string }[];
  replies: WaitingReply[]; open: OpenReply | null;
  drafts: DraftCard[]; stage: StageKey; roster: PersonCard[];
  form: Omit<Parameters<typeof BriefForm>[0], "slug" | "campaignId"> | null;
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
            {[["Budget", p.budget], ["Fee", `${p.fee} / video`], ["Due", p.due ?? "—"], ["Product", p.product ?? "—"]].map(([k, v]) => (
              <span key={k} className="col g2" style={{ minWidth: 72 }}><span className="xs i3">{k}</span><span className="sm w5 tnum">{v}</span></span>
            ))}
            <Link className="btn sm" href={`/brands/${p.slug}/creators/campaigns/new`}>New</Link>
          </div>
        </div>

        <div className="tabs" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={p.tab === k} onClick={() => go(k)} className={`tab${p.tab === k ? " on" : ""}`}>{label}</button>
          ))}
        </div>

        {p.tab === "brief" && (
          <div className="col g12">
            <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
              <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="col g6 fill" style={{ minWidth: 240 }}>
                  <span className="label">Brief</span>
                  {p.briefs.length
                    ? <Select label="Brief" width="100%" disabled={busy} placeholder="Assign a brief" value={p.linked?.id ?? ""} onChange={assign} items={[...(p.linked ? [{ value: "", label: "No brief" }] : []), ...p.briefs.map((b) => ({ value: b.id, label: b.title, sub: b.product ?? undefined }))]} />
                    : <span className="sm i3">No briefs yet</span>}
                </div>
                {p.linked ? <Link className="btn" href={p.briefHref}>Open brief<Icon name="arrow-r" size={12} /></Link> : <Link className="btn" href={base}>Make a brief<Icon name="arrow-r" size={12} /></Link>}
              </div>
              {err && <div className="notice red" role="alert">{err}</div>}
              <div className="row g16" style={{ flexWrap: "wrap" }}>
                {[["Offer", p.angle.replaceAll("_", " ")], ["Goal", p.goal || "—"], ["Ships a product", p.ships ? "Yes" : "No"]].map(([k, v]) => (
                  <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="sm w5">{v}</span></span>))}
              </div>
              {!!p.hooks.length && <div className="col g4"><span className="xs i3">Opening lines</span>{p.hooks.map((h) => <span key={h} className="sm">{h}</span>)}</div>}
            </div>
            {p.form && <BriefForm slug={p.slug} campaignId={p.id} {...p.form} />}
          </div>
        )}

        {p.tab === "people" && (
          <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
            <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">{people} creators · {p.budget} booked</span>
              <Link className="btn sm" href={addHref}>{p.linked ? "Add creators" : "Assign a brief"}</Link>
            </div>
            {!people && <span className="sm i3" style={{ padding: 16 }}>No creators yet</span>}
            {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
              <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                <span className="col fill" style={{ minWidth: 0 }}>{c.waiting ? <Link className="sm w5 ell" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&stage=${stageKey(c, p.ships)}&reply=${c.id}`}>{c.name}</Link> : <span className="sm w5 ell">{c.name}</span>}<span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
                <span className={`pill ${c.waiting ? "amber" : c.tone}`}>{c.waiting ? "Needs a reply" : c.status}</span>
                <span className="sm tnum" style={{ width: 64, textAlign: "right" }}>{c.fee}</span>
              </div>
            ))}
          </div>
        )}

        {p.tab === "ops" && (
          <CampaignFunnel slug={p.slug} id={p.id} ships={p.ships} stage={p.stage} roster={p.roster} drafts={p.drafts} open={p.open} />
        )}

        {p.tab === "content" && (
          <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
            {!p.uploads.length && <span className="sm i3" style={{ padding: 16 }}>No videos yet</span>}
            {p.uploads.map((u) => (
              <div key={u.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{u.name}</span><span className="xs i3">{u.creator}</span></span>
                <span className="pill">{u.status}</span>
              </div>
            ))}
            <Link className="btn sm" href={p.linked ? `${base}/content?brief=${p.linked.id}` : `${base}/content`} style={{ margin: 12, alignSelf: "flex-start" }}>Content Library<Icon name="arrow-r" size={12} /></Link>
          </div>
        )}

        {p.tab === "performance" && (
          <div className="card col g10" style={{ padding: 16, maxWidth: 720 }}>
            <div className="row g16" style={{ flexWrap: "wrap" }}>
              {[["Creators", String(people)], ["Approved", String(p.approved)], ["In review", String(p.review)], ["Usage", `${p.usage === "ads" ? "Ads" : "Organic"}${p.usageDays ? ` · ${p.usageDays} days` : ""}`]].map(([k, v]) => (
                <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="tnum" style={{ fontSize: 18, fontWeight: 600 }}>{v}</span></span>))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
