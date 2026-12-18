import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { listDocs } from "@/lib/brand/docs";
import { DocsView } from "./view";

export const metadata = { title: "Docs" };
export const instant = false;

/** Brand · Docs: files the team uploads and keeps for this brand. */
export default async function DocsPage({ params }: PageProps<"/brands/[slug]/docs">) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const docs = await listDocs(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Brand", href: `/brands/${slug}/brand` }, { label: "Docs" }]} />
      <DocsView slug={slug} docs={docs.map((d) => ({ id: d.id, name: d.name, mime: d.mime, size: d.size, at: d.at.toISOString(), note: d.note ?? "" }))} />
    </>
  );
}
