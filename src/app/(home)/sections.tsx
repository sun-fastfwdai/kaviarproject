"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FacebookLogo, InstagramLogo } from "@phosphor-icons/react";
import { GoogleLogo, MetaLogo, ShopifyLogo } from "@/components/logos";
import { Stage, clamp, ease, mix, ramp, reduced, rng, textPoints } from "./engine";
import { coreScene, dotField, growScene, mosaic, network, portrait, stepIcon, wordmark, workStream, type Hue, type Who } from "./scenes";
import { Bits, CallButton, DOWN, Pix, RIGHT } from "./chrome";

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

/* ------------------------------------------------------------------ hero */

const LOG = ["Connect Shopify", "Read orders", "Check stock", "Read reviews", "Study competitors", "Plan the campaign", "Make the ads", "Check every ad", "Ask for your yes", "Ready"];
const FACTS = [["Made for", "Shopify brands"], ["Agents", "Iris, Cleo, Remy, Otto"], ["Runs ads on", "Meta"], ["Spends", "Only when you say yes"]];

export function HeroType() {
  const TEXT = "reading your store";
  return <p className="v2-type" aria-hidden><b>&gt;</b><span style={{ "--n": TEXT.length } as React.CSSProperties}>{TEXT}</span><i /></p>;
}
export const HeroStream = () => <Stage make={workStream} />;
export function HeroLog() {
  return (
    <>
      <ol className="v2-log" aria-label="What Kaviar does, in order">{LOG.map((l, i) => <li key={l} style={{ "--i": i } as React.CSSProperties}><span>{String(i + 1).padStart(3, "0")}</span>{l}<i /></li>)}</ol>
      <dl className="v2-facts">{FACTS.map(([k, v], i) => <div key={k} style={{ "--i": i } as React.CSSProperties}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <span className="v2-downs" aria-hidden>{[0, 1, 2].map((i) => <Bits key={i} rows={DOWN} size={2} />)}</span>
    </>
  );
}
/** The line under the headline fills once, and the number above it counts with it. */
export function HeroLine() {
  const num = useRef<HTMLSpanElement>(null), bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = bar.current?.closest(".v2"); if (!root) return; let raf = 0, start = 0;
    const draw = (k: number) => { if (num.current) num.current.textContent = `${String(Math.round(k * 100)).padStart(3, "0")}%`; bar.current?.style.setProperty("--k", String(k)); };
    const tick = (now: number) => { start ||= now; const k = clamp((now - start - 700) / 1900); draw(k); if (k < 1) raf = requestAnimationFrame(tick); };
    const begin = () => { if (!root.hasAttribute("data-live")) return false; if (reduced()) draw(1); else raf = requestAnimationFrame(tick); return true; };
    if (begin()) return () => cancelAnimationFrame(raf);
    const mo = new MutationObserver(() => { if (begin()) mo.disconnect(); }); mo.observe(root, { attributes: true, attributeFilter: ["data-live"] });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return <div ref={bar} className="v2-line" data-hero-line aria-hidden><span ref={num} className="v2-label">000%</span></div>;
}

/* ------------------------------------------------------------------ statement, pinned while it is read */

const SAY = "Kaviar reads your orders, stock and customers, works out what is worth advertising and makes the ads from your own product photos.", SAY_END = "Nothing is spent until you approve it.";
const Words = () => <>{SAY.split(" ").map((w, i) => <span key={i}><span className="w">{w}</span> </span>)}<b>{SAY_END.split(" ").map((w, i) => <span key={i}><span className="w">{w}</span> </span>)}</b></>;
const WORKS: { name: string; logo: React.ReactNode }[] = [
  { name: "Shopify", logo: <ShopifyLogo size={30} /> }, { name: "Meta Ads", logo: <MetaLogo size={32} /> }, { name: "Instagram", logo: <InstagramLogo size={32} weight="fill" color="#E1306C" /> },
  { name: "Facebook", logo: <FacebookLogo size={32} weight="fill" color="#0866FF" /> }, { name: "Search Console", logo: <GoogleLogo size={28} /> },
];

function WorksWith() {
  const [n, setN] = useState(0), [still, setStill] = useState(false), L = WORKS.length;
  useEffect(() => { if (still || reduced()) return; const id = setInterval(() => setN((v) => v + 1), 3200); return () => clearInterval(id); }, [still]);
  const move = (d: number) => { setStill(true); setN((v) => (v + d + L * 100) % (L * 100)); };
  return (
    <div className="v2-works">
      <div className="v2-works-top"><span className="v2-label">Works with</span><button type="button" aria-label="Back" onClick={() => move(-1)}><Bits rows={["..#", ".#.", "#..", ".#.", "..#"]} size={2} /></button><button type="button" aria-label="Next" onClick={() => move(1)}><Bits rows={["#..", ".#.", "..#", ".#.", "#.."]} size={2} /></button></div>
      <ul className="v2-works-row">{[0, 1, 2, 3].map((i) => { const w = WORKS[(n + i) % L]; return <li key={`${n}-${i}`}>{w.logo}<span className="v2-label">{w.name}</span></li>; })}</ul>
      <p className="v2-label v2-works-foot">Reads your store. Runs your ads.</p>
    </div>
  );
}

export function Statement() {
  const ref = useRef<HTMLElement>(null), pin = useRef<HTMLDivElement>(null), a = useRef<HTMLHeadingElement>(null), b = useRef<HTMLHeadingElement>(null), mid = useRef<HTMLParagraphElement>(null), right = useRef<HTMLParagraphElement>(null), cv = useRef<HTMLCanvasElement>(null), side = useRef(false), raf = useRef(0);
  /** The paragraph comes apart into squares and builds itself again in its other place. */
  const morph = useCallback((over: boolean) => {
    const p = pin.current, c = cv.current, A = over ? mid.current : right.current, B = over ? right.current : mid.current; if (!p || !c || !A || !B) return;
    cancelAnimationFrame(raf.current); p.dataset.split = over ? "1" : "0";
    if (reduced()) { p.dataset.para = over ? "right" : "mid"; return; }
    const o = p.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), step = o.width < 600 ? 2 : 3, from = textPoints([...A.querySelectorAll(".w")], o, step), to = textPoints([...B.querySelectorAll(".w")], o, step), n = Math.max(from.length, to.length); if (!n || !from.length || !to.length) { p.dataset.para = over ? "right" : "mid"; return; }
    c.width = o.width * dpr; c.height = o.height * dpr; const x = c.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = rng(9), rnd = Array.from({ length: n }, () => [r(), r(), r()] as const), start = performance.now(), T = 1250; p.dataset.para = "none";
    const tick = (now: number) => {
      const k = clamp((now - start) / T); x.clearRect(0, 0, o.width, o.height);
      for (let i = 0; i < n; i++) {
        const s = from[Math.floor((i / n) * from.length)], d = to[Math.floor((i / n) * to.length)], [q, v, u] = rnd[i], m = ease(clamp((k - 0.16 - q * 0.24) / 0.58)), burst = Math.sin(Math.PI * clamp(k / 0.85)) * 46, t = q * 6.28;
        x.fillStyle = m < 0.5 ? s.c : d.c; const z = step - 0.6 + u * Math.sin(Math.PI * k) * 1.6; x.fillRect(mix(s.x, d.x, m) + Math.cos(t) * burst * v, mix(s.y, d.y, m) + Math.sin(t) * burst * v, z, z);
      }
      if (k < 1) raf.current = requestAnimationFrame(tick); else { x.clearRect(0, 0, o.width, o.height); p.dataset.para = over ? "right" : "mid"; }
    };
    raf.current = requestAnimationFrame(tick);
  }, []);
  useScroll(ref, useCallback((r, vh) => {
    const p = clamp(-r.top / (r.height - vh));
    const set = (el: HTMLElement | null, o: number, s: number) => { if (el) { el.style.opacity = String(o); el.style.transform = `scale(${s})`; el.style.visibility = o <= 0.005 ? "hidden" : "visible"; } };
    set(a.current, 1 - ramp(p, 0.04, 0.13), 1 - 0.12 * ramp(p, 0, 0.13));
    set(b.current, ramp(p, 0.12, 0.2) * (1 - ramp(p, 0.31, 0.39)), 1.16 - 0.2 * ramp(p, 0.12, 0.39));
    if (mid.current) mid.current.style.setProperty("--o", String(ramp(p, 0.38, 0.48)));
    const over = p > 0.68; if (over !== side.current) { side.current = over; morph(over); }
  }, [morph]));
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <section ref={ref} className="v2-say" aria-label="What Kaviar does">
      <div ref={pin} className="v2-pin" data-split="0" data-para="mid">
        <h2 ref={a} className="v2-big">One <em className="blue">Store,</em></h2>
        <h2 ref={b} className="v2-big"><em className="red">Every</em> Ad.</h2>
        <p ref={mid} className="v2-say-mid v2-para" aria-hidden><Words /></p>
        <div className="v2-split">
          <div className="v2-split-l"><Stage make={growScene} /></div>
          <div className="v2-split-r"><p ref={right} className="v2-say-right v2-para"><Words /></p><WorksWith /></div>
        </div>
        <canvas ref={cv} aria-hidden className="v2-morph" />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ examples */

function Count({ to, pre = "" }: { to: number; pre?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el || reduced()) return; let raf = 0;
    const io = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; io.disconnect(); const s = performance.now(); const tick = (now: number) => { const k = ease((now - s) / 1300); el.textContent = pre + Math.round(to * k).toLocaleString("en-US"); if (k < 1) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); }, { threshold: 0.6 });
    io.observe(el); return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to, pre]);
  return <span ref={ref}>{pre + to.toLocaleString("en-US")}</span>;
}
const Sq = ({ c }: { c: Hue }) => <i className={`v2-sq ${c}`} />;
const BARS: [number, Hue][] = [[34, "blue"], [58, "yellow"], [44, "lime"], [72, "red"], [52, "blue"], [86, "yellow"], [64, "lime"]];

