import { Suspense } from "react";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { ago } from "@/lib/format";
import { PasswordButton } from "./ui";
import { BrandLogin } from "../brand-login";

export const metadata = { title: "Account" };

const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function Account({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug);
  // Everyone at the brand with a login to this portal.
  const [login] = me.brands ? [] : await db.select({ email: schema.members.email }).from(schema.memberBrands)
    .innerJoin(schema.members, eq(schema.members.id, schema.memberBrands.memberId))
    .where(and(eq(schema.memberBrands.brandId, brand.id), eq(schema.members.role, "brand"))).limit(1);
  const people = (await db.execute(sql`
    select m.id, m.name, m.email, (select max(s.created_at) from sessions s where s.member_id = m.id) as "lastActive"
    from members m join member_brands mb on mb.member_id = m.id
    where mb.brand_id = ${brand.id} and m.role = 'brand' order by m.created_at`)).rows as { id: string; name: string; email: string; lastActive: Date | null }[];
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <h1 className="h1">Account</h1>
        {!me.brands && <BrandLogin slug={slug} email={login?.email ?? null} />}
        <div className="card">
          <div className="row g12" style={{ padding: "16px" }}>
            <div className="av l k">{initials(me.name)}</div>
            <div className="col fill" style={{ minWidth: 0 }}><span className="sm w5 i1">{me.name}</span><span className="xs i3 ell">{me.email}</span></div>
            <PasswordButton />
          </div>
        </div>
        <div className="col g10">
          <span className="row g8"><span className="h3">{brand.name}</span><span className="pill" style={{ height: 20, fontSize: 11 }}>{people.length}</span></span>
          <div className="card">
            {people.map((p, i) => (
              <div key={p.id} className="row g12" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--line)" : undefined }}>
                <div className="av k">{initials(p.name)}</div>
                <div className="col fill" style={{ minWidth: 0 }}><span className="sm i1">{p.name}{p.id === me.id ? <span className="i3"> · you</span> : null}</span><span className="xs i3 ell">{p.email}</span></div>
                <span className="xs i3">{p.lastActive ? ago(new Date(p.lastActive)) : "—"}</span>
              </div>
            ))}
            {!people.length && <div className="sm i3" style={{ padding: 16 }}>—</div>}
          </div>
          <span className="xs i3">To add someone, ask your Kaviar contact for an invite link</span>
        </div>
      </div>
    </div>
  );
}

export default function PortalAccount({ params }: PageProps<"/portal/[slug]/account">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 200 }} /><div className="skel" style={{ height: 160 }} /></div></div>}><Account params={params} /></Suspense>;
}
