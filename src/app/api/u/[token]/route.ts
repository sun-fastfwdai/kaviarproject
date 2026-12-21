import { NextResponse, type NextRequest } from "next/server";
import { stopByLink } from "@/lib/mail/optout";

/** The stop button, ours and the one mail apps show beside the sender (RFC 8058, which posts here by itself). */
export async function POST(_: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return (await stopByLink(token)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This link doesn’t work." }, { status: 404 });
}
/** Some mail apps open the address instead: show them the page with the button. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return NextResponse.redirect(new URL(`/u/${encodeURIComponent(token)}`, req.url));
}
