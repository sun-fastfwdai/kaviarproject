"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Funnel } from "@/lib/creators/status";
import { useState } from "react";
import type { Applicant } from "@/lib/creators/kay";
import { OpsForms } from "./ops";
import { Applicants, ReviewModal, type ReviewItem } from "./outreach";
import { ReplyForm } from "./reply";
import { STAGE_KEYS, stageCell, type StageKey } from "./stage";

export { STAGE_KEYS, type StageKey };

export type FunnelPerson = {
  id: string; name: string; handle: string; sentence: string; next: string; action: string | null; funnel: Funnel; inbounds: number; address: string | null; queued?: boolean; replyQueued?: boolean; drafted?: boolean; waiting?: boolean;
};
export type QueueKey = "first" | "reply";
export type FunnelOpen = { id: string; name: string; handle: string; subject: string; messages: { id: string; direction: "inbound" | "outbound"; body: string; at: string }[] };

const COPY: Record<StageKey, { label: string; blurb: string }> = {
  sent: { label: "Sent", blurb: "Mail that went out and has no reply yet. A missing reply is not counted as a response." },
  negotiating: { label: "Negotiating", blurb: "They have written more than once. Terms are still open." },
  signed: { label: "Signed up", blurb: "The signup form is in. Shipping starts once the address is here." },
  shipped: { label: "Shipped", blurb: "A tracking number is on the parcel. Delivery is the next fact." },
  delivered: { label: "Delivered", blurb: "The product arrived. The video is what this stage is waiting on." },
  posted: { label: "Posted", blurb: "A live post is in. Payment is the last step when money is due." },
};

const fraction = (n: number, d: number) => (d > 0 ? `${n.toLocaleString("en-US")}/${d.toLocaleString("en-US")}` : "0");
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : null);

