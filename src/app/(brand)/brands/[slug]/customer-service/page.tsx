import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { supportBox } from "@/lib/support/inbox";
import { Bar } from "@/components/shell/parts";
import { CustomerService } from "./view";

export const metadata = { title: "Customer Service" };

/** Admin · Customer Service: customer email, read and answered by AI, kept in one place. */
export default async function CustomerServicePage({ params }: PageProps<"/brands/[slug]/customer-service">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const box = await supportBox(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Customer Service" }]} />
      <CustomerService slug={slug} box={box} />
    </>
  );
}
