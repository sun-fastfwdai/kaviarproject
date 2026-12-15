"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import { assignBriefAction } from "../../actions";

export type CampaignTab = "brief" | "people" | "ops" | "content" | "performance";
export type Lane = "outreach" | "contract" | "seed" | "review";
export type PersonCard = { id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue" };

const TABS: [CampaignTab, string][] = [["brief", "Brief"], ["people", "Creators & budget"], ["ops", "Ops"], ["content", "Content"], ["performance", "Performance"]];
const LANES: [Lane, string, string][] = [
  ["outreach", "Outreach", "Asked, not yet agreed"],
  ["contract", "Contract", "Agreed the fee and the usage"],
  ["seed", "Seeding & shipping", "Product is on its way"],
  ["review", "Content review", "A video is in, or approved"],
];

export function CampaignBoard(p: {
  slug: string; id: string; campaigns: { id: string; title: string; product: string | null }[]; tab: CampaignTab; title: string; status: string; statusTone: "" | "green" | "amber"; product: string | null; goal: string; angle: string; hooks: string[]; brief: { id: string; title: string } | null; briefs: { id: string; title: string; product: string | null }[];
  due: string | null; fee: string; budget: string; ships: boolean; usage: string; usageDays: number | null; briefHref: string;
  lanes: Record<Lane, PersonCard[]>; declined: number; approved: number; review: number;
  uploads: { id: string; creator: string; name: string; status: string }[];
}) {
  const router = useRouter();
  const go = (tab: CampaignTab) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=${tab}`);
  const people = Object.values(p.lanes).reduce((n, xs) => n + xs.length, 0);
  const base = `/brands/${p.slug}/creators`;
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const assign = (id: string) => start(async () => { setErr(null); const r = await assignBriefAction(p.slug, p.id, id || null); if (r.error) setErr(r.error); else router.refresh(); });
  const addHref = p.brief ? `${base}/briefs/${p.brief.id}?tab=creators` : `${base}/campaigns/${p.id}?tab=brief`;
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
          <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
            <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="col g6 fill" style={{ minWidth: 240 }}>
                <span className="label">Brief</span>
                {p.briefs.length
                  ? <Select label="Brief" width="100%" disabled={busy} placeholder="Assign a brief" value={p.brief?.id ?? ""} onChange={assign} items={[...(p.brief ? [{ value: "", label: "No brief" }] : []), ...p.briefs.map((b) => ({ value: b.id, label: b.title, sub: b.product ?? undefined }))]} />
                  : <span className="sm i3">No briefs yet</span>}
              </div>
              {p.brief ? <Link className="btn" href={p.briefHref}>Open brief<Icon name="arrow-r" size={12} /></Link> : <Link className="btn" href={base}>Make a brief<Icon name="arrow-r" size={12} /></Link>}
            </div>
            {err && <div className="notice red" role="alert">{err}</div>}
            <div className="row g16" style={{ flexWrap: "wrap" }}>
              {[["Offer", p.angle.replaceAll("_", " ")], ["Goal", p.goal || "—"], ["Ships a product", p.ships ? "Yes" : "No"]].map(([k, v]) => (
                <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="sm w5">{v}</span></span>))}
            </div>
            {!!p.hooks.length && <div className="col g4"><span className="xs i3">Opening lines</span>{p.hooks.map((h) => <span key={h} className="sm">{h}</span>)}</div>}
          </div>
        )}

        {p.tab === "people" && (
          <div className="card col" style={{ overflow: "hidden", maxWidth: 720 }}>
            <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">{people} creators · {p.budget} booked</span>
              <Link className="btn sm" href={addHref}>{p.brief ? "Add creators" : "Assign a brief"}</Link>
            </div>
            {!people && <span className="sm i3" style={{ padding: 16 }}>No creators yet</span>}
            {LANES.flatMap(([k]) => p.lanes[k]).map((c) => (
              <div key={c.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{c.name}</span><span className="xs i3 ell">{c.handle} · {c.followers}</span></span>
                <span className={`pill ${c.tone}`}>{c.status}</span>
                <span className="sm tnum" style={{ width: 64, textAlign: "right" }}>{c.fee}</span>
              </div>
            ))}
          </div>
        )}

        {p.tab === "ops" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(200px, 1fr))", gap: 12, alignItems: "start" }}>
              {LANES.map(([k, title, hint]) => (
                <div key={k} className="col g8" style={{ background: "var(--tray)", borderRadius: 12, padding: 10, minHeight: 180 }}>
                  <div className="row between"><span className="sm w5">{title}</span><span className="xs i3 tnum">{p.lanes[k].length}</span></div>
                  <span className="xs i3">{hint}</span>
                  {p.lanes[k].map((c) => (
                    <div key={c.id} className="col g4" style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px" }}>
                      <span className="sm w5 ell">{c.handle}</span>
                      <span className="xs i3 ell">{c.name} · {c.followers}</span>
                      <span className="row between"><span className={`pill ${c.tone}`}>{c.status}</span><span className="xs tnum i2">{c.fee}</span></span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {p.declined > 0 && <span className="xs i3 tnum">{p.declined} declined</span>}
          </>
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
            <Link className="btn sm" href={p.brief ? `${base}/content?brief=${p.brief.id}` : `${base}/content`} style={{ margin: 12, alignSelf: "flex-start" }}>Content Library<Icon name="arrow-r" size={12} /></Link>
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
