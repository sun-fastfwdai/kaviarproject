"use server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { readIdentity, saveIdentity } from "@/lib/brand/identity";
import { saveAsset } from "@/lib/assets/storage";
import { imageSize } from "@/lib/creative/higgsfield";
import type { Identity } from "@/lib/brand/identity-rules";

/** Iris reads the brand again from Shopify, its website, Instagram and research. */
export async function readBrand(slug: string): Promise<{ identity?: Identity; error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const r = await readIdentity(brand.id);
  revalidatePath(`/brands/${slug}/brand`);
  revalidatePath(`/portal/${slug}/brand`);
  return r;
}
/** The brand's own changes, kept as they are. */
export async function saveBrand(slug: string, v: Identity): Promise<{ identity?: Identity; error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const identity = await saveIdentity(brand.id, v);
  revalidatePath(`/brands/${slug}/brand`);
  revalidatePath(`/portal/${slug}/brand`);
  return { identity };
}
/** A logo for the brand kit, kept in Brand assets. */
export async function uploadLogo(slug: string, form: FormData): Promise<{ id?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug), f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a file." };
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) return { error: "PNG, JPG, WebP or SVG only." };
  if (f.size > 4 * 1024 * 1024) return { error: "Under 4 MB please." };
  const buf = Buffer.from(await f.arrayBuffer()), z = f.type === "image/svg+xml" ? null : imageSize(buf);
  const [row] = await saveAsset({ brandId: brand.id, kind: "logo", name: f.name.slice(0, 120), mime: f.type, size: f.size, data: buf, meta: z ? { width: z.w, height: z.h } : {}, createdBy: me.id });
  return { id: row.id };
}
