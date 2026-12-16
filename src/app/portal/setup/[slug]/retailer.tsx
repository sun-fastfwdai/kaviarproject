"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import type { Dropship, DropshipProfile } from "@/lib/db/schema";
import { productNeed, profileGaps, type DropshipProduct } from "@/lib/portal/dropship";
import { saveDropshipProfile, submitDropship, uploadDropshipFile } from "../../[slug]/actions";

const empty: DropshipProfile = { legalName: "", headquarters: "", contactName: "", contactEmail: "", contactPhone: "", categories: [], description: "" };

export function RetailerIntro() {
  return (
    <div className="card col g10" style={{ padding: 18 }}>
      <span className="sm w5">What Kaviar reviews</span>
      {["Brand profile shared with retailers", "A linesheet: SKU, prices, images, case pack, MOQ, lead time", "Nothing goes live until Kaviar approves it"].map((t) => (
        <div key={t} className="row g8 xs i2" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}><Icon name="check" size={13} color="#1F8A5B" weight="bold" />{t}</div>
      ))}
    </div>
  );
}

function FilePick({ slug, kind, label, accept, hint }: { slug: string; kind: "logo" | "deck"; label: string; accept: string; hint: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <label className="col g6">
      <span className="label">{label}</span>
      <span className="xs i3">{hint}</span>
      <input type="file" accept={accept} disabled={busy} onChange={(e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const fd = new FormData();
        fd.set("file", file);
        setErr(null);
        start(async () => { const r = await uploadDropshipFile(slug, kind, fd); if (r.error) setErr(r.error); });
      }} />
      {busy && <span className="xs i3">Uploading…</span>}
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </label>
  );
}

export function ProfileStep({ slug, brand, website, profile, logos, onDone, showSubmit }: { slug: string; brand: string; website: string | null; profile?: DropshipProfile; logos: number; onDone: () => void; showSubmit?: boolean }) {
  const start = profile ?? empty;
  const [v, setV] = useState({ ...start, name: brand, website: website ?? "", categories: start.categories.join(", ") });
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  const field = (k: keyof typeof v, label: string, ph = "") => (
    <label className="col g6 fill"><span className="label">{label}</span>
      <div className="input" style={{ height: 38 }}><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={ph} /></div></label>
  );
  return (
    <form id="retail-profile" className="col g20" onSubmit={(e) => {
      e.preventDefault();
      setErr(null);
      go(async () => { const r = await saveDropshipProfile(slug, v); if (r.error) setErr(r.error); else onDone(); });
    }}>
      <div className="col g8">
        <span className="eyebrow">Step 2 · Brand profile</span>
        <h1 className="h1">Tell retailers who {brand} is</h1>
        <p className="lead">This profile is shared with the Kaviar team and used to prepare retailer submissions.</p>
      </div>
      <div className="card col g14" style={{ padding: 20 }}>
        <div className="row g14 stretch">{field("name", "Brand name")}{field("legalName", "Legal company name")}</div>
        <div className="row g14 stretch">{field("website", "Website", "brand.com")}{field("headquarters", "Headquarters", "Los Angeles, USA")}</div>
        <div className="row g14 stretch">{field("contactName", "Primary contact")}{field("contactEmail", "Contact email", "you@brand.com")}{field("contactPhone", "Phone")}</div>
        {field("categories", "Product categories", "Skincare, Serum")}
        <label className="col g6"><span className="label">Brand description</span>
          <textarea className="input" rows={4} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical" }} /></label>
        <div className="row g14 stretch">
          <FilePick slug={slug} kind="logo" label={logos ? "Brand logo · uploaded" : "Brand logo"} accept="image/*,.svg" hint="PNG, JPG, SVG, or WebP. Up to 4 MB." />
          <FilePick slug={slug} kind="deck" label="Brand deck" accept=".pdf,.ppt,.pptx,.doc,.docx" hint="PDF, PowerPoint, or Word. Up to 4 MB." />
        </div>
        {err && <div className="notice red">{err}</div>}
        {busy && <span className="xs i3">Saving…</span>}
        {showSubmit && <button className="btn dark" disabled={busy} style={{ alignSelf: "flex-start" }}>{busy ? "Saving…" : "Save profile"}</button>}
      </div>
    </form>
  );
}

export function RetailerReview({ slug, brand, website, drop, products, submitted, profileHref, linesheetHref }: { slug: string; brand: string; website: string | null; drop: Dropship; products: DropshipProduct[]; submitted: boolean; profileHref: string; linesheetHref: string }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  const gaps = profileGaps({ name: brand, website }, drop.profile);
  const rows = products.map((p) => ({ p, need: productNeed(p) }));
  const ready = gaps.length === 0 && products.some((p) => p.name.trim() && p.sku?.trim());
  return (
    <form className="col g20" onSubmit={(e) => { e.preventDefault(); setErr(null); go(async () => { const r = await submitDropship(slug); if (r.error) setErr(r.error); else router.refresh(); }); }}>
      <div className="col g8">
        <span className="eyebrow">Step 4 · Review</span>
        <h1 className="h1">{submitted ? "With Kaviar for review" : "Submit for review"}</h1>
        <p className="lead">{submitted ? "You can still edit the profile and linesheet until Kaviar approves." : "Kaviar checks this before any retailer sees the products."}</p>
      </div>
      <div className="card col g8" style={{ padding: 16 }}>
        <span className="sm w5">Brand</span>
        {gaps.length ? gaps.map((g) => <span key={g} className="xs i2">{g} is still needed</span>) : <span className="xs i2">Profile is complete{drop.profile?.legalName ? ` · ${drop.profile.legalName}` : ""}</span>}
        <Link className="btn sm" href={profileHref} style={{ alignSelf: "flex-start" }}>Edit profile</Link>
      </div>
      <div className="card col" style={{ padding: "8px 0" }}>
        <div className="row between" style={{ padding: "4px 16px 8px" }}><span className="sm w5">{products.length ? `${products.length} products` : "No products yet"}</span><Link className="btn sm" href={linesheetHref}>Edit linesheet</Link></div>
        {rows.slice(0, 8).map(({ p, need }) => (
          <div key={p.id} className="row g10" style={{ padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
            <span className="sm i1 ell fill">{p.name}{p.sku ? <span className="i3"> · {p.sku}</span> : null}</span>
            <span className="xs i3">{need.length ? `Needs ${need.join(", ")}` : "Ready"}</span>
          </div>
        ))}
      </div>
      {err && <div className="notice red">{err}</div>}
      <button className="btn dark" disabled={!ready || busy} style={{ alignSelf: "flex-start" }}>{busy ? "Sending…" : submitted ? "Update submission" : "Submit for review"}</button>
    </form>
  );
}
