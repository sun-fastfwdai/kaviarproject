import { NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { listRetailers, retailCounts } from "@/lib/retail/data";
import { brandIndex } from "@/lib/queries/brands";

async function team() {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  return null;
}

export async function GET(req: Request) {
  const denied = await team();
  if (denied) return denied;
  const url = new URL(req.url);
  const brandId = url.searchParams.get("brand");
  const [counts, list, brands] = await Promise.all([
    retailCounts(),
    listRetailers({
      q: url.searchParams.get("q") ?? "",
      email: url.searchParams.get("email") === "1",
      kbeauty: url.searchParams.get("kbeauty") === "1",
      status: url.searchParams.get("status") ?? "all",
      segment: url.searchParams.get("segment") ?? "all",
      brandId,
      page: Number(url.searchParams.get("page") || 1),
    }),
    brandIndex(),
  ]);
  return NextResponse.json({ counts, ...list, brands: brands.map((b) => ({ id: b.id, name: b.name, slug: b.slug })) });
}
