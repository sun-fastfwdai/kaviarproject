import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { getBrand } from "@/lib/queries/brands";
import { db, schema } from "@/lib/db";
import { forecastDirectoryReady, optimizeForecast, type ForecastGoal } from "@/lib/creators/forecast/optimize";
import { shortlistForBudget } from "@/lib/creators/forecast/shortlist";
import { brandDailySends, sendDaysFor } from "@/lib/creators/forecast/sending";

export const maxDuration = 300;

const GOALS = new Set<ForecastGoal>(["videos", "views", "gmv", "profit"]);

function numberParam(value: string | null): number | null {
  if (value == null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const FOLLOWERS: Record<string, { min: number | null; max: number | null }> = {
  "10k_50k": { min: 10_000, max: 50_000 },
  "20k_50k": { min: 20_000, max: 50_000 },
  "50k_plus": { min: 50_000, max: null },
};

/** Campaign forecast for a signed-in brand. Empty directory is reported, not filled with zeros. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/brands/[slug]/campaigns/forecast">) {
  const { slug } = await ctx.params;
  const brand = await getBrand(slug);
  const goal = req.nextUrl.searchParams.get("goal") ?? "";
  if (!GOALS.has(goal as ForecastGoal)) return NextResponse.json({ error: "goal is required" }, { status: 400 });
  if (!(await forecastDirectoryReady())) {
    return NextResponse.json({ directory: false, error: "The creator directory is not ready yet." });
  }
  const band = FOLLOWERS[req.nextUrl.searchParams.get("followers") ?? ""] ?? { min: null, max: null };
  const boxes = await db
    .select({ id: schema.emailConnections.id })
    .from(schema.brandOutreachMailboxes)
    .innerJoin(schema.emailConnections, eq(schema.emailConnections.id, schema.brandOutreachMailboxes.emailConnectionId))
    .where(and(eq(schema.brandOutreachMailboxes.brandId, brand.id), eq(schema.emailConnections.status, "connected")));
  const dailySendLimit = brand.dailySendLimit;
  const perDay = brandDailySends(boxes.length, dailySendLimit);
  const windowDays = numberParam(req.nextUrl.searchParams.get("days")) ?? 28;
  const mailingDays = sendDaysFor(windowDays);
  const result = await optimizeForecast({
    goal: goal as ForecastGoal,
    days: windowDays,
    budgetUsd: numberParam(req.nextUrl.searchParams.get("budget")),
    gifted: req.nextUrl.searchParams.get("offer") === "gifted",
    commissionRate: (numberParam(req.nextUrl.searchParams.get("commission")) ?? 0) / 100,
    minFollowers: band.min,
    maxFollowers: band.max,
    sendCap: mailingDays * perDay,
    sending: {
      mailboxes: boxes.length,
      dailySendLimit,
      perDay,
      days: mailingDays,
    },
  });
  const shortlist = await shortlistForBudget({
    roster: result.budgetRoster.length ? result.budgetRoster : result.roster,
    budget: numberParam(req.nextUrl.searchParams.get("budget")) ?? 0,
    gifted: req.nextUrl.searchParams.get("offer") === "gifted",
    product: req.nextUrl.searchParams.get("product") ?? "",
  });
  return NextResponse.json({ directory: true, ...result, shortlist });
}
