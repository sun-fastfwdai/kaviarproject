import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";

const R = schema.mailRuns;
const E = schema.mailEvents;

export type MailEventInput = {
  step: string;
  ok: boolean;
  mailboxId?: string | null;
  brandId?: string | null;
  campaignInfluencerId?: string | null;
  jobId?: string | null;
  httpStatus?: number | null;
  detail?: string | null;
};

/** Write one step. A failed write must not fail the send or the receive. */
export async function recordMailEvent(input: MailEventInput): Promise<void> {
  try {
    await db.insert(E).values({
      step: input.step,
      ok: input.ok,
      mailboxId: input.mailboxId ?? null,
      brandId: input.brandId ?? null,
      campaignInfluencerId: input.campaignInfluencerId ?? null,
      jobId: input.jobId ?? null,
      httpStatus: input.httpStatus ?? null,
      detail: input.detail ? input.detail.slice(0, 500) : null,
    });
  } catch (error) {
    console.error("[mail-events]", error instanceof Error ? error.message : error);
  }
}

export async function withMailRun<T>(
  kind: "mail" | "mail_watch",
  trigger: "cron" | "local",
  fn: () => Promise<T>,
  detailOf?: (result: T) => Record<string, number>,
): Promise<T> {
  const [run] = await db.insert(R).values({ kind, trigger, status: "running" }).returning({ id: R.id });
  try {
    const result = await fn();
    await db.update(R).set({
      status: "success",
      detail: detailOf ? detailOf(result) : {},
      error: null,
      finishedAt: new Date(),
    }).where(eq(R.id, run.id));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.update(R).set({ status: "error", error: message.slice(0, 500), finishedAt: new Date() }).where(eq(R.id, run.id)).catch(() => undefined);
    throw error;
  }
}
