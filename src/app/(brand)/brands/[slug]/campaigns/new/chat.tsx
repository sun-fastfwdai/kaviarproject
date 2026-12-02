"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { addReference, createOwnPlan, pickPictures, saveBrief } from "../actions";
import { AdStyles, type AdStyle } from "../../creative/ad-styles";
import { autoName, dailyChoices, EMPTY, merge, MIN_TOTAL, nextField, readAsk, RUNS, type AskAudience, type Draft, type Field, type Read } from "@/lib/growth/campaign-ask";

/**
 * New campaign, as a conversation with Remy. The brand says what it wants ("Christmas ads for @Serum, $40 a day for two weeks") or picks
 * a product with @, and Remy asks only for what is missing — the same settings an ad platform asks for: product, who sees it, a daily
 * budget and how long. Every answer is a tap. The campaign shows as a card that can still be changed; "Create campaign" makes it, keeps
 * the words and pictures for its ads, and opens the ads pipeline. Nothing is spent until the brand publishes it and switches it on.
 */
type Product = { title: string; price: string; stock: number; image: string | null };
type Audience = AskAudience & { size: number | null };
type Opt = { label: string; sub?: string; image?: string | null; icon?: IconName; set: Partial<Draft> };
type Turn = { who: "you"; text: string; pics?: string[] } | { who: "remy"; text: string; bad?: boolean; options?: Opt[]; ask?: Field } | { who: "card" };
type Pending = { file: File; url: string };
const MAX_PICS = 3; // the ads pipeline works from three of the brand's pictures

