"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { Funnel } from "@/lib/creators/status";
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
  slug: string; id: string; campaigns: { id: string; title: string; product: string | null }[]; tab: CampaignTab; title: string; status: string; statusTone: "" | "green" | "amber"; product: string | null; goal: string; angle: string; hooks: string[];
  due: string | null; fee: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; status: string }[];
  replies: WaitingReply[]; open: OpenReply | null;
  drafts: DraftCard[]; stage: StageKey; roster: PersonCard[];
  brief: Omit<Parameters<typeof BriefForm>[0], "slug" | "campaignId"> | null;
}) {
  const router = useRouter();
  const go = (tab: CampaignTab) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=${tab}`);
  const people = Object.values(p.lanes).reduce((n, xs) => n + xs.length, 0);
  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g16" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <span className="row g8" style={{ flexWrap: "wrap" }}>
              <Select label="Campaign" variant="chip" size="sm" width={220} value={p.id} items={p.campaigns.map((c) => ({ value: c.id, label: c.title, sub: c.product ?? undefined }))} onChange={(id) => router.push(`/brands/${p.slug}/creators/campaigns/${id}?tab=${p.tab}`)} />
              <span className={`pill ${p.statusTone}`}>{p.status}</span>
            </span>
            <span className="sm i3">Assign one or more briefs from Creative Studio. Creators are matched and the budget is spent only after you send the brief.</span>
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

        {p.tab === "brief" && p.brief && <BriefForm slug={p.slug} campaignId={p.id} {...p.brief} />}

        {p.tab === "people" && (
          <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
            <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">{people} creators · {p.budget} booked</span>
              <Link className="btn sm" href={p.briefHref}>Add creators</Link>
            </div>
            {!people && <span className="sm i3" style={{ padding: 16 }}>No one has been asked yet. Add creators from the brief.</span>}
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
            {!p.uploads.length && <span className="sm i3" style={{ padding: 16 }}>No videos yet. They land here when a creator submits, and in the Content Library for the whole brand.</span>}
            {p.uploads.map((u) => (
              <div key={u.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{u.name}</span><span className="xs i3">{u.creator}</span></span>
                <span className="pill">{u.status}</span>
              </div>
            ))}
            <Link className="btn sm" href={`/brands/${p.slug}/creators/content?brief=${p.id}`} style={{ margin: 12, alignSelf: "flex-start" }}>Open in Content Library</Link>
          </div>
        )}

        {p.tab === "performance" && (
          <div className="card col g10" style={{ padding: 16, maxWidth: 720 }}>
            <span className="sm">{p.approved} approved · {p.review} still in review · {people} creators on the brief</span>
            <span className="sm i3">Usage is {p.usage}{p.usageDays ? ` for ${p.usageDays} days` : ""}. Ad results and the published post show here once this video is used in a Meta campaign. That result feeds the next match of creator, brief, and budget.</span>
          </div>
        )}
      </div>
    </div>
  );
}
