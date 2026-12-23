import { NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { recomputeBrandMatches } from "@/lib/retail/data";

export const maxDuration = 300;

export async function POST(req: Request) {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { brandId?: string };
  if (!body.brandId) return NextResponse.json({ error: "Pick a brand." }, { status: 400 });
  const n = await recomputeBrandMatches(body.brandId);
  return NextResponse.json({ ok: true, matched: n });
}
