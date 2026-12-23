import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCreator } from "@/lib/creators/auth";
import { campaignAgreements, mySignedAgreement, sharedAgreements } from "@/lib/creators/agreements";
import { myCampaign, myCampaigns } from "@/lib/creators/assigned";
import { mySend } from "@/lib/creators/data";
import { BriefScreen } from "../../briefs/[id]/view";
import { Icon } from "@/components/icon";
import { AgreeScreen } from "./agree";
import { SharedAgreements } from "./shared";
import { AgreementText } from "./terms";
import { syncStarterAgreement } from "@/lib/creators/form";

export const metadata = { title: "Campaign" };

const money = (v: number | null, cur: string) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(v));
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireCreator();
  const hit = (await myCampaigns(me.id)).find((c) => c.id === id);
  if (!hit) notFound();
  if (!hit.open) {
    await syncStarterAgreement(id); // the starter follows the brief until someone signs
    return <AgreeScreen campaignId={id} title={hit.title} brand={hit.brand} agreements={await campaignAgreements(id)} />;
  }
  const [campaign, shared, signed] = await Promise.all([myCampaign(me.id, id), sharedAgreements(me.id, id), mySignedAgreement(me.id, id)]);
  if (!campaign) notFound();
  const send = campaign.brief?.sendId ? await mySend(me.id, campaign.brief.sendId) : null;
  const due = send?.terms.due;
  const left = due ? Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 864e5) : null;
  const facts = [
    ["Brand", campaign.brand],
    ["Product", campaign.product || "—"],
    ["Pay", campaign.offer ? `${campaign.offer.charAt(0).toUpperCase() + campaign.offer.slice(1)}${campaign.fee != null ? ` · ${money(campaign.fee, campaign.currency)}` : ""}` : "—"],
    ["Ends", campaign.due ? day(campaign.due) : campaign.weeks ? `${campaign.weeks} weeks` : "—"],
  ];
  return (
    <div className="col g16">
      <Link href="/creator" className="row g6 sm i2" style={{ alignSelf: "flex-start" }}><Icon name="chev-l" size={14} />Campaigns</Link>
      <div className="col g4">
        <h1 className="cr-title">{campaign.title}</h1>
        <span className="sm i3">{campaign.brand}</span>
      </div>
      <div className="cr-card" style={{ padding: 16 }}>
        <div className="row g16" style={{ flexWrap: "wrap" }}>
          {facts.map(([k, v]) => <span key={k} className="col g2" style={{ minWidth: 120 }}><span className="xs i3">{k}</span><span className="sm w5">{v}</span></span>)}
        </div>
        {campaign.goal && <div className="col g4" style={{ marginTop: 14 }}><span className="xs i3">Goal</span><span className="sm">{campaign.goal.charAt(0).toUpperCase() + campaign.goal.slice(1)}</span></div>}
        {campaign.guidelines && <div className="col g4" style={{ marginTop: 14 }}><span className="xs i3">Guidelines</span><span className="sm" style={{ whiteSpace: "pre-wrap" }}>{campaign.guidelines}</span></div>}
      </div>
      {signed && (
        <details className="cr-card cr-agree">
          <summary className="row g12" style={{ alignItems: "center" }}>
            <span className="cr-agree-ico"><Icon name="seal-check" size={18} /></span>
            <span className="col fill" style={{ minWidth: 0 }}>
              <span className="sm w5">Agreement</span>
              <span className="xs i3 ell">Signed {new Date(signed.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} by {signed.name}</span>
            </span>
            <span className="cr-agree-ok"><Icon name="check" size={12} />Accepted</span>
            <span className="btn sm cr-agree-view">View</span>
            <a className="btn sm" href={`/creator/campaigns/${id}/agreement`} download><Icon name="download" size={13} />PDF</a>
          </summary>
          <div className="col g16 cr-agree-body">
            {signed.items.map((item, i) => (
              <div key={i} className="col g8">
                <span className="row g8 between" style={{ flexWrap: "wrap" }}>
                  <span className="sm w5">{i + 1}. {item.title}</span>
                  <span className="cr-agree-ok"><Icon name="check" size={12} />Accepted {new Date(item.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                </span>
                <AgreementText body={item.body} />
              </div>
            ))}
            <span className="xs i3">Signed by {signed.name}, {new Date(signed.at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
          </div>
        </details>
      )}
      <SharedAgreements campaignId={id} items={shared} />
      {send ? (
        <BriefScreen daysLeft={left} back={null} send={{ ...send, uploads: send.uploads.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })) }} />
      ) : (
        <div className="cr-card" style={{ padding: "16px 18px" }}><span className="sm i3">No brief assigned yet</span></div>
      )}
    </div>
  );
}

export default function CreatorCampaignPage({ params }: PageProps<"/creator/campaigns/[id]">) {
  return <Suspense fallback={<div className="skel" style={{ height: 180, borderRadius: 16 }} />}><Detail params={params} /></Suspense>;
}
