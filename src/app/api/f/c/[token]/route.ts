import { NextResponse, type NextRequest } from "next/server";
import { submitCampaignForm } from "@/lib/creators/form";

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "The form was empty." }, { status: 400 });
  const invite = {
    handle: req.nextUrl.searchParams.get("u"),
    email: req.nextUrl.searchParams.get("e"),
    sig: req.nextUrl.searchParams.get("s"),
  };
  const result = await submitCampaignForm(token, invite, {
    fullName: String(body.fullName ?? ""),
    email: String(body.email ?? ""),
    handle: String(body.handle ?? ""),
    phone: String(body.phone ?? ""),
    payment: String(body.payment ?? ""),
    address: String(body.address ?? ""),
    timelineOk: body.timelineOk === true ? true : body.timelineOk === false ? false : null,
    timelineNote: String(body.timelineNote ?? ""),
    agreed: body.agreed === true,
  });
  if ("error" in result) return NextResponse.json(result, { status: 400 });
  return NextResponse.json(result);
}
