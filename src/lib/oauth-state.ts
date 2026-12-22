import "server-only";
import { cookies } from "next/headers";
import { and, eq, lt } from "drizzle-orm";
import { db, schema } from "./db";
import { randomToken, sign, unsign } from "./crypto";
import { env } from "./env";

type State<T> = T & { state: string; exp: number };
const TTL_MS = 10 * 60_000;

async function remember<T extends object>(name: string, data: State<T>) {
  await db.delete(schema.oauthStates).where(lt(schema.oauthStates.expiresAt, new Date()));
  await db.insert(schema.oauthStates).values({
    id: data.state,
    name,
    payload: data as unknown as Record<string, unknown>,
    expiresAt: new Date(data.exp),
  }).onConflictDoUpdate({
    target: schema.oauthStates.id,
    set: { name, payload: data as unknown as Record<string, unknown>, expiresAt: new Date(data.exp) },
  });
}

async function take<T extends object>(name: string, state: string): Promise<State<T> | null> {
  const [row] = await db.delete(schema.oauthStates).where(and(eq(schema.oauthStates.id, state), eq(schema.oauthStates.name, name))).returning();
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  const payload = row.payload as State<T>;
  if (!payload || payload.state !== state || payload.exp < Date.now()) return null;
  return payload;
}

/** Short-lived OAuth round-trip. The cookie covers a same-host return; the server row covers TikTok returning to another host. */
export async function startOAuth<T extends object>(name: string, data: T): Promise<string> {
  const state = randomToken(18);
  const payload = { ...data, state, exp: Date.now() + TTL_MS };
  await remember(name, payload);
  (await cookies()).set(name, sign(payload, env.sessionSecret()), {
    httpOnly: true, secure: env.appUrl().startsWith("https://"), sameSite: "lax", path: "/api", maxAge: TTL_MS / 1000,
  });
  return state;
}

export async function finishOAuth<T extends object>(name: string, state: string | null): Promise<State<T> | null> {
  const jar = await cookies();
  const v = unsign<State<T>>(jar.get(name)?.value, env.sessionSecret());
  jar.delete({ name, path: "/api" });
  if (v && state && v.state === state && v.exp >= Date.now()) {
    await take<T>(name, state);
    return v;
  }
  if (!state) return null;
  return take<T>(name, state);
}
