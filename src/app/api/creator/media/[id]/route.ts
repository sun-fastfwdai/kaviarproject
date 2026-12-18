import { NextResponse, type NextRequest } from "next/server";
import { canSee, getMember } from "@/lib/auth";
import { getCreator } from "@/lib/creators/auth";
import { freshPostMedia } from "@/lib/creators/performance";
import { thFresh } from "@/lib/research/tikhub";

/**
 * A social video's picture or file at an address that works now. TikTok's and Instagram's own links stop within hours, so a card, a
 * saved board, a brief or a creator's post asks here once its link has ended, and is sent on to a new one.
 * `id` is a TikTok video's number (any signed-in person), or one of our creators' posts (only those who may see its brand, and
 * without ever telling them whose post it is).
 */
export async function GET(req: NextRequest, { params }: RouteContext<"/api/creator/media/[id]">) {
  const { id } = await params, part = req.nextUrl.searchParams.get("part") === "video" ? "video" : "cover";
  const [creator, member] = await Promise.all([getCreator(), getMember()]);
  if (!creator && !member) return new NextResponse(null, { status: 401 });
  const got = /^\d{5,30}$/.test(id) ? await thFresh(id).catch(() => null)
    : member && /^[0-9a-f-]{36}$/i.test(id) ? await freshPostMedia(id, (brandId) => canSee(member, brandId)).catch(() => null) : null;
  const to = got?.[part];
  if (!got || !to?.startsWith("https://")) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const left = Math.max(0, Math.min(3600, Math.floor((got.until - Date.now()) / 1000)));
  return NextResponse.redirect(to, { status: 302, headers: { "Cache-Control": `private, max-age=${left}`, "Referrer-Policy": "no-referrer" } });
}
