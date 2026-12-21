import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { requireTeam } from "@/lib/auth";
import { campaignActor } from "@/lib/creators/actor";
import { db, schema } from "@/lib/db";

export const maxDuration = 300;

const AGENT_TIMEOUT_MS = 180_000;

function agentBaseUrl(): string {
  return (process.env.ASCENT_SERVICE_URL ?? "http://127.0.0.1:8790").replace(/\/$/, "");
}

/** Team chat proxy for the Hermes process. Profile path stays creator-campaign. */
async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const member = await requireTeam();
  const { path } = await ctx.params;
  const target = `${agentBaseUrl()}/v1/creator-campaign/${path.join("/")}${req.nextUrl.search}`;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  let actor: string | null = null;
  if (body) {
    try {
      const parsed = JSON.parse(body) as { campaignId?: unknown };
      if (typeof parsed.campaignId === "string" && parsed.campaignId) {
        const [row] = await db.select({ id: schema.kayCampaigns.id }).from(schema.kayCampaigns).where(eq(schema.kayCampaigns.id, parsed.campaignId)).limit(1);
        if (!row) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
        actor = await campaignActor(parsed.campaignId);
        if (!actor) return NextResponse.json({ error: "This campaign has no owner" }, { status: 409 });
      }
    } catch {
      // A body that is not JSON is forwarded as the agent received it.
    }
  }
  const contentType = req.headers.get("content-type");
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: { "x-user-id": actor ?? member.id, ...(contentType ? { "content-type": contentType } : {}) },
      body,
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store, no-transform",
      },
    });
  } catch {
    return NextResponse.json({ error: "Agent is unreachable" }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