const bubble = { padding: "10px 14px", lineHeight: "20px" } as const;
function Pic({ src, size, radius = 8 }: { src: string | null | undefined; size: number; radius?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" loading="lazy" style={{ width: size, height: size, borderRadius: radius, objectFit: "cover", flexShrink: 0, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }} />
    : <span style={{ width: size, height: size, borderRadius: radius, flexShrink: 0, background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="box" size={Math.round(size / 2.2)} color="#8B8883" /></span>;
}
const whoIcon = (a: Audience): IconName => (a.kind === "warm" ? "repeat" : a.kind === "lookalike" ? "users" : "globe");
const whoSub = (a: Audience) => (a.key === "lapsed" ? "Haven’t bought in a while" : a.kind === "warm" ? "Your own customers" : a.kind === "lookalike" ? "People like your buyers" : a.key === "new" ? "Meta finds them" : "From market research");

export function NewCampaign({ slug, brand, currency, minBudget, products, audiences, suggested, waiting, campaigns, styles, stylePrice }: {
  slug: string; brand: string; currency: string; minBudget: number; products: Product[]; audiences: Audience[];
  suggested: { title: string; product: string; image: string | null; href: string }[]; waiting: { title: string; review: number; thumbs: string[]; image: string | null; href: string }[];
  campaigns: { key: string; title: string; product: string; ads: number; onMeta: boolean }[]; styles: AdStyle[]; stylePrice: number | null;
}) {
  const router = useRouter();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [asking, setAsking] = useState<Field | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Pending[]>([]); // in the composer
  const [sent, setSent] = useState<Pending[]>([]); // sent in the chat: kept for the campaign's ads
  const [working, setWorking] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ q: string; from: number } | null>(null);
  const [hi, setHi] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null), fileIn = useRef<HTMLInputElement>(null), end = useRef<HTMLDivElement>(null), caretTo = useRef<number | null>(null);
  const started = turns.length > 0, busy = working != null;
  const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  const prod = (t: string | null) => products.find((p) => p.title === t) ?? null;
  const aud = (k: string | null) => audiences.find((a) => a.key === k) ?? null;

  // ---- @ picks a product, with its picture
  const found = useMemo(() => { if (!menu) return []; const k = menu.q.toLowerCase(); return products.filter((x) => !k || x.title.toLowerCase().includes(k)).slice(0, 7); }, [menu, products]);
  const typed = (v: string, caret: number) => {
    setText(v);
    const m = /(^|\s)@([^@\n]{0,40})$/.exec(v.slice(0, caret));
    if (m) { setMenu({ q: m[2], from: caret - m[2].length - 1 }); setHi(0); } else setMenu(null);
  };
  const choose = (p: Product) => {
    const at = menu?.from ?? text.length, caret = area.current?.selectionStart ?? text.length;
    caretTo.current = at + p.title.length + 2;
    setText(`${text.slice(0, at)}@${p.title} ${text.slice(Math.max(caret, at + 1 + (menu?.q.length ?? 0)))}`); setMenu(null);
  };
  const openMenu = () => { const caret = area.current?.selectionStart ?? text.length, pad = text.length && !/\s$/.test(text.slice(0, caret)) ? " " : ""; caretTo.current = caret + pad.length + 1; setText(`${text.slice(0, caret)}${pad}@${text.slice(caret)}`); setMenu({ q: "", from: caret + pad.length }); setHi(0); };
  useLayoutEffect(() => { const el = area.current, at = caretTo.current; if (el && at != null) { caretTo.current = null; el.focus(); el.setSelectionRange(at, at); } }, [text]);
  const addFiles = (list: File[]) => {
    const ok = list.filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 4 * 1024 * 1024), room = Math.max(0, MAX_PICS - files.length - sent.length);
    setErr(ok.length < list.length ? "Pictures must be PNG, JPG or WebP, under 4 MB each." : ok.length > room ? `Three pictures at most for one campaign.` : null);
    setFiles((cur) => [...cur, ...ok.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };

  // ---- Remy's side: say what was understood, then ask for the next missing setting — or show the campaign
  const say = (...t: Turn[]) => setTurns((cur) => [...cur, ...t]);
  const options = (f: Field, d: Draft): Opt[] => f === "product"
    ? products.slice(0, 4).map((p) => ({ label: p.title, sub: `${p.price} · ${p.stock > 0 ? `${p.stock.toLocaleString("en-US")} in stock` : "out of stock"}`, image: p.image, set: { product: p.title } }))
    : f === "audience" ? audiences.slice(0, 5).map((a) => ({ label: a.label.split(" · ")[0], sub: `${whoSub(a)}${a.size ? ` · ${a.size.toLocaleString("en-US")}` : ""}`, icon: whoIcon(a), set: { audience: a.key } }))
    : f === "daily" ? dailyChoices(minBudget).map((v) => ({ label: `${usd(v)} a day`, sub: d.days ? `${usd(v * d.days)} for ${d.days} days` : undefined, set: { daily: v } }))
    : RUNS.map((n) => ({ label: `${n} days`, sub: d.daily ? `${usd(d.daily * n)} in all` : undefined, set: { days: n } }));
  const QUESTION: Record<Field, string> = { product: "Which product is it for?", audience: "Who should see it?", daily: "How much a day?", days: "For how long?" };
  const ask = (f: Field, d: Draft, lead = "") => { setAsking(f); say({ who: "remy", text: `${lead}${QUESTION[f]}`, options: options(f, d), ask: f }); };
  const heard = (r: Read) => [r.product, r.audience && aud(r.audience)?.label.split(" · ")[0], r.daily && `${usd(r.daily)} a day`, r.total && `${usd(r.total)} in all`, r.days && `${r.days} days`, r.name && `“${r.name}”`].filter(Boolean).join(" · ");
  const respond = (d: Draft, r?: Read) => {
    if (r?.products?.length && !d.product) {
      setAsking("product");
      say({ who: "remy", text: "Which one?", ask: "product", options: r.products.map((t) => prod(t)).filter((p): p is Product => Boolean(p)).map((p) => ({ label: p.title, sub: p.price, image: p.image, set: { product: p.title } })) });
      return;
    }
    const got = r ? heard(r) : "", lead = got ? `${got}. ` : "";
    const f = nextField(d);
    if (f) { ask(f, d, lead); return; }
    if ((d.daily ?? 0) * (d.days ?? 0) < MIN_TOTAL) { ask("daily", d, `${lead}That’s ${usd((d.daily ?? 0) * (d.days ?? 0))} in all — a campaign needs ${usd(MIN_TOTAL)} at least. `); return; }
    // One card, always the newest turn: it moves down as the conversation goes on.
    setAsking(null);
    setTurns((cur) => [...cur.filter((t) => t.who !== "card"), ...(got ? [{ who: "remy" as const, text: `${got}.` }] : []), { who: "card" }]);
  };

  const send = () => {
    const q = text.trim();
    if (busy || (!q && !files.length)) return;
    say({ who: "you", text: q || "Use these pictures", pics: files.map((x) => x.url) });
    setSent((s) => [...s, ...files]); setText(""); setFiles([]); setMenu(null); setErr(null);
    const r = readAsk(q, { products, audiences, asking });
    const d = merge(draft, r);
    setDraft(d); respond(d, r);
  };
  const answer = (o: Opt) => { if (busy) return; say({ who: "you", text: o.label }); const d = { ...draft, ...o.set }; setDraft(d); respond(d); };
  const change = (f: Field) => { if (!busy) ask(f, draft); };
  const reset = () => { setTurns([]); setDraft(EMPTY); setAsking(null); setSent([]); setFiles([]); setText(""); setErr(null); };

  const create = async () => {
    const d = draft, p = prod(d.product);
    if (!p || !d.audience || !d.daily || !d.days) return;
    setErr(null); setWorking("Creating the campaign…");
    try {
      const name = d.name.trim() || autoName(d, audiences);
      const r = await createOwnPlan(slug, { name, product: p.title, audience: d.audience, budget: d.daily * d.days, days: d.days });
      if (r.error || !r.key) { say({ who: "remy", text: r.error ?? "That didn’t go through — try again", bad: true }); setWorking(null); return; }
      const key = r.key;
      if (d.note) await saveBrief(slug, key, d.note, false);
      const ids: string[] = [];
      for (const [i, f] of sent.entries()) {
        setWorking(`Adding your picture${sent.length > 1 ? ` ${i + 1} of ${sent.length}` : ""}…`);
        const fd = new FormData(); fd.set("file", f.file);
        const up = await addReference(slug, key, fd);
        if (up.id) ids.push(up.id);
      }
      if (ids.length) await pickPictures(slug, key, ids);
      say({ who: "remy", text: `“${name}” is created. Opening its ads…` });
      setWorking("Opening the ads pipeline…");
      router.push(`/brands/${slug}/campaigns/${encodeURIComponent(key)}/create`);
    } catch { say({ who: "remy", text: "That didn’t go through — try again", bad: true }); setWorking(null); }
  };

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [turns.length, working]);
  const lastAsk = turns.length - 1;

  return (
    <div className="scroll col" style={{ alignItems: "center", padding: started ? "24px 24px 40px" : "48px 24px 40px", background: "var(--sheet)" }}>
      <div className="col g16" style={{ width: "100%", maxWidth: 860 }}>
        {!started && <div className="col g8" style={{ alignItems: "center", textAlign: "center" }}>
          <AgentFace kind="builder" size={38} mood="happy" />
          <h1 className="h1">New campaign for {brand}</h1>
          <p className="sm i3">Say what it’s for, or type <b className="i1 w5">@</b> to pick a product. Remy asks for the rest.</p>
        </div>}

        {started && <div className="col g12">
          <div className="row between"><span className="row g6 sm w5"><AgentFace kind="builder" size={18} />Remy</span>
            <button type="button" className="lnk xs i3" disabled={busy} onClick={reset}>Start over</button></div>
          {turns.map((t, i) => t.who === "you"
            ? <div key={i} className="col g6" style={{ alignItems: "flex-end" }}>
                {t.pics && t.pics.length > 0 && <span className="row g6" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>{t.pics.map((u) => <Pic key={u} src={u} size={64} radius={12} />)}</span>}
                {t.text && <span className="sm" style={{ ...bubble, maxWidth: "78%", borderRadius: "16px 16px 4px 16px", background: "var(--ink)", color: "#fff" }}>{t.text}</span>}
              </div>
            : t.who === "card"
              ? <div key={i} style={{ paddingLeft: 34 }}><Card draft={draft} setDraft={setDraft} product={prod(draft.product)} audience={aud(draft.audience)} usd={usd} auto={autoName(draft, audiences)}
                  pics={sent.map((x) => x.url)} busy={busy} onChange={change} onCreate={() => void create()} /></div>
              : <div key={i} className="col g8">
                  <div className="row top g8"><AgentFace kind="builder" size={26} mood={t.bad ? "worried" : "focus"} />
                    <span className="sm" style={{ ...bubble, maxWidth: "84%", borderRadius: "16px 16px 16px 4px", background: t.bad ? "#FBEDE6" : "#fff", color: t.bad ? "#B4532A" : "var(--ink)", boxShadow: t.bad ? "none" : "0 0 0 1px var(--line), 0 4px 14px rgba(18,18,18,.05)" }}>{t.text}</span></div>
                  {t.options && i === lastAsk && !busy && <div className="row g6" style={{ flexWrap: "wrap", paddingLeft: 34 }}>
                    {t.options.map((o) => (
                      <button key={o.label} type="button" onClick={() => answer(o)} className="row g8 hv-card" style={{ minHeight: 44, padding: o.image !== undefined || o.icon ? "5px 14px 5px 5px" : "5px 14px", borderRadius: 14, background: "#fff", textAlign: "left", boxShadow: "0 0 0 1px var(--line-2)" }}>
                        {o.image !== undefined && <Pic src={o.image} size={34} />}
                        {o.icon && <span style={{ width: 34, height: 34, borderRadius: 9, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={o.icon} size={15} color="#5F5D59" /></span>}
                        <span className="col" style={{ lineHeight: 1.25, minWidth: 0 }}><span className="sm w5 ell" style={{ maxWidth: 260 }}>{o.label}</span>{o.sub && <span className="xs i3 ell" style={{ maxWidth: 260 }}>{o.sub}</span>}</span>
                      </button>))}
                    {t.ask === "product" && products.length > 4 && <button type="button" onClick={openMenu} className="row g6 sm" style={{ minHeight: 44, padding: "5px 14px", borderRadius: 14, color: "var(--ink-2)", boxShadow: "0 0 0 1px var(--line-2)", background: "transparent" }}><span className="w5">@</span>Another product</button>}
                  </div>}
                </div>)}

          {working && <div className="row top g8"><AgentFace kind="builder" size={26} />
            <span className="sm i2 row g8" style={{ ...bubble, borderRadius: "16px 16px 16px 4px", background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
              <span className="row g4">{[0, 1, 2].map((i) => <span key={i} className="pulse-dot" style={{ width: 6, height: 6, borderRadius: 99, background: "#1AA7C8", animationDelay: `${i * 0.15}s` }} />)}</span>{working}</span></div>}
          <div ref={end} />
        </div>}

        {/* ---- the one place to ask */}
        <form onSubmit={(e) => { e.preventDefault(); send(); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}
          className="col g10" style={{ position: "relative", padding: "12px 12px 10px 16px", background: "#fff", borderRadius: 20, boxShadow: "0 0 0 1px var(--line), 0 14px 36px rgba(18,18,18,.09)" }}>
          {files.length > 0 && <div className="row g8" style={{ flexWrap: "wrap" }}>
            {files.map((f) => (
              <span key={f.url} style={{ position: "relative" }} title={f.file.name}><Pic src={f.url} size={38} radius={10} />
                <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.url !== f.url))} style={{ position: "absolute", right: -5, top: -5, width: 16, height: 16, borderRadius: 99, background: "#121212", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="x" size={8} color="#fff" /></button></span>))}
          </div>}
          <textarea ref={area} value={text} rows={started ? 2 : 3} maxLength={600} disabled={busy} aria-label="What the campaign is for" aria-autocomplete="list"
            placeholder={!started ? "e.g. Christmas ads for @product, $30 a day for two weeks" : asking === "daily" ? "Type an amount, e.g. 40" : asking === "days" ? "Or type a length, e.g. 21 days" : "Change anything — e.g. 28 days, lead with free shipping"}
            onChange={(e) => typed(e.target.value, e.target.selectionStart ?? e.target.value.length)}
            onPaste={(e) => { const pics = [...e.clipboardData.files]; if (pics.length) { e.preventDefault(); addFiles(pics); } }}
            onKeyDown={(e) => {
              if (menu && found.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => Math.min(found.length - 1, i + 1)); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); return; }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(found[hi]); return; }
              }
              if (menu && e.key === "Escape") { e.preventDefault(); setMenu(null); return; }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
            }}
            style={{ border: 0, outline: 0, resize: "none", font: "inherit", fontSize: 15, lineHeight: "22px", width: "100%", background: "transparent" }} />
          {menu && <div role="listbox" aria-label="Products" className="col" style={{ position: "absolute", left: 10, right: 10, ...(started ? { bottom: "calc(100% + 8px)" } : { top: "calc(100% + 8px)" }), zIndex: 30, padding: 4, borderRadius: 14, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 18px 44px rgba(18,18,18,.16)", maxHeight: 340, overflowY: "auto" }}>
            {found.length ? found.map((x, i) => (
              <button key={x.title} type="button" role="option" aria-selected={i === hi} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); choose(x); }} className="row g10" style={{ padding: "6px 10px 6px 6px", borderRadius: 10, textAlign: "left", background: i === hi ? "var(--tray)" : "transparent" }}>
                <Pic src={x.image} size={38} /><span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}><span className="sm w5 ell">{x.title}</span><span className="xs i3 ell">{x.price} · {x.stock > 0 ? `${x.stock.toLocaleString("en-US")} in stock` : "out of stock"}</span></span>
              </button>)) : <span className="sm i3" style={{ padding: "12px 10px" }}>No product matches “{menu.q}”</span>}
          </div>}
          <div className="row g6" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn quiet sm" disabled={busy} onClick={openMenu} title="Pick the product this campaign sells"><span className="w5" style={{ fontSize: 14 }}>@</span>Product</button>
            <button type="button" className="btn quiet sm" disabled={busy || files.length + sent.length >= MAX_PICS} onClick={() => fileIn.current?.click()} title="Your own photos, or pictures whose look you like — up to 3, 4 MB each"><Icon name="image" size={13} />Pictures</button>
            <input ref={fileIn} type="file" multiple accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; addFiles(l); }} />
            <span className="fill" />
            {err && <span className="xs" style={{ color: "var(--amber)", maxWidth: 320 }}>{err}</span>}
            {!products.length && <Link className="xs lnk" style={{ color: "var(--amber)" }} href={`/brands/${slug}/integrations`}>Connect Shopify to pick a product</Link>}
            <button type="submit" aria-label="Send to Remy" disabled={busy || (!text.trim() && !files.length)}
              style={{ width: 36, height: 36, borderRadius: 99, background: (text.trim() || files.length) && !busy ? "var(--ink)" : "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              {busy ? <Icon name="spinner" size={14} className="spin" /> : <Icon name="arrow-up" size={15} color={text.trim() || files.length ? "#fff" : "#8B8883"} />}
            </button>
          </div>
        </form>

        {!started && <>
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
        </>}
      </div>
      {!started && styles.length > 0 && <AdStyles slug={slug} styles={styles} price={stylePrice} products={products} campaigns={campaigns} pick={null} />}
    </div>
  );
}

