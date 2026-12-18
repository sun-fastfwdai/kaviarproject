import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canSee, getMember } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { saveAsset, signedUpload, storageOn, storedBytes, removeStored } from "@/lib/assets/storage";
import { saveStoredDoc } from "@/lib/brand/docs";
import { DOC_EXT, DOC_MAX, docExt, docMime, docName } from "@/lib/brand/doc-files";

export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const FileMeta = z.object({
  slug: z.string().min(1).max(80),
  name: z.string().min(1).max(300),
  mime: z.string().max(160),
  size: z.number().int().positive().max(DOC_MAX),
});
const Start = FileMeta.extend({ step: z.literal("start") });
const Done = FileMeta.extend({ step: z.literal("done"), id: z.string().uuid() });

const fresh = (slug: string) => {
  revalidatePath(`/brands/${slug}/docs`);
  revalidatePath(`/portal/${slug}/docs`);
};

async function brandOf(slug: string): Promise<{ ok: true; me: NonNullable<Awaited<ReturnType<typeof getMember>>>; brand: { id: string } } | { ok: false; error: string; status: number }> {
  const me = await getMember();
  if (!me) return { ok: false, error: "Sign in again.", status: 401 };
  const [brand] = await db.select({ id: schema.brands.id, deletedAt: schema.brands.deletedAt }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  if (!brand || brand.deletedAt || !canSee(me, brand.id)) return { ok: false, error: "That brand isn’t here.", status: 404 };
  return { ok: true, me, brand };
}

const allowed = (name: string): string | null => {
  const clean = docName(name);
  if (!clean || !DOC_EXT.has(docExt(clean))) return null;
  return clean;
};

/**
 * A doc can be larger than a Server Action. "start" checks the file and, when storage is on, returns a one-time link the browser
 * uploads to. "done" records it. Without storage (local development) the browser sends the bytes here instead.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.includes("application/json")) {
    if (storageOn()) return bad("Send the file to the upload link.");
    const q = req.nextUrl.searchParams;
    const id = q.get("id") ?? "", slug = q.get("slug") ?? "", named = allowed(q.get("name") ?? "");
    if (!named) return bad("Use a PDF, Word, PowerPoint, Excel, CSV, image, text, or zip file.");
    if (!z.string().uuid().safeParse(id).success) return bad("That upload isn’t valid.");
    const who = await brandOf(slug);
    if (!who.ok) return bad(who.error, who.status);
    const len = Number(req.headers.get("content-length"));
    if (Number.isFinite(len) && len > DOC_MAX) return bad("Keep each file under 50 MB.", 413);
    const data = Buffer.from(await req.arrayBuffer());
    if (!data.length) return bad("The file was empty.");
    if (data.length > DOC_MAX) return bad("Keep each file under 50 MB.", 413);
    const mime = docMime(named, req.headers.get("content-type") || "");
    await saveAsset({ id, brandId: who.brand.id, kind: "doc", name: named, mime, size: data.length, data, meta: {}, createdBy: who.me.id });
    fresh(slug);
    return NextResponse.json({ ok: true });
  }

  const json = await req.json().catch(() => null);
  if (json && typeof json === "object" && "size" in json && typeof json.size === "number" && json.size > DOC_MAX) return bad("Keep each file under 50 MB.", 413);
  const start = Start.safeParse(json), done = Done.safeParse(json);
  if (start.success) {
    const named = allowed(start.data.name);
    if (!named) return bad("Use a PDF, Word, PowerPoint, Excel, CSV, image, text, or zip file.");
    const who = await brandOf(start.data.slug);
    if (!who.ok) return bad(who.error, who.status);
    const id = randomUUID();
    if (!storageOn()) return NextResponse.json({ id });
    try { return NextResponse.json({ id, url: await signedUpload(`${who.brand.id}/${id}`) }); }
    catch (e) { console.error("doc upload link", (e as Error).message); return bad("The upload couldn’t start. Try again.", 502); }
  }
  if (done.success) {
    const named = allowed(done.data.name);
    if (!named) return bad("Use a PDF, Word, PowerPoint, Excel, CSV, image, text, or zip file.");
    const who = await brandOf(done.data.slug);
    if (!who.ok) return bad(who.error, who.status);
    const path = `${who.brand.id}/${done.data.id}`;
    const size = await storedBytes(path);
    if (!size) return bad("The file didn’t arrive. Try again.");
    if (size > DOC_MAX) { await removeStored(path); return bad("Keep each file under 50 MB.", 413); }
    await saveStoredDoc({ id: done.data.id, brandId: who.brand.id, name: named, mime: docMime(named, done.data.mime), size, stored: path, createdBy: who.me.id });
    fresh(done.data.slug);
    return NextResponse.json({ ok: true });
  }
  return bad("That upload isn’t valid.");
}
