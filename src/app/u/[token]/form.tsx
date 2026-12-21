"use client";
import { useState, useTransition } from "react";
import { AUTH } from "@/components/site/auth-copy";
import { Problem, Submit } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

export function StopForm({ lang, token, email, stopped }: { lang: Lang; token: string; email: string; stopped: boolean }) {
  const [done, setDone] = useState(stopped), [error, setError] = useState<string>(), [busy, start] = useTransition(), t = AUTH[lang].stop;
  if (done) return <div className="col g8" role="status"><h1 className="h2">{t.done}</h1><p className="v2-body">{t.back}</p></div>;
  return (
    <form className="col g16" onSubmit={(e) => {
      e.preventDefault(); setError(undefined);
      start(async () => { const r = await fetch(`/api/u/${token}`, { method: "POST" }).catch(() => null); if (r?.ok) setDone(true); else setError(t.failed); });
    }}>
      <div className="col g8"><h1 className="h2">{t.ask}</h1><p className="v2-body">{t.text}<br /><b>{email}</b></p></div>
      <Problem lang={lang} text={error} />
      <Submit busy={busy} label={t.go} doing={t.going} />
    </form>
  );
}
