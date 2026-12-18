"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { ShopifyLogo } from "@/components/logos";
import type { Quote } from "@/lib/growth/reviews-rules";
import { addReference, createOwnPlan, prefillMix, saveBrief } from "../actions";
import { AdStyles, type AdStyle } from "../../creative/ad-styles";
import { AdNets, AD_NETS, type AdNet } from "../channels";
import { jobDismiss, jobEnd, jobStart, jobStep, jobWatch, keptValue, setKept, useKept } from "@/lib/jobs";
import { autoName, dailyChoices, EMPTY, merge, MIN_TOTAL, nextField, readAsk, RUNS, type AdKind, type AskAudience, type Draft, type Field, type Read } from "@/lib/growth/campaign-ask";

/**
 * New campaign, as a conversation with Remy. The brand says what it wants ("Christmas ads for @Serum, $40 a day for two weeks") or picks
 * a product with @, and Remy asks only for what is missing — product, who sees it, a daily budget, how long — each answer one tap. The
 * campaign shows as a card that can still be changed in place or in words. "Create campaign" makes it, then brings in what its ads are
 * built from — the product from Shopify, competitor ads from Meta's Ad Library and Foreplay, reviews from the product page, the web and
 * Trustpilot, the Brand kit, the brand's own results — each line as it arrives, and opens the ads pipeline wired with them.
 * Nothing is spent until the brand publishes the campaign and switches it on.
 */
type Product = { title: string; price: string; stock: number; image: string | null };
type Audience = AskAudience & { size: number | null };
type Opt = { label: string; sub?: string; image?: string | null; icon?: IconName; set: Partial<Draft>; go?: string; fresh?: boolean }; // go: open that campaign; fresh: make a new one
type Turn = { who: "you"; text: string; pics?: string[] } | { who: "remy"; text: string; bad?: boolean; options?: Opt[]; ask?: Field } | { who: "card" } | { who: "sources"; key: string; pics: string[] };
type Pending = { file: File; url: string };
const MAX_PICS = 3; // the ads pipeline works from three of the brand's pictures
const W = 820; // the thread, the card and the composer share one width

