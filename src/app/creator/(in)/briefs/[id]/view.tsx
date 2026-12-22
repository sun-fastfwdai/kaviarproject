"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { AdFace, Said } from "@/components/creators/ad";
import type { MySend, UploadView } from "@/lib/creators/data";
import { SHIP, agreementLines, clock, trackUrl } from "@/lib/creators/types";
import { declineAction, markOpened, postLinkAction, receivedAction, signAction, submitAction } from "../../../actions";

type Up = Omit<UploadView, "createdAt"> & { createdAt: string };
type Send = Omit<MySend, "uploads"> & { uploads: Up[] };
const money = (v: number | null, cur: string) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(v));
const day = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: d.length === 10 ? "UTC" : undefined });
const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`);
const leftLabel = (n: number) => (n < 0 ? `${-n} day${n === -1 ? "" : "s"} late` : n === 0 ? "today" : `${n} day${n === 1 ? "" : "s"} left`);
const MAX = 500 * 1024 * 1024;
const PILL: Record<Send["status"], [string, string]> = { sent: ["New", "blue"], opened: ["New", "blue"], accepted: ["To film", "blue"], changes: ["Changes asked", "amber"], submitted: ["In review", "amber"], approved: ["Approved", "green"], declined: ["Declined", ""] };

export function BriefScreen({ send, daysLeft, back = { href: "/creator", label: "Campaigns" } }: { send: Send; daysLeft: number | null; back?: { href: string; label: string } | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [signing, setSigning] = useState(false);
  const [reading, setReading] = useState(false);
  const [signature, setSignature] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const { body, terms, status } = send;
  const isNew = status === "sent" || status === "opened", working = status === "accepted" || status === "changes", open = isNew || working;
  useEffect(() => { if (status === "sent") void markOpened(send.sendId); }, [status, send.sendId]);
  const up = (slot: number) => send.uploads.find((u) => u.slot === slot);
  const ready = body.deliverables.every((_, i) => { const u = up(i); return u && u.status !== "changes"; });
  const decline = () => start(async () => { setErr(null); const r = await declineAction(send.sendId); if (r.error) setErr(r.error); else { setDeclining(false); router.refresh(); } });
  const sign = () => start(async () => { setErr(null); const r = await signAction(send.sendId, signature); if (r.error) setErr(r.error); else { setSigning(false); router.refresh(); } });
  const gotIt = () => start(async () => { setErr(null); const r = await receivedAction(send.sendId); if (r.error) setErr(r.error); else router.refresh(); });
  const toSign = () => { setErr(null); setSigning(true); };
  const unsigned = !send.agreement && !isNew && status !== "declined"; // accepted before agreements existed
  const terms0 = send.agreement?.lines ?? agreementLines(send.brand, send.title, body, terms, send.fee);
  const ship = send.shipping, track = ship ? trackUrl(ship.carrier, ship.tracking) : null;
  const submit = () => start(async () => { setErr(null); const r = await submitAction(send.sendId, note); if (r.error) setErr(r.error); else { setSending(false); router.refresh(); } });
  const total = body.shots.reduce((n, s) => n + s.seconds, 0);
  // A gifted brief has no fee: say so, not a dash. The video is due 14 days after the parcel arrives, unless the brief names a date.
  const fee = send.fee == null && terms.ships ? "Gifted" : money(send.fee, terms.currency);
  const arrived = ship?.status === "delivered" && ship.deliveredAt ? new Date(Date.parse(ship.deliveredAt) + 14 * 864e5).toISOString().slice(0, 10) : null;
  const dueLabel = terms.due ? day(terms.due) : arrived ? day(arrived) : terms.ships ? "14 days after it arrives" : "—";
  const notes = send.uploads.reduce((n, u) => n + (u.status === "changes" ? u.notes.length : 0), 0);

  // Where the brief stands: each step, whether it is done, and the day it happened.
  const when = (...kinds: string[]) => [...send.events].reverse().find((e) => kinds.includes(e.kind))?.at ?? null;
  const steps = [
    { label: "Accept", done: !isNew && status !== "declined", at: when("accepted") },
    { label: "Upload", done: status === "submitted" || status === "approved", at: when("resubmitted", "submitted") },
    { label: "Review", done: status === "approved", at: null },
    { label: "Approved", done: status === "approved", at: when("approved") },
  ];
  const now = status === "declined" ? -1 : steps.findIndex((s) => !s.done);
  const [pill, tone] = PILL[status];

  const actions = isNew ? (
    <>
      <button type="button" className="btn dark lg" disabled={busy} onClick={toSign} style={{ justifyContent: "center", width: "100%" }}>Accept brief · {fee}</button>
      <button type="button" className="btn quiet" disabled={busy} onClick={() => { setErr(null); setDeclining(true); }} style={{ justifyContent: "center", width: "100%" }}>Decline</button>
    </>
  ) : working ? (
    <>
      <button type="button" className="btn dark lg" disabled={!ready || busy} onClick={() => { setErr(null); setSending(true); }} style={{ justifyContent: "center", width: "100%" }}>Send for review</button>
      {!ready && <span className="xs i3" style={{ textAlign: "center" }}>{status === "changes" ? "Upload a new version first" : "Upload your video first"}</span>}
    </>
  ) : null;

  return (
    <>
      {back && <Link href={back.href} className="cr-back"><Icon name="chev-l" size={12} />{back.label}</Link>}
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <div className="row g12" style={{ minWidth: 0 }}>
          <span className="cr-mark" style={send.ref?.tone ? { background: send.ref.tone } : undefined}>{send.brand.slice(0, 1).toUpperCase()}</span>
          <div className="col" style={{ minWidth: 0 }}><span className="sm i3">{send.brand}{body.product ? ` · ${body.product.name}` : ""}</span><h1 className="cr-title">{send.title}</h1></div>
        </div>
        <span className={`pill ${tone}`} style={{ height: 26, padding: "0 10px" }}>{pill}</span>
      </div>
      {err && !sending && !declining && !signing && <div className="notice red" role="alert">{err}</div>}
      {unsigned && (
        <div className="notice" style={{ alignItems: "center" }}>
          <Icon name="pen" size={15} color="#8B8883" /><span className="fill">The agreement for this brief isn’t signed yet.</span>
          <button type="button" className="btn dark sm" onClick={toSign}>Sign</button>
        </div>)}

      <div className="cr-grid">
        <div className="cr-col">
          {ship && (() => {
            // Like a store's order page: where the parcel is, in one word, then the three steps and the facts.
            const at = ship.status === "delivered" ? 2 : ship.status === "shipped" ? 1 : 0;
            const steps = [{ label: "Preparing", icon: "box" as const, when: null as string | null }, { label: "Shipped", icon: "truck" as const, when: ship.shippedAt }, { label: "Delivered", icon: "home" as const, when: ship.deliveredAt }];
            return (
              <section className={`cr-card cr-sec cr-ship ${ship.status}`}>
                <div className="row g12" style={{ alignItems: "center" }}>
                  <span className="cr-ship-ico"><Icon name={ship.status === "delivered" ? "check-circle" : ship.status === "shipped" ? "truck" : "box"} size={22} /></span>
                  <span className="col fill" style={{ minWidth: 0 }}>
                    <span className="xs i3">Your product</span>
                    <span className="cr-ship-title">{ship.status === "delivered" ? "Delivered" : ship.status === "shipped" ? "On its way" : "Getting it ready"}</span>
                  </span>
                  {track && <a className="btn sm" href={track} target="_blank" rel="noreferrer">Track<Icon name="external" size={12} /></a>}
                </div>
                <div className="cr-ship-bar">
                  {steps.map((x, i) => (
                    <span key={x.label} className={`cr-ship-step${i <= at ? " done" : ""}${i === at ? " now" : ""}`}>
                      <span className="cr-ship-node"><Icon name={i < at ? "check" : x.icon} size={i < at ? 14 : 16} weight={i < at ? "bold" : undefined} /></span>
                      <span className="xs w5">{x.label}</span>
                      <span className="xs i3 tnum">{i <= at && x.when ? day(x.when) : " "}</span>
                    </span>
                  ))}
                </div>
                {(ship.tracking || send.address) && (
                  <div className="cr-ship-meta">
                    {ship.tracking && <span className="cr-ship-row"><Icon name="truck" size={15} color="#8B8883" /><span className="i3" style={{ width: 64 }}>{ship.carrier ?? "Carrier"}</span><span className="w5 tnum ell fill">{ship.tracking}</span></span>}
                    {send.address && <span className="cr-ship-row"><Icon name="pin" size={15} color="#8B8883" /><span className="i3" style={{ width: 64 }}>Ship to</span><span className="fill" style={{ whiteSpace: "pre-wrap" }}>{send.address}</span>{ship.status === "preparing" && <Link className="lnk" href="/creator/account">Change</Link>}</span>}
                  </div>
                )}
                {ship.status === "shipped" && <button type="button" className="btn dark" disabled={busy} onClick={gotIt}>I got it</button>}
                {ship.status === "preparing" && !send.address && <div className="cr-state amber"><Icon name="info" size={14} /><span className="fill">Add your address so it can be sent</span><Link className="btn sm" href="/creator/account">Add address</Link></div>}
              </section>
            );
          })()}

          {status !== "sent" && status !== "opened" && status !== "declined" && (
            <section className="cr-card cr-sec">
              <div className="row between g8"><h2>Your {body.deliverables.length === 1 && !body.raw ? "video" : "videos"}</h2>{notes > 0 && <span className="pill amber" style={{ height: 22 }}>{notes} note{notes === 1 ? "" : "s"}</span>}</div>
              {body.deliverables.map((d, i) => <Slot key={i} sendId={send.sendId} slot={i} label={d.label} hint={`${d.seconds}s · ${d.ratio}`} upload={up(i)} canUpload={working} />)}
              {body.raw && <Slot sendId={send.sendId} slot={-1} label="Raw footage" hint="Every clip you shot" upload={up(-1)} canUpload={working} />}
            </section>)}

          {status !== "sent" && status !== "opened" && status !== "declined" && send.post.can && <PostLink sendId={send.sendId} url={send.post.url} />}

          <section className="cr-card cr-sec">
            <div className="cr-hero">
              {send.ref && <div className="col g6" style={{ width: 156, flexShrink: 0 }}><AdFace ad={send.ref} controls ratio="9 / 16" radius={12} /><span className="xs i3">Reference</span></div>}
              <div className="col g12 fill" style={{ minWidth: 240 }}>
                <div className="row between g8" style={{ flexWrap: "wrap" }}><h2>The idea</h2>{send.ref && send.ref.kinds.length > 0 && <span className="row g6" style={{ flexWrap: "wrap" }}>{send.ref.kinds.map((k) => <span key={k} className="pill" style={{ height: 22 }}>{k}</span>)}</span>}</div>
                {body.angle && <p className="cr-idea">{body.angle}</p>}
                {body.goal && <p className="sm i2" style={{ lineHeight: "20px" }}>{body.goal}</p>}
                {(body.keep ?? []).filter(Boolean).length > 0 && (
                  <div className="col g6">
                    <span className="xs i3">Keep from the reference</span>
                    {(body.keep ?? []).filter(Boolean).map((k, i) => <span key={i} className="row top g8 sm i1" style={{ lineHeight: "20px" }}><Icon name="check" size={13} color="var(--green)" weight="bold" style={{ marginTop: 4, flexShrink: 0 }} />{k}</span>)}
                  </div>)}
                {send.ref?.transcript && (
                  <details className="cr-more">
                    <summary>What the reference says<Icon name="chev-d" size={12} /></summary>
                    <Said transcript={send.ref.transcript} />
                    <span className="xs i3" style={{ display: "block", marginTop: 8 }}>Match the pace and structure. Use your own words.</span>
                  </details>)}
              </div>
            </div>
          </section>

          {body.hooks.filter(Boolean).length > 0 && (
            <section className="cr-card cr-sec">
              <div className="row between g8"><h2>Opening line</h2><span className="xs i3">Pick one · first 3 seconds</span></div>
              <div className="cr-hooks">{body.hooks.filter(Boolean).map((h, i) => <div key={i} className="cr-hook"><span className="cr-num">{i + 1}</span>“{h.replace(/^["“]|["”]$/g, "")}”</div>)}</div>
            </section>)}

          <section className="cr-card cr-sec">
            <div className="row between g8"><h2>Shot list</h2><span className="xs i3 tnum">{body.shots.length} shots · {total}s</span></div>
            <div className="col">
              {body.shots.map((s, i) => { const from = body.shots.slice(0, i).reduce((n, x) => n + x.seconds, 0), last = i === body.shots.length - 1; return (
                <div key={i} className="cr-shot">
                  <span className="cr-shot-t">{clock(from)}</span>
                  <span className="col" style={{ alignItems: "center" }}><span className="cr-shot-n">{i + 1}</span>{!last && <span className="cr-shot-ln" />}</span>
                  <div className="col g8" style={{ minWidth: 0, paddingBottom: last ? 0 : 20, paddingTop: 3 }}>
                    <span className="row between g8"><span className="w5 i1" style={{ fontSize: 14 }}>{s.scene || `Shot ${i + 1}`}</span><span className="xs i3 tnum">{s.seconds}s</span></span>
                    {s.see && <span className="sm i2" style={{ lineHeight: "20px" }}>{s.see}</span>}
                    {s.say && <div className="cr-say"><span className="xs i3" style={{ display: "block", marginBottom: 2 }}>Say</span>“{s.say.replace(/^["“]|["”]$/g, "")}”</div>}
                    {s.text && <span className="row g8" style={{ flexWrap: "wrap" }}><span className="xs i3">On screen</span><span className="cr-cap">{s.text}</span></span>}
                  </div>
                </div>); })}
            </div>
          </section>

          {(body.dos.filter(Boolean).length > 0 || body.donts.filter(Boolean).length > 0) && (
            <div className="cr-two">
              <section className="cr-card cr-sec">
                <div className="row g8"><span className="cr-ic green"><Icon name="check" size={13} weight="bold" /></span><h2>Do</h2></div>
                <div className="col g8">{body.dos.filter(Boolean).map((d, i) => <span key={i} className="sm i1" style={{ lineHeight: "20px" }}>{d}</span>)}</div>
              </section>
              <section className="cr-card cr-sec">
                <div className="row g8"><span className="cr-ic red"><Icon name="x" size={13} weight="bold" /></span><h2>Don’t</h2></div>
                <div className="col g8">{body.donts.filter(Boolean).map((d, i) => <span key={i} className="sm i1" style={{ lineHeight: "20px" }}>{d}</span>)}</div>
              </section>
            </div>)}

          {body.caption && (
            <section className="cr-card cr-sec">
              <div className="row between g8"><h2>Caption</h2><button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(body.caption); setCopied(true); setTimeout(() => setCopied(false), 1600); }}><Icon name={copied ? "check" : "copy"} size={12} />{copied ? "Copied" : "Copy"}</button></div>
              <p className="cr-say" style={{ margin: 0 }}>{body.caption}</p>
            </section>)}
        </div>

        <aside className="cr-rail">
          <div className="cr-card cr-sec">
            <div className="col g2"><span className="xs i3">Fee</span><span className="cr-fee">{fee}</span></div>
            <div className="cr-facts">
              <div className="cr-fact"><Icon name="calendar" size={14} color="#8B8883" /><span>Due</span><span className="tnum">{dueLabel}{open && daysLeft != null && <span style={{ color: daysLeft < 0 ? "var(--red)" : daysLeft <= 2 ? "var(--amber)" : "var(--ink-3)" }}> · {leftLabel(daysLeft)}</span>}</span></div>
              <div className="cr-fact"><Icon name="video" size={14} color="#8B8883" /><span>Send</span><span className="col">{body.deliverables.map((d, i) => <span key={i} className="tnum">{body.deliverables.length > 1 ? `${d.label} · ` : "1 video · "}{d.seconds}s · {d.ratio}</span>)}{body.raw && <span>Raw footage</span>}</span></div>
              <div className="cr-fact"><Icon name="megaphone" size={14} color="#8B8883" /><span>Used for</span><span>{terms.usage === "ads" ? "Ads and social" : "Social posts"}{terms.usageDays ? <span className="i3 tnum"> · {terms.usageDays} days</span> : null}</span></div>
              {terms.ships && <div className="cr-fact"><Icon name="box" size={14} color="#8B8883" /><span>Product</span><span>{ship ? SHIP[ship.status].label : "Sent to you free"}</span></div>}
              {send.agreement && <div className="cr-fact"><Icon name="pen" size={14} color="#8B8883" /><span>Agreement</span><span>Signed {day(send.agreement.at)} · <button type="button" className="lnk" onClick={() => setReading(true)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }}>View</button></span></div>}
            </div>

            {status !== "declined" && (
              <>
                <div className={`cr-track cr-wide${status === "approved" ? " ok" : ""}`}>
                  {steps.map((s, i) => (
                    <div key={s.label} className={`cr-step${s.done ? " done" : i === now ? " now" : ""}${i > 0 && steps[i - 1].done ? " past" : ""}`}>
                      <span className="cr-dot">{s.done && <Icon name="check" size={10} color="#fff" weight="bold" />}</span>
                      <span>{s.label}</span>
                      {s.done && s.at && <span className="xs i3 tnum" style={{ fontWeight: 400 }}>{day(s.at)}</span>}
                    </div>))}
                </div>
                <div className="cr-trackh cr-narrow" aria-label={`Step ${Math.max(1, now + 1)} of ${steps.length}`}>
                  {steps.map((s, i) => (
                    <span key={s.label} className={s.done ? "done" : i === now ? "now" : undefined}>
                      <span className="row" style={{ alignItems: "center" }}><span className="cr-dot">{s.done && <Icon name="check" size={10} color="#fff" weight="bold" />}</span>{i < steps.length - 1 && <span className={`ln${s.done ? " on" : ""}`} />}</span>
                      {s.label}
                    </span>))}
                </div>
              </>)}

            {status === "changes" && <div className="cr-state amber"><Icon name="info" size={14} />Changes asked{notes ? ` · ${notes} note${notes === 1 ? "" : "s"}` : ""}</div>}
            {status === "submitted" && <div className="cr-state"><Icon name="clock" size={14} />In review with {send.brand}</div>}
            {status === "approved" && <div className="cr-state green"><Icon name="check" size={14} weight="bold" />Approved · {fee}</div>}
            {status === "declined" && <div className="cr-state">You declined this brief</div>}
            {actions && <div className="col g8 cr-wide">{actions}</div>}
          </div>
        </aside>
      </div>

      {isNew && (
        <div className="cr-bar cr-narrow"><div>
          <button type="button" className="btn lg" disabled={busy} onClick={() => { setErr(null); setDeclining(true); }}>Decline</button>
          <button type="button" className="btn dark lg fill" disabled={busy} onClick={toSign} style={{ justifyContent: "center" }}>Accept · {fee}</button>
        </div></div>)}
      {working && (
        <div className="cr-bar cr-narrow"><div>
          <span className="sm i2 fill">{ready ? "Ready to send" : status === "changes" ? "Upload a new version" : "Upload your video"}</span>
          <button type="button" className="btn dark lg" disabled={!ready || busy} onClick={() => { setErr(null); setSending(true); }}>Send for review</button>
        </div></div>)}

      {sending && (
        <Modal icon={<Icon name="arrow-ur" size={16} />} title="Send for review" sub={`${send.brand} · ${send.title}`} onClose={() => setSending(false)} width={460}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setSending(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy} onClick={submit}>{busy ? "Sending…" : "Send"}</button></>}>
          <label className="col g6"><span className="label">Note · optional</span><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} placeholder="Anything they should know" style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} /></label>
          {err && <div className="notice red" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        </Modal>)}
      {signing && (
        <Modal icon={<Icon name="pen" size={16} />} title="Agreement" sub={`${send.brand} · ${send.title}`} onClose={() => setSigning(false)} width={520}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setSigning(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy || signature.trim().length < 2} onClick={sign}>{busy ? "Signing…" : isNew ? `Sign and accept · ${fee}` : "Sign"}</button></>}>
          <div className="col g12">
            <div className="col g8">{terms0.map((l, i) => <span key={i} className="row top g8 sm i1" style={{ lineHeight: "20px" }}><span className="cr-num" style={{ flexShrink: 0 }}>{i + 1}</span>{l}</span>)}</div>
            <label className="col g6"><span className="label">Type your full name to sign</span><div className="input"><input value={signature} onChange={(e) => setSignature(e.target.value)} maxLength={80} autoComplete="name" autoFocus /></div></label>
            {err && <div className="notice red" role="alert">{err}</div>}
          </div>
        </Modal>)}
      {reading && send.agreement && (
        <Modal icon={<Icon name="pen" size={16} />} title="Agreement" sub={`${send.brand} · ${send.title}`} onClose={() => setReading(false)} width={520}>
          <div className="col g12">
            <div className="col g8">{send.agreement.lines.map((l, i) => <span key={i} className="row top g8 sm i1" style={{ lineHeight: "20px" }}><span className="cr-num" style={{ flexShrink: 0 }}>{i + 1}</span>{l}</span>)}</div>
            <div className="row between g10" style={{ padding: "10px 12px", borderRadius: 10, background: "var(--tray)", flexWrap: "wrap" }}>
              <span className="col"><span className="xs i3">Signed by</span><span className="w5 i1" style={{ fontSize: 15 }}>{send.agreement.name}</span></span>
              <span className="sm i2 tnum">{new Date(send.agreement.at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
            </div>
          </div>
        </Modal>)}
      {declining && (
        <Modal icon={<Icon name="x" size={16} />} title="Decline this brief?" sub={`${send.brand} · ${send.title}`} onClose={() => setDeclining(false)} width={420}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setDeclining(false)}>Keep it</button><button type="button" className="btn dark" disabled={busy} onClick={decline}>{busy ? "Declining…" : "Decline"}</button></>}>
          <span className="sm i2">{send.brand} is told you passed. This can’t be undone.</span>
          {err && <div className="notice red" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        </Modal>)}
    </>
  );
}

/** One thing to send: empty, uploading, or the file with its status and any notes pinned to a moment. */
function Slot({ sendId, slot, label, hint, upload, canUpload }: { sendId: string; slot: number; label: string; hint: string; upload?: Up; canUpload: boolean }) {
  const router = useRouter(), input = useRef<HTMLInputElement>(null), video = useRef<HTMLVideoElement>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const put = (url: string, file: File, headers: Record<string, string>) => new Promise<string>((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(url.startsWith("/") ? "POST" : "PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) setPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok(x.responseText) : no(new Error(x.status === 413 ? "That file is too big." : "The upload didn’t finish. Try again.")));
    x.onerror = () => no(new Error("The upload didn’t finish. Check your connection."));
    x.send(file);
  });
  const pick = async (file?: File) => {
    if (!file) return;
    setErr(null);
    if (file.size > MAX) return setErr("Keep the file under 500 MB.");
    if (slot >= 0 && !file.type.startsWith("video/")) return setErr("Upload a video file.");
    setName(file.name); setPct(0);
    try {
      const meta = { sendId, slot, name: file.name, mime: file.type || "application/octet-stream", size: file.size };
      const r = await fetch("/api/creator/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "start", ...meta }) });
      const j = (await r.json()) as { id?: string; url?: string; error?: string };
      if (!r.ok || !j.id) throw new Error(j.error ?? "The upload couldn’t start.");
      if (j.url) {
        await put(j.url, file, { "Content-Type": meta.mime, "x-upsert": "true" });
        const d = await fetch("/api/creator/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "done", id: j.id, ...meta }) });
        if (!d.ok) throw new Error(((await d.json()) as { error?: string }).error ?? "The upload didn’t finish.");
      } else {
        const q = new URLSearchParams({ id: j.id, sendId, slot: String(slot), name: file.name });
        const t = await put(`/api/creator/upload?${q}`, file, { "Content-Type": meta.mime });
        const e = (JSON.parse(t || "{}") as { error?: string }).error;
        if (e) throw new Error(e);
      }
      router.refresh();
    } catch (e) { setErr((e as Error).message); }
    setPct(null);
    if (input.current) input.current.value = "";
  };
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState("");
  const sendLink = async () => {
    setErr(null);
    const r = await fetch("/api/creator/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "link", sendId, slot, url: href }) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) return setErr(j.error ?? "That link couldn’t be saved.");
    setLinking(false); setHref(""); router.refresh();
  };
  const isLink = upload?.mime === "text/uri-list";
  const tone = upload?.status === "approved" ? "green" : upload?.status === "changes" ? "amber" : "";
  const again = canUpload && upload && upload.status !== "approved";
  return (
    <div className="cr-slot">
      <div className="row between g8">
        <span className="row g8" style={{ minWidth: 0, alignItems: "baseline" }}><span className="sm w5 i1">{label}</span><span className="xs i3 tnum">{hint}</span></span>
        {upload && pct == null && <span className={`pill ${tone}`} style={{ height: 22, flexShrink: 0 }}>{upload.status === "approved" ? "Approved" : upload.status === "changes" ? "Changes asked" : "Uploaded"}</span>}
      </div>
      <input ref={input} type="file" accept={slot >= 0 ? "video/*" : undefined} hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {pct != null ? (
        <div className="col g8" style={{ padding: "8px 0" }}>
          <div className="row between g8 sm"><span className="i1 ell">{name}</span><span className="i3 tnum">{pct}%</span></div>
          <div className="prog"><div className="v" style={{ width: `${pct}%` }} /></div>
        </div>
      ) : upload ? (
        <div className="row top g14" style={{ gap: 14, flexWrap: "wrap" }}>
          {isLink && <a className="cr-link-tile" href={`/api/creator/file/${upload.id}`} target="_blank" rel="noreferrer"><Icon name="link" size={18} /><span className="xs w5">Open</span></a>}
          {upload.mime.startsWith("video/") && <div style={{ width: 120, flexShrink: 0, aspectRatio: "9 / 16", borderRadius: 10, overflow: "hidden", background: "#111" }}><video ref={video} src={`/api/creator/file/${upload.id}`} controls playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "contain" }} /></div>}
          <div className="col g10 fill" style={{ minWidth: 200 }}>
            <span className="col"><span className="sm i1 ell">{upload.name}</span><span className="xs i3 tnum">{isLink ? "Link" : mb(upload.size)} · {day(upload.createdAt)}{upload.version > 1 ? ` · version ${upload.version}` : ""}</span></span>
            {upload.notes.length > 0 && (
              <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
                {upload.notes.map((n, i) => (
                  <button key={i} type="button" onClick={() => { if (n.t != null && video.current) { video.current.currentTime = n.t; void video.current.pause(); } }} className="row top g10 sm" style={{ padding: "8px 10px", borderTop: i ? "1px solid var(--line)" : undefined, textAlign: "left", background: "none", border: 0, borderTopStyle: "solid", cursor: n.t != null ? "pointer" : "default" }}>
                    <span className="tnum xs w5" style={{ width: 32, flexShrink: 0, paddingTop: 2, color: "var(--amber)" }}>{n.t != null ? clock(n.t) : "—"}</span><span className="i1" style={{ lineHeight: "19px" }}>{n.text}</span>
                  </button>))}
              </div>)}
            {again && <div><button type="button" className={`btn sm${upload.status === "changes" ? " dark" : ""}`} onClick={() => input.current?.click()}><Icon name="upload" size={12} color={upload.status === "changes" ? "#fff" : undefined} />{upload.status === "changes" ? "Upload new version" : "Replace"}</button></div>}
          </div>
        </div>
      ) : canUpload ? (
        <button type="button" className={`cr-drop${over ? " over" : ""}`} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void pick(e.dataTransfer.files?.[0]); }}>
          <span className="cr-drop-ic"><Icon name="upload" size={16} /></span>
          <span className="sm w5 i1">Upload {slot >= 0 ? "video" : "files"}</span>
          <span className="xs i3">{slot >= 0 ? "MP4 or MOV, up to 500 MB" : "Up to 500 MB each"}</span>
        </button>
      ) : <span className="sm i3">Nothing uploaded</span>}
      {canUpload && pct == null && (!upload || again) && slot >= 0 && (linking ? (
        <form className="row g8" onSubmit={(e) => { e.preventDefault(); void sendLink(); }}>
          <div className="input fill"><input value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://drive.google.com/…" aria-label="Link to your video" inputMode="url" autoFocus /></div>
          <button className="btn sm" disabled={!href.trim()}>Send link</button>
          <button type="button" className="btn quiet sm" onClick={() => { setLinking(false); setHref(""); }}>Cancel</button>
        </form>
      ) : <button type="button" className="lnk xs" style={{ alignSelf: "flex-start" }} onClick={() => setLinking(true)}><Icon name="link" size={11} /> Send a link instead</button>)}
      {err && <div className="notice red" role="alert">{err}</div>}
    </div>
  );
}

/** The live post on the creator's own account. It is required: the brand counts views from it. */
function PostLink({ sendId, url }: { sendId: string; url: string | null }) {
  const router = useRouter();
  const [edit, setEdit] = useState(!url);
  const [v, setV] = useState(url ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => { setErr(null); const r = await postLinkAction(sendId, v); if (r.error) setErr(r.error); else { setEdit(false); router.refresh(); } });
  const host = url ? (() => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } })() : "";
  return (
    <section className="cr-card cr-sec">
      <div className="row between g8"><h2>Your post</h2><span className={`pill ${url ? "green" : "amber"}`} style={{ height: 22 }}>{url ? "Sent" : "Required"}</span></div>
      {url && !edit ? (
        <div className="row g10" style={{ alignItems: "center" }}>
          <span className="cr-link-tile sm"><Icon name="link" size={16} /></span>
          <a className="sm w5 i1 ell fill" href={url} target="_blank" rel="noreferrer">{host}</a>
          <a className="btn sm" href={url} target="_blank" rel="noreferrer">Open<Icon name="external" size={12} /></a>
          <button type="button" className="btn quiet sm" onClick={() => setEdit(true)}>Change</button>
        </div>
      ) : (
        <form className="col g8" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <span className="sm i2">Post on your account, then paste the link.</span>
          <div className="row g8">
            <div className="input fill"><input value={v} onChange={(e) => setV(e.target.value)} placeholder="https://www.tiktok.com/@you/video/…" aria-label="Link to your post" inputMode="url" /></div>
            <button className="btn dark sm" disabled={busy || !v.trim()}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>
      )}
      {err && <div className="notice red" role="alert">{err}</div>}
    </section>
  );
}
