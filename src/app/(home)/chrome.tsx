"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { submitLead, type LeadState } from "../(marketing)/actions";
import { clamp, ease, inOut, markAt, palOf, reduced, rng } from "./engine";

/* ------------------------------------------------------------------ buttons and cells that fill with pixels */

type PixProps = { children: React.ReactNode; className?: string; tone?: "red" | "fg"; href?: string; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; label?: string; expanded?: boolean; controls?: string };

/** A link or a button whose colour arrives square by square from where the pointer came in, and leaves the same way. */
export function Pix({ children, className = "", tone = "red", href, onClick, type = "button", disabled, label, expanded, controls }: PixProps) {
  const cv = useRef<HTMLCanvasElement>(null), st = useRef({ p: 0, to: 0, x: 0, raf: 0, last: 0 });
  useEffect(() => { const s = st.current; return () => cancelAnimationFrame(s.raf); }, []);
  const go = (e: React.PointerEvent<HTMLElement>, to: 0 | 1) => {
    if (e.pointerType === "touch") return;
    const c = cv.current, host = e.currentTarget; if (!c) return;
    const r = host.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height), s = st.current, dpr = Math.min(2, window.devicePixelRatio || 1), S = 9;
    c.width = w * dpr; c.height = h * dpr; const x = c.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.to = to; s.x = (e.clientX - r.left) / w; host.dataset.hot = to ? "1" : "0"; cancelAnimationFrame(s.raf); s.last = performance.now();
    const color = tone === "red" ? palOf(host).red : palOf(host).fg, cols = Math.ceil(w / S), rows = Math.ceil(h / S), rand = rng(cols * 31 + rows), noise = Array.from({ length: cols * rows }, rand), quick = reduced();
    const paint = (now: number) => {
      const dt = (now - s.last) / 1000; s.last = now; s.p = quick ? s.to : clamp(s.p + (s.to ? dt : -dt) / 0.34);
      x.clearRect(0, 0, w, h); x.fillStyle = color;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const far = Math.abs((i + 0.5) / cols - s.x) / Math.max(s.x, 1 - s.x), at = far * 0.62 + noise[j * cols + i] * 0.36;
        // Coming in it spreads out from the pointer; going out it drains towards where the pointer left.
        if (at < s.p) x.fillRect(i * S, j * S, S, S);
      }
      if (s.p !== s.to) s.raf = requestAnimationFrame(paint);
    };
    s.raf = requestAnimationFrame(paint);
  };
  const inner = <><canvas ref={cv} aria-hidden className="v2-fill" /><span className="v2-face">{children}</span></>;
  const on = { className: `v2-pix ${className}`, "data-tone": tone, onPointerEnter: (e: React.PointerEvent<HTMLElement>) => go(e, 1), onPointerLeave: (e: React.PointerEvent<HTMLElement>) => go(e, 0), "aria-label": label };
  if (href?.startsWith("#")) return <a href={href} onClick={onClick} {...on}>{inner}</a>;
  if (href) return <Link href={href} prefetch={false} onClick={onClick} {...on}>{inner}</Link>;
  return <button type={type} disabled={disabled} onClick={onClick} aria-expanded={expanded} aria-controls={controls} {...on}>{inner}</button>;
}

export const openCall = () => window.dispatchEvent(new Event("v2:call"));
export function CallButton({ children = "Book a call", className = "v2-btn red", tone = "fg" }: { children?: React.ReactNode; className?: string; tone?: "red" | "fg" }) {
  return <Pix className={className} tone={tone} onClick={openCall}>{children}</Pix>;
}

