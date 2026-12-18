import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { listDocs } from "@/lib/brand/docs";
import { DocsView } from "@/app/(brand)/brands/[slug]/docs/view";

export const metadata = { title: "Docs" };
export const instant = false;

/** The same saved files, opened inside the brand portal. */
export default async function PortalDocsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const docs = await listDocs(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/portal/${slug}` }, { label: "Brand", href: `/portal/${slug}/brand` }, { label: "Docs" }]} />
      <DocsView slug={slug} docs={docs.map((d) => ({ id: d.id, name: d.name, mime: d.mime, size: d.size, at: d.at.toISOString(), note: d.note ?? "" }))} />
    </>
  );
}
