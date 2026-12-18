import { after, NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { pickUp, planShown, startCuts, startPlan, workOn } from "@/lib/creators/variants";

export const maxDuration = 300; // the work goes on after the answer: reading a video, planning, and cutting with ffmpeg

/**
 * Ads cut from a creator's live video. "plan" reads the video and plans ten ads, "make" cuts the ones the team picked, "status" says
 * where it has got to. Plan and make answer at once and keep working on the server, so closing or refreshing the page stops nothing;
 * a job whose server ended midway is carried on by the next status. Team members only.
 */
export async function POST(req: NextRequest) {
  const me = await requireTeam();
  const body = (await req.json().catch(() => null)) as { slug?: string; step?: string; post?: string; picks?: unknown } | null;
  if (!body?.slug || !body.post || !/^[0-9a-f-]{36}$/i.test(body.post)) return NextResponse.json({ error: "Pick a video." }, { status: 400 });
  const brand = await getBrand(String(body.slug)), post = body.post;
  const go = (job: Parameters<typeof workOn>[1]) => after(() => workOn(brand, job));
  try {
    if (body.step === "plan" || body.step === "make") {
      const picks = Array.isArray(body.picks) ? body.picks.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < 20) : [];
      const r = body.step === "plan" ? await startPlan(brand, me, post) : await startCuts(brand, me, post, picks);
      if ("error" in r) return NextResponse.json(r, { status: 409 });
      go(r.job);
    } else if (body.step === "status") {
      const job = await pickUp(brand, post);
      if (job) go(job);
    } else return NextResponse.json({ error: "Refresh this page and try again." }, { status: 400 });
    const shown = await planShown(brand.id, post);
    if (shown?.step === "done") revalidatePath(`/brands/${brand.slug}/campaigns`, "layout");
    return NextResponse.json({ plan: shown });
  } catch (e) {
    console.error("ugc-ads", (e as Error).message);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
