/**
 * Whether a draft should exist, and which board group it sits in.
 * Silence (we sent last) is not a draft. An inbound with no draft stays Reply needed.
 */

export type SnapshotStatus = "missing" | "pending" | "done" | "na";
export type SnapshotItem = { status: SnapshotStatus; value?: unknown };
export type SnapshotKey =
  | "campaign_requirements"
  | "compensation_offer"
  | "negotiated_compensation"
  | "agreement_status"
  | "signup_form_sent"
  | "signup_form_completed"
  | "address_received"
  | "participant_info"
  | "can_meet_timeline"
  | "call_scheduled";

export type DealSnapshot = {
  items: Record<SnapshotKey, SnapshotItem>;
  thread: { outboundCount: number; inboundCount: number; lastOutboundAt: Date | null; lastInboundAt: Date | null };
};

export type UiGroup = "first_touch" | "call" | "negotiate" | "form" | "address" | "timeline" | "close" | "general";

export type Objective = {
  intent: "first_touch" | "follow_up";
  goal: string;
  focusKeys: string[];
  uiGroup: UiGroup;
  priority: 1 | 2 | 3 | 4 | 5;
  awaitingCreator: boolean;
};

export const UI_GROUP_LABEL: Record<UiGroup, string> = {
  first_touch: "First email",
  call: "Call",
  negotiate: "Negotiation",
  form: "Signup form",
  address: "Address",
  timeline: "Timeline",
  close: "Wrap-up",
  general: "Emails to review",
};

const SHIPPING_UPDATE = "shipping_update";

/** The note written when a tracking number is saved. Approval sends it. */
export function shippingUpdateObjective(): Objective {
  return { intent: "follow_up", goal: "Send the carrier tracking link", focusKeys: [SHIPPING_UPDATE], uiGroup: "general", priority: 2, awaitingCreator: false };
}

function cash(value: unknown): number | null {
  if (typeof value === "number" && value > 0) return value;
  if (value && typeof value === "object" && "fee" in value) {
    const fee = (value as { fee?: unknown }).fee;
    return typeof fee === "number" && fee > 0 ? fee : null;
  }
  return null;
}

export type PlaybookId = "product_seeding" | "affiliate" | "paid_direct" | "paid_collab_call";

