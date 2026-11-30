import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { decrypt, encrypt } from "../crypto";
import { env } from "../env";
import { read, write } from "../seo/run";
import { gscActions, type GscData, type GscPage, type GscRow, type GscTotals } from "./search-rules";

/**
 * Google Search Console: the store's real searches — what people typed, which pages Google showed, how often they clicked — read once
 * every 12 hours with the brand's own Google sign-in (read-only). Kept as a note per brand; Store › Health turns it into fixes.
 */
export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_KEY = "search-console";
const EVERY_MS = 12 * 3600_000;
const redirectUri = () => `${env.appUrl()}/api/google/callback`;

export function googleAuthorizeUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: env.google().clientId, redirect_uri: redirectUri(), response_type: "code", scope: GSC_SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

type Token = { access_token: string; expires_in?: number; refresh_token?: string; scope?: string };
async function tokenCall(params: Record<string, string>): Promise<Token> {
  const { clientId, clientSecret } = env.google();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }), cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(`Google sign-in failed: ${body.error_description ?? body.error ?? res.status}`);
  return body as Token;
}
export const googleExchangeCode = (code: string) => tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });

export class GoogleAuthError extends Error {}
type Conn = typeof schema.connections.$inferSelect;

/** A live access token, refreshed with the saved refresh token when it is about to run out. */
async function token(conn: Conn): Promise<string> {
  if (conn.accessToken && conn.accessExpiresAt && conn.accessExpiresAt.getTime() > Date.now() + 120_000) return decrypt(conn.accessToken);
  if (!conn.refreshToken) throw new GoogleAuthError("Google sign-in has expired — connect Search Console again");
  let t: Token;
  try { t = await tokenCall({ grant_type: "refresh_token", refresh_token: decrypt(conn.refreshToken) }); }
  catch (e) { throw new GoogleAuthError((e as Error).message); }
  await db.update(schema.connections).set({ accessToken: encrypt(t.access_token), accessExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000), updatedAt: new Date() })
    .where(eq(schema.connections.id, conn.id));
  return t.access_token;
}

async function gget<T>(path: string, tok: string): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/${path}`, { headers: { Authorization: `Bearer ${tok}` }, cache: "no-store" });
  const body = await res.json();
  if (res.status === 401) throw new GoogleAuthError("Google sign-in was refused — connect Search Console again");
  if (!res.ok) throw new Error(`Search Console: ${body.error?.message ?? res.status}`);
  return body as T;
}
type QueryOut = { rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[] };
async function query(site: string, tok: string, body: Record<string, unknown>): Promise<QueryOut> {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
  });
  const out = await res.json();
  if (res.status === 401) throw new GoogleAuthError("Google sign-in was refused — connect Search Console again");
  if (!res.ok) throw new Error(`Search Console: ${out.error?.message ?? res.status}`);
  return out as QueryOut;
}

export async function listSites(tok: string) {
  return (await gget<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>("sites", tok)).siteEntry ?? [];
}

/** The hosts the store answers on, to find its Search Console property: the shop's primary domain, then the brand's site. */
export async function storeHosts(brandId: string): Promise<string[]> {
  const [shop] = await db.select({ details: schema.connections.details, ext: schema.connections.externalId }).from(schema.connections)
    .where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify"))).limit(1);
  const [b] = await db.select({ website: schema.brands.website }).from(schema.brands).where(eq(schema.brands.id, brandId)).limit(1);
  const host = (u: string | null | undefined) => { try { return u ? new URL(u.includes("://") ? u : `https://${u}`).hostname : null; } catch { return null; } };
  return [...new Set([(shop?.details as { primaryHost?: string } | undefined)?.primaryHost, host(b?.website), shop?.ext].filter((x): x is string => Boolean(x)))];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const totalsOf = (o: QueryOut): GscTotals => { const r = o.rows?.[0]; return { clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0, ctr: r?.ctr ?? 0, position: r?.position ?? 0 }; };
