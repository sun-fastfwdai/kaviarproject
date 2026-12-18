import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { cutVariant, startVariants } from "@/lib/creators/variants";

export const maxDuration = 300; // reading and planning a video, or cutting one ad, runs ffmpeg and the model

/**
 * Ads cut from a creator's live video, one step a request so the page can show each one: "start" keeps a copy of the video, reads it
 * and has Remy plan the ads; "cut" makes ad number `i` of that plan. Team members only.
 */
export async function POST(req: NextRequest) {
  const me = await requireTeam();
  const body = (await req.json().catch(() => null)) as { slug?: string; step?: string; post?: string; batch?: string; i?: number } | null;
  if (!body?.slug) return NextResponse.json({ error: "Missing brand." }, { status: 400 });
  const brand = await getBrand(String(body.slug));
  try {
    if (body.step === "start") {
      if (!body.post || !/^[0-9a-f-]{36}$/i.test(body.post)) return NextResponse.json({ error: "Pick a video." }, { status: 400 });
      return NextResponse.json(await startVariants(brand, me, body.post));
    }
    if (body.step === "cut") {
      if (!body.batch || !/^[0-9a-f-]{36}$/i.test(body.batch) || !Number.isInteger(body.i) || body.i! < 0 || body.i! > 20) return NextResponse.json({ error: "Missing ad." }, { status: 400 });
      const r = await cutVariant(brand, me, body.batch, body.i!);
      if ("ad" in r) revalidatePath(`/brands/${brand.slug}/campaigns`, "layout");
      return NextResponse.json(r);
    }
    return NextResponse.json({ error: "Unknown step." }, { status: 400 });
  } catch (e) {
    console.error("ugc-ads", (e as Error).message);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
