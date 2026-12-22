import type { Funnel } from "@/lib/creators/status";

export const STAGE_KEYS = ["sent", "replied", "negotiating", "signed", "shipped", "delivered", "posted"] as const;
export type StageKey = (typeof STAGE_KEYS)[number];

function cell(person: { funnel: Funnel; inbounds: number }, ships: boolean): StageKey | "closed" {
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
  return where === "closed" ? "sent" : where;
}

export { cell as stageCell };