/** A small drawing made of squares, for the page itself. */
export function Bits({ rows, size = 2, className }: { rows: string[]; size?: number; className?: string }) {
  const w = rows[0].length, h = rows.length;
  return <svg className={className} width={w * size} height={h * size} viewBox={`0 0 ${w} ${h}`} shapeRendering="crispEdges" aria-hidden fill="currentColor">{rows.flatMap((r, j) => [...r].map((c, i) => (c === "#" ? <rect key={`${i}-${j}`} x={i} y={j} width="1.02" height="1.02" /> : null)))}</svg>;
}
export const RIGHT = ["...#...", "....#..", ".....#.", "#######", ".....#.", "....#..", "...#..."], DOWN = ["...#...", "...#...", "...#...", "#..#..#", ".#.#.#.", "..###..", "...#..."], CHEV = ["#.....#", ".#...#.", "..#.#..", "...#..."];
const MOON = ["...###..", "..##....", ".##....#", ".##.....", ".##.....", ".###..#.", "..#####.", "...###.."], SUN = ["....#....", ".#.....#.", "...###...", "..#####..", "#.#####.#", "..#####..", "...###...", ".#.....#.", "....#...."], BARS = ["#########", ".........", ".........", "#########"], CROSS = ["#.....#", ".#...#.", "..#.#..", "...#...", "..#.#..", ".#...#.", "#.....#"];

export function PixelMark({ size = 2 }: { size?: number }) {
  const cells = []; for (let j = 0; j < 13; j++) for (let i = 0; i < 19; i++) { const p = markAt(i, j); if (p) cells.push(<rect key={`${i}-${j}`} x={i} y={j} width="1.02" height="1.02" className={p === 2 ? "v2-half" : undefined} />); }
  return <svg width={19 * size} height={13 * size} viewBox="0 0 19 13" shapeRendering="crispEdges" fill="currentColor" aria-hidden>{cells}</svg>;
}

/* ------------------------------------------------------------------ opening */

function Opening({ done }: { done: () => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), num = useRef<HTMLSpanElement>(null), tag = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current, c = cv.current; if (!el || !c) return;
    if (reduced() || window.location.hash) { el.hidden = true; done(); return; }
    const x = c.getContext("2d")!, dpr = Math.min(2, window.devicePixelRatio || 1), w = window.innerWidth, h = window.innerHeight, G = w < 600 ? 36 : 48, pal = palOf(el);
    c.width = w * dpr; c.height = h * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = Math.ceil(w / G), rows = Math.ceil(h / G), r = rng(Date.now() & 0xffff), colors = [pal.fg, pal.fg, pal.red, pal.blue, pal.yellow, pal.lime], FILL = 2.5, OUT = 1.15, n = Math.floor(cols * rows * 0.24);
    const cells = Array.from({ length: cols * rows }, (_, i) => ({ i, q: r() })).sort((a, b) => a.q - b.q).slice(0, n).map(({ i }, k) => ({ cx: (i % cols) * G, cy: Math.floor(i / cols) * G, at: 0.35 + Math.pow(k / n, 0.75) * (FILL - 0.6), col: colors[Math.floor(r() * colors.length)], j: r(), far: r() }));
    const line = document.querySelector("[data-hero-line]")?.getBoundingClientRect(), y0 = line ? line.top : h * 0.56;
    let t = 0, last = performance.now(), raf = 0, over = false;
    const skip = () => { t = Math.max(t, FILL); };
    const tick = (now: number) => {
      t += Math.min(0.05, (now - last) / 1000); last = now; x.clearRect(0, 0, w, h);
      const k = clamp((t - FILL) / OUT);
      x.globalAlpha = 1 - ease(clamp((t - FILL) / 0.5)); x.fillStyle = pal.bg; x.fillRect(0, 0, w, h); x.globalAlpha = 1;
      for (const s of cells) {
        const a = (t - s.at) / 0.1; if (a <= 0) continue;
        // The sweep goes left to right: each square is pressed flat onto the line, then pulled along it.
        const u = clamp((k * 1.9 - (s.cx / w) * 0.75 - s.j * 0.12) / 0.5), m = inOut(clamp(u / 0.6)), go = clamp((u - 0.45) / 0.55);
        const hh = G + (2 - G) * m, yy = s.cy + (y0 + (s.far - 0.5) * 14 * (1 - go) - s.cy) * m, xx = s.cx + go * go * (w + 200 - s.cx); if (xx > w) continue;
        x.globalAlpha = a < 1 ? 0.5 : 1; x.fillStyle = u > 0.4 ? pal.fg : s.col; x.fillRect(xx, yy, G + go * 60, hh);
      }
      x.globalAlpha = 1;
      const pct = Math.round(clamp(t / FILL) * 10) * 10; if (num.current) num.current.textContent = `${String(pct).padStart(3, "0")}%`; if (tag.current) tag.current.style.opacity = k > 0 ? "0" : "1";
      if (k > 0 && !over) { over = true; done(); }
      if (t < FILL + OUT) raf = requestAnimationFrame(tick); else el.hidden = true;
    };
    raf = requestAnimationFrame(tick);
    window.addEventListener("pointerdown", skip); window.addEventListener("keydown", skip); window.addEventListener("wheel", skip, { passive: true });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("pointerdown", skip); window.removeEventListener("keydown", skip); window.removeEventListener("wheel", skip); };
    // Runs once, on the first paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={box} className="v2-open" aria-hidden>
      <canvas ref={cv} />
      <div ref={tag} className="v2-open-tag v2-label"><i className="v2-sq red blink" />Reading your store <span ref={num} className="w7">000%</span></div>
    </div>
  );
}

