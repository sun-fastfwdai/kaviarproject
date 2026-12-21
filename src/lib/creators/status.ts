import { readInboundReply } from "./inbound-read";

/**
 * The board column is not stored. It is read from the thread, the waiting draft,
 * the deal, the shipment, the posts, and the payment.
 */

export type Lifecycle =
  | "approved" | "outreach_sent" | "in_conversation" | "collecting_requirements"
  | "ready_to_ship" | "shipped" | "delivered" | "content_in_progress" | "content_in_review"
  | "posted" | "completed" | "declined" | "dropped";

export type Funnel = "not_contacted" | "awaiting_reply" | "accepted" | "shipped" | "delivered" | "posted" | "completed" | "closed";
export type ActionKind = "select" | "send_outreach" | "review_reply" | "ship" | "confirm_post" | "approve_payment";
export type StatusDetail = "silent" | "negotiating" | "verbal_yes" | "declined" | "dropped";

export const FUNNEL_ORDER: Funnel[] = ["awaiting_reply", "accepted", "shipped", "delivered", "posted", "completed", "closed"];

export const FUNNEL_LABEL: Record<Funnel, string> = {
  not_contacted: "Long list",
  awaiting_reply: "Awaiting reply",
  accepted: "Signed up",
  shipped: "Shipped",
  delivered: "Delivered",
  posted: "Posted",
  completed: "Completed",
  closed: "Closed",
};

const DAY = 86_400_000;
const STALE_REPLY_DAYS = 5;
const POST_CHECK_DAYS = 14;

export type MailLine = { direction: "inbound" | "outbound"; at: Date; body: string };
export type PendingDraft = { uiGroup: string; threadMode: string; createdAt: Date; focusKeys: string[] };
export type DealRow = { agreementStatus: string; formCompletedAt: Date | null };
export type ShipmentRow = { trackingNumber: string | null; carrier: string | null; deliveryStatus: string; deliveredAt: Date | null; address: unknown };
export type PostRow = { status: string; overdue: boolean; deadline: string | null };
export type PaymentRow = { status: string; amount: number };

export type PersonOps = {
  lifecycle: Lifecycle;
  sentence: string;
  funnel: Funnel;
  detail: StatusDetail | null;
  action: ActionKind | null;
  rowLabel: string;
  next: string;
  alert: boolean;
};

function daysSince(at: Date | null | undefined): number | null {
  if (!at) return null;
  const t = at.getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / DAY));
}

function lastOf(thread: MailLine[], direction: MailLine["direction"]): MailLine | null {
  for (let i = thread.length - 1; i >= 0; i -= 1) if (thread[i].direction === direction) return thread[i];
  return null;
}

type Built = {
  approval: string;
  contact: string;
  appliedAt: Date | null;
  thread: MailLine[];
  pending: PendingDraft | null;
  deal: DealRow | null;
  shipment: ShipmentRow | null;
  posts: PostRow[];
  payment: PaymentRow | null;
  ships: boolean;
  lifecycle: Lifecycle;
  sentence: string;
};

