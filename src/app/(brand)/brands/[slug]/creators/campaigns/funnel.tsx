"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Funnel } from "@/lib/creators/status";
import { Fragment, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icon";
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
export type FunnelOpen = { id: string; name: string; handle: string; subject: string; messages: { id: string; direction: "inbound" | "outbound"; body: string; at: string }[]; draft?: { id: string; subject: string; body: string } | null };

const COPY: Record<StageKey, { label: string; blurb: string }> = {
  sent: { label: "Sent", blurb: "Mail that went out and has no reply yet. A missing reply is not counted as a response." },
  negotiating: { label: "Negotiating", blurb: "They have written more than once. Terms are still open." },
  signed: { label: "Signed up", blurb: "The signup form is in. Shipping starts once the address is here." },
  shipped: { label: "Shipped", blurb: "A tracking number is on the parcel. Delivery is the next fact." },
  delivered: { label: "Delivered", blurb: "The product arrived. The video is what this stage is waiting on." },
  posted: { label: "Posted", blurb: "A live post is in. Payment is the last step when money is due." },
};

const ICON: Record<StageKey | QueueKey, IconName> = { first: "clock", sent: "mail", reply: "msg", negotiating: "repeat", signed: "pen", shipped: "truck", delivered: "box", posted: "play" };
const num = (n: number) => n.toLocaleString("en-US");
const fraction = (n: number, d: number) => (d > 0 ? `${num(n)}/${num(d)}` : "0");
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : null);

/** One block of the pipeline. `d` is what the number is out of; a queue has none. */
type Cell = { key: StageKey | QueueKey; label: string; hint: string; on: boolean; n: number; d: number | null; sub: string; waiting: number; go: () => void };

