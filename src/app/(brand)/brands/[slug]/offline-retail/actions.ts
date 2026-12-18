"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { draftBrief, offlineFacts, saveBrief } from "@/lib/retail/offline-brief";
import type { BriefAudience, BriefKind, BrokerBrief } from "@/lib/retail/offline-types";

const Input = z.object({
  kind: z.enum(["brand", "product"]),
  audience: z.enum(["brokers", "buyers", "both"]),
  product: z.string().trim().max(160).default(""),
});

/** Write a broker or buyer brief from this brand's metrics. Nothing is saved until the team keeps it. */
export async function draftOfflineBrief(slug: string, input: { kind: BriefKind; audience: BriefAudience; product: string }): Promise<{ title: string; body: string } | { error: string }> {
  await requireTeam();
  const brand = await getBrand(slug);
  const p = Input.safeParse(input);
  if (!p.success) return { error: "Choose who the brief is for." };
  if (p.data.kind === "product" && !p.data.product) return { error: "Name the product." };
  const facts = await offlineFacts(brand);
  return draftBrief(facts, p.data);
}

/** Keep a brief the team has written or edited. */
export async function saveOfflineBrief(slug: string, brief: BrokerBrief): Promise<{ briefs: BrokerBrief[] } | { error: string }> {
  await requireTeam();
  const brand = await getBrand(slug);
  const title = brief.title.replace(/\s+/g, " ").trim().slice(0, 120);
  const body = brief.body.trim().slice(0, 6000);
  if (!title || !body) return { error: "The brief needs a title and the words for the buyer." };
  const id = z.string().uuid().safeParse(brief.id).success ? brief.id : crypto.randomUUID();
  const briefs = await saveBrief(brand.id, { ...brief, id, title, body, at: new Date().toISOString() });
  revalidatePath(`/brands/${slug}/offline-retail`);
  return { briefs };
}
