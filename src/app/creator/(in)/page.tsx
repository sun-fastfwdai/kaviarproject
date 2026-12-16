/* eslint-disable @next/next/no-img-element -- a reference ad's poster, shown from where it lives */
import { Suspense } from "react";
import Link from "next/link";
import { requireCreator } from "@/lib/creators/auth";
import { myBriefs, type MyBrief } from "@/lib/creators/data";
import { openCampaigns } from "@/lib/creators/open";
import { Icon, type IconName } from "@/components/icon";

export const metadata = { title: "Your briefs" };

const money = (v: number | null, cur: string) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(v));
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** Whole days from today to the due date; negative once it has passed. */
const daysLeft = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 864e5);
const leftLabel = (n: number) => (n < 0 ? `${-n} day${n === -1 ? "" : "s"} late` : n === 0 ? "Due today" : `${n} day${n === 1 ? "" : "s"} left`);

const NEXT: Partial<Record<MyBrief["status"], string>> = { sent: "Read brief", opened: "Read brief", accepted: "Upload video", changes: "See notes" };
const DONE: Partial<Record<MyBrief["status"], [string, string]>> = { submitted: ["In review", "amber"], approved: ["Approved", "green"], declined: ["Declined", ""] };
/** How far along a brief is, as four bars: accepted, uploaded, in review, approved. */
const BARS: Record<MyBrief["status"], number> = { sent: 0, opened: 0, declined: 0, accepted: 1, changes: 1, submitted: 3, approved: 4 };

function Row({ b }: { b: MyBrief }) {
  const open = b.status in NEXT, left = open && b.due ? daysLeft(b.due) : null, done = DONE[b.status];
  return (
    <Link href={`/creator/briefs/${b.sendId}`} className="cr-card cr-brief hv-card">
      <span className="cr-poster" style={b.tone ? { background: b.tone } : undefined}>
        {b.image && <img src={b.image} alt="" loading="lazy" />}
        <span className="cr-play"><Icon name="play" size={10} color="#121212" weight="fill" /></span>
      </span>
      <span className="cr-brief-body">
        <span className="xs i3 ell">{b.brand}{b.product ? ` · ${b.product}` : ""}</span>
        <span className="cr-brief-title ell">{b.title}</span>
        <span className="row g12 sm" style={{ flexWrap: "wrap", rowGap: 2 }}>
          <span className="w5 i1 tnum">{money(b.fee, b.currency)}</span>
          {b.due && <span className="row g4 i2 tnum"><Icon name="calendar" size={13} color="#8B8883" />{day(b.due)}</span>}
          {left != null && <span className="tnum" style={{ color: left < 0 ? "var(--red)" : left <= 2 ? "var(--amber)" : "var(--ink-3)" }}>{leftLabel(left)}</span>}
          {b.shipping && b.status !== "approved" && <span className="row g4 i2"><Icon name="box" size={13} color={b.shipping === "delivered" ? "var(--green)" : "#8B8883"} />{b.shipping === "preparing" ? "Product preparing" : b.shipping === "shipped" ? "Product shipped" : "Product delivered"}</span>}
        </span>
      </span>
      <span className="cr-brief-foot">
        <span className="cr-bars" aria-hidden>{[0, 1, 2, 3].map((i) => <i key={i} className={i < BARS[b.status] ? (b.status === "approved" ? "ok" : "on") : i === BARS[b.status] && b.status === "changes" ? "warn" : undefined} />)}</span>
        {open ? <span className={`btn sm${b.status === "changes" ? "" : " dark"}`}>{NEXT[b.status]}<Icon name="arrow-r" size={12} color={b.status === "changes" ? undefined : "#fff"} /></span> : <span className={`pill ${done?.[1] ?? ""}`} style={{ height: 24 }}>{done?.[0]}</span>}
      </span>
    </Link>
  );
}

/** Nothing sent yet: a brief on its way to a phone. */
function Empty({ open }: { open: boolean }) {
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
      <div className="col g2"><span className="w5 i1">No briefs yet</span><span className="sm i3">{open ? "Apply below. If you are picked, the brief shows here." : "New briefs arrive by email and show here."}</span></div>
    </div>
  );
}

async function Briefs() {
  const me = await requireCreator(), [all, open] = await Promise.all([myBriefs(me.id), openCampaigns()]);
  const needs = all.filter((b) => b.status in NEXT), review = all.filter((b) => b.status === "submitted"), done = all.filter((b) => b.status === "approved" || b.status === "declined");
  const approved = all.filter((b) => b.status === "approved"), earned = approved.reduce((t, b) => t + (b.fee ?? 0), 0);
  const tiles: [string, string | number, IconName, boolean][] = [
    ["Needs you", needs.length, "lightning", needs.length > 0], ["In review", review.length, "clock", false],
    ["Approved", approved.length, "check-circle", false], ["Approved fees", money(earned, all[0]?.currency ?? "USD"), "receipt", false],
  ];
  return (
    <>
      <h1 className="cr-title">Hi {me.name.split(" ")[0]}</h1>
      <div className="cr-tiles">
        {tiles.map(([label, value, icon, hot]) => (
          <div key={label} className={`cr-tile${hot ? " hot" : ""}`}>
            <span className="cr-tile-l">{label}<Icon name={icon} size={14} color={hot ? "rgba(255,255,255,.66)" : "#B5B2AC"} /></span>
            <span className="cr-tile-n">{value}</span>
          </div>))}
      </div>
      {!all.length && <Empty open={open.length > 0} />}
      {([["Needs you", needs], ["In review", review], ["Done", done]] as [string, MyBrief[]][]).filter(([, list]) => list.length).map(([label, list]) => (
        <section key={label} className="col g10">
          <span className="row g6"><h2 className="cr-h2">{label}</h2><span className="xs i3 tnum">{list.length}</span></span>
          {list.map((b) => <Row key={b.sendId} b={b} />)}
        </section>))}
      {open.length > 0 && (
        <section className="col g10">
          <span className="row g6"><h2 className="cr-h2">Open campaigns</h2><span className="xs i3 tnum">{open.length}</span></span>
          <div className="cr-card col" style={{ padding: "0 16px" }}>
            {open.map((c, i) => (
              <Link key={c.token} href={`/f/c/${c.token}`} className="row between g12" style={{ minHeight: 64, borderTop: i ? "1px solid var(--line)" : undefined }}>
                <span className="col" style={{ minWidth: 0 }}><span className="w5 i1 ell">{c.product}</span><span className="xs i3 ell">{c.brand} · {c.paid ? "Paid" : "Free product"}</span></span>
                <span className="btn sm">Apply</span>
              </Link>))}
          </div>
        </section>)}
    </>
  );
}

export default function CreatorHome() {
  return <Suspense fallback={<><div className="skel" style={{ height: 32, width: 160 }} /><div className="skel" style={{ height: 96, borderRadius: 16 }} /><div className="skel" style={{ height: 108, borderRadius: 16 }} /></>}><Briefs /></Suspense>;
}
