"use server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { STAGES, withEvent } from "@/lib/portal/dropship";
import { writeDropship } from "@/lib/portal/dropship-data";
import type { DropshipStage } from "@/lib/db/schema";

export async function approveDropship(slug: string): Promise<{ error?: string }> {
  const me = await requireTeam();
  const brand = await getBrand(slug);
  const cur = brand.portal?.dropship;
  if (!cur || cur.status !== "submitted") return { error: "The brand has not submitted this yet" };
  await writeDropship(brand.id, withEvent({ ...cur, status: "approved", stage: "approved", approvedAt: new Date().toISOString(), approvedBy: me.name }, me.name, "approved"));
  revalidatePath(`/brands/${slug}/online-retail`);
  revalidatePath(`/brands/${slug}/retail`);
  revalidatePath(`/portal/${slug}`, "layout");
  return {};
}

/** After approval, the team moves the brand by hand. Nothing else advances this. */
export async function setDropshipStage(slug: string, stage: DropshipStage): Promise<{ error?: string }> {
  const me = await requireTeam();
  const brand = await getBrand(slug);
  const cur = brand.portal?.dropship;
  if (!cur || cur.status !== "approved") return { error: "Approve the brand before updating progress" };
  if (!STAGES.some((s) => s.id === stage)) return { error: "That stage isn’t one of the progress steps" };
  const label = STAGES.find((s) => s.id === stage)?.label ?? stage;
  await writeDropship(brand.id, withEvent({ ...cur, stage }, me.name, "progress", label));
  revalidatePath(`/brands/${slug}/online-retail`);
  revalidatePath(`/brands/${slug}/retail`);
  revalidatePath(`/portal/${slug}`, "layout");
  return {};
}
