"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AmazonLogo, FacebookLogo, InstagramLogo } from "@phosphor-icons/react";
import { GoogleLogo, MetaLogo, ShopifyLogo } from "@/components/logos";
import { Stage, clamp, ease, reduced, rng, textPoints } from "./engine";
import { filming } from "./film";
import { coreScene, dotField, mosaic, network, shadeOf, shelf, wordmark } from "./scenes";
import { ride, rideScene, stopAt } from "./ride";
import { offerPicture, story } from "./pictures";
import { pearls } from "./pearls";
import { room, steps, type RoomSet } from "./rooms";
import { finale, podium } from "./stand";
import { manyShops, oneToTen, spread } from "./spread";
import { MOMENTS, momentAt, storyPhone } from "./flow";
import { COPY, CREATORS, DOORS, HUE, RIVALS, TOPIC, UGC, WHO, topicHref, type Case, type CaseId, type Copy, type Hue, type Lang, type OfferId, type Step, type Who } from "./copy";
import { Bits, CallButton, DOWN, Pix, PixelMark, RIGHT, pageOf } from "./chrome";

/** Runs `fn` with how far the element has scrolled past: its box, and the height of the window. */
function useScroll(ref: React.RefObject<HTMLElement | null>, fn: (r: DOMRect, vh: number) => void) {
  useEffect(() => {
    let raf = 0; const run = () => { raf = 0; if (ref.current) fn(ref.current.getBoundingClientRect(), window.innerHeight); }, on = () => { raf ||= requestAnimationFrame(run); };
    run(); window.addEventListener("scroll", on, { passive: true }); window.addEventListener("resize", on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, [ref, fn]);
}
export const Paper = () => <Stage make={dotField} className="paper" />;
export const Core = () => <div className="v2-core-in"><Stage make={coreScene} /></div>;
const Net = () => <div className="v2-net"><Stage make={network} /></div>;

/** The six videos, without the dots behind them. */
const BARE = [0, 1, 2, 3, 4, 5].map((n) => filming(n, true));

/* ------------------------------------------------------------------ hero */

/** Types one status line. A hidden copy of the text sets the width, so the last letters are not clipped. */
export function HeroType({ text }: { text: string }) {
  return (
    <p className="v2-type" aria-hidden>
      <b>&gt;</b>
      <span className="v2-type-run">
        <span className="v2-type-sizer">{text}</span>
        <span className="v2-type-mask">{text}</span>
      </span>
      <i />
    </p>
  );
}
export const Shelf = () => <Stage make={shelf} />;
const poured = new Map<string, ReturnType<typeof pearls>>();
/** The name, in pearls, over the headline. `start`: 0 the mark, 1 videos, 2 ads, 3 retail. */
export function Pearls({ lang, start = 0 }: { lang: Lang; start?: number }) {
  const key = lang + start; if (!poured.has(key)) poured.set(key, pearls(COPY[lang].home.pearls, start));
  return <div className="v2-pearls" aria-hidden><Stage make={poured.get(key)!} /></div>;
}

const made = new Map<string, ReturnType<typeof story>>();
/** The picture beside the headline for brands and agencies: what happens, step by step. It matches the list below it. */
export function Path({ who, log }: { who: "brands" | "agencies" | "retail"; log: string[] }) {
  const key = who + log.join(); if (!made.has(key)) made.set(key, story(who, log.map((l) => l.toUpperCase())));
  return <Stage make={made.get(key)!} />;
}
export function HeroFoot({ log, facts }: { log: string[]; facts: string[][] }) {
  return (
    <>
      <ol className="v2-log">{log.map((l, i) => <li key={l} style={{ "--i": i } as React.CSSProperties}><span>{String(i + 1).padStart(2, "0")}</span>{l}<i /></li>)}</ol>
      <dl className="v2-facts">{facts.map(([k, v], i) => <div key={k} style={{ "--i": i } as React.CSSProperties}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <span className="v2-downs" aria-hidden>{[0, 1, 2].map((i) => <Bits key={i} rows={DOWN} size={2} />)}</span>
    </>
  );
}
/** The three ways in, at the foot of the first screen. */
export function Doors({ lang }: { lang: Lang }) {
  const t = COPY[lang];
  return <div className="v2-doors">{WHO.map((w) => <Pix key={w} href={pageOf(w, lang)} className="v2-door" tone="red"><Sq c={HUE[w]} /><span className="v2-door-t"><b>{t.nav[w]}</b><span>{t.home.doors[w]}</span></span><Bits rows={RIGHT} size={2} /></Pix>)}</div>;
}

/** The line under the headline fills once, and the number above it counts with it. */
export function HeroLine() {
  const num = useRef<HTMLSpanElement>(null), bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = bar.current?.closest(".v2"); if (!root) return; let raf = 0, start = 0;
    const draw = (k: number) => { if (num.current) num.current.textContent = `${String(Math.round(k * 100)).padStart(3, "0")}%`; bar.current?.style.setProperty("--k", String(k)); };
    const tick = (now: number) => { start ||= now; const k = clamp((now - start - 700) / 1900); draw(k); if (k < 1) raf = requestAnimationFrame(tick); };
    const begin = () => { if (!root.hasAttribute("data-live")) return false; raf = requestAnimationFrame(tick); return true; };
    if (begin()) return () => cancelAnimationFrame(raf);
    const mo = new MutationObserver(() => { if (begin()) mo.disconnect(); }); mo.observe(root, { attributes: true, attributeFilter: ["data-live"] });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return <div ref={bar} className="v2-line" data-hero-line aria-hidden><span ref={num} className="v2-label">000%</span></div>;
}

/* ------------------------------------------------------------------ statement, pinned while it is read */

const WORKS: { name: string; logo: React.ReactNode }[] = [
  { name: "Instagram", logo: <InstagramLogo size={32} weight="fill" color="#E1306C" /> }, { name: "Meta Ads", logo: <MetaLogo size={32} /> }, { name: "Amazon", logo: <AmazonLogo size={32} weight="fill" color="#FF9900" /> }, { name: "Facebook", logo: <FacebookLogo size={32} weight="fill" color="#0866FF" /> },
  { name: "Shopify", logo: <ShopifyLogo size={30} /> }, { name: "Google", logo: <GoogleLogo size={28} /> },
];

function WorksWith({ label }: { label: string }) {
  const [n, setN] = useState(0), [still, setStill] = useState(false), L = WORKS.length;
  useEffect(() => { if (still) return; const id = setInterval(() => setN((v) => v + 1), 3200); return () => clearInterval(id); }, [still]);
  const move = (d: number) => { setStill(true); setN((v) => (v + d + L * 100) % (L * 100)); };
  return (
    <div className="v2-works">
      <div className="v2-works-top"><span className="v2-label">{label}</span><button type="button" aria-label="Back" onClick={() => move(-1)}><Bits rows={["..#", ".#.", "#..", ".#.", "..#"]} size={2} /></button><button type="button" aria-label="Next" onClick={() => move(1)}><Bits rows={["#..", ".#.", "..#", ".#.", "#.."]} size={2} /></button></div>
      <ul className="v2-works-row">{[0, 1, 2, 3].map((i) => { const w = WORKS[(n + i) % L]; return <li key={`${n}-${i}`}>{w.logo}<span className="v2-label">{w.name}</span></li>; })}</ul>
    </div>
  );
}

/* ------------------------------------------------------------------ the ride: one product, from the workshop to the shelf */

const STOPS = ["brand", "test", "growth", "online", "offline"] as const;
/** Scrolling drives the van. Each place it passes is one of the five things Kaviar does, and the day goes from morning to night. */
export function Ride({ lang }: { lang: Lang }) {
  const t = COPY[lang], r = t.home.ride, ref = useRef<HTMLElement>(null), [at, setAt] = useState(0);
  useScroll(ref, useCallback((box, vh) => { ride.p = clamp(-box.top / Math.max(1, box.height - vh)); setAt(Math.round(stopAt(ride.p))); }, []));
  const go = (n: number) => { const el = ref.current; if (!el) return; const top = el.getBoundingClientRect().top + window.scrollY; window.scrollTo({ top: top + ((n / 6) * 0.94 + 0.002) * (el.offsetHeight - window.innerHeight), behavior: reduced() ? "instant" : "smooth" }); };
  const cards = [{ label: r.hint, title: r.start }, ...STOPS.map((id) => ({ label: t.offers.find((o) => o.id === id)!.name, title: r.stops[id] })), { label: "", title: r.end }];
  return (
    <section ref={ref} className="v2-ride" aria-label={r.start}>
      <div className="v2-ride-pin">
        <div className="v2-ride-view" onPointerDown={() => { ride.hop = performance.now(); }}><Stage make={rideScene} play /></div>
        <div className="v2-ride-card">
          <ol>{cards.map((c, i) => <li key={c.title} data-on={i === at ? "1" : undefined}>{c.label && <span className="v2-label">{i > 1 && <Sq c={(["blue", "yellow", "pink", "red"] as const)[i - 2]} />}{c.label}{i === 0 && <i aria-hidden className="v2-ride-down" />}</span>}<h2>{c.title}</h2>{i === 6 && <CallButton>{t.nav.call}</CallButton>}</li>)}</ol>
          <div className="v2-ride-stops">{STOPS.map((id, i) => <button key={id} type="button" aria-label={cards[i + 1].label} aria-current={at === i + 1 ? "step" : undefined} data-past={at > i ? "1" : undefined} onClick={() => go(i + 1)} />)}</div>
        </div>
      </div>
    </section>
  );
}

/** What Kaviar is, in two sentences, and what it works with. */
export function Statement({ lang }: { lang: Lang }) {
  const t = COPY[lang], { text, end } = t.home.say;
  return <section className="v2-say" aria-label="Kaviar"><p className="v2-para" data-rv>{text} <b>{end}</b></p><WorksWith label={t.works} /></section>;
}

/* ------------------------------------------------------------------ examples */

function Count({ to, pre = "" }: { to: number; pre?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return; let raf = 0, started = false;
    const run = () => { if (started) return; started = true; io.disconnect(); const s = performance.now(); el.textContent = pre + "0"; const tick = (now: number) => { const k = ease((now - s) / 1300); el.textContent = pre + Math.round(to * k).toLocaleString("en-US"); if (k < 1) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) run(); }, { threshold: 0.4 });
    io.observe(el);
    const b = el.getBoundingClientRect(); if (b.width > 1 && b.bottom > 0 && b.top < window.innerHeight) run();
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to, pre]);
  return <span ref={ref}>{pre + to.toLocaleString("en-US")}</span>;
}
const Sq = ({ c }: { c: Hue }) => <i className={`v2-sq ${c}`} />;
const BARS: [number, Hue][] = [[34, "blue"], [58, "yellow"], [44, "pink"], [72, "red"], [52, "blue"], [86, "yellow"], [64, "pink"]];
const CHIP: Hue[] = ["blue", "yellow", "pink"];

/** The small example on a picture. */
function Card({ c: { title, state, rows, chips, num, bars } }: { c: Case["card"] }) {
  return (
    <div className="v2-card">
      <div className="v2-card-top"><span>{title}</span><span><Sq c="pink" />{state}</span></div>
      {num && <p className="v2-card-num"><b><Count to={num[0]} /></b><span>{num[1]}</span></p>}
      {bars && <div className="v2-card-bars" aria-hidden>{BARS.map(([h, hue], i) => <i key={i} className={hue} style={{ "--h": `${h}%`, "--i": i } as React.CSSProperties} />)}</div>}
      {rows?.map(([k, v]) => <div key={k} className="v2-card-row"><span>{k}</span><b>{v}</b></div>)}
      {chips && <div className="v2-card-chips">{chips.map((x, i) => <span key={x} className={i === chips.length - 1 ? "wait" : undefined}><Sq c={CHIP[i % 3]} />{x}</span>)}</div>}
    </div>
  );
}
const IDS: CaseId[] = ["test", "growth", "online", "offline", "brand", "picked", "handled", "rights", "seeding", "ugc", "cuts", "orders", "stock", "sales"];
const MOSAIC = Object.fromEntries(IDS.map((c) => [c, mosaic(c)])) as Record<CaseId, ReturnType<typeof mosaic>>;

export function Cases({ title, items, more }: { title: string[]; items: Case[]; /** Where an item has a page of its own. */ more?: { label: string; to: Partial<Record<CaseId, string>> } }) {
  const ref = useRef<HTMLDivElement>(null), [at, setAt] = useState(0);
  useScroll(ref, useCallback((_r, vh) => {
    const els = [...(ref.current?.querySelectorAll<HTMLElement>("[data-case]") ?? [])]; let n = 0; els.forEach((e, i) => { if (e.getBoundingClientRect().top < vh * 0.5) n = i; }); setAt(n);
  }, []));
  return (
    <div ref={ref} className="v2-cases">
      <aside className="v2-cases-l"><div className="v2-cases-stick">
        <h2 className="v2-title plain">{title[0]}<br />{title[1]}</h2>
        <ol>{items.map((c, i) => <li key={c.id} data-on={i === at ? "1" : undefined}><a href={`#${c.id}`}><i className={`v2-sq ${shadeOf(c.id)}`} /><span>0{i + 1}</span>{c.name}</a></li>)}</ol>
      </div></aside>
      <div className="v2-cases-r">{items.map((c, i) => (
        <article key={c.id} id={c.id} data-case className="v2-case" style={{ "--i": i } as React.CSSProperties}>
          <p className="v2-label v2-no"><i className={`v2-sq ${shadeOf(c.id)}`} />0{i + 1}</p><h3 className="v2-h3">{c.name}</h3><p className="v2-body">{c.text}</p>
          {more?.to[c.id] && <div className="v2-case-more"><More href={more.to[c.id]!}>{more.label}</More></div>}
          <div className={`v2-mosaic ${shadeOf(c.id)}`}><Stage make={MOSAIC[c.id]} /><Card c={c.card} /></div>
        </article>))}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ the five offerings, small, for the home page */

const OFFERS: OfferId[] = ["test", "growth", "online", "offline", "brand"];
const TILE = Object.fromEntries(OFFERS.map((o) => [o, offerPicture(o)])) as Record<OfferId, ReturnType<typeof offerPicture>>;
export function Offers({ lang }: { lang: Lang }) {
  return <div className="v2-offers">{COPY[lang].offers.map((o) => <Link key={o.id} href={o.id === "test" ? topicHref(TOPIC.ugc, lang) : o.id === "online" ? topicHref(TOPIC.retail, lang) : `${pageOf("brands", lang)}#${o.id}`} prefetch={false} className="v2-offer"><span className="v2-offer-pic"><Stage make={TILE[o.id as OfferId]} /></span><b className="v2-h3">{o.name}</b><span className="v2-body">{o.short}</span></Link>)}</div>;
}

/* ------------------------------------------------------------------ how it works: three rooms, pinned while someone walks through them */

const ROOM_OF = new Map<string, ReturnType<typeof room>>();
const roomOf = (who: RoomSet, n: number) => { const k = who + n; if (!ROOM_OF.has(k)) ROOM_OF.set(k, room(who, n)); return ROOM_OF.get(k)!; };

export function Steps({ who, title, steps: list }: { who: RoomSet; title: string; steps: Step[] }) {
  const ref = useRef<HTMLElement>(null), row = useRef<HTMLDivElement>(null);
  useScroll(ref, useCallback((r, vh) => {
    const els = [...(row.current?.children ?? [])] as HTMLElement[], flat = r.height < vh * 1.8, p = clamp(-r.top / (r.height - vh)) * 1.06;
    els.forEach((e, i) => {
      const b = e.getBoundingClientRect(), k = flat ? clamp((vh * 0.78 - b.top) / (vh * 0.62)) : clamp(p * 3 - i); steps.k[i] = k; e.style.setProperty("--k", String(k)); e.dataset.on = i === 0 || k > 0.015 ? "1" : "0";
    });
  }, []));
  return (
    <section ref={ref} id="how" className="v2-how">
      <div className="v2-how-pin">
        <h2 className="v2-title" data-rv>{title}</h2>
        <div ref={row} className="v2-steps">{list.map((s, i) => (
          <div key={s.name} data-step className={`v2-step ${s.hue}`}>
            <div className="v2-step-pic"><Stage make={roomOf(who, i)} /></div>
            <div className="v2-step-bar" aria-hidden><i /></div>
            <div className="v2-step-b"><p className="v2-num">0{i + 1}</p><div><h3 className="v2-h3">{s.name}</h3><p className="v2-body">{s.text}</p></div></div>
          </div>))}</div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the end of a page */

const shop = podium(true), crowd = podium(false);
/** Creators and agencies: videos slide in from both sides. Brands: a display builds itself and the products land on it. */
export function LastCall({ text, who, children }: { text: string[]; who?: Who; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null), videos = who === "creators" || who === "agencies";
  useScroll(ref, useCallback((r, vh) => { finale.p = clamp((vh - r.top) / r.height); ref.current?.style.setProperty("--s", finale.p.toFixed(4)); }, []));
  return (
    <section ref={ref} className={`v2-cta${videos ? " videos" : ""}`}>
      <Paper /><i className="v2-corner a" /><i className="v2-corner b" />
      {videos && <div className="v2-cta-phones" aria-hidden>{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={`p${i + 1}`}><Stage make={BARE[who === "agencies" ? (i + 2) % 6 : i]} /></div>)}</div>}
      <div className="v2-cta-floor" aria-hidden><Stage make={videos ? crowd : shop} /></div>
      <div className="v2-cta-in"><h2 className="v2-big plain">{text[0]}<br />{text[1]}</h2><div className="v2-acts">{children}</div></div>
    </section>
  );
}

/* ------------------------------------------------------------------ joined up */

export function Joined({ lang }: { lang: Lang }) {
  const ref = useRef<HTMLElement>(null);
  useScroll(ref, useCallback((r, vh) => { const k = ease(clamp((vh - r.top) / (vh * 0.85))); ref.current?.style.setProperty("--k", String(k)); }, []));
  return (
    <section ref={ref} className="v2-join">
      <Net />
      <h2 className="v2-big">{COPY[lang].home.joined.map(([w, rest], i) => <span key={w}><em className={i ? "blue" : "red"}>{w}</em>{rest}</span>)}</h2>
    </section>
  );
}

/* ------------------------------------------------------------------ three ways in */

function Spend({ t, name }: { t: Copy["ways"]["brands"]; name: React.ReactNode }) {
  const [yes, setYes] = useState(false), num = useRef<HTMLSpanElement>(null), cv = useRef<HTMLCanvasElement>(null), raf = useRef(0), first = useRef(true);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    // The number has changed: blow the squares in from around it.
    const el = num.current, c = cv.current; if (!el || !c) return;
    const o = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), pts = textPoints([el], o, 3), x = c.getContext("2d")!, r = rng(5), rnd = pts.map(() => [r(), r()] as const), start = performance.now(), cs = ["#E0492A", "#F5C518", "#3B5BD9", "#B5D400"];
    c.width = o.width * dpr; c.height = o.height * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); el.style.opacity = "0"; cancelAnimationFrame(raf.current);
    const tick = (now: number) => {
      const k = clamp((now - start) / 800); x.clearRect(0, 0, o.width, o.height);
      pts.forEach((p, i) => { const [a, b] = rnd[i], m = 1 - ease(clamp((k - a * 0.25) / 0.75)); x.fillStyle = m > 0.25 ? cs[i % 4] : p.c; x.fillRect(p.x + Math.cos(a * 6.28) * 70 * b * m, p.y + Math.sin(a * 6.28) * 46 * b * m, 3, 3); });
      if (k < 1) raf.current = requestAnimationFrame(tick); else { x.clearRect(0, 0, o.width, o.height); el.style.opacity = "1"; }
    };
    raf.current = requestAnimationFrame(tick);
  }, [yes]);
  return (
    <div className="v2-spend">
      <div className="v2-way-top">{name}<button type="button" role="switch" aria-checked={yes} className="v2-switch" onClick={() => setYes((v) => !v)}>{yes ? t.yes : t.waiting}<i data-on={yes ? "1" : undefined} /></button></div>
      <p className="v2-mono">{t.for}</p>
      <p className="v2-price red"><span ref={num}>{yes ? "$140" : "$0"}</span><small>{yes ? t.spend : t.spent}</small></p>
      <canvas ref={cv} aria-hidden />
    </div>
  );
}
const List = ({ items, hue }: { items: string[]; hue?: Hue }) => <ul>{items.map((t, i) => <li key={t}><Sq c={hue ?? (["blue", "yellow", "pink", "red"] as const)[i % 4]} />{t}</li>)}</ul>;

/** Agencies, brands, creators: each with its own way to start and to come back. */
export function Ways({ lang }: { lang: Lang }) {
  const t = COPY[lang], W = t.ways;
  const foot = (w: Who) => <div className="v2-way-acts"><Pix href={DOORS[w].join} tone="fg" className="v2-btn red">{w === "creators" ? CREATORS[lang].join : t.nav.join}</Pix><Pix href={DOORS[w].login} className="v2-btn" tone="fg">{t.nav.signIn}</Pix></div>;
  const name = (w: Who) => <Link href={pageOf(w, lang)} prefetch={false} className="v2-price">{t.nav[w]}<Bits rows={RIGHT} size={2.5} /></Link>;
  const side = (w: "agencies" | "creators") => <div className="v2-way"><p className="v2-mono">{W[w].for}</p>{name(w)}<p className="v2-label v2-way-line">{W[w].line}</p><List items={W[w].list} />{foot(w)}</div>;
  return (
    <div className="v2-ways">
      {side("agencies")}
      <div className="v2-way flip"><i className="v2-corner a" /><i className="v2-corner b" /><i className="v2-corner c" /><i className="v2-corner d" /><Spend t={W.brands} name={<Link href={pageOf("brands", lang)} prefetch={false} className="v2-tag">{t.nav.brands}</Link>} /><p className="v2-label v2-way-line">{W.brands.line}</p><List items={W.brands.list} hue="red" />{foot("brands")}</div>
      {side("creators")}
    </div>
  );
}

/* ------------------------------------------------------------------ creators at work */

export const Phones = () => <div className="v2-phones">{[2, 1, 0].map((n) => <div key={n} className={`p${n + 1}`}><Stage make={BARE[[0, 1, 4][n]]} /></div>)}</div>;
/** Four videos in a row. Each phone rises into its frame in turn as the row scrolls in. */
export function Film({ names }: { names: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useScroll(ref, useCallback((_r, vh) => { for (const f of (ref.current?.children ?? []) as Iterable<HTMLElement>) f.style.setProperty("--in", String(ease(clamp((vh * 1.02 - f.getBoundingClientRect().top) / (vh * 0.62) - Number(f.dataset.i) * (vh * 0.00016))))); }, []));
  return <div ref={ref} className="v2-film">{names.map((n, i) => <figure key={n} data-i={i}><div className="v2-film-pic"><div><Stage make={BARE[i]} /></div></div><figcaption><Sq c={(["pink", "blue", "yellow", "red"] as const)[i]} />{n}</figcaption></figure>)}</div>;
}

/** A link to the page that explains it. */
export const More = ({ href, children }: { href: string; children: React.ReactNode }) => <Pix href={href} tone="red" className="v2-more">{children}<Bits rows={RIGHT} size={2} /></Pix>;

/* ------------------------------------------------------------------ one video, ten ads; one product, many shops */

/** Pinned while it is scrolled through; `key` is the picture's own progress. */
function useSpread(ref: React.RefObject<HTMLElement | null>, key: keyof typeof spread, also?: (p: number) => void) {
  useScroll(ref, useCallback((r, vh) => { const pinned = r.height > vh * 1.4, p = pinned ? clamp(-r.top / (r.height - vh)) * 1.08 : clamp((vh - r.top) / (vh * 0.5 + r.height * 0.75)); spread[key] = clamp(p); also?.(clamp(p)); }, [key, also]));
}
/** From brief to ads: five moments beside one phone that plays them. */
export function Flow({ title, moments }: { title: string[]; moments: string[][] }) {
  const ref = useRef<HTMLElement>(null), [at, setAt] = useState(0);
  useSpread(ref, "flow", useCallback((p: number) => { setAt(Math.floor(momentAt(p))); ref.current?.style.setProperty("--k", String(momentAt(p) % 1)); }, []));
  const go = (n: number) => { const e = ref.current; if (!e) return; const r = e.getBoundingClientRect(); window.scrollTo({ top: r.top + window.scrollY + (((n + 0.12) / MOMENTS) * 0.95 / 1.08) * (r.height - window.innerHeight), behavior: reduced() ? "instant" : "smooth" }); };
  return (
    <section ref={ref} id="how" className="v2-flow"><div className="v2-flow-pin">
      <div className="v2-flow-l"><h2 className="v2-title plain">{title[0]}<br />{title[1]}</h2>
        <ol>{moments.map(([name, text], i) => <li key={name} data-on={i === at ? "1" : undefined} data-past={i < at ? "1" : undefined}><button type="button" onClick={() => go(i)} aria-current={i === at ? "step" : undefined}><span className="v2-num">{i + 1}</span><span><b className="v2-h3">{name}</b><span className="v2-body">{text}</span></span></button><i aria-hidden /></li>)}</ol>
      </div>
      <div className="v2-flow-r" aria-hidden><Stage make={storyPhone} /></div>
    </div></section>
  );
}
/** One line that sends a visitor who is on the wrong page to the right one. */
export const Cross = ({ text, href }: { text: string[]; href: string }) => <p className="v2-cross"><span>{text[0]}</span><Link href={href} prefetch={false}>{text[1]}<Bits rows={RIGHT} size={2} /></Link></p>;
/** The whole plan in one row, on the home page. */
export const Chain = ({ names }: { names: string[] }) => <ol className="v2-chain">{names.map((n, i) => <li key={n}><span>{i + 1}</span>{n}</li>)}</ol>;

export function Cuts({ title, note }: { title: string[]; note: string }) {
  const ref = useRef<HTMLElement>(null); useSpread(ref, "cuts");
  return <section ref={ref} id="variations" className="v2-spread"><div className="v2-spread-pin"><Paper /><div className="v2-spread-h"><h2 className="v2-title plain">{title[0]}<br />{title[1]}</h2><span className="v2-label">{note}</span></div><div className="v2-spread-pic"><Stage make={oneToTen} /></div></div></section>;
}
const MANY = 1_500;
/** The number beside the picture counts up as the shops open. */
export function Shops({ title, count }: { title: string[]; count: string }) {
  const ref = useRef<HTMLElement>(null), num = useRef<HTMLElement>(null);
  useSpread(ref, "shops", useCallback((p: number) => { if (num.current) num.current.textContent = Math.round(clamp(p * 1.25) * MANY).toLocaleString("en-US"); }, []));
  return <section ref={ref} className="v2-spread"><div className="v2-spread-pin"><Paper /><div className="v2-spread-h"><h2 className="v2-title plain">{title[0]}<br />{title[1]}</h2><p className="v2-many"><b ref={num}>{MANY.toLocaleString("en-US")}</b><span className="v2-label">{count}</span></p></div><div className="v2-spread-pic"><Stage make={manyShops} /></div></div></section>;
}
/** Online retail on the home page: what it is in three lines, with the shops opening above them. */
export function Online({ lang }: { lang: Lang }) {
  const t = COPY[lang], o = t.home.online, ref = useRef<HTMLDivElement>(null); useSpread(ref, "shops");
  return (
    <section id="online">
      <div className="v2-head more"><div><p className="v2-label v2-over">{o.label}</p><h2 className="v2-title" data-rv>{o.title[0]} {o.title[1]}</h2></div><More href={topicHref(TOPIC.retail, lang)}>{t.nav.more}</More></div>
      <div ref={ref} className="v2-street" aria-hidden><Stage make={manyShops} /></div>
      <ol className="v2-three">{o.facts.map(([name, text], i) => <li key={name}><p className="v2-num">0{i + 1}</p><div><h3 className="v2-h3">{name}</h3><p className="v2-body">{text}</p></div></li>)}</ol>
    </section>
  );
}
/** Our price beside four others': a column each, ours standing out of the table. On a phone every column becomes a card. */
export function Compare({ t, ours }: { t: typeof UGC.en.compare; ours: string }) {
  const cols = [{ id: "kaviar", name: "Kaviar", price: ours, cells: t.ours }, ...RIVALS.map((r) => ({ ...r, cells: t.cells[r.id] }))];
  return (
    <section id="compare" className="v2-vs">
      <div className="v2-head"><h2 className="v2-title" data-rv>{t.title}</h2></div>
      <div className="v2-vs-t">
        <div className="v2-vs-l" aria-hidden><span />{t.rows.map((r) => <span key={r}>{r}</span>)}</div>
        {cols.map((c, i) => (
          <dl key={c.id} className="v2-vs-c" data-us={i === 0 ? "1" : undefined} aria-label={c.name}>
            <div className="v2-vs-n">{i === 0 && <PixelMark />}<b>{c.name}</b></div>
            {t.rows.map((r, k) => <div key={r}><dt>{r}</dt><dd>{k === 0 ? <><b>{c.price}</b><small>{c.cells[0]}</small></> : c.cells[k]}</dd></div>)}
          </dl>))}
      </div>
      <p className="v2-vs-note">{t.note}</p>
    </section>
  );
}
/** One price, and what comes with it. */
export function Price({ label, num, per, list, children }: { label: string; num: string; per: string; list: string[]; children: React.ReactNode }) {
  return (
    <section id="price" className="v2-cost"><i className="v2-corner a" /><i className="v2-corner b" />
      <div className="v2-cost-l"><p className="v2-label">{label}</p><p className="v2-cost-n">{num}<small>{per}</small></p></div>
      <div className="v2-cost-r"><ul>{list.map((l, i) => <li key={l}><i className={`v2-sq ${(["blue", "yellow", "pink", "red"] as const)[i % 4]}`} />{l}</li>)}</ul><div className="v2-acts">{children}</div></div>
    </section>
  );
}

/* ------------------------------------------------------------------ questions, and the foot */

export function Faq({ items }: { items: string[][] }) {
  const [open, setOpen] = useState<number | null>(null);
  return <div className="v2-faq-r">{items.map(([q, a], i) => (
    <div key={q} className="v2-q" data-open={open === i ? "1" : undefined}>
      <h3><Pix className="v2-q-b" onClick={() => setOpen(open === i ? null : i)} expanded={open === i} controls={`v2-a${i}`}><span>{q}</span><i aria-hidden /></Pix></h3>
      <div id={`v2-a${i}`} className="v2-a" inert={open !== i}><p className="v2-body">{a}</p></div>
    </div>))}</div>;
}

export function Foot({ lang = "en", who }: { lang?: Lang; who?: Who }) {
  const t = COPY[lang], links: [string, string][] = [[t.nav.ugc, topicHref(TOPIC.ugc, lang)], [t.nav.retail, topicHref(TOPIC.retail, lang)], ...WHO.map((w): [string, string] => [t.nav.for[w], pageOf(w, lang)]), [t.nav.amazonSellers, topicHref("/for/amazon-sellers", lang)], [t.nav.signIn, who ? DOORS[who].login : "/login"]];
  return (
    <footer className="v2-foot">
      <div className="v2-word" role="img" aria-label="Kaviar"><Stage make={wordmark} /></div>
      <div className="v2-foot-a"><p className="v2-h2s">{t.foot.line}</p>
        <nav aria-label="Foot">{links.map(([n, h]) => <Pix key={n} href={h} className="v2-cell">{n}</Pix>)}<CallButton className="v2-cell hot" tone="red"><span>{t.nav.call}</span><Bits rows={RIGHT} size={2} /></CallButton></nav></div>
      <div className="v2-foot-c">
        <p>© 2026 Kaviar — a service of Fast Fwd AI, Inc.</p>
        <p>Fast Fwd AI, Inc. · United States · <a href="mailto:sun@fastfwdai.com">sun@fastfwdai.com</a> · <Link href="/privacy" prefetch={false}>{t.foot.privacy}</Link></p>
        <p>Amazon seller application listed as “Kanco Store Manager” in the Amazon Selling Partner Appstore.</p>
      </div>
    </footer>
  );
}
