import { NextResponse, type NextRequest } from "next/server";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { fpRawTags } from "@/lib/research/foreplay";

/** Temporary: one Foreplay ad's raw category fields, for a signed-in member. */
export async function POST(req: NextRequest) {
  await requireMember();
  const b = (await req.json().catch(() => null)) as { slug?: string; fid?: string } | null; // fid: a Foreplay brand id
  if (!b?.slug || !b.fid) return NextResponse.json({ error: "Missing" }, { status: 400 });
  await getBrand(String(b.slug));
  return NextResponse.json({ raw: await fpRawTags(String(b.fid)) });
}
