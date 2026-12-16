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
  const checks = cur.checks;
  if (!checks?.email?.done || !checks.email.address?.trim() || !checks.pbpAccount || !checks.pbpRegistered || !checks.pbpStatus?.trim()) {
    return { error: "Finish the checklist before approving" };
  }
  await writeDropship(brand.id, withEvent({ ...cur, status: "approved", stage: "approved", approvedAt: new Date().toISOString(), approvedBy: me.name }, me.name, "approved"));
  revalidatePath(`/brands/${slug}/online-retail`);
  revalidatePath(`/brands/${slug}/retail`);
  revalidatePath(`/portal/${slug}`, "layout");
  return {};
}

/** The team marks a setup step, or types the email and the PBP status. Approval stays closed until every step is filled. */
export async function setDropshipCheck(slug: string, patch: { emailDone?: boolean; email?: string; pbpAccount?: boolean; pbpRegistered?: boolean; pbpStatus?: string }): Promise<{ error?: string }> {
  await requireTeam();
  const brand = await getBrand(slug);
  const cur = brand.portal?.dropship;
  if (!cur || cur.status === "approved") return { error: "This submission is already approved" };
  const prev = cur.checks ?? {};
  const checks = {
    email: { done: patch.emailDone ?? prev.email?.done ?? false, address: patch.email ?? prev.email?.address ?? "" },
    pbpAccount: patch.pbpAccount ?? prev.pbpAccount ?? false,
    pbpRegistered: patch.pbpRegistered ?? prev.pbpRegistered ?? false,
    pbpStatus: patch.pbpStatus ?? prev.pbpStatus ?? "",
  };
  await writeDropship(brand.id, { ...cur, checks });
  revalidatePath(`/brands/${slug}/online-retail`);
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
