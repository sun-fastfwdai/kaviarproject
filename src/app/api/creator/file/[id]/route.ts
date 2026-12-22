import { NextResponse, type NextRequest } from "next/server";
import { canSee, getMember } from "@/lib/auth";
import { getCreator } from "@/lib/creators/auth";
import { VIDEO_LINK, uploadBytes, uploadFile } from "@/lib/creators/data";
import { viewLink } from "@/lib/creators/files";

/** One uploaded file: for the creator who sent it, the Kaviar team, and the brand it was made for. Stored files play from a one-hour link. */
export async function GET(req: NextRequest, { params }: RouteContext<"/api/creator/file/[id]">) {
  const { id } = await params;
  const [creator, member] = await Promise.all([getCreator(), getMember()]);
  if (!creator && !member) return new NextResponse(null, { status: 401 });
  const f = await uploadFile(id);
  if (!f || !((member && canSee(member, f.brandId)) || creator?.id === f.creatorId)) return new NextResponse(null, { status: 404 });
  if (f.stored) return NextResponse.redirect(await viewLink(f.stored), { status: 302, headers: { "Cache-Control": "private, no-store" } });
  const data = await uploadBytes(id);
  if (!data) return new NextResponse(null, { status: 404 });
  if (f.mime === VIDEO_LINK) {
    // A video sent as a link: open it where the creator keeps it.
    const href = data.toString("utf8");
    return /^https:\/\//.test(href) ? NextResponse.redirect(href, { status: 302, headers: { "Cache-Control": "private, no-store" } }) : new NextResponse(null, { status: 404 });
  }
  const base = { "Content-Type": f.mime, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=300", "Content-Disposition": `inline; filename="${encodeURIComponent(f.name)}"` };
  const m = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (start > end || start >= data.length) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
    return new NextResponse(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers: { ...base, "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": String(end - start + 1) } });
  }
  return new NextResponse(new Uint8Array(data), { headers: { ...base, "Content-Length": String(data.length) } });
}