const rowsOf = (o: QueryOut): GscRow[] => (o.rows ?? []).map((r) => ({ key: r.keys?.[0] ?? "", clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })).filter((r) => r.key);

/** Read the last 28 days (Google's numbers settle about 3 days late) and the 28 before, at most every 12 hours. */
export async function syncSearchConsole(conn: Conn, force = false): Promise<boolean> {
  if (conn.provider !== "google" || conn.status !== "connected" || !conn.externalId) return false;
  const prev = (conn.details as { gsc?: { at: string } }).gsc;
  if (!force && prev && Date.now() - Date.parse(prev.at) < EVERY_MS) return false;
  const at = new Date().toISOString();
  try {
    const tok = await token(conn), site = conn.externalId;
    const end = new Date(Date.now() - 3 * 864e5), start = new Date(end.getTime() - 27 * 864e5);
    const pEnd = new Date(start.getTime() - 864e5), pStart = new Date(pEnd.getTime() - 27 * 864e5);
    const span = { startDate: iso(start), endDate: iso(end) }, before = { startDate: iso(pStart), endDate: iso(pEnd) };
    const [total, ptotal, queries, pages, ppages] = await Promise.all([
      query(site, tok, span), query(site, tok, before),
      query(site, tok, { ...span, dimensions: ["query"], rowLimit: 500 }),
      query(site, tok, { ...span, dimensions: ["page"], rowLimit: 500 }),
      query(site, tok, { ...before, dimensions: ["page"], rowLimit: 500 }),
    ]);
    const was = new Map(rowsOf(ppages).map((r) => [r.key, r.clicks]));
    const body: GscData = { at, site, start: span.startDate, end: span.endDate, totals: totalsOf(total), prev: ptotal.rows?.length ? totalsOf(ptotal) : null,
      queries: rowsOf(queries), pages: rowsOf(pages).map((p): GscPage => ({ ...p, prevClicks: was.get(p.key) ?? null })) };
    await write(conn.brandId, GSC_KEY, body as unknown as Record<string, unknown>);
    await db.update(schema.connections).set({ lastError: null, details: sql`${schema.connections.details} || ${JSON.stringify({ gsc: { at, ok: true } })}::jsonb`, updatedAt: new Date() }).where(eq(schema.connections.id, conn.id));
    return true;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await db.update(schema.connections).set({ lastError: msg, ...(e instanceof GoogleAuthError ? { status: "needs_reauth" as const } : {}),
      details: sql`${schema.connections.details} || ${JSON.stringify({ gsc: { at, ok: false } })}::jsonb`, updatedAt: new Date() }).where(eq(schema.connections.id, conn.id));
    return false;
  }
}

/** Every connected store's Search Console, from the hourly cron (each is read at most every 12 hours). */
export async function runSearchConsoleAll(): Promise<number> {
  if (!env.googleConfigured()) return 0;
  const conns = await db.select().from(schema.connections).where(and(eq(schema.connections.provider, "google"), eq(schema.connections.status, "connected")));
  let n = 0;
  for (const c of conns) if (await syncSearchConsole(c).catch(() => false)) n++;
  return n;
}

/** What Store › Health shows: the connection, the saved numbers and the actions they call for. */
export async function searchConsole(brandId: string) {
  const [[c], data] = await Promise.all([
    db.select({ status: schema.connections.status, site: schema.connections.externalId, lastError: schema.connections.lastError, details: schema.connections.details })
      .from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "google"))).limit(1),
    read<GscData>(brandId, GSC_KEY),
  ]);
  const sites = ((c?.details as { sites?: string[] } | undefined)?.sites ?? []);
  const fresh = data?.at && c?.site && data.site === c.site ? data : null;
  return {
    configured: env.googleConfigured(), status: c?.status ?? null, site: c?.site ?? null, sites, error: c?.lastError ?? null,
    data: fresh, actions: fresh ? gscActions(fresh) : [],
  };
}
export type SearchConsole = Awaited<ReturnType<typeof searchConsole>>;
