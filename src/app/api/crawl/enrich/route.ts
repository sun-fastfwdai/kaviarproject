import { after, NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { countEnrich, enrichCounts, latestJob, listEnrich, resumeEnrich, startEnrich, stopEnrich, type EnrichFilter, type EnrichSource } from "@/lib/creators/page-enrich";

export const maxDuration = 300;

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

function kick(job: { id: string; status: string } | null) {
  if (job && (job.status === "queued" || job.status === "running")) after(() => resumeEnrich(job.id));
}

const held = globalThis as unknown as { __kaviarEnrichGet?: Map<string, { at: number; body: unknown }> };

export async function GET(req: Request) {
  const denied = await team();
  if (denied) return denied;
  const url = new URL(req.url);
  if (url.searchParams.get("job") === "1") {
    const job = await latestJob();
    kick(job);
    return NextResponse.json({ job });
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
    countEnrich(source, { q, emailOnly, enriched: "no", before }),
  ]);
  kick(job);
  const body = { counts, ...list, job, toEnrich };
  cache.set(key, { at: Date.now(), body });
  return NextResponse.json(body);
}

export async function POST(req: Request) {
  const denied = await team();
  if (denied) return denied;
  const body = await req.json().catch(() => ({})) as { action?: string; source?: string; q?: string; emailOnly?: boolean; enriched?: string; before?: string | null };
  try {
    if (body.action === "stop") {
      await stopEnrich();
      held.__kaviarEnrichGet?.clear();
      return NextResponse.json({ job: await latestJob() });
    }
    const id = await startEnrich({
      source: sourceOf(body.source ?? null),
      q: typeof body.q === "string" ? body.q : "",
      emailOnly: body.emailOnly !== false,
      enriched: filterOf(body.enriched ?? "no"),
      before: body.before || null,
    });
    held.__kaviarEnrichGet?.clear();
    after(() => resumeEnrich(id));
    return NextResponse.json({ id, job: await latestJob() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
