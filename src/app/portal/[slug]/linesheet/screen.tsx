"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { LineSheet } from "../ui";

export function LinesheetScreen({ slug, currency, total }: { slug: string; currency: string; total: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <div className="col g16">
      <div className="col g6">
        <span className="eyebrow">My brand</span>
        <h1 className="h1">Linesheet</h1>
        <p className="lead">{total ? `${total} products in the catalog.` : "Upload the product file retailers will review."} Map the columns, then save.</p>
      </div>
      <button className="btn dark" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}><Icon name="upload" size={14} color="#fff" />Upload a linesheet</button>
      {open && <LineSheet slug={slug} currency={currency} onClose={() => { setOpen(false); router.refresh(); }} />}
    </div>
  );
}
