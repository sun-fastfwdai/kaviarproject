"use client";
import { useActionState } from "react";
import Link from "next/link";
import { createPlainBrand, type ActionState } from "./actions";

export function CreateBrandForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createPlainBrand, undefined);
  return (
    <div className="sheet" style={{ margin: 0 }}>
      <div className="scroll">
        <form action={action} className="col g16" style={{ padding: "32px 32px 64px", maxWidth: 480 }}>
          <div className="col g6">
            <Link className="xs i3" href="/brands">Brands</Link>
            <h1 className="h1">New brand</h1>
            <p className="lead">Creates the brand view. You set the login on the next screen.</p>
          </div>
          <label className="col g6">
            <span className="label">Brand name</span>
            <div className="input"><input name="name" required maxLength={60} placeholder="Percent Science" autoFocus /></div>
          </label>
          <label className="col g6">
            <span className="label">Website <span className="i3">optional</span></span>
            <div className="input"><input name="website" placeholder="brand.com" /></div>
          </label>
          {state?.error && <div className="notice red" role="alert">{state.error}</div>}
          <button className="btn dark" disabled={pending}>{pending ? "Creating…" : "Create brand"}</button>
        </form>
      </div>
    </div>
  );
}
