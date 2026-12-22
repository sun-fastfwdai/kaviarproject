"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireTeam } from "@/lib/auth";
import { BURST_MAX, BURST_MIN, DAILY_MAX, DAILY_MIN, EVERY_MAX, EVERY_MIN, whole } from "@/lib/mail/data";
import { localInfraEnabled } from "@/lib/localInfra";
import { GMAIL_SCOPE } from "@/lib/mail/gmail";

const fresh = (slug?: string) => {
  revalidatePath("/mail");
  if (slug) revalidatePath(`/mail/${slug}`);
};

async function brandId(slug: string): Promise<string | null> {
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(and(eq(schema.brands.slug, slug), isNull(schema.brands.deletedAt))).limit(1);
  return b?.id ?? null;
}

export async function saveMailLimits(form: FormData): Promise<{ ok: true } | { error: string }> {
  await requireTeam();
  const slug = String(form.get("slug") ?? "");
  const id = await brandId(slug);
  const daily = whole(form.get("daily"), DAILY_MIN, DAILY_MAX);
  const every = whole(form.get("every"), EVERY_MIN, EVERY_MAX);
  const burst = whole(form.get("burst"), BURST_MIN, BURST_MAX);
  if (!id) return { error: "That brand is no longer here." };
  if (daily == null) return { error: "Per day must be a whole number from 1." };
  if (burst == null) return { error: "Emails each window must be a whole number from 1 to 50." };
  if (every == null) return { error: "Minutes between must be a whole number from 1 to 60." };
  await db.update(schema.brands).set({ dailySendLimit: daily, sendEveryMinutes: every, sendsPerBurst: burst }).where(eq(schema.brands.id, id));
  fresh(slug);
  return { ok: true };
}

export async function assignMailbox(form: FormData): Promise<void> {
  await requireTeam();
  const slug = String(form.get("slug") ?? "");
  const connectionId = String(form.get("connection") ?? "");
  const id = await brandId(slug);
  const [box] = await db.select({ id: schema.emailConnections.id, status: schema.emailConnections.status }).from(schema.emailConnections).where(eq(schema.emailConnections.id, connectionId)).limit(1);
  if (!id || !box || box.status !== "connected") return;
  await db.insert(schema.brandOutreachMailboxes).values({ brandId: id, emailConnectionId: box.id }).onConflictDoNothing();
  fresh(slug);
}

export async function unassignMailbox(form: FormData): Promise<void> {
  await requireTeam();
  const slug = String(form.get("slug") ?? "");
  const connectionId = String(form.get("connection") ?? "");
  const id = await brandId(slug);
  if (!id) return;
  await db.delete(schema.brandOutreachMailboxes).where(and(eq(schema.brandOutreachMailboxes.brandId, id), eq(schema.brandOutreachMailboxes.emailConnectionId, connectionId)));
  fresh(slug);
}

/** Add a placeholder mailbox for the local disk stand-in. Deployments refuse this. */
export async function addLocalMailbox(form: FormData): Promise<void> {
  await requireTeam();
  if (!localInfraEnabled()) return;
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return;
  const values = {
    provider: "google" as const,
    status: "connected",
    accessToken: "local",
    refreshToken: "local",
    scope: GMAIL_SCOPE,
    updatedAt: new Date(),
  };
  await db.insert(schema.emailConnections).values({ email, ...values }).onConflictDoUpdate({ target: schema.emailConnections.email, set: values });
  fresh();
}

/** Revoke the address and drop every brand it was assigned to. */
export async function disconnectMailbox(form: FormData): Promise<void> {
  await requireTeam();
  const connectionId = String(form.get("connection") ?? "");
  await db.delete(schema.brandOutreachMailboxes).where(eq(schema.brandOutreachMailboxes.emailConnectionId, connectionId));
  await db.update(schema.emailConnections).set({ status: "revoked", updatedAt: new Date() }).where(eq(schema.emailConnections.id, connectionId));
  fresh();
}
