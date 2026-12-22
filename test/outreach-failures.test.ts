/**
 * What goes wrong around a cold send: dead addresses, people who ask us to stop, links that are old or used twice, someone signing up
 * twice, a mailbox watch that lapses, an email service that is down, and codes that are wrong.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { APP, HOOK, startWorld, type World } from "./world";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error("redirect"), { to }); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));

let w: World;
beforeAll(async () => { w = await startWorld("failures"); }, 120_000);
afterAll(async () => { await w?.stop(); });

let n = 0;
/** One creator who has had their first email. */
async function wrote(v: { email?: string; send?: boolean; offer?: "gifted" | "paid" } = {}) {
  const tag = `x${++n}`, brand = await w.brand(`Brand${tag}`), box = `hello@${tag}.example`, conn = await w.mailbox(box, [brand.id]), email = v.email ?? `maya@${tag}mail.example`, handle = `maya_${tag}`;
  const camp = await w.campaign(brand, { offer: v.offer, live: v.send !== false, people: [{ handle, name: "Maya Lind", email }] }), ci = camp.people[handle];
  if (v.send === false) {
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    await w.approveAll(brand.id, camp.id);
  }
  return { brand, box, conn, camp, ci, email, handle };
}
const sentTo = (email: string) => w.gmail.sends.filter((s) => s.to === email.toLowerCase());
const post = async (path: string, body: unknown = {}) => {
  const url = new URL(path, APP), token = url.pathname.split("/").pop()!;
  const { POST } = url.pathname.startsWith("/api/u/") ? await import("@/app/api/u/[token]/route") : await import("@/app/api/f/c/[token]/route");
  const res = await POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ token }) });
  return { status: res.status, body: await res.json() as { ok?: boolean; portal?: string | null; error?: string } };
};
/** Answer them, and take the sign-up link out of the email they get. */
async function linkFor(s: Awaited<ReturnType<typeof wrote>>) {
  w.gmail.answer(s.email, "Sounds great, count me in!");
  await w.deliverPushes(); await w.cron(); await w.approveAll(s.brand.id, s.camp.id); await w.cron();
  return new URL(sentTo(s.email).at(-1)!.text.match(/https:\S+\/f\/c\/\S+/)![0]);
}
const submit = (link: URL, v: Record<string, unknown> = {}) => post(`/api${link.pathname}${link.search}`, { fullName: "Maya Lind", email: "", handle: "", phone: "", payment: "", address: "12 Elm Street, Austin, TX 78701", timelineOk: true, timelineNote: "", agreed: true, ...v });
const open = async (link: URL) => { const { readPublicForm } = await import("@/lib/creators/form"); return readPublicForm(link.pathname.split("/").pop()!, { handle: link.searchParams.get("u"), email: link.searchParams.get("e"), sig: link.searchParams.get("s") }); };

