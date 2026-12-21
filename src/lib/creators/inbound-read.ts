/** What the creator's latest line says, ignoring the quoted thread underneath. */
export type InboundRead = "accepted" | "declined" | "counter" | "question" | "will_complete" | "unclear";

// Where the mail we sent starts again under theirs: Gmail and Apple ("On … wrote:"), Outlook ("From: … Sent: …"), forwards, and Korean Gmail.
const QUOTED = /\n[ \t]*(?:On\b[^\n]{0,200}(?:\n[^\n]{0,120})?\bwrote:|[^\n]{0,200}님이 작성:|-{2,}[ \t]*(?:Original|Forwarded) Message|Begin forwarded message:|_{5,}|From:[ \t][^\n]*\n[ \t]*(?:Sent|Date|To):)/i;
const SIGNED = /^(?:thanks(?: so much| again)?|thank you(?: so much)?|many thanks|best(?: regards| wishes)?|kind regards|warm(?:ly| regards)?|regards|cheers|sincerely|talk soon|xo+|love)[\s,.!~-]*$/i;
const HELLO = /^(?:hi|hii+|hello|hey|heya|dear|good (?:morning|afternoon|evening))\b[^.?!\n]{0,40}[,.!]*$/i;

/** Only the words they typed: no quoted mail, no "Sent from my iPhone", no signature, and never our own unsubscribe line. */
export function creatorWrittenText(body: string): string {
  const cut = `\n${body.replace(/\r\n?/g, "\n")}`.split(QUOTED)[0] ?? body;
  const lines = cut.split("\n").filter((l) => !/^\s*>/.test(l) && !/\/u\/[\w-]+\./.test(l) && !/^\s*(?:sent from my|get outlook for)\b/i.test(l));
  let words = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i].trim();
    // "Best," with a name under it is a signature once something has been said; a rate card down there is not an offer.
    if (words && (l === "--" || l === "—" || (SIGNED.test(l) && lines.slice(i + 1).filter((x) => x.trim()).length <= 6 && /[,\-~]$|^\S+$/.test(l) && !lines.slice(i + 1).some((x) => /[?]/.test(x) || x.trim().split(/\s+/).length > 9)))) return lines.slice(0, i).join("\n").trim();
    if (l && !HELLO.test(l)) words += 1;
  }
  return lines.join("\n").trim();
}

/** They asked us to stop writing. This one is acted on straight away, without waiting for a person. */
export function wantsOut(body: string): boolean {
  const t = creatorWrittenText(body).toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(?:do not|don't|didn't|did not|never) (?:want to |mean to )?unsubscribe/.test(t)) return false;
  return /\bunsubscribe\b/.test(t) || /\bopt(?:ing)?[ -]?(?:me )?out\b/.test(t)
    || /\b(?:stop|quit) (?:e-?mailing|contacting|messaging|writing(?: to)?|spamming)\b/.test(t) || /\bstop (?:sending )?(?:me )?(?:these |the |your |any more |more )?(?:e-?mails?|messages?|spam)\b/.test(t)
    || /\b(?:remove|take|delete) me (?:from|off)\b/.test(t) || /\b(?:do not|don't) (?:contact|e-?mail|message|write to) me\b/.test(t) || /^\s*(?:stop|remove|unsubscribe)[\s.!]*$/.test(t);
}