function Card({ hue }: { hue: Hue }) {
  if (hue === "blue") return (
    <div className="v2-card">
      <div className="v2-card-top"><span>Peony Duo · Example</span><span><Sq c="lime" />Planned</span></div>
      <div className="v2-card-nums"><div><span>Orders read</span><b><Count to={1032} /></b></div><div><span>Runs out in</span><b><Count to={4} /> days</b></div><div><span>Budget</span><b><Count to={140} pre="$" /></b></div></div>
      <div className="v2-card-chips"><span><Sq c="blue" />Read</span>→<span><Sq c="yellow" />Planned</span>→<span className="wait"><Sq c="lime" />Your yes</span></div>
    </div>
  );
  if (hue === "yellow") return (
    <div className="v2-card">
      <div className="v2-card-top"><span>Six ads · Example</span><span><Sq c="lime" />Checked</span></div>
      {[["Story", "Ready"], ["Reel", "Sent back, fixed"], ["Carousel", "Ready"]].map(([k, v]) => <div key={k} className="v2-card-row"><span>{k}</span><b>{v}</b></div>)}
    </div>
  );
  if (hue === "lime") return (
    <div className="v2-card">
      <div className="v2-card-top"><span>Ads running · Example</span><span><Sq c="blue" />Every day</span></div>
      <div className="v2-card-nums"><div><span>Atelier Nord</span><b><Count to={300} /></b></div><div><span>Sol &amp; Sel</span><b><Count to={294} /></b></div><div><span>Maison Lune</span><b><Count to={155} /></b></div></div>
      <div className="v2-card-bars" aria-hidden>{BARS.map(([h, c], i) => <i key={i} className={c} style={{ "--h": `${h}%`, "--i": i } as React.CSSProperties} />)}</div>
    </div>
  );
  return (
    <div className="v2-card last">
      <div className="v2-card-dots" aria-hidden>{Array.from({ length: 27 }, (_, i) => <i key={i} className={["blue", "yellow", "lime", "red"][(i * 7) % 4]} style={{ "--i": (i * 5) % 27 } as React.CSSProperties} />)}</div>
      <CallButton className="v2-btn red" />
      <a href="#how" className="v2-plus">+ How it works</a>
    </div>
  );
}

