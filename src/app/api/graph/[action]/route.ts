import { NextResponse, type NextRequest } from "next/server";
import { getMember } from "@/lib/auth";
import { graphAction, graphControlFetch } from "@/lib/graph/control";
import { clampStartBody } from "@/lib/graph/paths";

export const maxDuration = 120;

async function team() {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  return null;
}

async function proxy(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const denied = await team();
  if (denied) return denied;
  const action = graphAction((await ctx.params).action);
  if (!action) return NextResponse.json({ error: "Unknown crawl action." }, { status: 404 });
  const raw = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  const body = action === "start" ? clampStartBody(raw) : raw;
  const upstream = await graphControlFetch(action, { method: req.method, search: req.nextUrl.search, body });
  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}

export const GET = proxy;
export const POST = proxy;
