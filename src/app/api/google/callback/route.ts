import { after, NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { finishOAuth } from "@/lib/oauth-state";
import { GSC_SCOPE, googleExchangeCode, listSites, storeHosts, syncSearchConsole } from "@/lib/google/search-console";
import { pickSite } from "@/lib/google/search-rules";

/**
 * Back from Google: keep the tokens (encrypted), find the store's own Search Console property among the account's sites, and read it.
 * When the account has no property for the store, the connection is kept with the sites it does have, so Store › Health can say so.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ brandId: string; slug: string; memberId: string }>("kv_google_oauth", q.get("state"));
  if (!st) return NextResponse.redirect(new URL("/brands", req.url));
  const back = (qs: string) => NextResponse.redirect(new URL(`/brands/${st.slug}/seo${qs}`, req.url));
  if (q.get("error") || !q.get("code")) return back("?google=denied");

  let t, sites;
  try {
    t = await googleExchangeCode(q.get("code")!);
    sites = await listSites(t.access_token);
  } catch (e) {
    console.error("google oauth", e);
    return back("?google=error");
  }
  const scopes = (t.scope ?? "").split(" ").filter(Boolean);
  if (!scopes.includes(GSC_SCOPE)) return back("?google=denied");
  const site = pickSite(sites, await storeHosts(st.brandId));
  const [was] = await db.select({ refresh: schema.connections.refreshToken }).from(schema.connections)
    .where(and(eq(schema.connections.brandId, st.brandId), eq(schema.connections.provider, "google"))).limit(1);
  const values = {
    status: "connected" as const, externalId: site, displayName: site ? site.replace(/^sc-domain:/, "") : "No property for this store", scopes,
    accessToken: encrypt(t.access_token), accessExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000),
    // Google sends a refresh token on consent; keep the old one if this sign-in didn't include one.
    refreshToken: t.refresh_token ? encrypt(t.refresh_token) : was?.refresh ?? null,
    details: { sites: sites.filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl).slice(0, 50) },
    lastError: null, connectedBy: st.memberId, connectedAt: new Date(), updatedAt: new Date(),
  };
  const [conn] = await db.insert(schema.connections).values({ brandId: st.brandId, provider: "google", ...values })
    .onConflictDoUpdate({ target: [schema.connections.brandId, schema.connections.provider], set: values }).returning();
  if (site) after(async () => { await syncSearchConsole(conn, true).catch((e) => console.error("search console", (e as Error).message)); });
  return back(site ? "?google=connected#search" : "?google=nosite#search");
}
