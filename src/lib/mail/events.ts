import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { ingestMailAxiom } from "./axiom";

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
  const detail = input.detail ? input.detail.slice(0, 500) : null;
  try {
    await db.insert(E).values({
      step: input.step,
      ok: input.ok,
      mailboxId: input.mailboxId ?? null,
      brandId: input.brandId ?? null,
      campaignInfluencerId: input.campaignInfluencerId ?? null,
      jobId: input.jobId ?? null,
      httpStatus: input.httpStatus ?? null,
      detail,
    });
  } catch (error) {
    console.error("[mail-events]", error instanceof Error ? error.message : error);
  }
  await ingestMailAxiom([{
    kind: "event",
    step: input.step,
    ok: input.ok,
    mailboxId: input.mailboxId ?? null,
    brandId: input.brandId ?? null,
    campaignInfluencerId: input.campaignInfluencerId ?? null,
    jobId: input.jobId ?? null,
    httpStatus: input.httpStatus ?? null,
    detail,
  }]);
}

export async function withMailRun<T>(
  kind: "mail" | "mail_watch",
  trigger: "cron" | "local",
  fn: () => Promise<T>,
  detailOf?: (result: T) => Record<string, number>,
): Promise<T> {
  const [run] = await db.insert(R).values({ kind, trigger, status: "running" }).returning({ id: R.id });
  if (!run) throw new Error("mail run insert returned no row");
  await ingestMailAxiom([{ kind: "run", runKind: kind, trigger, status: "running", runId: run.id }]);
  try {
    const result = await fn();
    const detail = detailOf ? detailOf(result) : {};
    await db.update(R).set({
      status: "success",
      detail,
      error: null,
      finishedAt: new Date(),
    }).where(eq(R.id, run.id));
    await ingestMailAxiom([{ kind: "run", runKind: kind, trigger, status: "success", runId: run.id, ...detail }]);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.update(R).set({ status: "error", error: message.slice(0, 500), finishedAt: new Date() }).where(eq(R.id, run.id)).catch(() => undefined);
    await ingestMailAxiom([{ kind: "run", runKind: kind, trigger, status: "error", runId: run.id, error: message.slice(0, 500) }]);
    throw error;
  }
}
