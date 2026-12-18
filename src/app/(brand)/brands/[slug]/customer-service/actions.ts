"use server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { closeSupportThread, draftReply, sendSupportReply, setSupportAuto, supportBox } from "@/lib/support/inbox";
import type { SupportBox, SupportThread } from "@/lib/support/types";

const fresh = (slug: string) => revalidatePath(`/brands/${slug}/customer-service`);

export async function setCustomerServiceAuto(slug: string, auto: boolean): Promise<SupportBox> {
  await requireTeam();
  const brand = await getBrand(slug);
  const box = await setSupportAuto(brand.id, auto);
  fresh(slug);
  return box;
}

export async function draftCustomerReply(slug: string, threadId: string): Promise<{ reply: string } | { error: string }> {
  await requireTeam();
  const brand = await getBrand(slug);
  const box = await supportBox(brand.id);
  const thread = box.threads.find((t) => t.id === threadId);
  if (!thread) return { error: "That conversation isn’t here." };
  return draftReply(brand.id, thread);
}

export async function sendCustomerReply(slug: string, threadId: string, reply: string): Promise<{ thread: SupportThread } | { error: string }> {
  await requireTeam();
  const brand = await getBrand(slug);
  const out = await sendSupportReply(brand.id, threadId, reply, "team");
  fresh(slug);
  return out;
}

export async function closeCustomerThread(slug: string, threadId: string): Promise<void> {
  await requireTeam();
  const brand = await getBrand(slug);
  await closeSupportThread(brand.id, threadId);
  fresh(slug);
}