/* ------------------------------------------------------------------ booking a call */

function CallDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useActionState<LeadState, FormData>(submitLead, undefined);
  useEffect(() => {
    const on = () => { if (!ref.current?.open) ref.current?.showModal(); }, linked = () => { if (window.location.hash === "#contact") on(); };
    linked(); // "/#contact" is linked from the privacy page
    window.addEventListener("v2:call", on); window.addEventListener("hashchange", linked);
    return () => { window.removeEventListener("v2:call", on); window.removeEventListener("hashchange", linked); };
  }, []);
  const v = state?.values ?? {};
  const field = (label: string, name: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="v2-field"><span className="v2-label">{label}</span><input name={name} defaultValue={v[name]} required {...p} /></label>
  );
  return (
    <dialog ref={ref} className="v2-dialog" aria-labelledby="v2-call" onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="v2-dialog-in">
        <i className="v2-corner a" /><i className="v2-corner b" /><i className="v2-corner c" /><i className="v2-corner d" />
        <div className="v2-dialog-top"><h2 id="v2-call" className="v2-h3p">{state?.ok ? "Thank you." : "Book a call"}</h2><button type="button" className="v2-x" aria-label="Close" onClick={() => ref.current?.close()}><Bits rows={CROSS} size={2} /></button></div>
        {state?.ok ? (
          <p className="v2-body">We reply by email to set up a time.</p>
        ) : (
          <form action={action} className="v2-form">
            <div className="v2-two">{field("Name", "name", { autoComplete: "name", maxLength: 100 })}{field("Work email", "email", { type: "email", autoComplete: "email", maxLength: 200 })}</div>
            <div className="v2-two">{field("Brand", "brand", { autoComplete: "organization", maxLength: 100 })}{field("Store address", "storeUrl", { required: false, placeholder: "yourbrand.com", autoComplete: "url", maxLength: 300 })}</div>
            <label className="v2-field"><span className="v2-label">What do you want to sell more of?</span><textarea name="message" rows={3} maxLength={2000} defaultValue={v.message} /></label>
            <div className="v2-hp" aria-hidden><label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            {state?.error && <p className="v2-err" role="alert">{state.error}</p>}
            <Pix type="submit" tone="fg" className="v2-btn red wide" disabled={pending}>{pending ? "Sending" : "Send"}</Pix>
          </form>
        )}
      </div>
    </dialog>
  );
}