/** The campaign funnel: open a card to see who is sitting in that stage. */
export function CampaignFunnel(p: {
  slug: string; id: string; ships: boolean; stage: StageKey; queue?: QueueKey | null; queued?: number; replyQueued?: number;
  roster: FunnelPerson[]; drafts: ReviewItem[]; open: FunnelOpen | null; applicants: Applicant[];
  openReview?: boolean;
  onReviewClose?: () => void;
}) {
  const router = useRouter();
  const [review, setReview] = useState<{ first: string | null } | null>(null);
  // An open thread starts at its end: the last thing said, and the draft that answers it.
  const mail = useRef<HTMLDivElement>(null), openId = p.open?.id, openLength = p.open?.messages.length;
  useEffect(() => {
    if (mail.current) mail.current.scrollTop = mail.current.scrollHeight;
  }, [openId, openLength]);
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
  const note = (key: StageKey) => (key === "sent" ? "" : pct(reached(key), previous(key)) ?? "");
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
  const cellOf = (key: StageKey): Cell => {
    const n = reached(key), d = key === "sent" ? onList : previous(key);
    return { key, label: COPY[key].label, hint: COPY[key].blurb, on: !p.queue && key === stage, n: d > 0 ? n : 0, d: d > 0 ? d : null, sub: key === "sent" ? pct(n, d) ?? "" : note(key), waiting: yours(key), go: () => go(key) };
  };
  const cells: Cell[] = [
    { key: "first", label: "First emails", hint: "Approved first emails waiting to send.", on: p.queue === "first", n: queued, d: null, sub: "Queued", waiting: 0, go: () => goQueue("first") },
    cellOf("sent"),
    { key: "reply", label: "Replies", hint: "Replies to approve, to write, or waiting to send.", on: p.queue === "reply", n: replyCount, d: null, sub: replyDrafts.length ? "To approve" : replyTurn.length ? "Being drafted" : "Queued", waiting: replyDrafts.length + replyTurn.length, go: () => goQueue("reply") },
    ...order.filter((key) => key !== "sent").map(cellOf),
  ];
  const field = cells.slice(0, -1), last = cells[cells.length - 1], cut = Math.ceil(field.length / 2);
  const before = COPY[order[order.length - 2] ?? "sent"].label.toLowerCase();
  const back = p.queue ? `queue=${p.queue}` : `stage=${stage}`;
  const lists: { title: string; note?: string; people: FunnelPerson[] }[] = p.queue === "first"
    ? [{ title: "Queued", note: "Approved first emails waiting to send.", people: queuePeople }]
    : p.queue === "reply"
      ? [
          { title: "Drafted", note: "Reply emails waiting for approval.", people: replyDrafts },
          { title: "Your turn", note: "They wrote. A reply draft is needed.", people: replyTurn },
          { title: "Queued", note: "Approved replies waiting to send.", people: queuedReplies },
        ]
      : groups;
  const shown = lists.filter((group) => group.people.length > 0);
  const approves = (draft: ReviewItem | undefined) => Boolean(draft) && (p.queue === "reply" ? draft?.intent === "reply" : !p.queue);

  return (
    <>
      {showing && <ReviewModal slug={p.slug} items={p.drafts} first={showing.first} onClose={() => { setReview(null); p.onReviewClose?.(); }} />}
      <Applicants slug={p.slug} people={p.applicants} />
      <div className="pipe-wrap">
        <div className="pipe">
          <div className="pipe-field">
            <div className="pipe-row">{field.slice(0, cut).map((cell, i) => <Tile key={cell.key} cell={cell} i={i} />)}</div>
            <div className="pipe-row">{field.slice(cut).map((cell, i) => <Tile key={cell.key} cell={cell} i={cut + i} />)}</div>
          </div>
          <Tile cell={last} i={field.length} tall before={before} />
        </div>
      </div>
      <div className="row g8" style={{ alignItems: "baseline", marginTop: 8 }}>
        <span className="h3">{p.queue === "reply" ? "Replies" : p.queue === "first" ? "First emails" : COPY[stage].label}</span>
        <span className="sm i3 tnum">{p.queue ? num(p.queue === "reply" ? replyDrafts.length + replyTurn.length + queuedReplies.length : queuePeople.length) : fraction(reached(stage), stage === "sent" ? onList : previous(stage))}</span>
      </div>
      {p.open && (
        <div className="card col" style={{ overflow: "hidden" }}>
          <div className="row between g12" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
            <span className="row g10" style={{ minWidth: 0 }}>
              <Face name={p.open.name} />
              <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{p.open.name}</span><span className="xs i3 ell">{p.open.handle}</span></span>
            </span>
            <Link className="btn sm quiet" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&${back}`}><Icon name="arrow-l" size={12} />Back</Link>
          </div>
          <div ref={mail} className="col g8" style={{ maxHeight: 380, overflow: "auto", padding: 14, background: "var(--tray)" }}>
            {!p.open.messages.length && <span className="sm i3">No emails yet</span>}
            {p.open.messages.map((message) => {
              const out = message.direction === "outbound";
              return (
                <div key={message.id} className="col g4" style={{ alignSelf: out ? "flex-end" : "flex-start", maxWidth: "82%", padding: "10px 12px", borderRadius: out ? "14px 14px 4px 14px" : "14px 14px 14px 4px", background: out ? "var(--tray-2)" : "#fff", boxShadow: out ? undefined : "0 0 0 1px var(--line)" }}>
                  <span className="xs i3">{out ? "Sent" : "Reply"} · {message.at}</span>
                  <span className="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.body}</span>
                </div>
              );
            })}
            {p.open.draft && (
              <div className="col g8" style={{ alignSelf: "flex-end", width: "82%", padding: "10px 12px", borderRadius: "14px 14px 4px 14px", background: "#fff", border: "1px dashed var(--ink-4)" }}>
                <span className="row between g8">
                  <span className="xs i3 ell">Draft · {p.open.draft.subject}</span>
                  <span className="pill amber" style={{ height: 20, fontSize: 11 }}>Waiting for you</span>
                </span>
                <span className="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{p.open.draft.body}</span>
                <button type="button" className="btn sm dark" style={{ alignSelf: "flex-end" }} onClick={() => setReview({ first: p.open!.draft!.id })}>Edit or approve</button>
              </div>
            )}
          </div>
          <Under>{openPerson?.action === "review_reply" && !openPerson.drafted && <ReplyForm slug={p.slug} personId={p.open.id} subject={p.open.subject} />}</Under>
          <Under><OpsForms slug={p.slug} personId={p.open.id} action={openPerson?.action ?? null} funnel={openPerson?.funnel ?? ""} address={openPerson?.address ?? null} /></Under>
        </div>
      )}
      {!shown.length ? (
        <div className="card col g8" style={{ padding: "40px 16px", alignItems: "center" }}>
          <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name={ICON[p.queue ?? stage]} size={16} color="#8B8883" /></span>
          <span className="sm i2">{p.queue === "reply" ? "No replies waiting" : p.queue === "first" ? "No first emails queued" : "No one here"}</span>
        </div>
      ) : (
        <div className="card col" style={{ overflow: "hidden" }}>
          {shown.map((group, g) => (
            <Fragment key={group.title}>
              <div className="row between g8" title={group.note} style={{ padding: "8px 14px", background: "var(--tray)", borderTop: g ? "1px solid var(--line)" : undefined }}>
                <span className="xs w5 i2">{group.title}</span>
                <span className="xs i3 tnum">{group.people.length}</span>
              </div>
              {group.people.map((person) => {
                const draft = draftFor.get(person.id);
                return (
                  <div key={person.id} className="row g12 hv" style={{ padding: "10px 14px", borderTop: "1px solid var(--line)" }}>
                    <Face name={person.name} />
                    <span className="col fill" style={{ minWidth: 0 }}>
                      <span className="row g6" style={{ minWidth: 0 }}><span className="sm w5 ell">{person.name}</span><span className="xs i3 ell">{person.handle}</span></span>
                      <span className="xs i3 ell">{draft && p.queue !== "first" ? `${draft.subject} · ${person.sentence}` : person.sentence}</span>
                    </span>
                    {approves(draft) && <button type="button" className="btn sm dark" onClick={() => setReview({ first: draft!.id })}>Approve</button>}
                    <Link className="btn sm quiet" href={`/brands/${p.slug}/creators/campaigns/${p.id}?tab=ops&${back}&reply=${person.id}`}>Open<Icon name="chev-r" size={12} /></Link>
                  </div>
                );
              })}
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}

/** A stage of the pipeline: its count, what the count is out of, and a bubble when something in it waits on you. The last stage stands tall. */
function Tile({ cell, i, tall, before }: { cell: Cell; i: number; tall?: boolean; before?: string }) {
  const share = cell.d ? Math.min(1, cell.n / cell.d) : 0;
  return (
    <button type="button" aria-pressed={cell.on} title={cell.hint} onClick={cell.go} className={`bt pt rise${cell.on ? " on" : ""}${tall ? " tall" : ""}`} style={{ ["--i" as string]: i }}>
      <span className="row between g8">
        <span className="l ell">{cell.label}</span>
        {cell.waiting > 0
          ? <span className="nb" role="img" aria-label={`${cell.waiting} waiting on you`}>{num(cell.waiting)}</span>
          : <Icon name={ICON[cell.key]} size={15} color={cell.on ? "rgba(255,255,255,.56)" : "#8B8883"} />}
      </span>
      {tall ? (
        <span className="col g8" style={{ alignItems: "center", margin: "auto 0", padding: "8px 0" }}>
          <Ring share={share} on={cell.on}>{num(cell.n)}</Ring>
          <span className="s tnum" style={{ textAlign: "center" }}>{cell.d ? `${cell.sub} of ${num(cell.d)} ${before}` : "\u00a0"}</span>
        </span>
      ) : (
        <>
          <span className="row" style={{ alignItems: "baseline", gap: 1 }}>
            <span className="bt-n" style={{ fontSize: 28, lineHeight: "34px" }}>{num(cell.n)}</span>
            {cell.d != null && <span className="d tnum">/{num(cell.d)}</span>}
          </span>
          <span className="s tnum">{cell.sub || "\u00a0"}</span>
          {cell.key !== "first" && cell.key !== "reply" && <span className="m"><span style={{ width: `${share * 100}%` }} /></span>}
        </>
      )}
    </button>
  );
}

/** The last stage as a ring: how many of the stage before it got there. */
function Ring({ share, on, children }: { share: number; on: boolean; children: React.ReactNode }) {
  const size = 84, w = 7, r = (size - w) / 2, c = 2 * Math.PI * r;
  return (
    <span style={{ position: "relative", width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={on ? "rgba(255,255,255,.18)" : "var(--tray-2)"} strokeWidth={w} />
        {share > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={on ? "#fff" : "var(--ink)"} strokeWidth={w} strokeLinecap="round" strokeDasharray={`${share * c} ${c}`} />}
      </svg>
      <span className="bt-n" style={{ fontSize: 28, lineHeight: "34px" }}>{children}</span>
    </span>
  );
}

const initials = (name: string) => name.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("") || "?";
function Face({ name }: { name: string }) {
  return <span aria-hidden style={{ width: 32, height: 32, borderRadius: 99, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--tray-2)", color: "var(--ink-2)", fontSize: 12, fontWeight: 600 }}>{initials(name)}</span>;
}

/** A form under the thread, with its own rule above it; nothing at all when the form has nothing to show. */
function Under({ children }: { children: React.ReactNode }) {
  return <div className="under col" style={{ padding: 14, borderTop: "1px solid var(--line)" }}>{children}</div>;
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
