"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Brand and Admin are two views of the same brand. Brand is the portal. Admin is the team workspace. */
export function ViewSwitch({ slug }: { slug: string }) {
  const path = usePathname();
  const brand = path.startsWith(`/portal/${slug}`);
  const item = (on: boolean, href: string, label: string) => (
    <Link href={href} className="sm" style={{ color: on ? "#1F8A5B" : "#8B8883", fontWeight: on ? 600 : 450 }}>{label}</Link>
  );
  return (
    <div className="row g8" style={{ padding: "2px 8px 4px" }}>
      {item(brand, `/portal/${slug}`, "Brand")}
      <span style={{ color: "#8B8883" }}>/</span>
      {item(!brand, `/brands/${slug}`, "Admin")}
    </div>
  );
}

export function ViewNav({ slug, admin, brand }: { slug: string; admin: React.ReactNode; brand: React.ReactNode }) {
  const path = usePathname();
  return path.startsWith(`/brands/${slug}/retail`) ? brand : admin;
}
