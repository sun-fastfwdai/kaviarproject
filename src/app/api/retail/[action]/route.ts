import { NextResponse, type NextRequest } from "next/server";
import { getMember } from "@/lib/auth";
import { retailAction, retailControlFetch } from "@/lib/retail/control";
import { retailCounts } from "@/lib/retail/data";
import { clampRetailIngest, clampRetailStart } from "@/lib/retail/paths";

export const maxDuration = 300;

async function team() {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  return null;
}

async function proxy(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const denied = await team();
  if (denied) return denied;
  const action = retailAction((await ctx.params).action);
  if (!action) return NextResponse.json({ error: "Unknown retail crawl action." }, { status: 404 });
  const raw = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  const body = action === "start" ? clampRetailStart(raw) : action === "ingest" ? clampRetailIngest(raw) : raw;
  try {
    const upstream = await retailControlFetch(action, { method: req.method, body });
    if (action === "status" && upstream.status >= 500) {
      const counts = await retailCounts();
      return NextResponse.json({
        phase: "idle",
        crawlerConnected: false,
        tokenPresent: undefined,
        db: counts,
        job: null,
        error: "Retail crawl control is not connected. The list still works; crawl and ingest need the local crawler.",
      });
    }
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Retail crawl control failed." }, { status: 500 });
  }
}

export const GET = proxy;
export const POST = proxy;
