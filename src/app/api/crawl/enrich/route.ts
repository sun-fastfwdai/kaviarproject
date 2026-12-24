import { NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { countEnrich, enrichCounts, latestJob, listEnrich, type EnrichFilter, type EnrichSource } from "@/lib/creators/page-enrich";
import { enrichControlFetch } from "@/lib/creators/enrich-control";
import { cachedRead } from "@/lib/db/short-query";

async function team() {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  return null;
}

function sourceOf(value: string | null): EnrichSource {
  return value === "affiliate" ? "affiliate" : "crawl";
}
function filterOf(value: string | null): EnrichFilter {
  return value === "yes" || value === "all" ? value : "no";
}

const held = globalThis as unknown as { __kaviarEnrichGet?: Map<string, { at: number; body: unknown }> };

export async function GET(req: Request) {
  const denied = await team();
  if (denied) return denied;
  const url = new URL(req.url);
  if (url.searchParams.get("job") === "1") {
    return NextResponse.json({ job: await latestJob() });
  }
  const cache = held.__kaviarEnrichGet ?? new Map<string, { at: number; body: unknown }>();
  held.__kaviarEnrichGet = cache;
  const key = url.searchParams.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 8000) return NextResponse.json(hit.body);
  const source = sourceOf(url.searchParams.get("source"));
  const q = url.searchParams.get("q") ?? "";
  const emailOnly = url.searchParams.get("email") !== "0";
  const before = url.searchParams.get("before");
  const [counts, list, job, toEnrich] = await Promise.all([
    enrichCounts(source),
    listEnrich(source, {
      q,
      emailOnly,
      enriched: filterOf(url.searchParams.get("enriched")),
      before,
      page: Number(url.searchParams.get("page") || 1),
    }),
    latestJob(),
    cachedRead(`enrich-to:${source}:${q}:${emailOnly ? 1 : 0}:no:${before ?? ""}`, 20_000, () => countEnrich(source, { q, emailOnly, enriched: "no", before })),
  ]);
  const body = { counts, ...list, job, toEnrich };
  cache.set(key, { at: Date.now(), body });
  return NextResponse.json(body);
}

export async function POST(req: Request) {
  const denied = await team();
  if (denied) return denied;
  const body = await req.json().catch(() => ({})) as { action?: string; source?: string; q?: string; emailOnly?: boolean; enriched?: string; before?: string | null; concurrency?: number };
  const path = body.action === "stop" ? "/stop" : body.action === "scale" ? "/scale" : "/start";
  const upstream = await enrichControlFetch(path, { method: "POST", body: JSON.stringify(body) });
  const text = await upstream.text();
  held.__kaviarEnrichGet?.clear();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}