const bubble = { padding: "10px 14px", lineHeight: "20px" } as const;
function Pic({ src, size, radius = 8 }: { src: string | null | undefined; size: number; radius?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" loading="lazy" style={{ width: size, height: size, borderRadius: radius, objectFit: "cover", flexShrink: 0, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }} />
    : <span style={{ width: size, height: size, borderRadius: radius, flexShrink: 0, background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="box" size={Math.round(size / 2.2)} color="#8B8883" /></span>;
}
const whoIcon = (a: Audience): IconName => (a.kind === "warm" ? "repeat" : a.kind === "lookalike" ? "users" : "globe");
const whoSub = (a: Audience) => (a.key === "lapsed" ? "Haven’t bought in a while" : a.kind === "warm" ? "Your own customers" : a.kind === "lookalike" ? "People like your buyers" : a.key === "new" ? "Meta finds them" : "From market research");
// The three kinds of ads, as the chat offers them and the card shows them.
const KINDS: { k: AdKind; label: string; sub: string; icon: IconName }[] = [
  { k: "static", label: "Image", sub: "One picture · 4:5 feed", icon: "image" },
  { k: "carousel", label: "Carousel", sub: "3 cards that tell one story", icon: "copy" },
  { k: "video", label: "Video", sub: "8 seconds · captions and end card", icon: "video" },
];
const kindOf = (k: AdKind | null) => KINDS.find((x) => x.k === k) ?? null;
const chip = { height: 32, padding: "0 12px", borderRadius: 99, background: "#fff", boxShadow: "0 0 0 1px var(--line-2)", fontSize: 13, whiteSpace: "nowrap" } as const;

export function NewCampaign({ slug, brand, currency, minBudget, products, audiences, characters, suggested, waiting, campaigns, styles, stylePrice, connected }: {
  slug: string; brand: string; currency: string; minBudget: number; products: Product[]; audiences: Audience[]; characters: { id: string; name: string }[];
  suggested: { title: string; product: string; image: string | null; href: string }[]; waiting: { title: string; review: number; thumbs: string[]; image: string | null; href: string }[];
  campaigns: { key: string; title: string; product: string; ads: number; onMeta: boolean; own?: boolean }[]; styles: AdStyle[]; stylePrice: number | null;
  connected: Record<AdNet, boolean>;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<AdNet | null>((["meta", "amazon", "tiktok"] as const).find((id) => connected[id]) ?? null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [asking, setAsking] = useState<Field | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Pending[]>([]); // in the composer
  const [sent, setSent] = useState<Pending[]>([]); // sent in the chat: kept for the campaign's ads
  const [working, setWorking] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null); // the campaign's key, once made
  const [where, setWhere] = useState<"new" | "old" | null>(null); // asked for an ad: in a new campaign, or one they have
  const [whereOpen, setWhereOpen] = useState(false); // that question is the open one
  const [thinking, setThinking] = useState(false); // Remy is reading a message
  const [refocus, setRefocus] = useState(0); // put the cursor back in the text box (it moves to the bottom after the first message)
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ q: string; from: number; up: boolean; room: number } | null>(null);
  const [hi, setHi] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null), fileIn = useRef<HTMLInputElement>(null), end = useRef<HTMLDivElement>(null), caretTo = useRef<number | null>(null);
  const started = turns.length > 0, busy = working != null, locked = busy || created != null;
  const usd = useCallback((v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(v), [currency]);
  const prod = (t: string | null) => products.find((p) => p.title === t) ?? null;
  const aud = (k: string | null) => audiences.find((a) => a.key === k) ?? null;
  const occasion = suggested.map((s) => /^(.+?) is in \d+ days?$/i.exec(s.title)?.[1]).find(Boolean) ?? null; // "Christmas is in 23 days" → Christmas

  // ---- @ picks a product, with its picture; the list opens on the side of the box that has room
  const found = useMemo(() => { if (!menu) return []; const k = menu.q.toLowerCase(); return products.filter((x) => !k || x.title.toLowerCase().includes(k)).slice(0, 7); }, [menu, products]);
  const side = () => { const r = form.current?.getBoundingClientRect(); if (!r) return { up: false, room: 320 }; const above = r.top - 72, below = window.innerHeight - r.bottom - 16, up = above > below; return { up, room: Math.max(140, Math.min(320, up ? above : below)) }; };
  const typed = (v: string, caret: number) => {
    setText(v);
    const m = /(^|\s)@([^@\n]{0,40})$/.exec(v.slice(0, caret));
    if (m) { setMenu({ q: m[2], from: caret - m[2].length - 1, ...side() }); setHi(0); } else setMenu(null);
  };
  const choose = (p: Product) => {
    const at = menu?.from ?? text.length, caret = area.current?.selectionStart ?? text.length;
    caretTo.current = at + p.title.length + 2;
    setText(`${text.slice(0, at)}@${p.title} ${text.slice(Math.max(caret, at + 1 + (menu?.q.length ?? 0)))}`); setMenu(null);
  };
  const openMenu = () => { const caret = area.current?.selectionStart ?? text.length, pad = text.length && !/\s$/.test(text.slice(0, caret)) ? " " : ""; caretTo.current = caret + pad.length + 1; setText(`${text.slice(0, caret)}${pad}@${text.slice(caret)}`); setMenu({ q: "", from: caret + pad.length, ...side() }); setHi(0); };
  useEffect(() => { if (refocus) area.current?.focus(); }, [refocus]);
  useLayoutEffect(() => { const el = area.current, at = caretTo.current; if (el && at != null) { caretTo.current = null; el.focus(); el.setSelectionRange(at, at); } }, [text]);
  const addFiles = (list: File[]) => {
    const ok = list.filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 4 * 1024 * 1024), room = Math.max(0, MAX_PICS - files.length - sent.length);
    setErr(ok.length < list.length ? "Pictures must be PNG, JPG or WebP, under 4 MB each." : ok.length > room ? "Three pictures at most for one campaign." : null);
    setFiles((cur) => [...cur, ...ok.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };

  // ---- Remy's side: say what was understood, then ask for the next missing setting — or show the campaign
  const say = (...t: Turn[]) => setTurns((cur) => [...cur, ...t]);
  const options = (f: Field, d: Draft): Opt[] => f === "product"
    ? products.slice(0, 4).map((p) => ({ label: p.title, sub: `${p.price} · ${p.stock > 0 ? `${p.stock.toLocaleString("en-US")} in stock` : "out of stock"}`, image: p.image, set: { product: p.title } }))
    : f === "audience" ? audiences.slice(0, 5).map((a) => ({ label: a.label.split(" · ")[0], sub: `${whoSub(a)}${a.size ? ` · ${a.size.toLocaleString("en-US")}` : ""}`, icon: whoIcon(a), set: { audience: a.key } }))
    : f === "daily" ? dailyChoices(minBudget).map((v) => ({ label: `${usd(v)} a day`, sub: d.days ? `${usd(v * d.days)} for ${d.days} days` : undefined, set: { daily: v } }))
    : f === "format" ? KINDS.map((x) => ({ label: x.label, sub: x.sub, icon: x.icon, set: { format: x.k } }))
    // A person in the videos: one of the brand's characters, a new one made like the people in the winning ads, or none.
    : f === "person" ? [
      ...characters.slice(0, 3).map((c) => ({ label: c.name, sub: "Same person in every video", image: `/api/assets/${c.id}?w=96`, set: { person: c.id } })),
      { label: "Someone like the winning ads", sub: "Kaviar makes one for your brand", icon: "user" as IconName, set: { person: "new" } },
      { label: "No person", sub: "The product on its own", icon: "box" as IconName, set: { person: "none" } },
    ]
    : RUNS.map((n) => ({ label: `${n} days`, sub: d.daily ? `${usd(d.daily * n)} in all` : undefined, set: { days: n } }));
  const QUESTION: Record<Field, string> = { product: "Which product is it for?", audience: "Who should see it?", daily: "How much a day?", days: "For how long?", format: "What kind of ads?", person: "A person in the videos?" };
  // said: Remy's own words from Claude, used when they ask for this same thing; else the plain question.
  const ask = (f: Field, d: Draft, lead = "", said?: string | null) => { setAsking(f); say({ who: "remy", text: said || `${lead}${QUESTION[f]}`, options: options(f, d), ask: f }); };
  const heard = (r: Read) => [r.product, r.audience && aud(r.audience)?.label.split(" · ")[0], r.daily && `${usd(r.daily)} a day`, r.total && `${usd(r.total)} in all`, r.days && `${r.days} days`, r.format && `${kindOf(r.format)?.label} ads`, r.name && `“${r.name}”`, r.note && !r.product && !r.audience && !r.daily && !r.days && !r.total && !r.format && !r.name && "Noted for the ads"].filter(Boolean).join(" · ");
  const respond = (d: Draft, r?: Read, pre = "", said?: string | null) => {
    if (r?.products?.length && !d.product) {
      setAsking("product");
      say({ who: "remy", text: said || "Which one?", ask: "product", options: r.products.map((t) => prod(t)).filter((p): p is Product => Boolean(p)).map((p) => ({ label: p.title, sub: p.price, image: p.image, set: { product: p.title } })) });
      return;
    }
    const got = r ? heard(r) : "", lead = `${pre}${got ? `${got}. ` : ""}`;
    const f = nextField(d);
    if (f) { ask(f, d, lead, said); return; }
    if ((d.daily ?? 0) * (d.days ?? 0) < MIN_TOTAL) { ask("daily", d, `${lead}That’s ${usd((d.daily ?? 0) * (d.days ?? 0))} in all — a campaign needs ${usd(MIN_TOTAL)} at least. `, said); return; }
    // One card, always the newest turn: it moves down as the conversation goes on.
    setAsking(null);
    setTurns((cur) => [...cur.filter((t) => t.who !== "card"), { who: "remy" as const, text: said || `${lead}Here’s the campaign — change anything, or create it.` }, { who: "card" }]);
  };

  // What the brand types is read by Remy with Claude (checked against the brand's lists on the server); a suggestion chip — or Claude out of
  // reach — is read here, the same way.
  const readAI = async (q: string): Promise<{ read: Read; text: string | null } | null> => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15_000);
    try {
      const res = await fetch("/api/campaign-chat", { method: "POST", headers: { "content-type": "application/json" }, signal: stop.signal,
        body: JSON.stringify({ slug, text: q, draft, asking: whereOpen ? "where" : asking }) });
      const j = (await res.json()) as { read?: Read; text?: string | null };
      return j.read ? { read: j.read, text: j.text ?? null } : null;
    } catch { return null; } finally { clearTimeout(timer); }
  };
  const openCampaign = (key: string, d: Draft) => {
    setWhere("old"); setWhereOpen(false); setAsking(null);
    say({ who: "remy", text: "Opening its ads pipeline — the new ad is made there." });
    router.push(`/brands/${slug}/campaigns/${encodeURIComponent(key)}/create${d.format ? `?kind=${d.format}` : ""}`);
  };
  const send = async (words?: string) => {
    const q = (words ?? text).trim();
    if (locked || thinking || (!q && !files.length)) return;
    say({ who: "you", text: q || "Use these pictures", pics: words ? [] : files.map((x) => x.url) });
    if (!words) { setSent((s) => [...s, ...files]); setText(""); setFiles([]); setMenu(null); }
    setErr(null);
    let ai: { read: Read; text: string | null } | null = null;
    // The composer moves to the bottom after the first message (a new text box), so the cursor is put back in it.
    setRefocus((n) => n + 1);
    if (q && !words) { setThinking(true); ai = await readAI(q); setThinking(false); setRefocus((n) => n + 1); }
    const r = ai?.read ?? readAsk(q, { products, audiences, asking }), said = ai?.text ?? null;
    const d = merge(draft, r);
    setDraft(d);
    // "Add it to the Christmas one" — straight to that campaign's ads; "a new one" — a new campaign.
    if (r.campaign && (whereOpen || r.intent === "ad")) { openCampaign(r.campaign, d); return; }
    if (whereOpen && (r.intent === "campaign" || /\bnew\b/i.test(q))) { setWhereOpen(false); setWhere("new"); respond(d, r, "A new campaign first — its ads are made right after. "); return; }
    if (whereOpen && (r.intent === "question" || r.intent === "other")) { placeAd(d, r, said); return; }
    if (r.intent === "ad" && !where && !d.audience && !d.daily && !d.days) { placeAd(d, r); return; }
    respond(d, r, "", said);
  };
  // An ad lives inside a campaign: offer a new one, or the campaigns it already has (for that product, when one was named).
  const placeAd = (d: Draft, r: Read, said?: string | null) => {
    const mine = d.product ? campaigns.filter((c) => c.product === d.product) : campaigns;
    if (!mine.length) { setWhere("new"); respond(d, r, d.product ? "It has no campaign yet — ads live inside one, so here’s a new one. " : "Ads live inside a campaign — here’s a new one. "); return; }
    const kind = d.format ? `?kind=${d.format}` : "";
    setAsking(null);
    setWhereOpen(true);
    say({ who: "remy", text: said || `${heard(r) ? `${heard(r)}. ` : ""}Ads live inside a campaign — make a new one, or add it to one you have?`, options: [
      { label: "New campaign", sub: "Who sees it and the budget, then the ads", icon: "plus", set: {}, fresh: true },
      ...mine.slice(0, 4).map((c) => ({ label: c.title, sub: [c.onMeta ? "On Meta" : "Draft", c.ads ? `${c.ads} ads` : "No ads yet", !d.product && c.product].filter(Boolean).join(" · "), image: prod(c.product)?.image ?? null, set: {}, go: `/brands/${slug}/campaigns/${encodeURIComponent(c.key)}/create${kind}` })),
    ] });
  };
  const answer = (o: Opt) => {
    if (locked) return;
    say({ who: "you", text: o.label });
    if (o.go) { setWhere("old"); setWhereOpen(false); say({ who: "remy", text: "Opening its ads pipeline — the new ad is made there." }); router.push(o.go); return; }
    if (o.fresh) { setWhere("new"); setWhereOpen(false); respond(draft, undefined, "A new campaign first — its ads are made right after. "); return; }
    setWhereOpen(false);
    const d = { ...draft, ...o.set }; setDraft(d); respond(d);
  };
  const change = (f: Field) => { if (!locked) ask(f, draft); };
  const reset = () => { setTurns([]); setDraft(EMPTY); setAsking(null); setWhere(null); setWhereOpen(false); setThinking(false); setSent([]); setFiles([]); setText(""); setErr(null); setCreated(null); };

  const create = async () => {
    const d = draft, p = prod(d.product);
    if (!p || !d.audience || !d.daily || !d.days) return;
    setErr(null); setWorking("Creating the campaign…");
    try {
      const name = d.name.trim() || autoName(d, audiences);
      const r = await createOwnPlan(slug, { name, product: p.title, audience: d.audience, budget: d.daily * d.days, days: d.days, ads: channel });
      if (r.error || !r.key) { say({ who: "remy", text: r.error ?? "That didn’t go through — try again", bad: true }); setWorking(null); return; }
      const key = r.key;
      setCreated(key);
      if (d.format) await prefillMix(slug, key, { rivals: [], reviews: [], pictures: [], format: d.format, character: d.format === "video" && d.person !== "new" ? d.person : null });
      if (d.note) await saveBrief(slug, key, d.note, false);
      const ids: string[] = [];
      for (const [i, f] of sent.entries()) {
        setWorking(`Adding your picture${sent.length > 1 ? ` ${i + 1} of ${sent.length}` : ""}…`);
        const fd = new FormData(); fd.set("file", f.file);
        const up = await addReference(slug, key, fd);
        if (up.id) ids.push(up.id);
      }
      setWorking(null);
      say({ who: "remy", text: `“${name}” is created — as a draft, nothing spent. Now bringing in what its ads are built from.` }, { who: "sources", key, pics: ids });
    } catch { say({ who: "remy", text: "That didn’t go through — try again", bad: true }); setWorking(null); }
  };

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [turns.length, working]);
  const lastAsk = turns.length - 1, hasCard = turns.some((t) => t.who === "card") && !asking;

  // ---- what to say next, as taps: changes to the campaign once it shows, products before one is picked
  const ideas: { label: string; run?: () => void; icon?: IconName }[] = created ? [] : hasCard && draft.daily && draft.days ? [
    { label: draft.days === 28 ? "14 days" : "28 days", run: () => send(draft.days === 28 ? "14 days" : "28 days"), icon: "calendar" },
    { label: `${usd(draft.daily + (draft.daily >= 50 ? 20 : 10))} a day`, run: () => send(`${draft.daily! + (draft.daily! >= 50 ? 20 : 10)} a day`), icon: "trend-up" },
    { label: "Someone else sees it", run: () => change("audience"), icon: "users" },
    ...(sent.length + files.length < MAX_PICS ? [{ label: "Add pictures", icon: "image" as IconName }] : []),
  ] : !draft.product && started && asking !== "product" ? products.slice(0, 3).map((p) => ({ label: p.title, run: () => answer({ label: p.title, set: { product: p.title } }) })) : [];

  const composer = (
    <form ref={form} onSubmit={(e) => { e.preventDefault(); void send(); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}
      className="col g10" style={{ position: "relative", padding: "12px 12px 10px 16px", background: "#fff", borderRadius: 20, boxShadow: "0 0 0 1px var(--line), 0 14px 36px rgba(18,18,18,.09)" }}>
      {files.length > 0 && <div className="row g8" style={{ flexWrap: "wrap" }}>
        {files.map((f) => (
          <span key={f.url} style={{ position: "relative" }} title={f.file.name}><Pic src={f.url} size={38} radius={10} />
            <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.url !== f.url))} style={{ position: "absolute", right: -5, top: -5, width: 16, height: 16, borderRadius: 99, background: "#121212", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="x" size={8} color="#fff" /></button></span>))}
      </div>}
      <textarea ref={area} value={text} rows={started ? 1 : 3} maxLength={600} disabled={locked} aria-label="What the campaign is for" aria-autocomplete="list"
        placeholder={created ? "The campaign is made — open its ads pipeline above" : !started ? "e.g. Christmas ads for @product, $30 a day for two weeks" : asking === "daily" ? "Or type an amount, e.g. 40" : asking === "days" ? "Or type a length, e.g. 21 days" : asking === "format" ? "Or type it, e.g. video" : asking ? "Pick one above, or type it" : "Change anything — e.g. 28 days, show it in use"}
        onChange={(e) => typed(e.target.value, e.target.selectionStart ?? e.target.value.length)}
        onPaste={(e) => { const pics = [...e.clipboardData.files]; if (pics.length) { e.preventDefault(); addFiles(pics); } }}
        onKeyDown={(e) => {
          if (menu && found.length) {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => Math.min(found.length - 1, i + 1)); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); return; }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(found[hi]); return; }
          }
          if (menu && e.key === "Escape") { e.preventDefault(); setMenu(null); return; }
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
        }}
        style={{ border: 0, outline: 0, resize: "none", font: "inherit", fontSize: 15, lineHeight: "22px", width: "100%", background: "transparent" }} />
      {menu && <div role="listbox" aria-label="Products" className="col" style={{ position: "absolute", left: 10, right: 10, ...(menu.up ? { bottom: "calc(100% + 8px)" } : { top: "calc(100% + 8px)" }), zIndex: 30, padding: 4, borderRadius: 14, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 18px 44px rgba(18,18,18,.16)", maxHeight: menu.room, overflowY: "auto", overscrollBehavior: "contain" }}>
        {found.length ? found.map((x, i) => (
          <button key={x.title} type="button" role="option" aria-selected={i === hi} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); choose(x); }} className="row g10" style={{ padding: "6px 10px 6px 6px", borderRadius: 10, textAlign: "left", background: i === hi ? "var(--tray)" : "transparent" }}>
            <Pic src={x.image} size={38} /><span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}><span className="sm w5 ell">{x.title}</span><span className="xs i3 ell">{x.price} · {x.stock > 0 ? `${x.stock.toLocaleString("en-US")} in stock` : "out of stock"}</span></span>
          </button>)) : <span className="sm i3" style={{ padding: "12px 10px" }}>No product matches “{menu.q}”</span>}
      </div>}
      <div className="row g6" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn quiet sm" disabled={locked} onClick={openMenu} title="Pick the product this campaign sells"><span className="w5" style={{ fontSize: 14 }}>@</span>Product</button>
        <button type="button" className="btn quiet sm" disabled={locked || files.length + sent.length >= MAX_PICS} onClick={() => fileIn.current?.click()} title="Your own photos, or pictures whose look you like — up to 3, 4 MB each"><Icon name="image" size={13} />Pictures</button>
        <input ref={fileIn} type="file" multiple accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; addFiles(l); }} />
        <span className="fill" />
        {err && <span className="xs" style={{ color: "var(--amber)", maxWidth: 320 }}>{err}</span>}
        {!products.length && <Link className="xs lnk" style={{ color: "var(--amber)" }} href={`/brands/${slug}/integrations`}>Connect Shopify to pick a product</Link>}
        <button type="submit" aria-label="Send to Remy" disabled={locked || (!text.trim() && !files.length)}
          style={{ width: 36, height: 36, borderRadius: 99, background: (text.trim() || files.length) && !locked ? "var(--ink)" : "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          {busy ? <Icon name="spinner" size={14} className="spin" /> : <Icon name="arrow-up" size={15} color={text.trim() || files.length ? "#fff" : "#8B8883"} />}
        </button>
      </div>
    </form>
  );

  // ---- before the first message: one centred box, ideas under it, then ad styles to explore
  if (!started) return (
    <div className="scroll col" style={{ alignItems: "center", padding: "48px 24px 40px", background: "var(--sheet)" }}>
      <div className="col g16" style={{ width: "100%", maxWidth: W }}>
        <div className="col g8" style={{ alignItems: "center", textAlign: "center" }}>
          <AgentFace kind="builder" size={38} mood="happy" />
          <h1 className="h1">New campaign for {brand}</h1>
          <p className="sm i3">Say what it’s for, or type <b className="i1 w5">@</b> to pick a product. Remy asks for the rest.</p>
        </div>
        <div className="col g6" style={{ alignItems: "stretch" }}>
          <span className="xs i3">Run the ads on</span>
          <AdNets slug={slug} connected={connected} value={channel} onChange={setChannel} />
        </div>
        {composer}
        {(suggested.length > 0 || products.length > 0) && <div className="row g8" style={{ flexWrap: "wrap", justifyContent: "center" }}>
          {suggested.map((x) => (
            <Link key={x.href} href={x.href} className="row g8 sm hv-card" title={`Kaviar’s suggestion · ${x.product}`} style={{ height: 40, padding: "0 14px 0 4px", borderRadius: 8, background: "rgba(255,255,255,.85)", boxShadow: "0 0 0 1px var(--line)", maxWidth: 380 }}>
              <Pic src={x.image} size={30} radius={99} /><span className="ell">{x.title}</span><Icon name="arrow-r" size={11} color="#8B8883" />
            </Link>))}
          {products.slice(0, Math.max(2, 4 - suggested.length)).map((p) => (
            <button key={p.title} type="button" onClick={() => { say({ who: "you", text: `A campaign for ${p.title}` }); const d = { ...EMPTY, product: p.title }; setDraft(d); respond(d); }} className="row g8 sm hv-card" style={{ height: 40, padding: "0 14px 0 4px", borderRadius: 8, background: "rgba(255,255,255,.85)", boxShadow: "0 0 0 1px var(--line)", maxWidth: 380 }}>
              <Pic src={p.image} size={30} radius={99} /><span className="ell">{p.title}</span>
            </button>))}
        </div>}
        {waiting.length > 0 && <div className="col g8" style={{ paddingTop: 14 }}>
          <span className="xs i3" style={{ fontWeight: 500 }}>Waiting for your yes</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
            {waiting.map((c) => (
              <Link key={c.href} href={c.href} className="row g10 hv-card" style={{ padding: 10, borderRadius: 16, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
                <span className="row" style={{ flexShrink: 0 }}>{(c.thumbs.length ? c.thumbs.slice(0, 3) : [c.image]).map((u, i) => <span key={i} style={{ marginLeft: i ? -14 : 0, borderRadius: 10, boxShadow: "0 0 0 2px #fff" }}><Pic src={u} size={44} radius={10} /></span>)}</span>
                <span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}><span className="sm w5 ell">{c.title}</span><span className="xs i3">{c.review} ad{c.review === 1 ? "" : "s"} to review</span></span>
                <Icon name="arrow-r" size={12} color="#8B8883" />
              </Link>))}
          </div>
        </div>}
      </div>
      {styles.length > 0 && <AdStyles slug={slug} styles={styles} price={stylePrice} products={products} campaigns={campaigns} pick={null} />}
    </div>
  );

  // ---- the conversation: the thread scrolls, the box stays at the bottom
  return (
    <div className="col" style={{ flex: 1, minHeight: 0, height: "100%", background: "var(--sheet)" }}>
      <div className="scroll" style={{ flex: 1, minHeight: 0 }}>
        <div className="col g12" style={{ width: "100%", maxWidth: W + 48, margin: "0 auto", padding: "20px 24px 12px" }}>
          <div className="col g6">
            <span className="xs i3">Run the ads on</span>
            <AdNets slug={slug} connected={connected} value={channel} onChange={setChannel} />
          </div>
          <div className="row between"><span className="row g6 sm w5"><AgentFace kind="builder" size={18} />Remy</span>
            <button type="button" className="lnk xs i3" disabled={busy} onClick={reset}>Start over</button></div>
          {turns.map((t, i) => t.who === "you"
            ? <div key={i} className="col g6" style={{ alignItems: "flex-end" }}>
                {t.pics && t.pics.length > 0 && <span className="row g6" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>{t.pics.map((u) => <Pic key={u} src={u} size={64} radius={12} />)}</span>}
                {(() => {
                  // "@Product" in a message shows as the product's card — its photo, name, price and stock — and the rest as the bubble.
                  let rest = t.text;
                  const named = [...products].sort((a, b) => b.title.length - a.title.length).filter((p) => { const at = `@${p.title}`; if (!rest.includes(at)) return false; rest = rest.split(at).join(" "); return true; });
                  rest = rest.replace(/\s+/g, " ").trim();
                  return <>
                    {named.map((p) => <span key={p.title} className="row g10" style={{ maxWidth: "78%", padding: "6px 14px 6px 6px", borderRadius: 14, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 4px 14px rgba(18,18,18,.05)" }}>
                      <Pic src={p.image} size={40} /><span className="col" style={{ lineHeight: 1.3, minWidth: 0 }}><span className="sm w5">{p.title}</span><span className="xs i3 tnum">{p.price} · {p.stock > 0 ? `${p.stock.toLocaleString("en-US")} in stock` : "out of stock"}</span></span></span>)}
                    {rest && <span className="sm" style={{ ...bubble, maxWidth: "78%", borderRadius: "16px 16px 4px 16px", background: "var(--ink)", color: "#fff" }}>{rest}</span>}
                  </>;
                })()}
              </div>
            : t.who === "card"
              ? <Card key={i} draft={draft} setDraft={setDraft} channel={channel} person={characters.find((c) => c.id === draft.person)?.name ?? null} product={prod(draft.product)} audience={aud(draft.audience)} usd={usd} auto={autoName(draft, audiences)}
                  pics={sent.map((x) => x.url)} busy={locked} occasion={occasion} onChange={change} onCreate={() => void create()} />
              : t.who === "sources"
                ? <Sources key={i} slug={slug} planKey={t.key} pics={t.pics} sentHere={sent.length} usd={usd} onOpen={() => router.push(`/brands/${slug}/campaigns/${encodeURIComponent(t.key)}/create${draft.format === "video" && draft.person === "new" ? "?add=character" : ""}`)} />
                : <div key={i} className="col g8">
                    <div className="row top g8"><AgentFace kind="builder" size={26} mood={t.bad ? "worried" : "focus"} />
                      <span className="sm" style={{ ...bubble, maxWidth: "84%", borderRadius: "16px 16px 16px 4px", background: t.bad ? "#FBEDE6" : "#fff", color: t.bad ? "#B4532A" : "var(--ink)", boxShadow: t.bad ? "none" : "0 0 0 1px var(--line), 0 4px 14px rgba(18,18,18,.05)" }}>{t.text}</span></div>
                    {t.options && i === lastAsk && !locked && <div className="row g6" style={{ flexWrap: "wrap", paddingLeft: 34 }}>
                      {t.options.map((o) => (
                        <button key={o.label} type="button" onClick={() => answer(o)} className="row g8 hv" style={{ minHeight: 44, padding: o.image !== undefined || o.icon ? "5px 14px 5px 5px" : "5px 14px", borderRadius: 14, background: "#fff", textAlign: "left", boxShadow: "0 0 0 1px var(--line-2)" }}>
                          {o.image !== undefined && <Pic src={o.image} size={34} />}
                          {o.icon && <span style={{ width: 34, height: 34, borderRadius: 9, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={o.icon} size={15} color="#5F5D59" /></span>}
                          <span className="col" style={{ lineHeight: 1.25, minWidth: 0 }}><span className="sm w5" style={{ maxWidth: 280 }}>{o.label}</span>{o.sub && <span className="xs i3" style={{ maxWidth: 280 }}>{o.sub}</span>}</span>
                          {o.go && <Icon name="arrow-r" size={12} color="var(--ink-3)" />}
                        </button>))}
                      {t.ask === "product" && products.length > 4 && <button type="button" onClick={openMenu} className="row g6 sm" style={{ minHeight: 44, padding: "5px 14px", borderRadius: 14, color: "var(--ink-2)", boxShadow: "0 0 0 1px var(--line-2)", background: "transparent" }}><span className="w5">@</span>Another product</button>}
                    </div>}
                  </div>)}

          {thinking && <div className="row top g8"><AgentFace kind="builder" size={26} mood="focus" />
            <span className="row g4" style={{ ...bubble, borderRadius: "16px 16px 16px 4px", background: "#fff", boxShadow: "0 0 0 1px var(--line)", height: 40 }}>{[0, 1, 2].map((i) => <span key={i} className="pulse-dot" style={{ width: 6, height: 6, borderRadius: 99, background: "#1AA7C8", animationDelay: `${i * 0.15}s` }} />)}</span></div>}
          {working && <div className="row top g8"><AgentFace kind="builder" size={26} />
            <span className="sm i2 row g8" style={{ ...bubble, borderRadius: "16px 16px 16px 4px", background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
              <span className="row g4">{[0, 1, 2].map((i) => <span key={i} className="pulse-dot" style={{ width: 6, height: 6, borderRadius: 99, background: "#1AA7C8", animationDelay: `${i * 0.15}s` }} />)}</span>{working}</span></div>}
          <div ref={end} />
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: "6px 24px 18px" }}>
        <div className="col g8" style={{ width: "100%", maxWidth: W, margin: "0 auto" }}>
          {ideas.length > 0 && <div className="row g6" style={{ flexWrap: "wrap" }}>
            {ideas.map((x) => <button key={x.label} type="button" disabled={locked} onClick={() => (x.run ? x.run() : fileIn.current?.click())} className="row g6 hv" style={chip}>{x.icon && <Icon name={x.icon} size={12} color="#8B8883" />}{x.label}</button>)}
          </div>}
          {composer}
        </div>
      </div>
    </div>
  );
}

/** The campaign as it stands: the product on top, each setting a tile that asks again when pressed, the words for the ads, one button. */
function Card({ draft, setDraft, channel, product, audience, usd, auto, pics, busy, occasion, onChange, onCreate, person }: {
  person?: string | null; // the chosen character's name (video ads)
  channel: AdNet | null; draft: Draft; setDraft: (d: Draft) => void; product: Product | null; audience: Audience | null; usd: (v: number) => string; auto: string; pics: string[];
  busy: boolean; occasion: string | null; onChange: (f: Field) => void; onCreate: () => void;
}) {
  const total = (draft.daily ?? 0) * (draft.days ?? 0);
  const angles = [occasion && `A ${occasion} gift`, "Show it in use", "What customers love", "Why it’s different"].filter((x): x is string => Boolean(x) && !draft.note.toLowerCase().includes(String(x).toLowerCase()));
  const tile = (f: Field, label: string, value: React.ReactNode, sub?: string) => (
    <button key={f} type="button" disabled={busy} onClick={() => onChange(f)} className="col g4 hv-card" title={`Change ${label.toLowerCase()}`}
      style={{ alignItems: "flex-start", padding: "10px 12px", borderRadius: 12, background: "var(--tray)", textAlign: "left", minWidth: 0 }}>
      <span className="row g4 xs i3" style={{ width: "100%" }}>{label}<span className="fill" /><Icon name="pen" size={10} color="#B5B2AC" /></span>
      <span className="sm w5" style={{ lineHeight: "18px" }}>{value}</span>{sub && <span className="xs i3">{sub}</span>}
    </button>
  );
  return (
    <div className="col" style={{ borderRadius: 18, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 12px 32px rgba(18,18,18,.07)" }}>
      <div className="row g12" style={{ padding: 16, alignItems: "flex-start" }}>
        <button type="button" disabled={busy} onClick={() => onChange("product")} title="Change the product" style={{ padding: 0, background: "none", borderRadius: 12 }}><Pic src={product?.image} size={56} radius={12} /></button>
        <div className="col g2 fill" style={{ minWidth: 0 }}>
          <input aria-label="Campaign name" value={draft.name} placeholder={auto} maxLength={80} disabled={busy} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            style={{ width: "100%", border: 0, outline: 0, background: "transparent", font: "inherit", fontSize: 16, fontWeight: 600, padding: 0, textOverflow: "ellipsis" }} />
          <button type="button" disabled={busy} onClick={() => onChange("product")} className="xs i3" style={{ textAlign: "left", padding: 0, background: "none", lineHeight: "17px" }}>
            {product ? `${product.title} · ${product.price} · ${product.stock > 0 ? `${product.stock.toLocaleString("en-US")} in stock` : "out of stock"}` : "Pick a product"}</button>
        </div>
        <span className="col g4" style={{ alignItems: "flex-end", flexShrink: 0 }}><span className="pill">{AD_NETS.find((n) => n.id === channel)?.name ?? "No ad account"}</span><span className="pill">Draft</span></span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) repeat(4, minmax(0, 1fr))", gap: 8, padding: "0 16px" }}>
        {tile("audience", "Who sees it", audience?.label.split(" · ")[0] ?? "—", audience ? `${whoSub(audience)}${audience.size ? ` · ${audience.size.toLocaleString("en-US")}` : ""}` : undefined)}
        {tile("daily", "Daily budget", draft.daily ? <>{usd(draft.daily)}<span className="xs i3" style={{ fontWeight: 400 }}> a day</span></> : "—")}
        {tile("days", "Runs for", draft.days ? <>{draft.days}<span className="xs i3" style={{ fontWeight: 400 }}> days</span></> : "—")}
        {tile("format", "Ads", kindOf(draft.format) ? <span className="row g4"><Icon name={kindOf(draft.format)!.icon} size={13} />{kindOf(draft.format)!.label}</span> : "—", draft.format === "video" ? `8 s · ${draft.person === "none" ? "no person" : draft.person === "new" ? "new person" : person ?? "9:16"}` : draft.format === "carousel" ? "3 cards" : draft.format ? "4:5" : undefined)}
        <div className="col g4" style={{ padding: "10px 12px", borderRadius: 12, background: "#121212", color: "#fff", minWidth: 0 }}>
          <span className="xs" style={{ color: "rgba(255,255,255,.6)" }}>In all</span><span className="sm w5 tnum">{usd(total)}</span></div>
      </div>
      <div className="col g8" style={{ padding: "14px 16px 0" }}>
        <span className="row g8"><span className="xs i3 fill">What the ads should say</span>
          {draft.note && <button type="button" className="lnk xs i3" disabled={busy} onClick={() => setDraft({ ...draft, note: "" })}>Clear</button>}</span>
        {draft.note ? <span className="sm" style={{ padding: "10px 12px", borderRadius: 12, boxShadow: "inset 0 0 0 1px var(--line)", lineHeight: "20px" }}>“{draft.note}”</span>
          : <span className="xs i3">Nothing yet — Remy works from the product, your reviews and competitor ads that kept running. Add an angle:</span>}
        {angles.length > 0 && <div className="row g6" style={{ flexWrap: "wrap" }}>
          {angles.map((a) => <button key={a} type="button" disabled={busy} onClick={() => setDraft({ ...draft, note: [draft.note, a].filter(Boolean).join(" · ") })} className="row g4" style={{ ...chip, height: 28, fontSize: 12 }}><Icon name="plus" size={10} color="#8B8883" />{a}</button>)}
        </div>}
        {pics.length > 0 && <span className="row g6">{pics.map((u) => <Pic key={u} src={u} size={40} radius={9} />)}<span className="xs i3">Your pictures · go to the ads</span></span>}
      </div>
      <div className="row g10" style={{ padding: "14px 16px 16px" }}>
        <span className="xs i3 fill">Nothing is spent until you publish and switch it on</span>
        <button type="button" className="btn dark" disabled={busy || !product || !audience || !draft.format || total < MIN_TOTAL} onClick={onCreate}>
          {busy && <Icon name="spinner" size={13} className="spin" color="#fff" />}Create campaign<Icon name="arrow-r" size={12} color="#fff" /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- what the ads are built from, brought in one line at a time
type Parts = {
  product?: { title: string; price: number; stock: number; image: string | null } | "fail";
  ads?: { lib: number; fp: number; fpOn: boolean; withPictures: number; competitors: string[]; picked: { id: string; page: string; image: string | null; days: number | null }[]; photos: number } | "fail";
  reviews?: { store: number; web: number; app: string | null; trustpilot: { ready: boolean; found: boolean; reviews: number | null; score: number | null }; picked: Quote[] } | "fail";
  brand?: { filled: number; colors: string[]; words: string[] } | null | "fail";
  results?: { lessons: number; first: string | null; ads: number; spend: number; days: number } | "fail";
};
const PARTS = ["product", "ads", "reviews", "brand", "results"] as const;
const PART_NAME: Record<(typeof PARTS)[number], string> = { product: "Reading the product on Shopify", ads: "Finding competitor ads that kept running", reviews: "Reading customer reviews", brand: "Reading your Brand kit", results: "Reading what your own ads taught" };

/**
 * Bringing in the sources runs outside the chat (lib/jobs): if the brand leaves while Iris reads them, the reading goes on, the picks are
 * saved for the pipeline, and the agent dock shows each source as it comes in — and opens the pipeline when pressed.
 */
function runSources(slug: string, planKey: string, pics: string[]) {
  const kk = `src:${planKey}:`, job = `sources:${planKey}`;
  if (keptValue(`${kk}started`)) return;
  setKept(`${kk}started`, true);
  jobStart({ id: job, who: "analyst", title: "Bringing in the sources", href: `/brands/${slug}/campaigns/${encodeURIComponent(planKey)}/create`,
    steps: PARTS.map((k) => ({ key: k, label: PART_NAME[k], state: "run" as const })) });
  const got = () => keptValue<Parts>(`${kk}got`) ?? {};
  for (const part of PARTS) {
    void fetch("/api/campaign-sources", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, key: planKey, part }) })
      .then((r) => r.json() as Promise<Record<string, unknown> & { error?: string }>)
      .then((j) => j.error ? "fail" as const : j[part] ?? null, () => "fail" as const)
      .then((v) => {
        setKept(`${kk}got`, { ...got(), [part]: v });
        jobStep(job, part, { state: v === "fail" ? "fail" : "done", note: v === "fail" ? "couldn’t read" : v == null ? "none yet" : undefined });
        if (PARTS.every((k) => k in got())) void saveSources(slug, planKey, pics).then(() => jobEnd(job, { text: "Sources are in — open the ads pipeline" }));
      });
  }
}
/** The picks are saved once — when every source is in, or when the brand opens the pipeline first. */
async function saveSources(slug: string, planKey: string, pics: string[]) {
  const kk = `src:${planKey}:`;
  if (keptValue(`${kk}saved`)) return;
  setKept(`${kk}saved`, true);
  const now = keptValue<Parts>(`${kk}got`) ?? {};
  const ads = now.ads && now.ads !== "fail" ? now.ads.picked.map((x) => x.id) : [], quotes = now.reviews && now.reviews !== "fail" ? now.reviews.picked : [];
  await prefillMix(slug, planKey, { rivals: ads, reviews: quotes, pictures: pics }).catch(() => undefined);
}
type State = "load" | "ok" | "none" | "fail";

function Sources({ slug, planKey, pics, sentHere, usd, onOpen }: { slug: string; planKey: string; pics: string[]; sentHere: number; usd: (v: number) => string; onOpen: () => void }) {
  const [got] = useKept<Parts>(`src:${planKey}:got`, {});
  const [opening, setOpening] = useState(false);
  useEffect(() => { runSources(slug, planKey, pics); }, [slug, planKey, pics]);
  useEffect(() => { const job = `sources:${planKey}`; jobWatch(job, 1); return () => jobWatch(job, -1); }, [planKey]);
  const ok = <T,>(v: T | "fail" | undefined): T | null => (v === undefined || v === "fail" ? null : v);
  const p = ok(got.product), a = ok(got.ads), r = ok(got.reviews), b = ok(got.brand), res = ok(got.results);
  const st = (k: keyof Parts, has: boolean): State => (!(k in got) ? "load" : got[k] === "fail" ? "fail" : has ? "ok" : "none");
  const done = PARTS.every((k) => k in got), ready = "product" in got && "ads" in got;
  // Opening the pipeline is moving on: the picks so far are saved, and the dock doesn't follow the brand there.
  const open = async () => { setOpening(true); await saveSources(slug, planKey, pics); jobDismiss(`sources:${planKey}`); onOpen(); };

  const tp = r?.trustpilot;
  const lines: { key: string; logo: React.ReactNode; name: string; state: State; text: string; loading: string; extra?: React.ReactNode }[] = [
    { key: "shopify", logo: <ShopifyLogo size={14} />, name: "Shopify", state: st("product", Boolean(p)), loading: "Reading the product…",
      text: p ? `${p.title} · ${usd(p.price)} · ${p.stock.toLocaleString("en-US")} in stock · photo kept exact` : "Product not found" },
    // Competitor ads: every place they're found, as one list — the brand sees the ads, not where they came from.
    { key: "rivals", logo: <Icon name="megaphone" size={13} color="#7C5CD6" />, name: "Competitor ads", state: st("ads", (a?.lib ?? 0) + (a?.fp ?? 0) > 0), loading: "Finding competitor ads that kept running…",
      text: a ? (a.lib + a.fp ? `${a.lib + a.fp} that kept running · ${a.competitors.slice(0, 4).join(", ")}` : "None found yet") : "Couldn’t read them",
      extra: a && a.picked.length > 0 ? <span className="row g6" style={{ flexWrap: "wrap", paddingTop: 4 }}><span className="xs i3">Starting from</span>
        {a.picked.map((x) => <span key={x.id} className="row g6" title={x.page} style={{ height: 30, padding: "0 10px 0 3px", borderRadius: 8, background: "var(--tray)" }}><Pic src={x.image} size={24} radius={6} /><span className="xs w5">{x.page}</span>{x.days ? <span className="xs i3 tnum">{x.days}d</span> : null}</span>)}</span> : undefined },
    { key: "reviews", logo: <Icon name="msg" size={13} color="#B7791F" />, name: "Customer reviews", state: st("reviews", (r?.store ?? 0) + (r?.web ?? 0) > 0), loading: "Reading your product page and the web…",
      text: r ? [r.store ? `${r.store} on your product page${r.app ? ` (${r.app})` : ""}` : null, r.web ? `${r.web} on the web` : null].filter(Boolean).join(" · ") || "None found yet" : "Couldn’t read them",
      extra: r && r.picked[0] ? <span className="xs i2" style={{ paddingTop: 2 }}>“{r.picked[0].text.slice(0, 110)}{r.picked[0].text.length > 110 ? "…" : ""}” <span className="i3">— {r.picked[0].source}</span></span> : undefined },
    { key: "trustpilot", logo: <span style={{ width: 14, height: 14, borderRadius: 3, background: "#00B67A", display: "inline-flex", alignItems: "center", justifyContent: "center" }}><svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path fill="#fff" d="M12 2.5l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.7l7.1-.6z" /></svg></span>,
      name: "Trustpilot", state: !("reviews" in got) ? "load" : tp?.found ? "ok" : got.reviews === "fail" ? "fail" : "none", loading: "Looking the brand up…",
      text: !tp?.ready ? "Not connected" : tp.found ? `${tp.score != null ? `${tp.score.toFixed(1)} stars · ` : ""}${(tp.reviews ?? 0).toLocaleString("en-US")} reviews` : "Not listed" },
    { key: "brand", logo: <Icon name="swatches" size={13} color="#C2577D" />, name: "Brand kit", state: st("brand", Boolean(b)), loading: "Reading your Brand kit…",
      text: b ? `${b.filled} of 5 parts${b.words.length ? ` · “${b.words.slice(0, 2).join("”, “")}”` : ""}` : "Not filled in yet",
      extra: b && b.colors.length > 0 ? <span className="row g4" style={{ paddingTop: 2 }}>{b.colors.map((c) => <span key={c} style={{ width: 14, height: 14, borderRadius: 4, background: c, boxShadow: "inset 0 0 0 1px rgba(0,0,0,.1)" }} />)}</span> : undefined },
    { key: "results", logo: <Icon name="trend-up" size={13} color="#1AA7C8" />, name: "Your Meta ads", state: st("results", Boolean(res && (res.ads || res.lessons))), loading: "Reading what your own ads taught…",
      text: res ? (res.ads || res.lessons ? [res.ads ? `${res.ads.toLocaleString("en-US")} of your ads read` : null, res.lessons ? `${res.lessons} lesson${res.lessons === 1 ? "" : "s"} Remy follows` : null].filter(Boolean).join(" · ") : "No ad history yet — Remy starts from competitors") : "Couldn’t read them" },
    { key: "pictures", logo: <Icon name="image" size={13} color="#4C7BD9" />, name: "Your pictures", state: st("ads", sentHere + (a?.photos ?? 0) > 0), loading: "Collecting your photos…",
      text: [sentHere ? `${sentHere} sent here` : null, a?.photos ? `${a.photos} store photo${a.photos === 1 ? "" : "s"} of this product` : null].filter(Boolean).join(" · ") || "Only the Shopify photo" },
  ];
  const n = lines.filter((l) => l.state !== "load").length;
  const wired = [a?.picked.length ? `${a.picked.length} competitor ad${a.picked.length === 1 ? "" : "s"}` : null, r?.picked.length ? `${r.picked.length} review${r.picked.length === 1 ? "" : "s"}` : null, pics.length ? `your ${pics.length === 1 ? "picture" : `${pics.length} pictures`}` : null, b ? "your Brand kit" : null].filter(Boolean);

  return (
    <div className="col" style={{ borderRadius: 18, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 12px 32px rgba(18,18,18,.07)" }}>
      <div className="row g10" style={{ padding: "14px 16px 10px" }}>
        <AgentFace kind="analyst" size={22} mood={done ? "happy" : "focus"} />
        <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{done ? `Built from ${lines.filter((l) => l.state === "ok").length} sources` : "Bringing in what the ads are built from"}</span>
          <span className="xs i3">Iris reads each source; the ads pipeline opens with them wired in</span></span>
        <span className="row" aria-hidden>{lines.filter((l) => l.state === "ok").map((l, i) => <span key={l.key} style={{ marginLeft: i ? -5 : 0, width: 22, height: 22, borderRadius: 99, background: "#fff", boxShadow: "0 0 0 1.5px #fff, 0 0 0 2.5px var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}>{l.logo}</span>)}</span>
        <span className="xs i3 tnum" style={{ width: 36, textAlign: "right" }}>{n}/{lines.length}</span>
      </div>
      <div className="col" style={{ padding: "0 16px" }}>
        {lines.map((l, i) => (
          <div key={l.key} className="row g10" style={{ alignItems: "flex-start", padding: "9px 0", borderTop: "1px solid var(--line)", opacity: l.state === "load" && i > n + 2 ? 0.55 : 1, transition: "opacity .3s" }}>
            <span style={{ width: 24, height: 24, borderRadius: 7, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{l.logo}</span>
            <span className="col fill" style={{ minWidth: 0, gap: 2 }}>
              <span className="row g8"><span className="sm w5" style={{ width: 132, flexShrink: 0 }}>{l.name}</span>
                <span className={`xs ${l.state === "ok" ? "i2" : "i3"}`} style={{ lineHeight: "17px" }}>{l.state === "load" ? l.loading : l.text}</span></span>
              {l.state === "ok" && l.extra && <span style={{ paddingLeft: 140 }}>{l.extra}</span>}
            </span>
            <span style={{ width: 18, display: "flex", justifyContent: "center", paddingTop: 2 }}>
              {l.state === "load" ? <Icon name="spinner" size={13} className="spin" color="#8B8883" /> : l.state === "ok" ? <Icon name="check-circle" size={16} weight="fill" color="#1F8A5B" /> : l.state === "fail" ? <Icon name="warning-circle" size={15} color="#B4532A" /> : <span style={{ width: 10, height: 2, borderRadius: 2, background: "#D9D6D1", marginTop: 7 }} />}
            </span>
          </div>))}
      </div>
      <div className="row g10" style={{ padding: "12px 16px 16px", borderTop: "1px solid var(--line)" }}>
        <span className="xs i2 fill">{ready ? (wired.length ? <>Wired in: <b className="w5 i1">{wired.join(" · ")}</b>. Change any of it in the pipeline.</> : "Pick what to build on in the pipeline.") : "This takes a few seconds — reviews up to a minute."}</span>
        <button type="button" className="btn dark" disabled={!ready || opening} onClick={() => void open()}>
          {opening || !ready ? <Icon name="spinner" size={13} className="spin" color="#fff" /> : <Icon name="play" size={11} color="#fff" weight="fill" />}Open the ads pipeline<Icon name="arrow-r" size={12} color="#fff" /></button>
      </div>
    </div>
  );
}
