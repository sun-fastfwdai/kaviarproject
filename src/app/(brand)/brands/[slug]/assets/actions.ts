"use server";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { keepInstagramPost, readInstagram } from "@/lib/meta/instagram";

/** Copy one of the brand's Instagram posts into Brand assets, so it can go on ads. */
export async function keepPost(slug: string, postId: string): Promise<{ id?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  if (!/^\d{6,30}$/.test(postId)) return { error: "That isn’t an Instagram post" };
  return keepInstagramPost(brand.id, me.id, postId);
}

/** Read the brand's Instagram again now (posts, insights, followers). */
export async function refreshInstagram(slug: string): Promise<{ error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const f = await readInstagram(brand.id, true);
  return f.problem && !f.posts.length ? { error: f.message ?? f.problem } : {};
}
