import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { cutAdVideo, pollAdVideo, startAdVideo } from "@/lib/growth/mix";
import type { VideoJob } from "@/lib/creative/shoots";

export const maxDuration = 300; // the cut runs ffmpeg on the clips and draws the end card

/**
 * A campaign's video ad, after its frames are drawn: "start" sends each frame to be filmed for four seconds, "poll" asks how the clips
 * are doing (and keeps each when it's done), "cut" puts them together with captions and the end card and sets it on the ad.
 * One request a step, so the Create ads page shows each step as it happens. Signed-in members of the brand only.
 */
export async function POST(req: NextRequest) {
  const me = await requireMember();
  const body = (await req.json().catch(() => null)) as { slug?: string; key?: string; step?: string; adId?: string; jobs?: unknown; clips?: unknown } | null;
  if (!body?.slug || !body.key || !body.adId || !/^[0-9a-f-]{36}$/i.test(body.adId)) return NextResponse.json({ error: "Missing ad." }, { status: 400 });
  const brand = await getBrand(String(body.slug));
  const p = (await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone })).list.find((x) => x.key === body.key);
  if (!p) return NextResponse.json({ error: "That campaign is no longer there." }, { status: 404 });
  try {
    if (body.step === "start") return NextResponse.json(await startAdVideo(brand.id, p, body.adId));
    if (body.step === "poll") {
      const jobs = (Array.isArray(body.jobs) ? body.jobs : []).filter((j): j is VideoJob => Boolean(j && typeof (j as VideoJob).id === "string" && typeof (j as VideoJob).seconds === "number")).slice(0, 3);
      if (!jobs.length) return NextResponse.json({ error: "No clips to ask about." }, { status: 400 });
      return NextResponse.json(await pollAdVideo(brand.id, me.id, jobs));
    }
    if (body.step === "cut") {
      const r = await cutAdVideo(brand.id, me.id, p, body.adId, (Array.isArray(body.clips) ? body.clips : []).map(String));
      if (r.video) revalidatePath(`/brands/${brand.slug}/campaigns`, "layout");
      return NextResponse.json(r);
    }
    return NextResponse.json({ error: "Unknown step." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}