function deriveLifecycle(input: Omit<Built, "lifecycle" | "sentence">): { lifecycle: Lifecycle; sentence: string } {
  const { thread, pending, deal, shipment, posts, payment, ships } = input;
  const paymentStatus = payment?.status ?? "not_due";
  const declined = deal?.agreementStatus === "declined" || deal?.agreementStatus === "unsubscribed";
  const formIn = Boolean(deal?.formCompletedAt);
  const last = thread.at(-1) ?? null;
  const weSentLast = last?.direction === "outbound";
  const inbound = lastOf(thread, "inbound");
  const read = inbound ? readInboundReply(inbound.body) : "unclear";
  const saidYes = deal?.agreementStatus === "agreed" || deal?.agreementStatus === "verbally_agreed" || read === "accepted";

  if (posts.length > 0 && posts.every((p) => p.status === "posted")) {
    if (paymentStatus === "paid") return { lifecycle: "completed", sentence: "All deliverables posted · paid" };
    if (paymentStatus === "due") return { lifecycle: "posted", sentence: `Posted · payment of $${payment?.amount ?? 0} due` };
    return { lifecycle: "posted", sentence: "All deliverables posted" };
  }
  if (ships && shipment?.deliveryStatus === "delivered") return { lifecycle: "delivered", sentence: "Product received · content window started" };
  if (ships && shipment?.trackingNumber) return { lifecycle: "shipped", sentence: `In transit · ${shipment.carrier ?? "carrier"} ${shipment.trackingNumber}` };
  if (input.approval === "dropped") return { lifecycle: "dropped", sentence: "Removed from the campaign" };
  if (input.contact === "bounced") return { lifecycle: "dropped", sentence: "Email bounced · this address does not exist" };
  if (input.contact === "declined" || declined || (read === "declined" && !weSentLast && !formIn && deal?.agreementStatus !== "agreed")) {
    return { lifecycle: "declined", sentence: deal?.agreementStatus === "unsubscribed" ? "Unsubscribed — do not contact" : "Declined the collaboration" };
  }
  if (posts.some((p) => p.status === "submitted")) return { lifecycle: "content_in_review", sentence: "Draft submitted · waiting for your review" };
  if (posts.length > 0) {
    const overdue = posts.some((p) => p.overdue && p.status !== "posted");
    return {
      lifecycle: "content_in_progress",
      sentence: overdue ? "Past content deadline · follow-up needed" : posts.some((p) => p.status === "approved") ? "Draft approved · waiting for the live post" : "Producing content",
    };
  }
  if (!ships && formIn) return { lifecycle: "content_in_progress", sentence: "Signed up · producing content" };
  if (formIn) return { lifecycle: "collecting_requirements", sentence: "Signup complete · preparing shipment" };
  if (saidYes && !weSentLast) return { lifecycle: "collecting_requirements", sentence: "Said yes · waiting for the signup form" };
  if (read === "will_complete" && !weSentLast) return { lifecycle: "outreach_sent", sentence: "They said they will fill the form" };
  if (input.contact === "replied" && !weSentLast) {
    return {
      lifecycle: "in_conversation",
      sentence: pending ? "Reply draft waiting for approval" : read === "question" ? "Asked a question · draft the answer" : read === "counter" ? "Countered · decide whether to take it" : "Replied · waiting for the next cycle",
    };
  }
  if (input.contact === "replied" || input.contact === "contacted") {
    const sent = lastOf(thread, "outbound");
    const days = daysSince(sent?.at);
    return { lifecycle: "outreach_sent", sentence: pending ? "Follow-up draft waiting for approval" : days != null ? `Awaiting reply · day ${days}` : "Awaiting reply" };
  }
  return { lifecycle: "approved", sentence: pending ? "First outreach draft ready for review" : "Approved · no draft staged yet" };
}

function signedUp(b: Built): boolean {
  return b.deal?.agreementStatus === "agreed" || Boolean(b.deal?.formCompletedAt);
}

function funnelOf(b: Built): Funnel {
  if (b.lifecycle === "completed") return "completed";
  if (b.posts.some((p) => p.status === "posted")) return "posted";
  if (b.shipment?.deliveryStatus === "delivered") return "delivered";
  if (b.shipment?.trackingNumber) return "shipped";
  if (b.lifecycle === "dropped" || b.lifecycle === "declined") return "closed";
  if (signedUp(b)) return "accepted";
  if (b.thread.some((m) => m.direction === "outbound")) return "awaiting_reply";
  return "not_contacted";
}

function detailOf(b: Built, funnel: Funnel): StatusDetail | null {
  if (funnel === "closed") return b.approval === "dropped" || b.contact === "bounced" ? "dropped" : "declined";
  if (funnel !== "awaiting_reply") return null;
  if (b.deal?.agreementStatus === "verbally_agreed") return "verbal_yes";
  return lastOf(b.thread, "inbound") ? "negotiating" : "silent";
}

function removed(b: Built): boolean {
  return b.approval === "dropped" || b.contact === "bounced" || b.lifecycle === "dropped" || b.lifecycle === "declined" || b.contact === "declined" || b.deal?.agreementStatus === "declined" || b.deal?.agreementStatus === "unsubscribed";
}

function refused(b: Built): boolean {
  return b.contact === "declined" || b.lifecycle === "declined" || b.deal?.agreementStatus === "declined" || b.deal?.agreementStatus === "unsubscribed";
}

function postCheck(b: Built): { label: string; next: string; alert: boolean } | null {
  const open = b.posts.filter((p) => p.status !== "posted");
  if (!open.length) return null;
  const started = b.ships ? b.shipment?.deliveryStatus === "delivered" : signedUp(b);
  if (!started) return null;
  const submitted = open.some((p) => p.status === "submitted");
  const overdue = open.some((p) => p.overdue);
  const waited = daysSince(b.shipment?.deliveredAt);
  const longEnough = open.every((p) => !p.deadline) && waited != null && waited >= POST_CHECK_DAYS;
  if (!submitted && !overdue && !longEnough) return null;
  return {
    label: submitted ? "Check link" : "Check post",
    next: submitted ? "Your turn — they sent a link. Check it's live and save it." : overdue ? "Your turn — past the deadline. Check whether it's live and add the link." : `Your turn — ${waited} days since delivery. Check whether it's live and add the link.`,
    alert: overdue,
  };
}

