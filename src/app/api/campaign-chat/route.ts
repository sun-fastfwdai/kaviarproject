import { NextResponse, type NextRequest } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { aiReady } from "@/lib/ai/client";
import { db, schema } from "@/lib/db";
import { EMPTY, type Draft, type Field } from "@/lib/growth/campaign-ask";
import { readWithClaude } from "@/lib/growth/campaign-chat";

export const maxDuration = 60;
const ASKING = new Set(["product", "audience", "daily", "days", "format", "person", "where"]);

/** One message of the New campaign chat, read by Remy with Claude (see readWithClaude). { fallback: true } when Claude can't be used. */
export async function POST(req: NextRequest) {
  await requireMember();
  const body = (await req.json().catch(() => null)) as { slug?: string; text?: string; draft?: Partial<Draft>; asking?: string | null } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!body?.slug || !text) return NextResponse.json({ error: "Nothing to read." }, { status: 400 });
  if (!aiReady()) return NextResponse.json({ fallback: true });
  const brand = await getBrand(String(body.slug));
  const A = schema.brandAssets;
  const [plans, people] = await Promise.all([getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }),
    db.select({ id: A.id, name: A.name }).from(A).where(and(eq(A.brandId, brand.id), eq(A.kind, "character"))).orderBy(desc(A.createdAt)).limit(12)]);
  const d = body.draft ?? {};
  const draft: Draft = { ...EMPTY, product: typeof d.product === "string" ? d.product : null, audience: typeof d.audience === "string" ? d.audience : null, daily: typeof d.daily === "number" ? d.daily : null,
    days: typeof d.days === "number" ? d.days : null, format: d.format === "static" || d.format === "carousel" || d.format === "video" ? d.format : null, person: typeof d.person === "string" ? d.person : null,
    name: typeof d.name === "string" ? d.name.slice(0, 80) : "", note: typeof d.note === "string" ? d.note.slice(0, 600) : "" };
  const r = await readWithClaude({
    brand: brand.name, currency: brand.currency ?? "USD", minBudget: plans.minBudget,
    products: plans.options.products.map((x) => ({ title: x.title, price: x.price, stock: x.stock })),
    audiences: plans.options.audiences.map((a) => ({ key: a.key, label: a.label, size: a.size })),
    campaigns: plans.list.map((q) => ({ key: q.key, title: q.title, product: q.c.product, ads: q.ads ? q.ads.review + q.ads.approved : 0, onMeta: Boolean(q.meta) })),
    characters: people.map((c) => ({ id: c.id, name: c.name })),
  }, { text, draft, asking: typeof body.asking === "string" && ASKING.has(body.asking) ? (body.asking as Field | "where") : null }).catch(() => null);
  return NextResponse.json(r ? { read: r.read, text: r.text } : { fallback: true });
}