describe("an address that doesn't exist", () => {
  it("closes the row, stops every other email to it, and is never answered or counted as a reply", async () => {
    w.gmail.dead.add("ghost@nowhere.example");
    const s = await wrote({ email: "ghost@nowhere.example" }), other = await wrote({ email: "Ghost@nowhere.example", send: false });
    await w.deliverPushes();
    const report = (await w.cron()).body!;
    expect(report.firstTouch.sent).toBe(0);
    expect(await w.column(s.brand.id, s.camp.id, s.ci)).toMatchObject({ funnel: "closed", detail: "dropped", inbounds: 0, sentence: "Email bounced · this address does not exist" });
    expect(await w.events(s.ci)).toContain("bounced");
    expect(await w.events(s.ci)).not.toContain("reply_read");
    expect(await w.waiting(s.camp.id)).toHaveLength(0);
    expect(sentTo("ghost@nowhere.example")).toHaveLength(1);
    await w.cron();
    expect(sentTo("ghost@nowhere.example")).toHaveLength(1);
    expect((await w.column(other.brand.id, other.camp.id, other.ci))?.funnel).toBe("closed");
  });
  it("a full inbox or an out-of-office is neither a dead address nor a reply", async () => {
    const s = await wrote();
    w.gmail.answer(s.email, "552 5.2.2 The email account that you tried to reach is over quota.", { from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", headers: { "X-Failed-Recipients": s.email } });
    w.gmail.answer(s.email, "I'm away until Monday. Sounds good!", { subject: "Automatic reply: Brand", headers: { "Auto-Submitted": "auto-replied" } });
    await w.deliverPushes(); await w.cron();
    expect(await w.column(s.brand.id, s.camp.id, s.ci)).toMatchObject({ funnel: "awaiting_reply", detail: "silent", inbounds: 0 });
    expect(await w.waiting(s.camp.id)).toHaveLength(0);
    const { optedOut } = await import("@/lib/mail/optout");
    expect(await optedOut(s.email)).toBeNull();
  });
});

describe("someone who asks us to stop", () => {
  const stopLinkIn = (email: string) => new URL(sentTo(email)[0].text.match(/https:\S+\/u\/\S+/)![0]);
  it("every first email carries the link, the header mail apps use, and our postal address", async () => {
    const s = await wrote(), [first] = sentTo(s.email);
    expect(first.text).toMatch(/Stop hearing from us: https:\/\/kaviar\.example\/u\//);
    expect(first.text).toContain("1 Test Street, New York");
    expect(first.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/kaviar\.example\/api\/u\/[^>]+>$/);
    expect(first.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
  it("by the link: an approved email already in the queue does not leave, here or at another brand", async () => {
    const email = "stop@quiet.example", s = await wrote({ email });
    w.gmail.answer(email, "How long is the video?");
    await w.deliverPushes(); await w.cron();
    const other = await wrote({ email, send: false }); // another brand's first email, approved and waiting too
    expect(await w.approveAll(s.brand.id, s.camp.id)).toBe(1); // approved, waiting for the next run
    expect((await post(sentTo(email)[0].headers["List-Unsubscribe"].slice(1, -1))).status).toBe(200);
    await w.cron(); await w.daily(); await w.cron();
    expect(sentTo(email)).toHaveLength(1);
    for (const x of [s, other]) expect(await w.column(x.brand.id, x.camp.id, x.ci)).toMatchObject({ funnel: "closed", detail: "declined" });
    // A person writing by hand, and a new campaign's agent, are stopped too.
    const { enqueueOutreach } = await import("@/lib/mail/queue");
    expect(await enqueueOutreach({ campaignInfluencerId: s.ci, subject: "Hi again", body: "Hello" })).toHaveProperty("error");
    const later = await w.campaign(s.brand, { live: false, people: [{ handle: `again_${++n}`, email }] });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(later.id);
    expect(await w.waiting(later.id)).toHaveLength(0);
  });
  it("opening the link changes nothing: mail scanners open every link", async () => {
    const s = await wrote(), link = stopLinkIn(s.email), { readStop } = await import("@/lib/mail/optout"), { GET } = await import("@/app/api/u/[token]/route"), token = link.pathname.split("/").pop()!;
    expect(await readStop(token)).toMatchObject({ email: s.email, stopped: false });
    expect((await GET(new NextRequest(`${APP}/api/u/${token}`), { params: Promise.resolve({ token }) })).status).toBe(307);
    expect(await readStop(token)).toMatchObject({ stopped: false });
  });
  it("a made-up link stops nobody", async () => {
    const s = await wrote(), token = stopLinkIn(s.email).pathname.split("/").pop()!;
    expect((await post(`/api/u/${token.slice(0, -4)}AAAA`)).status).toBe(404);
    expect((await post(`/api/u/${Buffer.from(JSON.stringify({ u: s.ci })).toString("base64url")}.x`)).status).toBe(404);
  });
  it("by writing 'unsubscribe': acted on without waiting for a person", async () => {
    const s = await wrote();
    w.gmail.answer(s.email, "Please unsubscribe me.");
    await w.deliverPushes(); await w.cron(); await w.cron();
    expect((await w.column(s.brand.id, s.camp.id, s.ci))?.funnel).toBe("closed");
    expect(await w.waiting(s.camp.id)).toHaveLength(0);
    expect(sentTo(s.email)).toHaveLength(1);
  });
  it("a stop that is still unread is heard before anything leaves in the same run", async () => {
    const s = await wrote();
    w.gmail.answer(s.email, "How long is the video?");
    await w.deliverPushes(); await w.cron(); await w.approveAll(s.brand.id, s.camp.id);
    w.gmail.answer(s.email, "Actually, stop emailing me.");
    await w.deliverPushes(); await w.cron();
    expect(sentTo(s.email)).toHaveLength(1);
  });
});

describe("the sign-up link", () => {
  it("signs them up, emails the portal link once, and says so when it is opened again", async () => {
    const s = await wrote(), link = await linkFor(s);
    expect(await open(link)).toMatchObject({ state: "open", handle: s.handle, email: s.email });
    const r = await submit(link, { email: s.email });
    expect(r.body).toMatchObject({ ok: true, portal: expect.stringContaining(`${APP}/creator/login?k=`) });
    const mail = w.resend.to(s.email);
    expect(mail.map((m) => m.subject)).toEqual([`You’re in: ${s.brand.name}`]);
    expect(mail[0].text).toContain("Open your portal: https://kaviar.example/creator/login?k=");
    expect(await open(link)).toMatchObject({ state: "done", portal: expect.stringContaining("/creator/login?k=") });
    await submit(link, { email: s.email, address: "99 New Street, Austin, TX 78701" });
    expect(w.resend.to(s.email)).toHaveLength(1);
    expect(await w.column(s.brand.id, s.camp.id, s.ci)).toMatchObject({ funnel: "accepted", address: "99 New Street, Austin, TX 78701" });
  });
  it("pressed twice at the same moment is one sign-up, one account, one email", async () => {
    const s = await wrote(), link = await linkFor(s);
    const all = await Promise.all(Array.from({ length: 5 }, () => submit(link, { email: s.email })));
    expect(all.every((r) => r.body.ok)).toBe(true);
    const X = w.schema;
    expect(await w.db.select().from(X.campaignFormSubmissions).where(eq(X.campaignFormSubmissions.campaignId, s.camp.id))).toHaveLength(1);
    expect(await w.db.select().from(X.campaignInfluencerDeals).where(eq(X.campaignInfluencerDeals.campaignInfluencerId, s.ci))).toHaveLength(1);
    expect(await w.db.select().from(X.creators).where(eq(X.creators.email, s.email))).toHaveLength(1);
    expect(w.resend.to(s.email)).toHaveLength(1);
    expect((await w.kay.getKayBoard(s.brand.id, s.camp.id))!.people).toHaveLength(1);
  });
  it("closes when the campaign does", async () => {
    const s = await wrote(), link = await linkFor(s);
    await w.db.update(w.schema.kayCampaigns).set({ stage: "complete" }).where(eq(w.schema.kayCampaigns.id, s.camp.id));
    expect((await open(link))?.state).toBe("closed");
    expect((await submit(link, { email: s.email })).status).toBe(400);
    expect(w.resend.to(s.email)).toHaveLength(0);
  });
  it("changed by hand, it is nobody's: they apply like a stranger and the invited creator is untouched", async () => {
    const s = await wrote(), link = await linkFor(s), forged = new URL(link);
    forged.searchParams.set("s", "0".repeat(link.searchParams.get("s")!.length));
    expect(await open(forged)).toMatchObject({ handle: "", email: "", portal: null });
    expect((await submit(forged, { fullName: "Someone Else", email: "thief@else.example", handle: s.handle })).body).toMatchObject({ ok: true, portal: null });
    expect((await w.column(s.brand.id, s.camp.id, s.ci))?.funnel).toBe("awaiting_reply");
    expect(w.resend.to("thief@else.example")).toHaveLength(0);
  });
  it("a new address typed on the form is the one that signs in, and the mail thread stays theirs", async () => {
    const s = await wrote(), link = await linkFor(s), fresh = `new-${s.email}`;
    await submit(link, { email: fresh });
    expect(w.resend.to(fresh)).toHaveLength(1);
    w.gmail.answer(s.email, "One question, when does it ship?");
    await w.deliverPushes(); await w.cron();
    expect(await w.column(s.brand.id, s.camp.id, s.ci)).toMatchObject({ inbounds: 2, funnel: "accepted" });
  });
});

describe("someone who applies through the open form", () => {
  it("waits for the team: a yes opens their portal, a no does nothing, and neither is on the board before", async () => {
    const s = await wrote(), link = new URL(s.camp.form, APP), board = async () => (await w.kay.getKayBoard(s.brand.id, s.camp.id))!;
    expect((await submit(link, { fullName: "Nora Vale", email: "nora@apply.example", handle: "@nora.vale" })).body).toMatchObject({ ok: true, portal: null });
    await submit(link, { fullName: "Nora Vale", email: "nora@apply.example", handle: "nora.vale" });
    await submit(link, { fullName: "Otto Berg", email: "otto@apply.example", handle: "otto.berg" });
    expect((await board()).people).toHaveLength(1);
    const { applicants } = await board();
    expect(applicants.map((a) => a.name).sort()).toEqual(["Nora Vale", "Otto Berg"]);
    expect(w.resend.to("nora@apply.example")).toHaveLength(0);
    const nora = applicants.find((a) => a.name === "Nora Vale")!, otto = applicants.find((a) => a.name === "Otto Berg")!;
    expect(await w.workflow.decideApplicant(s.brand.id, nora.id, true)).toEqual({ ok: true });
    expect(await w.workflow.decideApplicant(s.brand.id, otto.id, false)).toEqual({ ok: true });
    expect(await w.workflow.decideApplicant(s.brand.id, nora.id, false)).toHaveProperty("error");
    expect(w.resend.to("nora@apply.example").map((m) => m.subject)).toEqual([`You’re in: ${s.brand.name}`]);
    expect(w.resend.to("otto@apply.example")).toHaveLength(0);
    const after = await board();
    expect(after.applicants).toHaveLength(0);
    expect(after.people.find((p) => p.id === nora.id)).toMatchObject({ funnel: "accepted", address: "12 Elm Street, Austin, TX 78701" });
  });
});

describe("a mailbox watch that lapses", () => {
  it("replies sent while it was down are still read, without a push", async () => {
    const s = await wrote(), E = w.schema.emailConnections, T = w.schema.emailThreads;
    await w.db.update(E).set({ gmailWatchExpiresAt: new Date(Date.now() - 864e5) }).where(eq(E.id, s.conn.id));
    w.gmail.answer(s.email, "Count me in!");
    w.gmail.notices = []; // Google sends nothing any more
    await w.db.update(T).set({ lastCheckedAt: new Date(Date.now() - 2 * 36e5) }).where(eq(T.emailConnectionId, s.conn.id));
    const caught = (await w.cron()).body?.caughtUp;
    expect(caught?.failed).toBe(0);
    expect(caught?.read).toBeGreaterThanOrEqual(1);
    expect((await w.column(s.brand.id, s.camp.id, s.ci))?.inbounds).toBe(1);
  });
  it("a cursor older than Gmail keeps falls back to reading the inbox by date", async () => {
    const s = await wrote();
    w.gmail.answer(s.email, "What are the usage rights?");
    w.gmail.mailbox(s.box).oldest = 1e9;
    await w.deliverPushes(); await w.cron();
    expect((await w.column(s.brand.id, s.camp.id, s.ci))?.inbounds).toBe(1);
  });
  it("is renewed two days before it ends, not after", async () => {
    const s = await wrote(), E = w.schema.emailConnections;
    await w.db.update(E).set({ gmailWatchExpiresAt: new Date(Date.now() + 47 * 36e5) }).where(eq(E.id, s.conn.id));
    await w.watch();
    const [c] = await w.db.select().from(E).where(eq(E.id, s.conn.id));
    expect(c.gmailWatchExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 864e5);
    expect(w.gmail.watches).toContain(s.box);
  });
});

describe("the creator's way in: an emailed link, then a code", () => {
  const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
  const codeIn = (email: string) => w.resend.to(email).at(-1)!.subject.match(/^(\d{6}) is your Kaviar code$/)?.[1];
  it("the link fills in the email, the code signs them in once, and there is no password", async () => {
    const s = await wrote(), link = await linkFor(s), { requestCode, verifyCode } = await import("@/app/creator/actions"), { emailFromLink } = await import("@/lib/creators/email");
    await submit(link, { email: s.email });
    const portal = new URL(w.resend.to(s.email)[0].text.match(/https:\S+\/creator\/login\?k=\S+/)![0]);
    expect(await emailFromLink(portal.searchParams.get("k")!)).toBe(s.email);
    expect(await emailFromLink(`${portal.searchParams.get("k")}x`)).toBeNull();
    expect(await requestCode(undefined, form({ email: s.email }))).toMatchObject({ step: "code" });
    const code = codeIn(s.email)!;
    jar.clear();
    expect(await verifyCode(undefined, form({ email: s.email, code: code === "000000" ? "000001" : "000000" }))).toMatchObject({ error: expect.stringContaining("isn’t right") });
    await expect(verifyCode(undefined, form({ email: s.email, code }))).rejects.toMatchObject({ to: "/creator" });
    expect(jar.has("kv_creator")).toBe(true);
    expect(await verifyCode(undefined, form({ email: s.email, code }))).toHaveProperty("error"); // it worked once
    const { myBriefs } = await import("@/lib/creators/data"), [me] = await w.db.select().from(w.schema.creators).where(eq(w.schema.creators.email, s.email));
    expect(me.passwordHash).toBeNull();
    expect(await myBriefs(me.id)).toHaveLength(1);
  });
  it("five wrong tries end a code; an unknown email gets the same answer and no mail", async () => {
    const s = await wrote(), { requestCode, verifyCode } = await import("@/app/creator/actions");
    await submit(await linkFor(s), { email: s.email });
    await requestCode(undefined, form({ email: s.email }));
    const code = codeIn(s.email)!, wrong = code === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i += 1) await verifyCode(undefined, form({ email: s.email, code: wrong }));
    expect(await verifyCode(undefined, form({ email: s.email, code }))).toHaveProperty("error");
    const before = w.resend.sent.length;
    expect(await requestCode(undefined, form({ email: "nobody@else.example" }))).toMatchObject({ step: "code" });
    expect(w.resend.sent.length).toBe(before);
  });
  it("a creator the team adds and briefs can sign in straight away", async () => {
    const s = await wrote(), { addCreator } = await import("@/lib/creators/roster"), { sendBrief } = await import("@/lib/creators/data"), { requestCode, verifyCode } = await import("@/app/creator/actions");
    const made = await addCreator({ name: "Ines Roth", email: "ines@team.example", niche: null, country: null, rate: null, handles: [] });
    if ("error" in made) throw new Error(made.error);
    await sendBrief(s.brand, s.camp.briefId, [made.id]);
    expect(w.resend.to("ines@team.example")[0].text).toContain("/creator/login?k=");
    await requestCode(undefined, form({ email: "ines@team.example" }));
    await expect(verifyCode(undefined, form({ email: "ines@team.example", code: codeIn("ines@team.example")! }))).rejects.toMatchObject({ to: "/creator" });
  });
  it("a gifted brief never says paid, and its creators hear when it changes, once in six hours", async () => {
    const s = await wrote({ offer: "gifted" }), { addCreator } = await import("@/lib/creators/roster"), { sendBrief, updateBrief } = await import("@/lib/creators/data");
    const made = await addCreator({ name: "Ola Berg", email: "ola@team.example", niche: null, country: null, rate: null, handles: [] });
    if ("error" in made) throw new Error(made.error);
    await sendBrief(s.brand, s.camp.briefId, [made.id]);
    const invite = w.resend.to("ola@team.example")[0];
    expect(invite.subject).toContain("has a gifted brief for you");
    expect(invite.text).toContain("free. No fee.");
    const B = w.schema.creatorBriefs, [b] = await w.db.select().from(B).where(eq(B.id, s.camp.briefId));
    await updateBrief(s.brand.id, b.id, { title: b.title, body: b.body, terms: b.terms });
    expect(w.resend.to("ola@team.example")).toHaveLength(1); // saved, nothing they read changed
    await updateBrief(s.brand.id, b.id, { title: b.title, body: b.body, terms: { ...b.terms, due: "2027-02-01" } });
    const update = w.resend.to("ola@team.example").at(-1)!;
    expect(update.subject).toBe(`Brief updated: ${b.title}`);
    expect(update.text).toContain("New due date: February 1");
    await updateBrief(s.brand.id, b.id, { title: `${b.title}, take two`, body: b.body, terms: { ...b.terms, due: "2027-02-01" } });
    expect(w.resend.to("ola@team.example")).toHaveLength(2); // the next change waits six hours
  });
});

describe("our own email service", () => {
  it("down when they sign up: the portal email is tried again and arrives once", async () => {
    const s = await wrote(), link = await linkFor(s), E = w.schema.creatorEmails;
    w.resend.down = true;
    expect((await submit(link, { email: s.email })).body).toMatchObject({ ok: true, portal: expect.stringContaining("/creator/login") }); // they still get in from the screen
    w.resend.down = false;
    await w.cron();
    expect(w.resend.to(s.email)).toHaveLength(0); // ten minutes haven't passed
    const [row] = await w.db.select().from(E).where(eq(E.toEmail, s.email));
    await w.db.update(E).set({ events: row.events.map((e) => ({ ...e, at: new Date(Date.now() - 11 * 60_000).toISOString() })) }).where(eq(E.id, row.id));
    await w.cron(); await w.cron();
    expect(w.resend.to(s.email)).toHaveLength(1);
  });
  it("only signed delivery news is believed; it moves the launch check, and a dead address stops outreach", async () => {
    const { POST } = await import("@/app/api/mail/resend/route"), { optedOut } = await import("@/lib/mail/optout");
    const s = await wrote();
    await submit(await linkFor(s), { email: s.email });
    const [mail] = w.resend.to(s.email);
    const news = async (type: string, data: Record<string, unknown> = {}, o: { at?: number; secret?: string } = {}) => {
      const body = JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: mail.id, to: [s.email], ...data } }), at = String(o.at ?? Math.floor(Date.now() / 1000));
      const sig = createHmac("sha256", Buffer.from((o.secret ?? HOOK).replace("whsec_", ""), "base64")).update(`msg_1.${at}.${body}`).digest("base64");
      return (await POST(new NextRequest(`${APP}/api/mail/resend`, { method: "POST", body, headers: { "svix-id": "msg_1", "svix-timestamp": at, "svix-signature": `v1,${sig}` } }))).status;
    };
    expect(await news("email.opened", {}, { secret: `whsec_${Buffer.from("not ours").toString("base64")}` })).toBe(401);
    expect(await news("email.opened", {}, { at: Math.floor(Date.now() / 1000) - 3600 })).toBe(401);
    expect(await w.events(s.ci)).not.toContain("opened");
    for (const t of ["email.delivered", "email.clicked", "email.opened"]) expect(await news(t)).toBe(200);
    expect(await w.events(s.ci)).toEqual(expect.arrayContaining(["delivered", "opened", "clicked"]));
    expect((await w.db.select().from(w.schema.creatorEmails).where(eq(w.schema.creatorEmails.toEmail, s.email)))[0].status).toBe("clicked");
    await news("email.bounced", { bounce: { type: "Transient" } });
    expect(await optedOut(s.email)).toBeNull();
    await news("email.complained");
    expect(await optedOut(s.email)).toBe("complained");
  });
});

describe("letting a new account in", () => {
  it("opening the link lets nobody in; the button does, once; a name can't carry code", async () => {
    const { GET, POST } = await import("@/app/api/access/approve/route"), { askApproval } = await import("@/lib/access/request"), M = w.schema.members;
    const [m] = await w.db.insert(M).values({ email: "new@brandside.example", name: `<img src=x onerror="alert(1)">`, role: "brand" }).returning();
    await askApproval({ kind: "member", id: m.id, title: "Approve brand", lines: ["Someone asked"] });
    const href = w.resend.sent.at(-1)!.text.match(/https:\S+approve\?k=\S+/)![0], k = new URL(href).searchParams.get("k")!, at = async () => (await w.db.select().from(M).where(eq(M.id, m.id)))[0].approvedAt;
    const page = await (await GET(new NextRequest(href))).text();
    expect(page).not.toMatch(/<img src=x|onerror="/); // Kaviar's own pictures are there; what they typed is only words
    expect(page).toContain("&#60;img src=x");
    expect(await at()).toBeNull();
    const press = () => { const f = new FormData(); f.set("k", k); return POST(new NextRequest(`${APP}/api/access/approve`, { method: "POST", body: f })); };
    expect((await press()).status).toBe(200);
    expect(await at()).toBeTruthy();
    await press();
    expect(w.resend.to("new@brandside.example")).toHaveLength(1);
    expect((await GET(new NextRequest(`${APP}/api/access/approve?k=${k}x`))).status).toBe(410);
  });
});

describe("shipping, as the brand works with it", () => {
  it("sees each address without a name, can correct it until it ships, and the creator sees the same parcel", async () => {
    const { brandParcels, brandShipping, setAddress } = await import("@/lib/creators/parcel"), { myBriefs, mySend } = await import("@/lib/creators/data");
    const s = await wrote();
    await submit(await linkFor(s), { email: s.email, address: "Maya Lind\n12 Elm Street, Austin, TX 78701" });
    const parcel = async () => (await brandParcels(s.brand.id, s.camp.id))![0];
    expect(await parcel()).toMatchObject({ label: "Creator 1", address: "12 Elm Street, Austin, TX 78701", status: "preparing", locked: false });
    expect(JSON.stringify(await brandParcels(s.brand.id, s.camp.id))).not.toMatch(/maya|lind|@/i);
    const stranger = await w.brand("Stranger");
    expect(await brandParcels(stranger.id, s.camp.id)).toBeNull();
    expect(await brandShipping(s.brand.id)).toEqual([{ id: s.camp.id, title: expect.any(String), preparing: 1, shipped: 0, delivered: 0 }]); // the way in, on the brand's UGC page
    expect(await brandShipping(stranger.id)).toEqual([]);
    expect(await setAddress(stranger.id, s.ci, "1 Elsewhere Road, Nowhere", w.member.id)).toHaveProperty("error");
    expect(await setAddress(s.brand.id, s.ci, "short", w.member.id)).toHaveProperty("error");
    expect(await setAddress(s.brand.id, s.ci, "Unit 4, 90 Oak Avenue, Austin, TX 78702", w.member.id)).toEqual({ ok: true });
    expect((await w.column(s.brand.id, s.camp.id, s.ci))?.address).toBe("Unit 4, 90 Oak Avenue, Austin, TX 78702"); // the team ships to the new one
    expect(await w.events(s.ci)).toContain("address_changed");
    await w.workflow.saveTracking(s.brand.id, s.ci, "UPS", "1Z999AA10123456784");
    expect(await parcel()).toMatchObject({ status: "shipped", tracking: "1Z999AA10123456784", locked: true });
    expect(await setAddress(s.brand.id, s.ci, "Too late, 1 Late Lane, Austin", w.member.id)).toEqual({ error: "This one has already shipped." });
    const [me] = await w.db.select().from(w.schema.creators).where(eq(w.schema.creators.email, s.email));
    const { okayCampaign } = await import("@/lib/creators/agreements"), [{ sendId }] = await myBriefs(me.id);
    expect((await mySend(me.id, sendId))?.shipping).toBeNull(); // the usage rights come first
    await okayCampaign(me.id, s.camp.id, "Maya Lind", null);
    expect((await mySend(me.id, sendId))?.shipping).toMatchObject({ status: "shipped", carrier: "UPS", tracking: "1Z999AA10123456784" });
  });
  it("is not there on a campaign that ships nothing", async () => {
    const { brandParcels } = await import("@/lib/creators/parcel"), s = await wrote({ offer: "paid" });
    expect(await brandParcels(s.brand.id, s.camp.id)).toEqual([]); // paid creators still need the product; nobody has signed up yet
    await w.db.update(w.schema.kayCampaigns).set({ playbook: "paid_direct" }).where(eq(w.schema.kayCampaigns.id, s.camp.id));
    expect(await brandParcels(s.brand.id, s.camp.id)).toBeNull();
  });
});

describe("video numbers", () => {
  it("a read that fails or comes back half empty never wipes good numbers", async () => {
    const { keepCounts } = await import("@/lib/creators/performance");
    const had = { at: "2026-12-20", views: 900, likes: 40, comments: 3, shares: 1, saves: 2, caption: "Hi" } as never as Parameters<typeof keepCounts>[1];
    expect(keepCounts(had, { ...had, views: null, likes: null, error: "blocked" } as never)).toMatchObject({ views: 900, likes: 40, error: "blocked" });
    expect(keepCounts(had, { ...had, views: 1200, likes: null } as never)).toMatchObject({ views: 1200, likes: 40 });
    expect(keepCounts(null, { ...had, views: 5 } as never)).toMatchObject({ views: 5 });
  });
});
