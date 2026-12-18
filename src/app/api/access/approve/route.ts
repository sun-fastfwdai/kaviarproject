import { NextResponse, type NextRequest } from "next/server";
import { approveAccess } from "@/lib/access/request";

const page = (title: string, text: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;padding:48px 16px;background:#f5f4f1;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#1c1b19"><main style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e7e5e0;border-radius:14px;padding:28px"><h1 style="font-size:22px;margin:0 0 12px">${title}</h1><p style="margin:0;line-height:22px">${text}</p></main></body></html>`;

/** The link in the team's approval email. */
export async function GET(req: NextRequest) {
  const result = await approveAccess(req.nextUrl.searchParams.get("k") ?? undefined);
  return new NextResponse(page(result.ok ? "Approved" : "Couldn’t approve", result.detail), { headers: { "content-type": "text/html; charset=utf-8" } });
}