/** The campaign funnel: open a card to see who is sitting in that stage. */
export function CampaignFunnel(p: {
  slug: string; id: string; ships: boolean; stage: StageKey; queue?: QueueKey | null; queued?: number; replyQueued?: number;
  roster: FunnelPerson[]; drafts: ReviewItem[]; open: FunnelOpen | null; applicants: Applicant[];
  openReview?: boolean;
  onReviewClose?: () => void;
}) {
  const router = useRouter();
  const [review, setReview] = useState<{ first: string | null } | null>(null);
  const showing = review ?? (p.openReview && p.drafts.length ? { first: null } : null);
  const order = STAGE_KEYS.filter((key) => p.ships || (key !== "shipped" && key !== "delivered"));
  const stage = order.includes(p.stage) ? p.stage : "sent";
  const place = (person: FunnelPerson) => stageCell(person, p.ships);
  const atLeast = (key: StageKey) => {
    const from = order.indexOf(key);
    return p.roster.filter((person) => {
      const where = place(person);
      return where !== "closed" && where !== "replied" && order.indexOf(where) >= from;
    }).length;
  };
  const emailed = p.roster.filter((person) => person.funnel !== "not_contacted").length;
  const queued = p.queued ?? p.roster.filter((person) => person.queued).length;
  const replyQueued = p.replyQueued ?? p.roster.filter((person) => person.replyQueued).length;
  const onList = p.roster.length;
  const reached = (key: StageKey) => (key === "sent" ? emailed : atLeast(key));
  const repliedOnce = p.roster.filter((person) => person.inbounds >= 1 && person.funnel !== "closed").length;
  const previous = (key: StageKey) => {
    const i = order.indexOf(key);
    if (i <= 0) return onList;
    if (key === "negotiating") return repliedOnce;
    const prior = order[i - 1];
    return prior === "sent" ? emailed : atLeast(prior);
  };
  const note = (key: StageKey) => {
    if (key === "sent") return "Reached / on the campaign";
    const of = key === "negotiating" ? "Of replies" : key === "signed" ? "Of negotiation" : key === "shipped" ? "Of signups" : key === "delivered" ? "Of shipped" : "Of delivered";
    const share = pct(reached(key), previous(key));
    return share ? `${of} · ${share}` : of;
  };
  const sitting = (key: StageKey) => p.roster.filter((person) => (key === "sent" ? place(person) === "sent" || place(person) === "closed" : place(person) === key));
  const yours = (key: StageKey) => sitting(key).filter((person) => person.drafted || person.action).length;
  const go = (key: StageKey) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&stage=${key}`);
  const goQueue = (key: QueueKey) => router.push(`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&queue=${key}`);
  const here = sitting(stage);
  const draftFor = new Map(p.drafts.map((draft) => [draft.personId, draft]));
  const queuedFirst = p.roster.filter((person) => person.queued);
  const queuedReplies = p.roster.filter((person) => person.replyQueued);
  const replyDraftIds = new Set(p.drafts.filter((draft) => draft.intent === "reply").map((draft) => draft.personId));
  const replyDrafts = p.roster.filter((person) => replyDraftIds.has(person.id) && !person.replyQueued);
  const replyTurn = p.roster.filter((person) => !person.replyQueued && !replyDraftIds.has(person.id) && (person.waiting || person.action === "review_reply"));
  const replyCount = replyDrafts.length || replyTurn.length || replyQueued;
  const queuePeople = p.queue === "reply" ? queuedReplies : p.queue === "first" ? queuedFirst : [];
  const groups = groupsFor(stage, here, p.roster);
  const openPerson = p.open ? p.roster.find((person) => person.id === p.open?.id) : null;
  const stageCard = (key: StageKey) => {
    const on = !p.queue && key === stage;
    const waiting = yours(key);
    return (
      <button key={key} type="button" aria-pressed={on} onClick={() => go(key)} className="card" style={{ padding: "12px 14px", textAlign: "left", cursor: "pointer", borderColor: on ? "var(--ink)" : "var(--line)", background: "#fff" }}>
        <span className="row between g8">
          <span className="xs i3">{COPY[key].label}</span>
          {waiting > 0 && <span className="xs" style={{ color: "var(--amber)", whiteSpace: "nowrap" }}>● {waiting}</span>}
        </span>
        <span className="tnum" style={{ fontSize: 28, lineHeight: "34px", fontWeight: 500, letterSpacing: "-0.02em" }}>{fraction(reached(key), key === "sent" ? onList : previous(key))}</span>
        <span className="xs i3">{note(key)}</span>
      </button>
    );
  };

  return (
    <>
      {showing && <ReviewModal slug={p.slug} items={p.drafts} first={showing.first} onClose={() => { setReview(null); p.onReviewClose?.(); }} />}
      <Applicants slug={p.slug} people={p.applicants} />
      <div style={{ overflowX: "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${order.length + 2}, minmax(112px, 1fr))`, gap: 8, minWidth: (order.length + 2) * 120 }}>
          <button type="button" aria-pressed={p.queue === "first"} onClick={() => goQueue("first")} className="card" style={{ padding: "12px 14px", textAlign: "left", cursor: "pointer", borderColor: p.queue === "first" ? "var(--ink)" : "var(--line)", background: "#fff" }}>
            <span className="xs i3">First emails</span>
            <span className="tnum" style={{ display: "block", fontSize: 28, lineHeight: "34px", fontWeight: 500, letterSpacing: "-0.02em" }}>{queued.toLocaleString("en-US")}</span>
            <span className="xs i3">Queued / waiting to send</span>
          </button>
          {stageCard("sent")}
          <button type="button" aria-pressed={p.queue === "reply"} onClick={() => goQueue("reply")} className="card" style={{ padding: "12px 14px", textAlign: "left", cursor: "pointer", borderColor: p.queue === "reply" ? "var(--ink)" : "var(--line)", background: "#fff" }}>
            <span className="row between g8">
              <span className="xs i3">Replies</span>
              {(replyDrafts.length + replyTurn.length) > 0 && <span className="xs" style={{ color: "var(--amber)", whiteSpace: "nowrap" }}>● {replyDrafts.length + replyTurn.length}</span>}
            </span>
            <span className="tnum" style={{ display: "block", fontSize: 28, lineHeight: "34px", fontWeight: 500, letterSpacing: "-0.02em" }}>{replyCount.toLocaleString("en-US")}</span>
            <span className="xs i3">{replyDrafts.length ? "Drafts / waiting for approval" : replyTurn.length ? "Replies / waiting for a draft" : "Queued / waiting to send"}</span>
          </button>
          {order.filter((key) => key !== "sent").map(stageCard)}
        </div>
      </div>
      <span className="xs i3">{p.queue ? "Open a queue to see every creator waiting in it." : "Open a stage to see who is in it."}</span>
      {p.queue ? (
        <div className="col g4">
          <span className="sm w5">{p.queue === "reply" ? "Replies" : "First emails"} <span className="tnum">{(p.queue === "reply" ? replyDrafts.length + replyTurn.length + queuedReplies.length : queuePeople.length).toLocaleString("en-US")}</span></span>
          <span className="sm i3">{p.queue === "reply" ? "Reply drafts wait here. Approve one to send it." : "Approved first emails waiting to send."}</span>
        </div>
      ) : (
        <div className="col g4">
          <span className="sm w5">{COPY[stage].label} <span className="tnum">{fraction(reached(stage), stage === "sent" ? onList : previous(stage))}</span></span>
          <span className="sm i3">{COPY[stage].blurb}</span>
          <span className="xs i3">{here.length.toLocaleString("en-US")} of {reached(stage).toLocaleString("en-US")} reached this stage. {Math.max(0, reached(stage) - here.filter((person) => place(person) === stage).length).toLocaleString("en-US")} are already further along.</span>
        </div>
      )}
      {p.open && (
        <div className="card col g12" style={{ padding: 14 }}>
          <div className="row between">
            <span className="col g2"><span className="sm w5">{p.open.name}</span><span className="xs i3">{p.open.handle}</span></span>
            <Link className="btn sm" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&${p.queue ? `queue=${p.queue}` : `stage=${stage}`}`}>Back</Link>
          </div>
          <div className="col g8" style={{ maxHeight: 360, overflow: "auto" }}>
            {p.open.messages.map((message) => (
              <div key={message.id} className="col g4" style={{ alignSelf: message.direction === "outbound" ? "flex-end" : "flex-start", maxWidth: "80%", background: message.direction === "outbound" ? "var(--tray)" : "#fff", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px" }}>
                <span className="xs i3">{message.direction === "outbound" ? "Sent" : "Reply"} · {message.at}</span>
                <span className="sm" style={{ whiteSpace: "pre-wrap" }}>{message.body}</span>
              </div>
            ))}
          </div>
          {openPerson?.drafted && draftFor.get(openPerson.id) && (
            <button type="button" className="btn sm" onClick={() => setReview({ first: draftFor.get(openPerson.id)!.id })}>Approve draft</button>
          )}
          {openPerson?.action === "review_reply" && !openPerson.drafted && <ReplyForm slug={p.slug} personId={p.open.id} subject={p.open.subject} />}
          <OpsForms slug={p.slug} personId={p.open.id} action={openPerson?.action ?? null} funnel={openPerson?.funnel ?? ""} address={openPerson?.address ?? null} />
        </div>
      )}
      {p.queue === "first" && (
        <div className="col g8">
          <div className="row between">
            <span className="sm w5">Queued first emails</span>
            <span className="xs i3 tnum">{queuePeople.length}</span>
          </div>
          <span className="xs i3">Approved first emails waiting to send.</span>
          {queuePeople.length === 0 && <span className="sm i3">No one here.</span>}
          {queuePeople.map((person) => (
            <div key={person.id} className="row g12" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
              <span className="col fill" style={{ minWidth: 0 }}>
                <span className="sm w5 ell">{person.name} <span className="xs i3">{person.handle}</span></span>
                <span className="xs i3 ell">{person.sentence}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {p.queue === "reply" && (
        <>
          {[
            { title: "Drafted", note: "Reply emails waiting for approval.", people: replyDrafts },
            { title: "Your turn", note: "They wrote. A reply draft is needed.", people: replyTurn },
            { title: "Queued", note: "Approved replies waiting to send.", people: queuedReplies },
          ].filter((group) => group.people.length > 0 || group.title === "Drafted").map((group) => (
            <div key={group.title} className="col g8">
              <div className="row between">
                <span className="sm w5">{group.title}</span>
                <span className="xs i3 tnum">{group.people.length}</span>
              </div>
              <span className="xs i3">{group.note}</span>
              {group.people.length === 0 && <span className="sm i3">No one here.</span>}
              {group.people.map((person) => {
                const draft = draftFor.get(person.id);
                return (
                  <div key={person.id} className="row g12" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                    <span className="col fill" style={{ minWidth: 0 }}>
                      <span className="sm w5 ell">{person.name} <span className="xs i3">{person.handle}</span></span>
                      <span className="xs i3 ell">{draft ? `${draft.subject} · ${person.sentence}` : person.sentence}</span>
                    </span>
                    {draft && draft.intent === "reply" && <button type="button" className="btn sm" onClick={() => setReview({ first: draft.id })}>Approve</button>}
                    <Link className="sm" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&queue=reply&reply=${person.id}`}>Open</Link>
                  </div>
                );
              })}
            </div>
          ))}
        </>
      )}
      {!p.queue && groups.map((group) => (
        <div key={group.title} className="col g8">
          <div className="row between">
            <span className="sm w5">{group.title}</span>
            <span className="xs i3 tnum">{group.people.length}</span>
          </div>
          {group.note && <span className="xs i3">{group.note}</span>}
          {group.people.length === 0 && <span className="sm i3">No one here.</span>}
          {group.people.map((person) => {
            const draft = draftFor.get(person.id);
            return (
              <div key={person.id} className="row g12" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{person.name}</span>
                  <span className="xs i3 ell">{draft ? `${draft.subject} · ${person.sentence}` : person.sentence}</span>
                </span>
                {draft && <button type="button" className="btn sm" onClick={() => setReview({ first: draft.id })}>Approve</button>}
                <Link className="sm" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&stage=${stage}&reply=${person.id}`}>Open</Link>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

function groupsFor(stage: StageKey, here: FunnelPerson[], roster: FunnelPerson[]): { title: string; note?: string; people: FunnelPerson[] }[] {
  if (stage === "sent") {
    const dropped = roster.filter((person) => person.funnel === "closed");
    const drafted = here.filter((person) => person.drafted && person.funnel !== "closed");
    const turn = here.filter((person) => person.action && !person.drafted && person.funnel !== "closed");
    const queued = here.filter((person) => person.queued && person.funnel !== "closed");
    const notSent = here.filter((person) => person.funnel === "not_contacted" && !person.action && !person.queued && !person.drafted);
    const quiet = here.filter((person) => !person.action && !person.drafted && person.funnel !== "not_contacted" && person.funnel !== "closed");
    return [
      { title: "Drafted", note: "First emails waiting for approval.", people: drafted },
      { title: "Your turn", note: "The next move is yours.", people: turn },
      { title: "Queued", note: "Approved first emails waiting to send.", people: queued },
      { title: "Not sent yet", note: "No email has gone out.", people: notSent },
      { title: "No reply", note: "The mail went out. A missing reply is not a response.", people: quiet },
      { title: "Dropped", note: "Taken off the campaign.", people: dropped },
    ].filter((group) => group.people.length > 0);
  }
  const drafted = here.filter((person) => person.drafted && !person.replyQueued);
  const turn = here.filter((person) => person.action && !person.drafted && !person.replyQueued);
  const waiting = here.filter((person) => !person.action && !person.drafted && !person.replyQueued);
  const waitingTitle = stage === "shipped" ? "In transit" : "Waiting";
  const waitingNote = stage === "shipped" ? "Waiting on delivery." : "The next move is theirs.";
  const out = [];
  if (drafted.length) out.push({ title: "Drafted", note: "Reply emails waiting for approval.", people: drafted });
  if (turn.length) out.push({ title: stage === "signed" ? "Ready to ship" : "Your turn", note: "The next move is yours.", people: turn });
  if (waiting.length) out.push({ title: waitingTitle, note: waitingNote, people: waiting });
  return out.length ? out : [{ title: "Waiting", people: here }];
}
