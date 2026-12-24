import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "../db";

const Sessions = schema.gatewaySessions;
const Messages = schema.gatewayMessages;

const C = schema.kayCampaigns;
const M = schema.members;

/** The member both the tick and the campaign chat speak as. One session per campaign. */
export async function campaignActor(campaignId: string): Promise<string | null> {
  const [camp] = await db.select({ createdBy: C.createdBy }).from(C).where(eq(C.id, campaignId)).limit(1);
  if (!camp) return null;
  if (camp.createdBy) return camp.createdBy;
  const [owner] = await db.select({ id: M.id }).from(M).where(eq(M.role, "owner")).orderBy(asc(M.createdAt)).limit(1);
  return owner?.id ?? null;
}

/** Hermes session key for the campaign actor. The Python process builds the same string. */
export function campaignSessionKey(userId: string, campaignId: string): string {
  return `ascent:cm:http:user:${userId}:${campaignId}`;
}

export type ChatLine = { role: "user" | "assistant"; text: string };

/** The campaign actor's thread. Tick markers stay out of the window. The Python process wrote these rows. */
export async function campaignChat(campaignId: string): Promise<ChatLine[]> {
  const actor = await campaignActor(campaignId);
  if (!actor) return [];
  const [session] = await db.select({ sessionId: Sessions.sessionId }).from(Sessions).where(eq(Sessions.sessionKey, campaignSessionKey(actor, campaignId))).limit(1);
  if (!session) return [];
  // The newest forty, shown oldest first: a long campaign's window ends on what was said last.
  const rows = await db.select({ role: Messages.role, content: Messages.content }).from(Messages).where(eq(Messages.sessionId, session.sessionId)).orderBy(desc(Messages.createdAt)).limit(40);
  return rows.reverse().flatMap((row) => {
    if ((row.role !== "user" && row.role !== "assistant") || row.content.startsWith("[tick:")) return [];
    return [{ role: row.role, text: row.content }];
  });
}