/** The campaign as it stands: each setting is a tile that asks again when pressed; the name can be typed in place. */
function Card({ draft, setDraft, product, audience, usd, auto, pics, busy, onChange, onCreate }: {
  draft: Draft; setDraft: (d: Draft) => void; product: Product | null; audience: Audience | null; usd: (v: number) => string; auto: string; pics: string[];
  busy: boolean; onChange: (f: Field) => void; onCreate: () => void;
}) {
  const total = (draft.daily ?? 0) * (draft.days ?? 0);
  const tiles: [Field, string, React.ReactNode][] = [
    ["product", "Product", <span key="p" className="row g8" style={{ minWidth: 0 }}><Pic src={product?.image} size={26} radius={6} /><span className="sm w5 ell">{product?.title ?? "—"}</span></span>],
    ["audience", "Who sees it", <span key="a" className="sm w5 ell">{audience?.label.split(" · ")[0] ?? "—"}</span>],
    ["daily", "Daily budget", <span key="d" className="sm w5 tnum">{draft.daily ? usd(draft.daily) : "—"}<span className="xs i3" style={{ fontWeight: 400 }}> a day</span></span>],
    ["days", "Runs for", <span key="r" className="sm w5 tnum">{draft.days ?? "—"}<span className="xs i3" style={{ fontWeight: 400 }}> days</span></span>],
  ];
  return (
    <div className="col" style={{ borderRadius: 16, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 10px 30px rgba(18,18,18,.07)", overflow: "hidden" }}>
      <div className="row g10" style={{ padding: "14px 16px 10px" }}>
        <span style={{ width: 30, height: 30, borderRadius: 8, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="megaphone" size={14} /></span>
        <input aria-label="Campaign name" value={draft.name} placeholder={auto} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: "transparent", font: "inherit", fontSize: 15, fontWeight: 600 }} />
        <Icon name="pen" size={12} color="#8B8883" />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1.2fr 1fr 0.9fr", gap: 8, padding: "0 16px" }}>
        {tiles.map(([f, label, value]) => (
          <button key={f} type="button" disabled={busy} onClick={() => onChange(f)} className="col g4 hv-card" title={`Change ${label.toLowerCase()}`}
            style={{ alignItems: "flex-start", padding: "9px 11px", borderRadius: 12, background: "var(--tray)", textAlign: "left", minWidth: 0 }}>
            <span className="xs i3">{label}</span>{value}
          </button>))}
      </div>
      {(draft.note || pics.length > 0) && <div className="row g10" style={{ padding: "10px 16px 0", alignItems: "flex-start" }}>
        {pics.length > 0 && <span className="row g4" style={{ flexShrink: 0 }}>{pics.map((u) => <Pic key={u} src={u} size={34} radius={8} />)}</span>}
        {draft.note && <span className="col fill" style={{ minWidth: 0 }}><span className="xs i3">For the ads</span><span className="sm i2" style={{ lineHeight: "19px" }}>“{draft.note}”</span></span>}
        {draft.note && <button type="button" className="btn quiet sm ic" aria-label="Clear what the ads should say" disabled={busy} onClick={() => setDraft({ ...draft, note: "" })} style={{ width: 24, height: 24 }}><Icon name="x" size={10} /></button>}
      </div>}
      <div className="row g10" style={{ padding: "12px 16px 14px", marginTop: 4 }}>
        <span className="xs i3 tnum fill">{usd(total)} in all · nothing is spent until you publish and switch it on</span>
        <button type="button" className="btn dark" disabled={busy || !product || !audience || total < MIN_TOTAL} onClick={onCreate}>
          {busy && <Icon name="spinner" size={13} className="spin" color="#fff" />}Create campaign<Icon name="arrow-r" size={12} color="#fff" /></button>
      </div>
    </div>
  );
}
