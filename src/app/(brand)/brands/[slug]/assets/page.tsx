import { Bar } from "@/components/shell/parts";
import { loadBrandAssets } from "@/lib/assets/library";
import { AssetsView } from "./view";

export const metadata = { title: "Brand Assets" };
export const maxDuration = 300;

/** Board 07a · every file the brand has: uploads, AI photos from Shoots, ad cards, store photos, clips and full ads. */
export default async function AssetsPage({ params, searchParams }: PageProps<"/brands/[slug]/assets">) {
  const { slug } = await params;
  const sp = await searchParams;
  const loaded = await loadBrandAssets(slug);
  return (
    <>
      <Bar crumbs={[{ label: loaded.name, href: `/brands/${slug}` }, { label: "Brand", href: `/brands/${slug}/brand` }, { label: "Brand Assets" }]} />
      <AssetsView slug={slug} brand={loaded.name} assets={loaded.assets} moving={loaded.moving} initial={typeof sp.open === "string" ? sp.open : null} insta={loaded.insta} />
    </>
  );
}