/* ------------------------------------------------------------------ frame, menu, theme */

const DOORS = [["Brands", "/portal/login"], ["Agencies", "/agency/login"], ["Creators", "/creator/login"]] as const;
const KEY = "kaviar-v2-theme";

export function Shell({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<"dark" | "light">("dark"), [live, setLive] = useState(false), [hide, setHide] = useState(false), [menu, setMenu] = useState(false), [who, setWho] = useState(false);
  useEffect(() => {
    // The saved theme is only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { if (localStorage.getItem(KEY) === "light") setTheme("light"); } catch {}
    let y = window.scrollY;
    const on = () => { const n = window.scrollY; if (Math.abs(n - y) < 6) return; setHide(n > y && n > 120); if (n > y) setWho(false); y = n; };
    window.addEventListener("scroll", on, { passive: true });
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { (e.target as HTMLElement).dataset.in = "1"; io.unobserve(e.target); } }), { rootMargin: "0px 0px -12% 0px" });
    document.querySelectorAll(".v2 [data-rv]").forEach((e) => io.observe(e));
    return () => { window.removeEventListener("scroll", on); io.disconnect(); };
  }, []);
  const flip = () => { const n = theme === "dark" ? "light" : "dark"; setTheme(n); try { localStorage.setItem(KEY, n); } catch {} };
  const shut = () => setMenu(false);
  return (
    <div className="v2" data-theme={theme} data-live={live ? "1" : undefined}>
      <Opening done={() => setLive(true)} />
      <div className="v2-frame" aria-hidden />
      <header className="v2-nav" data-hide={hide && !menu ? "1" : undefined}>
        <a href="#top" className="v2-logo" aria-label="Kaviar, back to the top" onClick={shut}><PixelMark /></a>
        <Pix className="v2-cell theme" onClick={flip} label={theme === "dark" ? "Use the light theme" : "Use the dark theme"}><Bits rows={theme === "dark" ? MOON : SUN} size={theme === "dark" ? 2.5 : 2} /></Pix>
        <nav className="v2-links" aria-label="Main">
          <Pix className="v2-cell" href="#product">Product</Pix>
          <div className="v2-drop" data-open={who ? "1" : undefined} onMouseEnter={() => setWho(true)} onMouseLeave={() => setWho(false)}>
            <Pix className="v2-cell" onClick={() => setWho((o) => !o)} expanded={who} controls="v2-doors">Sign in <Bits rows={CHEV} size={1.5} /></Pix>
            <div id="v2-doors" className="v2-drop-list">{DOORS.map(([n, h]) => <Pix key={h} href={h} className="v2-cell">{n}</Pix>)}</div>
          </div>
          <Pix className="v2-cell" href="#how">How it works</Pix>
          <Pix className="v2-cell" href="#faq">FAQs</Pix>
          <Pix className="v2-cell hot" onClick={openCall}><span>Book a call</span><Bits rows={RIGHT} size={2} /></Pix>
        </nav>
        <button type="button" className="v2-menu" aria-expanded={menu} aria-controls="v2-menu" onClick={() => setMenu((o) => !o)}>{menu ? "Close" : "Menu"}<Bits rows={menu ? CROSS : BARS} size={2} /></button>
        <div id="v2-menu" className="v2-sheet" hidden={!menu}>
          {[["Product", "#product"], ["How it works", "#how"], ["FAQs", "#faq"]].map(([n, h]) => <a key={h} href={h} onClick={shut}>{n}</a>)}
          {DOORS.map(([n, h]) => <Link key={h} href={h} prefetch={false}>{n} sign-in</Link>)}
          <button type="button" className="hot" onClick={() => { shut(); openCall(); }}>Book a call<Bits rows={RIGHT} size={2} /></button>
        </div>
      </header>
      <main id="top">{children}</main>
      <CallDialog />
      <div className="v2-grain" aria-hidden />
    </div>
  );
}
