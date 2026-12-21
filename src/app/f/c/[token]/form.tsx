"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { AUTH, said } from "@/components/site/auth-copy";
import { Field, Problem, Submit } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

export function SignupForm(p: {
  lang: Lang; token: string; title: string; memo: string; notes: string; brand: string; product: string;
  fields: { phone: boolean; payment: boolean; address: boolean; timeline: boolean };
  handle: string; email: string; query: string; state: "open" | "done" | "closed"; portal: string | null;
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
  const [done, setDone] = useState<{ portal: string | null } | null>(p.state === "done" ? { portal: p.portal } : null);
  const [pending, start] = useTransition();
  const t = AUTH[p.lang], a = t.apply;
  if (done?.portal) return <div className="col g16" role="status"><h1 className="h2">{a.inTitle}</h1><p className="v2-body">{a.inText}</p><a className="btn dark lg" href={done.portal}>{a.portal}</a></div>;
  if (done) return <div className="col g16" role="status"><h1 className="h2">{a.sent}</h1><p className="v2-body">{a.sentText}</p><Link className="btn dark lg" href="/creator/join">{a.more}</Link></div>;
  if (p.state === "closed") return <div className="col g8" role="status"><h1 className="h2">{a.closed}</h1><p className="v2-body">{a.closedText}</p></div>;
  return (
    <form className="col g16" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const res = await fetch(`/api/f/c/${p.token}${p.query}`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ fullName: name, email, handle, phone, payment, address, timelineOk, timelineNote, agreed }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) setError(said(p.lang, body.error) || a.failed);
        else setDone({ portal: typeof body.portal === "string" ? body.portal : null });
      });
    }}>
      <div className="col g8">
        <h1 className="h2">{p.product || p.title}</h1>
        {p.brand && <span className="v2-label">{p.brand}</span>}
        {p.memo && <p className="v2-body">{p.memo}</p>}
        {p.notes && <p className="v2-body">{p.notes}</p>}
      </div>
      <Field label={t.name}><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></Field>
      <Field label={t.email}><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
      <Field label={t.handle}><input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@" autoCapitalize="none" required readOnly={Boolean(p.handle)} /></Field>
      {p.fields.phone && <Field label={a.phone}><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" /></Field>}
      {p.fields.payment && <Field label={a.payment}><input value={payment} onChange={(e) => setPayment(e.target.value)} placeholder={a.paymentHint} /></Field>}
      {p.fields.address && <label className="col g6"><span className="label">{a.address}</span><textarea className="input" rows={3} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" /></label>}
      {p.fields.timeline && (
        <div className="col g8">
          <span className="label">{a.timeline}</span>
          <span className="row g8">
            <button type="button" aria-pressed={timelineOk === true} className={`pill ${timelineOk === true ? "green" : ""}`} onClick={() => setTimelineOk(true)}>{a.yes}</button>
            <button type="button" aria-pressed={timelineOk === false} className={`pill ${timelineOk === false ? "amber" : ""}`} onClick={() => setTimelineOk(false)}>{a.no}</button>
          </span>
          {timelineOk === false && <textarea className="input" rows={2} value={timelineNote} onChange={(e) => setTimelineNote(e.target.value)} placeholder={a.note} aria-label={a.note} />}
        </div>
      )}
      <label className="row g10"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required /><span className="sm">{a.agree}</span></label>
      <Problem lang={p.lang} text={error ?? undefined} />
      <Submit busy={pending} label={a.send} doing={a.sending} />
    </form>
  );
}
