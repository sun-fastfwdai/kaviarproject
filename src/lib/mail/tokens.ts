import "server-only";
import { createDecipheriv, createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { decrypt, encrypt } from "../crypto";
import { env } from "../env";
import { localInfraEnabled } from "../localInfra";
import { recordMailEvent } from "./events";

const C = schema.emailConnections;

/** Kay stores mailbox tokens as v1:iv:tag:ciphertext, JSON-wrapped, with its own key. */
function openKayToken(sealed: string): string | null {
  const parts = sealed.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const raw = process.env.FIELD_ENCRYPTION_KEY?.trim();
  const key = raw ? Buffer.from(raw, "base64") : createHash("sha256").update("seedling-local-dev-key").digest();
  if (key.length !== 32) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain) as unknown;
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function openToken(sealed: string): string {
  if (sealed.startsWith("v1.")) return decrypt(sealed);
  const kay = openKayToken(sealed);
  if (kay) return kay;
  throw new Error("Gmail sign-in has expired. Connect the mailbox again.");
}

/** A live Gmail access token for this mailbox. Refreshes when the stored one is about to expire. */
export async function gmailAccess(connectionId: string): Promise<{ token: string; email: string }> {
  const [conn] = await db.select().from(C).where(eq(C.id, connectionId)).limit(1);
  if (!conn || conn.status !== "connected") throw new Error("That mailbox is not connected");
  if (localInfraEnabled()) return { token: "local-infra-access-token", email: conn.email };
  if (conn.expiresAt && conn.accessToken && conn.expiresAt.getTime() > Date.now() + 120_000) {
    return { token: openToken(conn.accessToken), email: conn.email };
  }
  if (!conn.refreshToken) {
    const message = "Gmail sign-in has expired. Connect the mailbox again.";
    await db.update(C).set({ lastTokenError: message, updatedAt: new Date() }).where(eq(C.id, conn.id));
    await recordMailEvent({ step: "token.refresh.failed", ok: false, mailboxId: conn.id, detail: message });
    throw new Error(message);
  }
  if (!env.googleConfigured()) throw new Error("Google sign-in is not configured");
  const { clientId, clientSecret } = env.google();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: openToken(conn.refreshToken), grant_type: "refresh_token" }),
    cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok || body.error) {
    const message = `Gmail refresh failed: ${body.error_description ?? body.error ?? res.status}`;
    await db.update(C).set({ lastTokenError: message.slice(0, 500), updatedAt: new Date() }).where(eq(C.id, conn.id));
    await recordMailEvent({ step: "token.refresh.failed", ok: false, mailboxId: conn.id, httpStatus: res.status, detail: message });
    throw new Error(message);
  }
  const expiresAt = new Date(Date.now() + (body.expires_in ?? 3600) * 1000);
  await db.update(C).set({ accessToken: encrypt(body.access_token), expiresAt, lastTokenError: null, updatedAt: new Date() }).where(eq(C.id, conn.id));
  await recordMailEvent({ step: "token.refresh.ok", ok: true, mailboxId: conn.id });
  return { token: body.access_token as string, email: conn.email };
}
