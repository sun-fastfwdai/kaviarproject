import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { startOAuth } from "@/lib/oauth-state";
import { tiktokShopAuthUrl } from "@/lib/tiktok/shop";

/** Starts TikTok Shop seller consent and comes back to the brand's setup step. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const member = await getMember();
  const slug = q.get("brand");
  const setup = q.get("portal") === "setup";
  const admin = q.get("from") === "admin";
  const backTo = q.get("back") === "tiktok" ? "tiktok" as const : undefined;
  if (!member) return NextResponse.redirect(new URL(`${admin ? "/login" : "/portal/login"}?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  const back = (error: string) => NextResponse.redirect(new URL(slug ? (admin ? `/brands/${slug}${backTo === "tiktok" ? "/tiktok" : ""}?error=${error}` : `/portal/${setup ? "setup/" : ""}${slug}?step=2&error=${error}`) : admin ? "/brands" : "/portal", req.url));
  if (!env.tiktokShopConfigured()) return back("config");
  if (!slug) return back("shop");
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  if (!b || !canSee(member, b.id)) return back("shop");
  const region = (q.get("region") ?? "US").toUpperCase() === "US" ? "US" : "GLOBAL";
  const state = await startOAuth("kv_tiktok_shop", { brandId: b.id, memberId: member.id, region, setup, admin, backTo });
  return NextResponse.redirect(tiktokShopAuthUrl(region, state));
}
