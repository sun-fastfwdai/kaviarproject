import { randomBytes } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";

const LOCK = join(tmpdir(), "kaviar-mail-test.lock");
let lockFd: number | null = null;

function localUrl(): string | undefined {
  try {
    return readFileSync(".env.local", "utf8").match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, "");
  } catch {
    return undefined;
  }
}

export const MAIL_DB = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL ?? localUrl() ?? "postgres://localhost:5432/kaviar";

export function mailEnv() {
  process.env.DATABASE_URL = MAIL_DB;
  process.env.TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  process.env.GMAIL_PUSH_SECRET = "test-push-secret";
  process.env.SESSION_SECRET ??= "test-session-secret-not-a-real-session-secret";
  process.env.LOCAL_MAIL_DIR ??= mkdtempSync(join(tmpdir(), "kaviar-mail-"));
  delete process.env.AXIOM_TOKEN;
  delete process.env.AXIOM_DATASET;
  delete process.env.AXIOM_URL;
}

/** Mail drain sends every due job, so these files must not run against the same database at once. */
export async function lockMailTests(): Promise<void> {
  const started = Date.now();
  while (lockFd == null) {
    try {
      lockFd = openSync(LOCK, "wx");
    } catch {
      if (Date.now() - started > 30_000) throw new Error("Timed out waiting for the mail test lock");
      await new Promise((done) => setTimeout(done, 40));
    }
  }
}

export function unlockMailTests(): void {
  if (lockFd == null) return;
  closeSync(lockFd);
  lockFd = null;
  try { unlinkSync(LOCK); } catch { /* another waiter may already have taken it */ }
}

export async function loadMailMods() {
  mailEnv();
  return {
    db: await import("@/lib/db"),
    queue: await import("@/lib/mail/queue"),
    inbound: await import("@/lib/mail/inbound"),
    tokens: await import("@/lib/mail/tokens"),
    status: await import("@/lib/mail/status"),
    local: await import("@/lib/mail/localGmail"),
    crypto: await import("@/lib/crypto"),
  };
}

export async function seedConversation(m: Awaited<ReturnType<typeof loadMailMods>>, tag: string, opts: { scope?: string; email?: string } = {}) {
  const { db, schema } = m.db;
  const [brand] = await db.insert(schema.brands).values({ slug: `mail-${tag}`, name: `Mail ${tag}`, timezone: "UTC" }).returning();
  const [box] = await db.insert(schema.emailConnections).values({
    email: opts.email ?? `box-${tag}@local.test`,
    accessToken: "local",
    refreshToken: "local",
    scope: opts.scope ?? "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly",
    status: "connected",
  }).returning();
  await db.insert(schema.brandOutreachMailboxes).values({ brandId: brand.id, emailConnectionId: box.id });
  const [person] = await db.insert(schema.influencers).values({
    handle: `creator-${tag}`, platform: "tiktok", name: "Test Creator", email: `si.choi85+${tag}@gmail.com`,
  }).returning();
  const [campaign] = await db.insert(schema.kayCampaigns).values({ brandId: brand.id, name: `Campaign ${tag}`, stage: "live" }).returning();
  const [ci] = await db.insert(schema.campaignInfluencers).values({ campaignId: campaign.id, influencerId: person.id }).returning();
  return { brand, box, person, campaign, ci };
}

export async function cleanupConversation(m: Awaited<ReturnType<typeof loadMailMods>>, ids: { brandId: string; boxId: string; personId: string }) {
  const { db, schema } = m.db;
  await db.delete(schema.mailEvents).where(eq(schema.mailEvents.mailboxId, ids.boxId));
  await db.delete(schema.brands).where(eq(schema.brands.id, ids.brandId));
  await db.delete(schema.emailConnections).where(eq(schema.emailConnections.id, ids.boxId));
  await db.delete(schema.influencers).where(eq(schema.influencers.id, ids.personId));
}
