export type SupportMessage = { id: string; dir: "in" | "out"; body: string; at: string; by: "customer" | "ai" | "team" };
export type SupportThread = { id: string; email: string; name: string; subject: string; status: "open" | "answered" | "closed"; messages: SupportMessage[] };
export type SupportBox = { auto: boolean; threads: SupportThread[] };
