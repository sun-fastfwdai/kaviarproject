import { Suspense } from "react";
import Link from "next/link";
import { requireCreator } from "@/lib/creators/auth";
import { myCampaigns } from "@/lib/creators/assigned";
import { Icon, type IconName } from "@/components/icon";

export const metadata = { title: "Your campaigns" };

/** Nothing assigned yet. */
function Empty() {
  return (
    <div className="cr-card col g12" style={{ padding: "44px 20px", alignItems: "center", textAlign: "center" }}>
      <svg width="148" height="96" viewBox="0 0 148 96" fill="none" aria-hidden>
        <rect x="8" y="18" width="58" height="66" rx="8" fill="#fff" stroke="#D9D6D1" strokeWidth="1.5" />
        <rect x="18" y="30" width="30" height="5" rx="2.5" fill="#121212" />
        <rect x="18" y="42" width="38" height="4" rx="2" fill="#E7E5E1" /><rect x="18" y="51" width="38" height="4" rx="2" fill="#E7E5E1" /><rect x="18" y="60" width="24" height="4" rx="2" fill="#E7E5E1" />
        <path d="M74 51h14m0 0-5-5m5 5-5 5" stroke="#B5B2AC" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="98" y="8" width="42" height="80" rx="9" fill="#121212" />
        <rect x="102" y="12" width="34" height="72" rx="6" fill="#EFEEEB" />
        <circle cx="119" cy="48" r="9" fill="#fff" /><path d="M116.5 43.8v8.4l7-4.2-7-4.2Z" fill="#121212" />
      </svg>
      <div className="col g2"><span className="w5 i1">No campaigns yet</span><span className="sm i3">When a campaign is assigned to you, it shows here. The brief shows inside it once one is assigned.</span></div>
    </div>
  );
}

async function Briefs() {
  const me = await requireCreator(), campaigns = await myCampaigns(me.id);
  const briefs = campaigns.filter((c) => c.open && c.brief).length;
  const tiles: [string, number, IconName][] = [
    ["Campaigns", campaigns.length, "megaphone"], ["Briefs", briefs, "file"],
  ];
  return (
    <>
      <h1 className="cr-title">Hi {me.name.split(" ")[0]}</h1>
      <div className="cr-tiles">
        {tiles.map(([label, value, icon]) => (
          <div key={label} className="cr-tile">
            <span className="cr-tile-l">{label}<Icon name={icon} size={14} color="#B5B2AC" /></span>
            <span className="cr-tile-n">{value}</span>
          </div>))}
      </div>
      {!campaigns.length && <Empty />}
      {campaigns.map((c) => (
        <Link key={c.id} href={`/creator/campaigns/${c.id}`} className="cr-card row between g12 hv-card" style={{ padding: "16px 18px", alignItems: "center" }}>
          <span className="col g2" style={{ minWidth: 0 }}>
            <span className="cr-h2 ell">{c.title}</span>
            <span className="xs i3 ell">{c.brand}{c.open && c.product ? ` · ${c.product}` : ""}</span>
            <span className="sm i2 ell">{c.open ? (c.brief ? c.brief.title : "No brief assigned yet") : "Agreement needed"}</span>
          </span>
          {!c.open && <span className="pill" style={{ height: 22 }}>Agreement</span>}
          <Icon name="chev-r" size={14} color="#B5B2AC" />
        </Link>
      ))}
    </>
  );
}

export default function CreatorHome() {
  return <Suspense fallback={<><div className="skel" style={{ height: 32, width: 160 }} /><div className="skel" style={{ height: 96, borderRadius: 16 }} /><div className="skel" style={{ height: 108, borderRadius: 16 }} /></>}><Briefs /></Suspense>;
}
