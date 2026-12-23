import { after, NextResponse, type NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { attachHeldStore } from "@/lib/shopify/held";
import { registerWebhooks } from "@/lib/shopify/webhooks";
import { runBrandSync } from "@/lib/sync/run";

/**
 * Where someone goes when no store was attached. A brand goes straight to its own page: sending it to /portal, which is what sent
 * it here, leaves the browser on an empty screen, because its router still remembers that /portal means "go to finish".
 */
async function homeAfter(me: { role: string; brands: string[] | null }): Promise<string> {
  const home = homeOf(me);
  if (home !== "/portal" || !me.brands?.length) return home;
  const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(inArray(schema.brands.id, me.brands)).orderBy(schema.brands.createdAt).limit(1);
  return b ? `/portal/${b.slug}` : home;
}

/** After sign-in: attaches the store this browser approved on Shopify before anyone was signed in, then opens its brand. */
export async function GET(req: NextRequest) {
  const me = await getMember();
  if (!me) return NextResponse.redirect(new URL("/portal/login?store=1", req.url));
  const done = await attachHeldStore(me);
  if (!done) return NextResponse.redirect(new URL(await homeAfter(me), req.url));
  after(async () => {
    const hooks = await registerWebhooks(done.connectionId);
    if (hooks.errors.length) console.warn("webhook registration", hooks.errors);
    await runBrandSync(done.brandId, "connect", ["shopify"]);
  });
  const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, done.brandId));
  return NextResponse.redirect(new URL(me.brands ? (me.role === "agency" ? homeOf(me) : `/portal/${b.slug}?connected=shopify`) : `/brands/${b.slug}/sync?connected=shopify`, req.url));
}
