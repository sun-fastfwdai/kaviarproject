/* eslint-disable @next/next/no-img-element -- a product's own picture, shown from where it lives */
import { Suspense } from "react";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandCampaigns } from "@/lib/creators/brand-view";
import { STAGES } from "@/lib/creators/types";
import { Icon } from "@/components/icon";
import "../../portal.css";

export const metadata = { title: "Creators" };
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

async function Campaigns({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug), list = await brandCampaigns(brand.id);
  const sum = (k: "invited" | "accepted" | "videos" | "approved" | "ads") => list.reduce((n, c) => n + c[k], 0);
  const tiles: [string, number][] = [["Campaigns", list.length], ["Accepted", sum("accepted")], ["Videos", sum("videos")], ["Approved", sum("approved")], ["Ads", sum("ads")]];
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <h1 className="h1">Creators</h1>
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="pt-tiles" style={{ borderBottom: 0 }}>
            {tiles.map(([label, value]) => <div key={label} className="pt-tile still"><span className="xs i3">{label}</span><span className="pt-tile-v tnum">{value}</span></div>)}
          </div>
        </div>
        {!list.length ? (
          <div className="card col g4" style={{ padding: "56px 16px", alignItems: "center" }}>
            <span className="w5 i1">No creator campaigns yet</span>
            <span className="sm i3">Campaigns from the admin show here, including before anyone is invited.</span>
          </div>
        ) : (
          <div className="card" style={{ overflow: "hidden" }}>
            <div style={{ overflowX: "auto" }}><div style={{ minWidth: 760 }}>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 1fr) repeat(5, 84px) 120px 24px", gap: 12, padding: "0 16px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
                {["Campaign", "Invited", "Accepted", "Videos", "Approved", "Ads", "Status", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i > 0 && i < 6 ? "right" : undefined, paddingLeft: i === 6 ? 12 : undefined }}>{h}</span>)}
              </div>
              {list.map((c) => { const st = STAGES.find((s) => s.key === c.stage)!; return (
                <Link key={c.id} href={`/portal/${slug}/creators/${c.id}`} className="hv-2" style={{ display: "grid", gridTemplateColumns: "minmax(240px, 1fr) repeat(5, 84px) 120px 24px", gap: 12, padding: "10px 16px", minHeight: 64, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                  <span className="row g12" style={{ minWidth: 0 }}>
                    <span style={{ width: 40, height: 40, borderRadius: 10, overflow: "hidden", flexShrink: 0, background: c.tone ?? "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {c.image ? <img src={c.image} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Icon name="video" size={16} color={c.tone ? "#fff" : "#8B8883"} />}
                    </span>
                    <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{c.title}</span><span className="xs i3 ell">{[c.product, c.due ? `Due ${day(c.due)}` : null].filter(Boolean).join(" · ") || "—"}</span></span>
                  </span>
                  {[c.invited, c.accepted, c.videos, c.approved, c.ads].map((n, i) => <span key={i} className="sm tnum" style={{ textAlign: "right", color: n ? "var(--ink)" : "var(--ink-4)", fontWeight: n ? 500 : 400 }}>{n}</span>)}
                  <span className="row g6 sm" style={{ color: st.color, fontWeight: 500, paddingLeft: 12 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: st.dot }} />{st.label}</span>
                  <Icon name="chev-r" size={13} color="#B5B2AC" />
                </Link>); })}
            </div></div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Brand portal · Creators: the brand's creator campaigns — how many creators are in, the videos they sent, and the ads made from them. */
export default function PortalCreators({ params }: PageProps<"/portal/[slug]/creators">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 200 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 260 }} /></div></div>}><Campaigns params={params} /></Suspense>;
}
