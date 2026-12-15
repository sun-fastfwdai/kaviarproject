import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";

const Deal = schema.campaignInfluencerDeals;

export type DealPatch = {
  agreementStatus?: "none" | "negotiating" | "verbally_agreed" | "agreed" | "declined" | "unsubscribed";
  offeredCompensation?: unknown;
  negotiatedCompensation?: unknown;
  formUrl?: string | null;
  formSentAt?: Date | null;
  formCompletedAt?: Date | null;
  timelineOk?: boolean | null;
  timelineNote?: string | null;
  callScheduledAt?: Date | string | null;
  metadata?: unknown;
};

const AGREEMENTS = new Set(["none", "negotiating", "verbally_agreed", "agreed", "declined", "unsubscribed"]);

/** Unsubscribe and an explicit timeline refusal are recorded and not emailed. */
export function isNoEmailPatch(patch: DealPatch | null | undefined): boolean {
  if (!patch) return false;
  return patch.agreementStatus === "unsubscribed" || patch.timelineOk === false;
}

export function asDealPatch(value: unknown): DealPatch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const patch = value as DealPatch;
  if (patch.agreementStatus && !AGREEMENTS.has(patch.agreementStatus)) return null;
  return patch;
}

/** Write a proposed patch onto the deal. A signed-up creator is not walked back to negotiating. */
export async function applyDealPatch(campaignInfluencerId: string, patch: DealPatch): Promise<void> {
  if (patch.agreementStatus && !AGREEMENTS.has(patch.agreementStatus)) throw new Error("That agreement status is not valid.");
  const [existing] = await db.select({ agreement: Deal.agreementStatus, metadata: Deal.metadata }).from(Deal).where(eq(Deal.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const downgrade = existing?.agreement === "agreed" && patch.agreementStatus && patch.agreementStatus !== "agreed" && patch.agreementStatus !== "declined" && patch.agreementStatus !== "unsubscribed";
  let metadata = patch.metadata;
  if (patch.callScheduledAt !== undefined) {
    const base = (patch.metadata && typeof patch.metadata === "object" && !Array.isArray(patch.metadata) ? patch.metadata : existing?.metadata ?? {}) as Record<string, unknown>;
    metadata = { ...base, callScheduledAt: patch.callScheduledAt instanceof Date ? patch.callScheduledAt.toISOString() : patch.callScheduledAt };
  }
  const values = {
    ...(patch.agreementStatus && !downgrade ? { agreementStatus: patch.agreementStatus } : {}),
    ...(patch.offeredCompensation !== undefined ? { offeredCompensation: patch.offeredCompensation } : {}),
    ...(patch.negotiatedCompensation !== undefined ? { negotiatedCompensation: patch.negotiatedCompensation } : {}),
    ...(patch.formUrl !== undefined ? { formUrl: patch.formUrl } : {}),
    ...(patch.formSentAt !== undefined ? { formSentAt: patch.formSentAt } : {}),
    ...(patch.formCompletedAt !== undefined ? { formCompletedAt: patch.formCompletedAt } : {}),
    ...(patch.timelineOk !== undefined ? { timelineOk: patch.timelineOk } : {}),
    ...(patch.timelineNote !== undefined ? { timelineNote: patch.timelineNote } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    updatedAt: new Date(),
  };
  if (existing) await db.update(Deal).set(values).where(eq(Deal.campaignInfluencerId, campaignInfluencerId));
  else await db.insert(Deal).values({ campaignInfluencerId, ...values });
}