/** One person, one column, one sentence. */
export function deriveCreatorOps(input: Omit<Built, "lifecycle" | "sentence">): PersonOps {
  const life = deriveLifecycle(input);
  const b: Built = { ...input, ...life };
  const funnel = funnelOf(b);
  const detail = detailOf(b, funnel);
  const inbound = lastOf(b.thread, "inbound");
  const draft = b.pending;
  const shipping = draft?.focusKeys.includes("shipping_update") === true;
  const droppedAsk = Boolean(draft && draft.uiGroup !== "first_touch" && !refused(b) && (b.approval === "dropped" || b.lifecycle === "dropped"));
  const replyAfterShip = b.lifecycle === "shipped" && b.thread.at(-1)?.direction === "inbound" && !refused(b);

  let action: ActionKind | null = null;
  let rowLabel = FUNNEL_LABEL[funnel];
  let next = b.sentence;
  let alert = false;

  const blocked = removed(b) && !droppedAsk && !replyAfterShip;
  if (!blocked && draft) {
    const first = draft.uiGroup === "first_touch" && !shipping;
    action = first ? "send_outreach" : "review_reply";
    rowLabel = shipping ? "Shipping" : first ? "Approve send" : "Review email";
    next = "Your turn — review this email and decide whether to send it.";
  } else if (!blocked && b.appliedAt && b.approval === "pending" && b.thread.length === 0 && !draft && !b.deal) {
    action = "select";
    rowLabel = "Review application";
    next = "Your turn — applied through the form. Decide whether to add them.";
  } else if (!blocked && !signedUp(b) && b.lifecycle === "collecting_requirements") {
    action = "review_reply";
    rowLabel = "Said yes";
    next = "Your turn — they said yes. Answer them: the sign-up link goes out with the reply.";
  } else if (!blocked && b.lifecycle === "in_conversation") {
    const read = inbound ? readInboundReply(inbound.body) : "unclear";
    action = "review_reply";
    rowLabel = "Reply needed";
    next = read === "question" ? "Your turn — they asked a question. A reply draft is needed." : read === "counter" ? "Your turn — they countered. Decide whether to accept." : "Your turn — they replied. Decide whether to accept the terms.";
  } else if (!blocked && replyAfterShip) {
    action = "review_reply";
    rowLabel = "Reply needed";
    next = "Your turn — they wrote after the parcel shipped. A reply draft is needed.";
  } else if (!blocked && b.ships && signedUp(b) && b.shipment?.address != null && !b.shipment.trackingNumber) {
    action = "ship";
    rowLabel = "Enter tracking";
    next = "Your turn — address is in. Ship it and add tracking.";
  } else if (!blocked) {
    const check = postCheck(b);
    if (check) {
      action = "confirm_post";
      rowLabel = check.label;
      next = check.next;
      alert = check.alert;
    } else if ((b.payment?.status ?? "not_due") === "due") {
      action = "approve_payment";
      rowLabel = "Pay";
      next = `Your turn — they posted. Pay $${b.payment?.amount ?? 0}.`;
    }
  }

  if (!action) {
    const outbound = lastOf(b.thread, "outbound");
    if (funnel === "awaiting_reply") {
      const days = daysSince(outbound?.at);
      alert = days != null && days >= STALE_REPLY_DAYS;
      next = alert ? `Waiting — no reply for ${days} days.` : "Waiting — the ball is in their court.";
    } else if (funnel === "not_contacted") next = "Waiting — a draft shows up when their send slot comes.";
    else if (funnel === "accepted") next = b.ships ? "Waiting — moves to shipping once the address and form are in." : "Waiting — signed up. Filming.";
    else if (funnel === "shipped") next = "Waiting — in transit. Production starts on delivery.";
    else if (funnel === "delivered") next = "Waiting — product received. Filming.";
    else if (funnel === "posted") next = "Waiting — posted.";
    else if (funnel === "completed") next = "Done. Posted and paid.";
    else next = b.contact === "bounced" ? "Done. The email address does not exist." : b.approval === "dropped" ? "Done. Dropped from the campaign." : b.deal?.agreementStatus === "unsubscribed" ? "Done. They asked us to stop writing." : "Done. Declined.";
    rowLabel = FUNNEL_LABEL[funnel];
  }

  return { lifecycle: b.lifecycle, sentence: b.sentence, funnel, detail, action, rowLabel, next, alert };
}
