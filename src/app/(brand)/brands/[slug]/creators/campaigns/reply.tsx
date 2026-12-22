"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { replyToCreator } from "../actions";

/** Write the next line in this creator's thread. It waits as a draft until someone approves it. */
export function ReplyForm({ slug, personId, subject }: { slug: string; personId: string; subject: string }) {
  const [subj, setSubj] = useState(subject);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (saved) return <span className="sm i2">Draft saved. Approve it to put the reply on the reply queue.</span>;
  return (
    <form className="col g8" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await replyToCreator(slug, personId, subj, body);
        if ("error" in r) setError(r.error);
        else { setSaved(true); router.refresh(); }
      });
    }}>
      <label className="col g6"><span className="label">Subject</span><div className="input"><input value={subj} onChange={(e) => setSubj(e.target.value)} maxLength={200} /></div></label>
      <label className="col g6"><span className="label">Reply</span><textarea className="input" rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} placeholder="Write the reply" style={{ padding: "8px 10px", lineHeight: "20px", resize: "vertical" }} /></label>
      {error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{error}</span>}
      <button className="btn sm" type="submit" disabled={pending} style={{ alignSelf: "flex-start" }}>{pending ? "Saving…" : "Save draft"}</button>
    </form>
  );
}
