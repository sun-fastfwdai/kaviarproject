"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { getBrand } from "@/lib/queries/brands";
import { deleteAssets } from "@/lib/assets/storage";

const A = schema.brandAssets;
const fresh = (slug: string) => {
  revalidatePath(`/brands/${slug}/docs`);
  revalidatePath(`/portal/${slug}/docs`);
};

/** A short label kept with the file. */
export async function saveDocNote(slug: string, id: string, note: string): Promise<{ error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const parsed = z.string().max(400).safeParse(note);
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return { error: "That note is too long." };
  const text = parsed.data.trim();
  const where = and(eq(A.id, id), eq(A.brandId, brand.id), eq(A.kind, "doc"));
  const [row] = await db.select({ id: A.id }).from(A).where(where).limit(1);
  if (!row) return { error: "That file isn’t on this brand." };
  await db.update(A).set({
    meta: text ? sql`${A.meta} || ${JSON.stringify({ note: text })}::jsonb` : sql`${A.meta} - 'note'`,
  }).where(where);
  fresh(slug);
  return {};
}

/** Removes one saved file. Only a Docs file on this brand. */
export async function deleteDoc(slug: string, id: string): Promise<{ error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  if (!z.string().uuid().safeParse(id).success) return { error: "That file isn’t on this brand." };
  const where = and(eq(A.id, id), eq(A.brandId, brand.id), eq(A.kind, "doc"));
  const [row] = await db.select({ id: A.id }).from(A).where(where).limit(1);
  if (!row) return { error: "That file isn’t on this brand." };
  await deleteAssets(where);
  fresh(slug);
  return {};
}
