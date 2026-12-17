import { NextResponse, type NextRequest } from "next/server";
import { getMember } from "@/lib/auth";
import { poolPhoto } from "@/lib/creators/pool";

export const maxDuration = 45;

/**
 * The public TikTok picture of someone in the Creator Pool. TikTok's own links stop working after a few days, so the picture is read
 * here and kept at the edge for a month. Team members only.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ handle: string }> }) {
  const me = await getMember(), { handle } = await ctx.params;
  if (!me || me.brands || !/^[A-Za-z0-9._]{1,32}$/.test(handle)) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const p = await poolPhoto(handle).catch(() => undefined);
  if (p === undefined) return new NextResponse(null, { status: 503, headers: { "Cache-Control": "no-store" } }); // TikTok was busy: worth asking again
  if (!p) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=3600", "Vercel-CDN-Cache-Control": "public, max-age=3600" } });
  return new NextResponse(p.bytes, { headers: { "Content-Type": p.type, "Cache-Control": "private, max-age=604800", "Vercel-CDN-Cache-Control": "public, max-age=2592000", "X-Content-Type-Options": "nosniff" } });
}