const CASES: { hue: Hue; name: string; text: string }[] = [
  { hue: "blue", name: "Campaign plans", text: "What to sell, why now, who should see it and what it may spend." },
  { hue: "yellow", name: "Ads from your photos", text: "Your real products, in your brand’s voice. Weak ads are sent back before you see them." },
  { hue: "lime", name: "Competitor watch", text: "Which ads your competitors kept running, and which they dropped." },
  { hue: "red", name: "Your store", text: "Tell us what you want to sell more of." },
];
const MOSAIC = Object.fromEntries(CASES.map((c) => [c.hue, mosaic(c.hue)])) as Record<Hue, ReturnType<typeof mosaic>>;

export function Cases() {
  const ref = useRef<HTMLDivElement>(null), [at, setAt] = useState(0);
  useScroll(ref, useCallback((_r, vh) => {
    const els = [...(ref.current?.querySelectorAll<HTMLElement>("[data-case]") ?? [])]; let n = 0; els.forEach((e, i) => { if (e.getBoundingClientRect().top < vh * 0.5) n = i; }); setAt(n);
  }, []));
  return (
    <div ref={ref} className="v2-cases">
      <aside className="v2-cases-l"><div className="v2-cases-stick">
        <h3 className="v2-h2s">See what it<br />does all day.</h3>
        <p className="v2-body">From the first idea to the ad that is running, with its reason beside it.</p>
        <ol>{CASES.map((c, i) => <li key={c.hue} data-on={i === at ? "1" : undefined}><a href={`#case-${i + 1}`}><Sq c={c.hue} /><span>0{i + 1}</span>{c.name}</a></li>)}</ol>
      </div></aside>
      <div className="v2-cases-r">{CASES.map((c, i) => (
        <article key={c.hue} id={`case-${i + 1}`} data-case className="v2-case" style={{ "--i": i } as React.CSSProperties}>
          <p className="v2-label v2-no"><Sq c={c.hue} />0{i + 1}</p><h3 className="v2-h3">{c.name}</h3><p className="v2-body">{c.text}</p>
          <div className={`v2-mosaic ${c.hue}`}><Stage make={MOSAIC[c.hue]} /><Card hue={c.hue} /></div>
        </article>))}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ how it works, pinned while the bars fill */

const STEPS: { hue: Hue; icon: "nodes" | "ring" | "rocket"; name: string; text: string }[] = [
  { hue: "blue", icon: "nodes", name: "Connect your store", text: "Shopify and Meta, in a few minutes. Kaviar reads first and changes nothing." },
  { hue: "yellow", icon: "ring", name: "Say yes to the plan", text: "See the reason, the ads and the budget. Change anything, in plain words." },
  { hue: "red", icon: "rocket", name: "Ads go live", text: "Kaviar watches every ad, pauses what loses money and tells you what sold." },
];
const ICONS = STEPS.map((s) => stepIcon(s.icon, s.hue));

export function Steps() {
  const ref = useRef<HTMLElement>(null), row = useRef<HTMLDivElement>(null);
  useScroll(ref, useCallback((r, vh) => {
    const els = [...(row.current?.children ?? [])] as HTMLElement[], flat = r.height < vh * 1.8, p = clamp(-r.top / (r.height - vh)) * 1.12;
    els.forEach((e, i) => {
      const b = e.getBoundingClientRect(), k = flat ? clamp((vh * 0.72 - b.top) / b.height) : clamp(p * 3 - i); e.style.setProperty("--k", String(k)); e.dataset.on = flat ? (k > 0.12 ? "1" : "0") : i === 0 || k > 0 ? "1" : "0";
    });
  }, []));
  return (
    <section ref={ref} id="how" className="v2-how">
      <div className="v2-how-pin">
        <h2 className="v2-title" data-rv>How it works</h2>
        <div ref={row} className="v2-steps">{STEPS.map((s, i) => (
          <div key={s.name} data-step className={`v2-step ${s.hue}`}>
            <div className="v2-step-a"><div><p className="v2-label v2-no"><Sq c={s.hue} />Step 0{i + 1} / 03</p><p className="v2-num">0{i + 1}</p></div><div className="v2-step-ic"><Stage make={ICONS[i]} /></div></div>
            <div className="v2-step-bar" aria-hidden><i /></div>
            <div className="v2-step-b"><h3 className="v2-h3">{s.name}</h3><p className="v2-body">{s.text}</p></div>
          </div>))}</div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ joined up */

export function Joined() {
  const ref = useRef<HTMLElement>(null);
  useScroll(ref, useCallback((r, vh) => { const k = ease(clamp((vh - r.top) / (vh * 0.85))); ref.current?.style.setProperty("--k", String(reduced() ? 1 : k)); }, []));
  return (
    <section ref={ref} className="v2-join">
      <Net />
      <h2 className="v2-big"><span>Your <em className="red">store</em> and</span><span>your <em className="blue">ads</em>, joined up.</span></h2>
      <p className="v2-body">Connects to Shopify and Meta Ads. Every ad is matched to the orders it brought in.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ three ways in */

function Spend() {
  const [yes, setYes] = useState(false), num = useRef<HTMLSpanElement>(null), cv = useRef<HTMLCanvasElement>(null), raf = useRef(0), first = useRef(true);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    // The number has changed: blow the squares in from around it.
    const el = num.current, c = cv.current; if (!el || !c || reduced()) return;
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
      <div className="v2-way-top"><span className="v2-tag">Brands</span><button type="button" role="switch" aria-checked={yes} className="v2-switch" onClick={() => setYes((v) => !v)}>{yes ? "You said yes" : "Waiting for you"}<i data-on={yes ? "1" : undefined} /></button></div>
      <p className="v2-mono">Example campaign</p>
      <p className="v2-price red"><span ref={num}>{yes ? "$140" : "$0"}</span><small>{yes ? "to spend" : "spent"}</small></p>
      <canvas ref={cv} aria-hidden />
    </div>
  );
}
const WAYS = {
  agencies: ["Every brand on one screen", "One sign-in for all of them", "Open any brand’s dashboard", "Join from an invite link"],
  brands: ["A reason for every campaign", "Ads from your own photos", "Every ad matched to its orders", "Stock and budget watched"],
  creators: ["Briefs that say what to film", "Agreement signed online", "See when your product ships", "Sign in with an emailed code"],
};
const List = ({ items, hue }: { items: string[]; hue?: Hue }) => <ul>{items.map((t, i) => <li key={t}><Sq c={hue ?? (["blue", "yellow", "lime", "red"] as const)[i % 4]} />{t}</li>)}</ul>;

export function Ways() {
  return (
    <div className="v2-ways">
      <div className="v2-way"><div className="v2-way-top"><span className="v2-label">For</span></div><p className="v2-mono">Teams with several brands</p><p className="v2-price">Agencies</p><p className="v2-label v2-way-line">Every brand you look after.</p><List items={WAYS.agencies} /><Pix href="/agency/login" tone="fg" className="v2-btn red wide">Agency sign-in</Pix></div>
      <div className="v2-way flip"><i className="v2-corner a" /><i className="v2-corner b" /><i className="v2-corner c" /><i className="v2-corner d" /><Spend /><p className="v2-label v2-way-line">Nothing is spent until you say yes.</p><List items={WAYS.brands} hue="red" /><CallButton className="v2-btn red wide" /></div>
      <div className="v2-way"><div className="v2-way-top"><span className="v2-label">For</span></div><p className="v2-mono">People who film for brands</p><p className="v2-price">Creators</p><p className="v2-label v2-way-line">Know exactly what to film.</p><List items={WAYS.creators} /><Pix href="/creator/login" tone="fg" className="v2-btn red wide">Creator sign-in</Pix></div>
    </div>
  );
}

/* ------------------------------------------------------------------ the agents */

const TEAM: { who: Who; hue: Hue; name: string; says: string; job: string }[] = [
  { who: "iris", hue: "blue", name: "Iris", says: "I find the reason to advertise.", job: "Plans the campaign" },
  { who: "cleo", hue: "lime", name: "Cleo", says: "I know what is about to run out.", job: "Watches stock and sales" },
  { who: "remy", hue: "yellow", name: "Remy", says: "I make the ads from your photos.", job: "Writes and designs" },
  { who: "otto", hue: "red", name: "Otto", says: "I check every ad, then the spend.", job: "Checks and watches" },
];
const FACES = TEAM.map((t) => portrait(t.who));
export function Team() {
  return <div className="v2-team">{TEAM.map((t, i) => <figure key={t.who}><Sq c={t.hue} /><blockquote>“{t.says}”</blockquote><div className="v2-face-box"><Stage make={FACES[i]} /></div><figcaption><b>{t.name}</b><span className="v2-label">{t.job}</span></figcaption></figure>)}</div>;
}

/* ------------------------------------------------------------------ questions, and the foot */

const FAQ: [string, string][] = [
  ["Does Kaviar spend money without asking?", "No. Every campaign waits for your yes on its budget, and ads go onto Meta paused. You can let it pause ads that lose money. It never raises spend by itself."],
  ["Do we need to be on Shopify?", "Yes. Kaviar works on the Shopify store you already have, and connecting it takes a few minutes."],
  ["Where do the ad ideas come from?", "From competitor ads that kept running, what your customers say in reviews, your product photos and your brand’s style. It borrows a hook or a layout, never anyone’s words or pictures."],
  ["Why do Meta and Shopify show different sales?", "Meta counts a sale if someone saw an ad in the last few days. Shopify counts orders that came through a tagged link. Kaviar shows both, and decides on the one Shopify can prove."],
  ["Who owns the store and the data?", "You do. The store and the ad account stay in your name, and you can disconnect either at any time."],
  ["How do we start?", "Book a call. We look at your store together and suggest a first campaign."],
];
export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  return <div className="v2-faq-r">{FAQ.map(([q, a], i) => (
    <div key={q} className="v2-q" data-open={open === i ? "1" : undefined}>
      <h3><Pix className="v2-q-b" onClick={() => setOpen(open === i ? null : i)} expanded={open === i} controls={`v2-a${i}`}><span>{q}</span><i aria-hidden /></Pix></h3>
      <div id={`v2-a${i}`} className="v2-a" inert={open !== i}><p className="v2-body">{a}</p></div>
    </div>))}</div>;
}

export function Foot() {
  const links: [string, string][] = [["Product", "#product"], ["How it works", "#how"], ["Questions", "#faq"], ["Sign in", "/login"], ["Privacy", "/privacy"]];
  return (
    <footer className="v2-foot">
      <div className="v2-word" role="img" aria-label="Kaviar"><Stage make={wordmark} /></div>
      <div className="v2-foot-a"><p className="v2-h2s">Ads built from your own store data.</p>
        <nav aria-label="Foot">{links.map(([n, h]) => <Pix key={n} href={h} className="v2-cell">{n}</Pix>)}<CallButton className="v2-cell hot" tone="red"><span>Book a call</span><Bits rows={RIGHT} size={2} /></CallButton></nav></div>
      <div className="v2-foot-b"><div><span className="v2-label">Works with</span><p>Shopify and Meta Ads</p></div><div><span className="v2-label">Spends</span><p>Only when you say yes</p></div><div /><div /></div>
      <p className="v2-label v2-foot-c">© 2026 Kaviar</p>
    </footer>
  );
}