/** A reading for the board: which column, and what the draft should answer. Only `wantsOut` changes a deal by itself. */
export function readInboundReply(body: string): InboundRead {
  const text = creatorWrittenText(body);
  if (!text) return "unclear";
  if (wantsOut(body)) return "declined";
  const all = text.toLowerCase().replace(/[’‘]/g, "'").split("\n").filter((l) => !HELLO.test(l.trim())).join("\n").trim();
  if (!all) return "unclear";
  const asks = /\?/.test(all) || /\b(?:can you|could you|would you|tell me more|more (?:info|details|information)|how (?:much|do|does|long|many)|let me know (?:what|how|when|if))\b/.test(all);

  // Money first: "sounds good, but my rate is $300" is not a yes yet, and "not interested in gifted, I charge $300" is not a no.
  const sum = /(?:[$€£₩]\s*\d|\b\d[\d,.]*\s*(?:usd|dollars|bucks|eur|euros|krw|won)\b)/.test(all);
  const bargains = /\b(?:my (?:usual |normal |standard )?(?:rates?|fees?|price|minimum)|i (?:usually |normally |typically |would |do )?charge|i'd (?:need|want|ask)|i would need|too low|instead|at least|can we (?:do|make|say)|could we (?:do|make|say)|per (?:video|post|reel)|adjust|budget|paid (?:collabs?|collaborations?|partnerships?|work|only)|only (?:do|take|accept) paid|rates? (?:is|are|start))\b/.test(all);
  const hardNo = /\b(?:not interested|no,? thanks?|no,? thank you|i'?ll (?:have to |need to )?pass|(?:going|have|need) to (?:pass|decline)|pass on this|i (?:have to |must |will )?decline|not (?:a (?:good |great )?fit|for me)|can'?t (?:take (?:this|it|that|on)|commit|participate|make it work)|(?:won't|will not|not) be able to (?:take part|participate|do (?:it|this)|commit|join)|not taking (?:on )?(?:any )?(?:new |more )?(?:collabs?|collaborations?|work|projects?|brands?))\b/.test(all);
  const offersWork = sum && bargains;
  if (offersWork && !/\b(?:no,? thanks?|no,? thank you|i'?ll pass|decline)\b/.test(all)) return "counter";
  if (hardNo) return "declined";
  if (/\b(?:my (?:usual |normal |standard )?(?:rates?|fees?|price)|i (?:usually |normally |typically )?charge|only (?:do|take|accept) paid|paid (?:collabs?|collaborations?|partnerships?|work) only)\b/.test(all)) return "counter";

  const notYet = /\b(?:before|until|unless|if) i (?:agree|accept|sign|say yes|commit)\b|\b(?:haven'?t|have not|didn'?t|not|never) (?:yet )?(?:signed up|agree|accept)|\bi (?:don'?t|can'?t|cannot|won'?t) (?:agree|accept)\b/.test(all);
  const done = /\b(?:i(?:'ve| have)? (?:just |already )?(?:signed up|filled (?:out |in )?(?:the |your )?form|submitted (?:the |your )?form|completed (?:the |your )?form)|(?:just|already) signed up)\b/.test(all);
  const will = /\b(?:i'?ll|i will|i'm going to|going to|gonna|let me|about to|will) (?:\w+ ){0,2}?(?:sign up|fill (?:(?:it|that|this) )?(?:out|in)|fill (?:the|your|that) form|do the form|complete (?:the|your|that) form|submit (?:the|your|that) form|get (?:that|the) form)\b|\bfilling (?:out |in )?(?:the |your |that )?form\b/.test(all);
  // "I'm in" is a yes; "I'm in LA" is where they live.
  const yes = /\b(?:count me in|i'?m (?:so |totally |definitely |100% )?(?:in|down)(?=\s*(?:$|[.!,;)\n—–-]|and\b|for (?:this|it|sure)\b|let'?s\b|thank))|i accept|i agree|sounds (?:good|great|amazing|perfect|fun|awesome|lovely)|let'?s do (?:it|this)|i'?ll do it|i(?:'d| would) (?:absolutely |really )?(?:love|be (?:happy|excited|thrilled|down|interested)) to|happy to (?:join|take part|participate|do (?:it|this))|works for me|yes,? please|absolutely|i'?m (?:very |really |so |super |definitely )?interested)\b/.test(all) || /^\s*(?:yes|yep|yeah|sure|deal|ok(?:ay)?)\b[\s.,!]*(?:$|\n)/.test(all);
  const sure = /\b(?:count me in|i accept|i agree|sounds (?:good|great|amazing|perfect)|let'?s do (?:it|this)|i'?ll do it|i'?m (?:so |totally |definitely )?in\b)/.test(all);

  if (done && !notYet) return "accepted";
  if (will && !asks) return "will_complete";
  if (yes && !notYet && (!asks || sure)) return "accepted";
  if (will) return "will_complete";
  if (asks) return "question";
  return "unclear";
}
