import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireCreator } from "@/lib/creators/auth";
import { AccountForms } from "./forms";

export const metadata = { title: "Account" };
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function Account() {
  const me = await requireCreator();
  const [c] = await db.select({ address: schema.creators.address, hash: schema.creators.passwordHash }).from(schema.creators).where(eq(schema.creators.id, me.id)).limit(1);
  return (
    <>
      <div className="row g12">
        <span className="cr-mark" style={{ borderRadius: 99, background: "#52796F" }}>{initials(me.name)}</span>
        <div className="col" style={{ minWidth: 0 }}><h1 className="cr-title">{me.name}</h1><span className="sm i3 ell">{me.email}</span></div>
      </div>
      <AccountForms name={me.name} email={me.email} address={c?.address ?? ""} hasPassword={Boolean(c?.hash)} />
    </>
  );
}

export default function CreatorAccount() {
  return <div className="col" style={{ gap: 20, width: "100%", maxWidth: 720, margin: "0 auto" }}><Suspense fallback={<><div className="skel" style={{ height: 44, width: 240 }} /><div className="skel" style={{ height: 320, borderRadius: 16 }} /></>}><Account /></Suspense></div>;
}
