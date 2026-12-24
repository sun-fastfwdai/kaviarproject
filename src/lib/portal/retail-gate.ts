import type { Dropship } from "../db/schema";
import { STAGES } from "./dropship";

export type RetailApplyMode = "start" | "continue";

/** What the explore desk should offer besides the live figures. */
export type RetailGate = {
  slug: string;
  apply: RetailApplyMode | null;
  applyHref: string;
  deskHref: string;
  stageLabel?: string;
  review?: { products: number; submittedAt?: string };
};

function applicationStarted(drop: Dropship | null | undefined, products: number) {
  return Boolean(drop?.applyStartedAt || drop?.profile?.legalName?.trim() || drop?.profile?.contactEmail?.trim() || products > 0);
}

/** Apply stays available until the brand submits. After that the desk shows review or the approved stage. */
export function retailGate(slug: string, drop: Dropship | null | undefined, products: number, deskHref = `/portal/${slug}/online-retail`): RetailGate {
  const applyHref = `${deskHref}/apply`;
  if (drop?.status === "submitted") {
    return { slug, apply: null, applyHref, deskHref, review: { products, submittedAt: drop.submittedAt } };
  }
  if (drop?.status === "approved") {
    const stage = STAGES.find((s) => s.id === (drop.stage ?? "approved")) ?? STAGES[0];
    return { slug, apply: null, applyHref, deskHref, stageLabel: stage.label };
  }
  return { slug, apply: applicationStarted(drop, products) ? "continue" : "start", applyHref, deskHref };
}
