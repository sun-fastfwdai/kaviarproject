import { after, NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { attachHeldStore } from "@/lib/shopify/held";
import { registerWebhooks } from "@/lib/shopify/webhooks";
import { runBrandSync } from "@/lib/sync/run";

/** After sign-in: attaches the store this browser approved on Shopify before anyone was signed in, then opens its brand. */
export async function GET(req: NextRequest) {
  const me = await getMember();
  if (!me) return NextResponse.redirect(new URL("/portal/login?store=1", req.url));
  const done = await attachHeldStore(me);
  if (!done) return NextResponse.redirect(new URL(homeOf(me), req.url));
  after(async () => {
    const hooks = await registerWebhooks(done.connectionId);
    if (hooks.errors.length) console.warn("webhook registration", hooks.errors);
    await runBrandSync(done.brandId, "connect", ["shopify"]);
  });
  const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, done.brandId));
  return NextResponse.redirect(new URL(me.brands ? (me.role === "agency" ? homeOf(me) : `/portal/${b.slug}?connected=shopify`) : `/brands/${b.slug}/sync?connected=shopify`, req.url));
}
