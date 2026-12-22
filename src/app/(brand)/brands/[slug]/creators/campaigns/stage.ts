import type { Funnel } from "@/lib/creators/status";

export const STAGE_KEYS = ["sent", "negotiating", "signed", "shipped", "delivered", "posted"] as const;
export type StageKey = (typeof STAGE_KEYS)[number];
type StageCell = StageKey | "replied" | "closed";

function cell(person: { funnel: Funnel; inbounds: number }, ships: boolean): StageCell {
  if (person.funnel === "closed") return "closed";
  if (person.funnel === "posted" || person.funnel === "completed") return "posted";
  if (ships && person.funnel === "delivered") return "delivered";
  if (ships && person.funnel === "shipped") return "shipped";
  if (person.funnel === "accepted") return "signed";
  if (person.inbounds >= 2) return "negotiating";
  if (person.inbounds >= 1) return "replied";
  return "sent";
}

export function stageKey(person: { funnel: Funnel; inbounds: number }, ships: boolean): StageKey {
  const where = cell(person, ships);
  return where === "closed" || where === "replied" ? "sent" : where;
}

/** First replies live under Replies. Later stages keep their own card. */
export function opsQuery(person: { funnel: Funnel; inbounds: number }, ships: boolean): string {
  return cell(person, ships) === "replied" ? "queue=reply" : `stage=${stageKey(person, ships)}`;
}

export { cell as stageCell };
