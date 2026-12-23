import { NextResponse, type NextRequest } from "next/server";
import { getMember } from "@/lib/auth";
import { retailerLogo } from "@/lib/portal/retailer-logo";

/** Serves a catalog retailer's logo. Unknown hosts are refused so this cannot fetch arbitrary sites. */
export async function GET(req: NextRequest) {
  const me = await getMember();
  if (!me) return new NextResponse(null, { status: 401 });
  const host = req.nextUrl.searchParams.get("host")?.trim().toLowerCase() ?? "";
  if (!/^[a-z0-9.-]+$/.test(host)) return new NextResponse(null, { status: 400 });
  const logo = await retailerLogo(host);
  if (!logo) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(logo.body), { headers: { "Content-Type": logo.type, "Cache-Control": "private, max-age=86400" } });
}
