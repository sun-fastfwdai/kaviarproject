import { NextResponse, type NextRequest } from "next/server";
import { canSee, getMember } from "@/lib/auth";
import { viewLink } from "@/lib/creators/files";
import { ugcBytes, ugcFile } from "@/lib/creators/ugc";

/** One ad made from a creator's video: the Kaviar team sees every cut, a brand login only the ones published to it. `?dl=1` saves it. */
export async function GET(req: NextRequest, { params }: RouteContext<"/api/creator/cut/[id]">) {
  const { id } = await params, me = await getMember();
  if (!me) return new NextResponse(null, { status: 401 });
  const f = await ugcFile(id);
  if (!f || !canSee(me, f.brandId) || (me.brands && !f.publishedAt)) return new NextResponse(null, { status: 404 });
  const dl = req.nextUrl.searchParams.has("dl");
  if (f.stored) return NextResponse.redirect(`${await viewLink(f.stored)}${dl ? `&download=${encodeURIComponent(f.name)}` : ""}`, { status: 302, headers: { "Cache-Control": "private, no-store" } });
  const data = await ugcBytes(id);
  if (!data) return new NextResponse(null, { status: 404 });
  const base = { "Content-Type": f.mime, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=300", "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${encodeURIComponent(f.name)}"` };
  const m = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (start > end || start >= data.length) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
    return new NextResponse(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers: { ...base, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${data.length}` } });
  }
  return new NextResponse(new Uint8Array(data), { headers: { ...base, "Content-Length": String(data.length) } });
}