/** Same facts in, same objective out. Null means there is nothing to ask. */
export function resolveObjective(snapshot: DealSnapshot, playbook: PlaybookId = "product_seeding"): Objective | null {
  const { items, thread } = snapshot;
  const replyWaiting = thread.lastInboundAt != null && (thread.lastOutboundAt == null || thread.lastInboundAt > thread.lastOutboundAt);
  if (items.agreement_status.status === "na" && items.agreement_status.value === "unsubscribed") return null;
  if (items.agreement_status.status === "na") {
    return { intent: "follow_up", goal: "Politely close the conversation", focusKeys: ["agreement_status"], uiGroup: "close", priority: 5, awaitingCreator: false };
  }

  const isFirstTouch = thread.outboundCount === 0;
  const timelineConflict = items.can_meet_timeline.status === "pending";
  const agreementOpen = items.agreement_status.status !== "done";
  const callOpen = playbook === "paid_collab_call" && items.call_scheduled.status !== "done";
  const formCompleted = items.signup_form_completed.status === "done";
  const paysCash = cash(items.compensation_offer.value) != null;
  const focusKeys: string[] = [];
  const goals: string[] = [];

  if (agreementOpen) {
    if (callOpen && !isFirstTouch) {
      focusKeys.push("call_scheduled");
      goals.push("get an intro call booked");
    }
    focusKeys.push("agreement_status");
    const paid = playbook === "paid_collab_call" || playbook === "paid_direct";
    if (!isFirstTouch && (paid || paysCash) && items.negotiated_compensation.status !== "done") focusKeys.push("negotiated_compensation");
    goals.push(isFirstTouch ? "introduce the campaign and what the creator receives" : paid || paysCash ? "reach agreement on compensation and participation" : "find out whether they want to take part");
  }
  if (!formCompleted && !isFirstTouch) {
    const justSaidYes = items.agreement_status.value === "verbally_agreed";
    if (items.signup_form_sent.status !== "done") {
      focusKeys.push("signup_form_sent");
      goals.push(justSaidYes ? "thank them for saying yes and get the signup form filled" : "get the signup form filled");
    } else {
      focusKeys.push("signup_form_completed");
      goals.push(justSaidYes ? "thank them for saying yes and nudge to complete the signup form" : "nudge to complete the signup form");
    }
  }
  if (formCompleted) {
    if (items.address_received.status !== "done" && items.address_received.status !== "na") {
      focusKeys.push("address_received");
      goals.push("collect a valid shipping address");
    }
    if (items.participant_info.status !== "done" && items.participant_info.status !== "na") {
      focusKeys.push("participant_info");
      goals.push("complete the remaining participant details");
    }
    if (items.can_meet_timeline.status === "missing") {
      focusKeys.push("can_meet_timeline");
      goals.push("confirm the posting timeline");
    }
  }
  if (timelineConflict && !focusKeys.includes("can_meet_timeline")) {
    focusKeys.push("can_meet_timeline");
    goals.push("work out a posting window that fits them");
  }
  if (!focusKeys.length) return null;
  if (isFirstTouch) focusKeys.unshift("compensation_offer", "campaign_requirements");

  const uiGroup: UiGroup = isFirstTouch
    ? "first_touch"
    : timelineConflict
      ? "timeline"
      : focusKeys.includes("call_scheduled")
        ? "call"
        : agreementOpen
          ? "negotiate"
          : focusKeys.includes("signup_form_sent") || focusKeys.includes("signup_form_completed")
            ? "form"
            : focusKeys.includes("address_received") || focusKeys.includes("participant_info")
              ? "address"
              : "timeline";
  const priority: Objective["priority"] = replyWaiting || timelineConflict ? 1 : isFirstTouch ? 3 : uiGroup === "form" && items.signup_form_sent.status === "done" ? 4 : 2;
  return {
    intent: isFirstTouch ? "first_touch" : "follow_up",
    goal: goals.join(" + "),
    focusKeys,
    uiGroup,
    priority,
    awaitingCreator: !isFirstTouch && !agreementOpen && !timelineConflict,
  };
}

/** We spoke last. No chase draft. The row stays Awaiting reply. */
export function weSpokeLast(snapshot: DealSnapshot): boolean {
  const { lastOutboundAt, lastInboundAt, outboundCount } = snapshot.thread;
  if (outboundCount === 0) return false;
  if (!lastOutboundAt) return false;
  return !lastInboundAt || lastOutboundAt >= lastInboundAt;
}

export type DealFacts = {
  agreement: string | null;
  formSentAt: Date | null;
  formCompletedAt: Date | null;
  timelineOk: boolean | null;
  offered: unknown;
  negotiated: unknown;
  address: unknown;
  ships: boolean;
};

const item = (status: SnapshotStatus, value?: unknown): SnapshotItem => ({ status, ...(value !== undefined ? { value } : {}) });

/** Project the deal and the thread into the snapshot resolveObjective reads. */
export function snapshotFrom(facts: DealFacts, thread: DealSnapshot["thread"]): DealSnapshot {
  const agreement = facts.agreement ?? "none";
  const unsubscribed = agreement === "unsubscribed";
  const declined = agreement === "declined" || unsubscribed;
  const agreed = agreement === "agreed" || Boolean(facts.formCompletedAt);
  const addressNa = !facts.ships;
  return {
    thread,
    items: {
      campaign_requirements: item("done"),
      compensation_offer: item(facts.offered == null ? "missing" : "done", facts.offered),
      negotiated_compensation: item(facts.negotiated == null ? "missing" : "done", facts.negotiated),
      agreement_status: item(declined ? "na" : agreed ? "done" : agreement === "none" ? "missing" : "pending", agreement),
      signup_form_sent: item(facts.formSentAt ? "done" : "missing"),
      signup_form_completed: item(facts.formCompletedAt ? "done" : "missing"),
      address_received: item(addressNa ? "na" : facts.address ? "done" : "missing"),
      participant_info: item(facts.formCompletedAt ? "done" : "missing"),
      can_meet_timeline: item(facts.timelineOk === false ? "pending" : facts.timelineOk === true ? "done" : "missing"),
      call_scheduled: item("missing"),
    },
  };
}
