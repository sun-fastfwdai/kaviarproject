/** What the creator's latest line says, ignoring the quoted thread underneath. */
export type InboundRead = "accepted" | "declined" | "counter" | "question" | "will_complete" | "unclear";

export function creatorWrittenText(body: string): string {
  const cut = body.split(/\n\s*(On .+wrote:|-{2,}\s*Original Message|_{5,})/im)[0] ?? body;
  return cut.split("\n").filter((line) => !line.startsWith(">")).join("\n").trim();
}

/** A keyword reading for the board sentence. It does not write the deal. */
export function readInboundReply(body: string): InboundRead {
  const text = creatorWrittenText(body);
  if (!text) return "unclear";
  const latest = (text.split(/\n\s*\n/)[0] ?? text).toLowerCase();
  const all = text.toLowerCase();
  if (/\b(unsubscrib|stop emailing|remove me from)\b/.test(all)) return "declined";
  if (/\b(not interested|i'?ll pass|no thanks?|i decline)\b/.test(latest)) return "declined";
  if (/\b(signed up|sign[ -]?up(?:ped)?|i'?m in|count me in|i accept|i agree|sounds good|let'?s do (?:it|this)|i'?ll do it)\b/.test(latest)) return "accepted";
  if (/\b(fill(?:ing|ed)? (?:out |in )?(?:the )?form|get that form)\b/.test(all)) return "will_complete";
  if (/(\$\s*\d+|\b\d+\s*(?:usd|dollars)\b)/.test(latest) && /\b(rate|instead|can we|adjust|my (?:fee|price))\b/.test(all)) return "counter";
  if (/\?/.test(latest) || /\b(can you|could you|what(?:'s| is)|tell me more|how much)\b/.test(all)) return "question";
  return "unclear";
}
