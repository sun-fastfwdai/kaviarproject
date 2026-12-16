import "server-only";
import { redirect } from "next/navigation";
import { getBrand } from "../queries/brands";

/** The brand workspace from the wireframe opens only after the team has approved the submission and set it live. */
export async function retailLive(slug: string) {
  const brand = await getBrand(slug);
  const drop = brand.portal?.dropship;
  return { brand, live: drop?.status === "approved" && drop.stage === "live" };
}

export async function requireRetailLive(slug: string, home = `/brands/${slug}/retail`) {
  const { brand, live } = await retailLive(slug);
  if (!live) redirect(home);
  return brand;
}
