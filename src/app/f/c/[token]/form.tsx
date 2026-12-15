"use client";
import { useState, useTransition } from "react";

export function SignupForm(p: {
  token: string; title: string; memo: string; notes: string; brand: string; product: string;
  fields: { phone: boolean; payment: boolean; address: boolean; timeline: boolean };
  handle: string; email: string; query: string;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState(p.email);
  const [handle, setHandle] = useState(p.handle);
  const [phone, setPhone] = useState("");
  const [payment, setPayment] = useState("");
  const [address, setAddress] = useState("");
  const [timelineOk, setTimelineOk] = useState<boolean | null>(null);
  const [timelineNote, setTimelineNote] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  if (done) return <div className="card col g8" style={{ padding: 20, maxWidth: 480 }}><span className="sm w5">Sent</span><span className="sm i2">Thanks. The brand has your signup.</span></div>;
  return (
    <form className="card col g12" style={{ padding: 20, maxWidth: 480 }} onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const res = await fetch(`/api/f/c/${p.token}${p.query}`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ fullName: name, email, handle, phone, payment, address, timelineOk, timelineNote, agreed }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) setError(body.error || "Couldn’t send the form.");
        else setDone(true);
      });
    }}>
      <span className="col g4">
        <span className="h2">{p.title}</span>
        {p.brand && <span className="sm i2">{p.brand}{p.product ? ` · ${p.product}` : ""}</span>}
        {p.memo && <span className="sm">{p.memo}</span>}
        {p.notes && <span className="sm i3">{p.notes}</span>}
      </span>
      <label className="col g6"><span className="label">Name</span><div className="input"><input value={name} onChange={(e) => setName(e.target.value)} required /></div></label>
      <label className="col g6"><span className="label">Email</span><div className="input"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required readOnly={Boolean(p.email)} /></div></label>
      <label className="col g6"><span className="label">Handle</span><div className="input"><input value={handle} onChange={(e) => setHandle(e.target.value)} readOnly={Boolean(p.handle)} /></div></label>
      {p.fields.phone && <label className="col g6"><span className="label">Phone</span><div className="input"><input value={phone} onChange={(e) => setPhone(e.target.value)} /></div></label>}
      {p.fields.payment && <label className="col g6"><span className="label">Payment</span><div className="input"><input value={payment} onChange={(e) => setPayment(e.target.value)} placeholder="PayPal, bank, or other" /></div></label>}
      {p.fields.address && <label className="col g6"><span className="label">Address</span><textarea className="input" rows={3} value={address} onChange={(e) => setAddress(e.target.value)} style={{ padding: "8px 10px", lineHeight: "20px" }} /></label>}
      {p.fields.timeline && (
        <span className="col g8">
          <span className="label">Can you make the timeline?</span>
          <span className="row g8">
            <button type="button" className={`pill ${timelineOk === true ? "green" : ""}`} onClick={() => setTimelineOk(true)}>Yes</button>
            <button type="button" className={`pill ${timelineOk === false ? "amber" : ""}`} onClick={() => setTimelineOk(false)}>No</button>
          </span>
          <textarea className="input" rows={2} value={timelineNote} onChange={(e) => setTimelineNote(e.target.value)} placeholder="Anything about the dates" style={{ padding: "8px 10px", lineHeight: "20px" }} />
        </span>
      )}
      <label className="row g8"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required /><span className="sm">I agree to these terms</span></label>
      {error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{error}</span>}
      <button className="btn sm" type="submit" disabled={pending} style={{ alignSelf: "flex-start" }}>{pending ? "Sending…" : "Send"}</button>
    </form>
  );
}
