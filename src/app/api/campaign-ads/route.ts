import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { drawMixAd } from "@/lib/growth/mix";

export const maxDuration = 300; // the image model takes one to four minutes for a finished ad

/**
 * Draw one of a campaign's new ads. The Create ads page sends one request an ad, all at once, so four ads take about as long as one
 * (server actions from one page run one after another). Signed-in members of the brand only.
 */
export async function POST(req: NextRequest) {
  const me = await requireMember();
  const body = (await req.json().catch(() => null)) as { slug?: string; key?: string; plan?: unknown; i?: number; ref?: string | null; revise?: unknown; keep?: unknown; character?: unknown } | null;
  if (!body?.slug || !body.key) return NextResponse.json({ error: "Missing campaign." }, { status: 400 });
  const brand = await getBrand(String(body.slug));
  const p = (await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone })).list.find((x) => x.key === body.key);
  if (!p) return NextResponse.json({ error: "That campaign is no longer there." }, { status: 404 });
  const r = await drawMixAd(brand.id, me.id, p, { plan: body.plan, i: Number(body.i), ref: body.ref ?? null, revise: body.revise, keep: body.keep, character: body.character }).catch((e: Error) => ({ error: e.message.slice(0, 200) }));
  if (!("error" in r) || !r.error) revalidatePath(`/brands/${brand.slug}/campaigns`, "layout");
  return NextResponse.json(r);
}
