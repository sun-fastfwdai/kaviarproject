"use client";
import { useActionState } from "react";
import { writeAdsFromSignal, type State } from "../../creative/actions";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";

/** "Write the ads": Remy writes a batch from this signal and it opens in Creative studio. */
export function WriteAdsForm({ slug, signal, disabled }: { slug: string; signal: string; disabled?: boolean }) {
  const [state, action, pending] = useActionState<State, FormData>(writeAdsFromSignal.bind(null, slug, signal), undefined);
  return (
    <form action={action} className="col g8">
      <div className="row g8">
        <Select variant="chip" name="count" defaultValue="6" label="How many ads" prefix="Ads" items={[3, 6, 9].map((n) => ({ value: String(n), label: String(n) }))} />
        <Select variant="chip" name="kind" defaultValue="static" label="What kind of ads"
          items={[{ value: "static", label: "Static images" }, { value: "video", label: "Product video" }, { value: "ugc", label: "UGC video" }, { value: "mixed", label: "Static, video & UGC" }]} />
        <button className="btn dark" disabled={pending || disabled} style={{ height: 34 }}>
          {pending ? <Icon name="spinner" size={14} className="spin" color="#fff" /> : <Icon name="pencil" size={14} color="#fff" />}
          {pending ? "Remy is writing the ads…" : "Write the ads"}
        </button>
      </div>
      {pending && <span className="xs i3">Usually 20–40 seconds. They open in Creative studio for review.</span>}
      {state?.error && <div key={state.at} className="notice red" role="alert">{state.error}</div>}
    </form>
  );
}
