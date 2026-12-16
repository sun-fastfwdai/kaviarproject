import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { storedSize, uploadLink, uploadsDirect } from "@/lib/creators/files";
import { cutPath, recordUgcAd, ugcTarget } from "@/lib/creators/ugc";

export const maxDuration = 60;
const MAX = 500 * 1024 * 1024, LOCAL_MAX = 60 * 1024 * 1024;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const Meta = z.object({ slug: z.string().min(1).max(80), briefId: z.string().uuid(), uploadId: z.string().uuid().nullable(), title: z.string().trim().min(1).max(80), mime: z.string().max(120), size: z.number().int().positive().max(MAX) });
const Start = Meta.extend({ step: z.literal("start") }), Done = Meta.extend({ step: z.literal("done"), id: z.string().uuid() });

/**
 * The team adds an ad cut from a creator's video. Like a creator's upload it is too big to pass through Kaviar: "start" hands back a
 * one-time link the browser sends the file to, "done" checks it arrived and keeps it on the brief. Kaviar team only.
 */
export async function POST(req: NextRequest) {
  const me = await getMember();
  if (!me || me.brands) return bad("Sign in again.", 401);

  if (!req.headers.get("content-type")?.includes("application/json")) {
    if (uploadsDirect()) return bad("Send the file to the upload link.");
    const q = req.nextUrl.searchParams;
    const p = z.object({ id: z.string().uuid(), slug: z.string().min(1), briefId: z.string().uuid(), uploadId: z.string().uuid().nullable(), title: z.string().trim().min(1).max(80) })
      .safeParse({ id: q.get("id"), slug: q.get("slug"), briefId: q.get("briefId"), uploadId: q.get("uploadId") || null, title: q.get("title") });
    if (!p.success) return bad("That upload isn’t valid.");
    const brand = await getBrand(p.data.slug);
    if (!(await ugcTarget(brand.id, p.data.briefId, p.data.uploadId))) return bad("That brief isn’t there any more.", 404);
    const data = Buffer.from(await req.arrayBuffer());
    if (!data.length) return bad("The file was empty.");
    if (data.length > LOCAL_MAX) return bad("That file is too big.", 413);
    await recordUgcAd({ id: p.data.id, brandId: brand.id, briefId: p.data.briefId, uploadId: p.data.uploadId, name: p.data.title, mime: req.headers.get("content-type") || "video/mp4", size: data.length, stored: null, data, memberId: me.id });
    revalidatePath(`/brands/${p.data.slug}/creators`, "layout");
    return NextResponse.json({ ok: true });
  }

  const json = await req.json().catch(() => null), start = Start.safeParse(json), done = Done.safeParse(json);
  const v = start.success ? start.data : done.success ? done.data : null;
  if (!v) return bad("That upload isn’t valid.");
  if (!v.mime.startsWith("video/") && !v.mime.startsWith("image/")) return bad("Upload a video or a picture.");
  const brand = await getBrand(v.slug);
  if (!(await ugcTarget(brand.id, v.briefId, v.uploadId))) return bad("That brief isn’t there any more.", 404);
  if (start.success) {
    const id = randomUUID();
    if (!uploadsDirect()) return NextResponse.json({ id });
    try { return NextResponse.json({ id, url: await uploadLink(cutPath(v.briefId, id)) }); }
    catch (e) { console.error("ugc ad upload link", (e as Error).message); return bad("The upload couldn’t start. Try again.", 502); }
  }
  const id = (v as z.infer<typeof Done>).id, path = cutPath(v.briefId, id), size = await storedSize(path);
  if (!size) return bad("The file didn’t arrive. Try again.");
  await recordUgcAd({ id, brandId: brand.id, briefId: v.briefId, uploadId: v.uploadId, name: v.title, mime: v.mime, size, stored: path, data: null, memberId: me.id });
  revalidatePath(`/brands/${v.slug}/creators`, "layout");
  return NextResponse.json({ ok: true });
}
