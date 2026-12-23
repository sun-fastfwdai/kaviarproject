import { NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { retailCsv } from "@/lib/retail/data";

export async function GET(req: Request) {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  const brandId = new URL(req.url).searchParams.get("brand");
  const csv = await retailCsv(brandId);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="retailers.csv"',
      "cache-control": "no-store",
    },
  });
}
