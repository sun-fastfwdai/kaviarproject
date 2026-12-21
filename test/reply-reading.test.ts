import { describe, expect, it } from "vitest";
import { creatorWrittenText, readInboundReply, wantsOut, type InboundRead } from "@/lib/creators/inbound-read";
import { matchThreadToCreator, oursFrom, ourAddressSet } from "@/lib/mail/match";
import { letterKind } from "@/lib/mail/read";

/** Layer 1: how a reply is read. The board column and the agent's draft both follow from this one word. */
const SAID: Record<InboundRead, string[]> = {
  accepted: ["Sounds great, count me in!", "I'm in!! Send it over", "Yes, I'd love to do this", "Hi Lumi,\n\nLet's do it.\n\nBest,\nMaya", "I just signed up, thank you!", "Sounds good! What do you need from me?"],
  declined: ["Not interested, thanks.", "I'll have to pass this time, sorry", "No thank you", "Please unsubscribe me", "Take me off your list", "STOP"],
  counter: ["My rate is $300 per video", "Sounds good, but I usually charge $450 for this", "Could we do $200 instead?", "I'm not interested in gifted, I charge $300", "I only do paid collabs"],
  question: ["How long does the video need to be?", "Can you tell me more about the product?", "What are the usage rights?", "Hi! When would it ship?"],
  will_complete: ["I'll fill out the form tonight", "Let me sign up now", "I will complete the form tomorrow, thanks"],
  unclear: ["Thanks for the email.", "👍", "Hello,", "", "I'm in LA this week."],
};

describe("reading a creator's reply", () => {
  for (const [read, lines] of Object.entries(SAID)) for (const line of lines) it(`${read}: ${JSON.stringify(line)}`, () => expect(readInboundReply(line)).toBe(read));

  it("reads only what they typed, not the email quoted under it", () => {
    const quoted = "Sounds great, count me in!\n\nOn Mon, Dec 21, 2026 at 9:14 AM Lumi <hello@lumi.example>\nwrote:\n> Would you like to take part? Not interested? Stop hearing from us: https://kaviar.example/u/abc.def";
    expect(creatorWrittenText(quoted)).toBe("Sounds great, count me in!");
    expect(readInboundReply(quoted)).toBe("accepted");
    expect(readInboundReply("Not for me, thanks\n\nFrom: Lumi <hello@lumi.example>\nSent: Monday\nTo: Maya\nCount me in!")).toBe("declined");
    expect(readInboundReply("How many videos?\n\n2026년 12월 21일 (월) 오전 9:14, Lumi <hello@lumi.example>님이 작성:\n> count me in")).toBe("question");
  });
  it("a rate card in a signature is not a counter offer", () => expect(readInboundReply("Count me in!\n\nBest,\nMaya\nRates from $300")).toBe("accepted"));
  it("a yes with a condition is not a yes yet", () => expect(readInboundReply("Before I agree, what are the usage rights?")).toBe("question"));

  it("only a clear stop is acted on without a person", () => {
    for (const t of ["unsubscribe", "Please stop emailing me", "remove me from this list", "do not contact me again", "stop"]) expect(wantsOut(t), t).toBe(true);
    for (const t of ["Not interested, thanks", "I didn't mean to unsubscribe!", "I can't stop using it", "Sounds good\n\n> Stop hearing from us: https://kaviar.example/u/abc.def\n> unsubscribe"]) expect(wantsOut(t), t).toBe(false);
  });
});

describe("mail nobody typed", () => {
  const from = "mailer-daemon@googlemail.com", base = { from, subject: "Delivery Status Notification (Failure)", body: "" };
  it("tells a dead address from a full inbox, a delay and an out-of-office", () => {
    expect(letterKind({ ...base, body: "550 5.1.1 The email account that you tried to reach does not exist." })).toBe("bounce");
    expect(letterKind({ ...base, body: "552 5.2.2 The email account is over quota." })).toBe("refused");
    expect(letterKind({ ...base, body: "550 5.7.1 Message blocked as spam" })).toBe("refused");
    expect(letterKind({ ...base, subject: "Delivery Status Notification (Delay)", body: "We will keep trying" })).toBe("delay");
    expect(letterKind({ from: "maya@mail.example", subject: "Automatic reply: Lumi", body: "Back on Monday" })).toBe("auto");
    expect(letterKind({ from: "maya@mail.example", subject: "Re: Lumi", body: "Hi", auto: "auto-replied" })).toBe("auto");
    expect(letterKind({ from: "maya@mail.example", subject: "Re: Lumi", body: "Hi", auto: "no" })).toBe("person");
  });
});

describe("which creator a thread belongs to", () => {
  const people = [{ campaignInfluencerId: "maya", email: "maya@mail.example" }, { campaignInfluencerId: "noor", email: "noor@mail.example" }], ours = ourAddressSet(["Hello <hello@lumi.example>", "team@lumi.example"]);
  const known = [{ gmailThreadId: "t1", campaignInfluencerId: "maya" }];
  it("a thread we know wins, even when they answer from another address", () => expect(matchThreadToCreator("t1", [{ from: "maya.private@other.example", to: "hello@lumi.example" }], known, people, ours)).toEqual({ campaignInfluencerId: "maya", matchedBy: "threadId" }));
  it("a new thread is matched by who wrote it", () => expect(matchThreadToCreator("t9", [{ from: "Noor <NOOR@mail.example>", to: "hello@lumi.example" }], known, people, ours)).toEqual({ campaignInfluencerId: "noor", matchedBy: "address" }));
  it("a bounce is matched by the address it is about", () => expect(matchThreadToCreator("t9", [{ from: "mailer-daemon@googlemail.com", to: "hello@lumi.example", failed: "noor@mail.example" }], known, people, ours)?.campaignInfluencerId).toBe("noor"));
  it("a stranger, and our own second mailbox, match nobody", () => {
    expect(matchThreadToCreator("t9", [{ from: "news@shop.example", to: "hello@lumi.example" }], known, people, ours)).toBeNull();
    expect(matchThreadToCreator("t9", [{ from: "team@lumi.example", to: "hello@lumi.example" }], known, [...people, { campaignInfluencerId: "x", email: "team@lumi.example" }], ours)).toBeNull();
  });
  it("one of our own mailboxes can play the creator in a test, with or without a +tag", () => {
    const seen = oursFrom("hello@lumi.example", ours, ["team+yes@lumi.example"]);
    expect(seen.has("team@lumi.example")).toBe(false);
    expect(seen.has("hello@lumi.example")).toBe(true);
  });
});
