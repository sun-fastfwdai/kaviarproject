import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { canSee, getMember } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { readAssets } from "@/lib/assets/storage";
import { previewXlsx, sheetMedia } from "@/lib/brand/sheet-preview";

const A = schema.brandAssets;
const held = new Map<string, { at: number; data: Buffer }>();

async function fileOf(id: string): Promise<Buffer | null> {
  const hit = held.get(id);
  if (hit && Date.now() - hit.at < 120_000) return hit.data;
  const [file] = await readAssets(eq(A.id, id), 1);
  if (!file) return null;
  held.set(id, { at: Date.now(), data: file.data });
  return file.data;
}

/** A spreadsheet saved in Docs: its sheets as a table, or one picture from inside it. */
export async function GET(req: NextRequest) {
  const me = await getMember();
  if (!me) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "That file isn’t here." }, { status: 404 });
  const [row] = await db.select({ brandId: A.brandId, kind: A.kind, name: A.name }).from(A).where(and(eq(A.id, id), eq(A.kind, "doc"))).limit(1);
  if (!row || !canSee(me, row.brandId)) return NextResponse.json({ error: "That file isn’t here." }, { status: 404 });
  if (!/\.xlsx$/i.test(row.name)) return NextResponse.json({ error: "This file doesn’t open as a sheet." }, { status: 415 });
  const data = await fileOf(id);
  if (!data) return NextResponse.json({ error: "This sheet couldn’t be read." }, { status: 422 });
  const media = req.nextUrl.searchParams.get("file");
  if (media) {
    const pic = sheetMedia(data, media);
    if (!pic) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(pic.data), { headers: { "Content-Type": pic.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
  }
  const book = previewXlsx(data);
  if (!book) return NextResponse.json({ error: "This sheet couldn’t be read. Download it instead." }, { status: 422 });
  return NextResponse.json(book);
}
