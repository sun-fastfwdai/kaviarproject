"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { submitLead, type LeadState } from "@/app/(marketing)/actions";
import { COPY, CREATORS, DOORS, TOPIC, WHO, topicHref, type Copy, type Lang, type Who } from "./copy";
import { clamp, markAt, palOf, reduced, rng } from "./engine";
import { Opening } from "./opening";

/* ------------------------------------------------------------------ buttons and cells that fill with pixels */

type PixProps = { children: React.ReactNode; className?: string; tone?: "red" | "fg"; href?: string; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; label?: string; expanded?: boolean; controls?: string; current?: boolean };

/** A link or a button whose colour arrives square by square from where the pointer came in, and leaves the same way. */
export function Pix({ children, className = "", tone = "red", href, onClick, type = "button", disabled, label, expanded, controls, current }: PixProps) {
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
  const on = { className: `v2-pix ${className}`, "data-tone": tone, onPointerEnter: (e: React.PointerEvent<HTMLElement>) => go(e, 1), onPointerLeave: (e: React.PointerEvent<HTMLElement>) => go(e, 0), "aria-label": label, "aria-current": current ? ("page" as const) : undefined };
  if (href?.startsWith("#")) return <a href={href} onClick={onClick} {...on}>{inner}</a>;
  if (href) return <Link href={href} prefetch={false} onClick={onClick} {...on}>{inner}</Link>;
  return <button type={type} disabled={disabled} onClick={onClick} aria-expanded={expanded} aria-controls={controls} {...on}>{inner}</button>;
}

export const openCall = () => window.dispatchEvent(new Event("v2:call"));
export function CallButton({ children, className = "v2-btn red", tone = "fg" }: { children: React.ReactNode; className?: string; tone?: "red" | "fg" }) {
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

/* ------------------------------------------------------------------ booking a call */

function CallDialog({ t, close }: { t: Copy["call"]; close: string }) {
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
        <div className="v2-dialog-top"><h2 id="v2-call" className="v2-h3p">{state?.ok ? t.thanks : t.title}</h2><button type="button" className="v2-x" aria-label={close} onClick={() => ref.current?.close()}><Bits rows={CROSS} size={2} /></button></div>
        {state?.ok ? (
          <p className="v2-body">{t.reply}</p>
        ) : (
          <form action={action} className="v2-form">
            <div className="v2-two">{field(t.name, "name", { autoComplete: "name", maxLength: 100 })}{field(t.email, "email", { type: "email", autoComplete: "email", maxLength: 200 })}</div>
            <div className="v2-two">{field(t.brand, "brand", { autoComplete: "organization", maxLength: 100 })}{field(t.store, "storeUrl", { required: false, placeholder: "yourbrand.com", autoComplete: "url", maxLength: 300 })}</div>
            <label className="v2-field"><span className="v2-label">{t.more}</span><textarea name="message" rows={3} maxLength={2000} defaultValue={v.message} /></label>
            <div className="v2-hp" aria-hidden><label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            {state?.error && <p className="v2-err" role="alert">{state.error}</p>}
            <Pix type="submit" tone="fg" className="v2-btn red wide" disabled={pending}>{pending ? t.sending : t.send}</Pix>
          </form>
        )}
      </div>
    </dialog>
  );
}

/* ------------------------------------------------------------------ frame, menu, theme */

const KEY = "kaviar-v2-theme";
/** Paper, or dark: remembered on this device. */
export function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">("light");
  useEffect(() => {
    // The saved theme is only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { if (localStorage.getItem(KEY) === "dark") setTheme("dark"); } catch {}
  }, []);
  const flip = () => { const n = theme === "dark" ? "light" : "dark"; setTheme(n); try { localStorage.setItem(KEY, n); } catch {} };
  return [theme, flip] as const;
}
export const ThemeCell = ({ theme, flip }: { theme: "dark" | "light"; flip: () => void }) => <Pix className="v2-cell theme" onClick={flip} label={theme === "dark" ? "Use the light theme" : "Use the dark theme"}><Bits rows={theme === "dark" ? MOON : SUN} size={theme === "dark" ? 2.5 : 2} /></Pix>;

export const pageOf = (who: Who, lang: Lang) => (lang === "ko" ? "/ko" : "") + DOORS[who].page;
/** The language last read in: the sign-in pages, which have one address each, follow it. */
export const LANG_COOKIE = "kv_lang";
export const keepLang = (lang: Lang) => { document.cookie = `${LANG_COOKIE}=${lang};path=/;max-age=31536000;samesite=lax`; };
export const homeHref = (lang: Lang) => (lang === "ko" ? "/ko" : "/");

/** Every public page. `who` is whose page it is: its sign-in and sign-up are then that visitor's own, so nobody is asked what they are. */
export function Shell({ children, lang = "en", who, still, path }: { children: React.ReactNode; lang?: Lang; who?: Who; /** A page without the opening. */ still?: boolean; /** Its address, when it is not a visitor's page: the language switch stays on it. */ path?: string }) {
  const t = COPY[lang], n = t.nav;
  const [theme, flip] = useTheme(), [live, setLive] = useState(Boolean(who || still)), [hide, setHide] = useState(false), [menu, setMenu] = useState(false), [doors, setDoors] = useState(false);
  useEffect(() => keepLang(lang), [lang]);
  useEffect(() => {
    let y = window.scrollY;
    const on = () => { const at = window.scrollY; if (Math.abs(at - y) < 6) return; setHide(at > y && at > 120); if (at > y) setDoors(false); y = at; };
    window.addEventListener("scroll", on, { passive: true });
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { (e.target as HTMLElement).dataset.in = "1"; io.unobserve(e.target); } }), { rootMargin: "0px 0px -12% 0px" });
    document.querySelectorAll(".v2 [data-rv]").forEach((e) => io.observe(e));
    return () => { window.removeEventListener("scroll", on); io.disconnect(); };
  }, []);
  const shut = () => setMenu(false), to: Lang = lang === "ko" ? "en" : "ko", other = who ? pageOf(who, to) : path ? topicHref(path, to) : homeHref(to), joinLabel = who === "creators" ? CREATORS[lang].join : n.join;
  return (
    <div className="v2" data-theme={theme} data-live={live ? "1" : undefined} lang={lang}>
      {!who && !still && <Opening done={() => setLive(true)} />}
      <div className="v2-frame" aria-hidden />
      <header className="v2-nav" data-hide={hide && !menu ? "1" : undefined}>
        {who || still ? <Link href={homeHref(lang)} className="v2-logo" aria-label="Kaviar"><PixelMark /></Link> : <a href="#top" className="v2-logo" aria-label="Kaviar" onClick={shut}><PixelMark /></a>}
        <Pix className="v2-cell lang" href={other} label={lang === "ko" ? "English" : "한국어"}>{lang === "ko" ? "EN" : "한국어"}</Pix>
        <ThemeCell theme={theme} flip={flip} />
        <nav className="v2-do-links" aria-label={n.what}>{(["ugc", "retail"] as const).map((k) => <Pix key={k} className="v2-cell" href={topicHref(TOPIC[k], lang)} current={path === TOPIC[k]}>{n[k]}</Pix>)}</nav>
        <nav className="v2-links" aria-label={n.who}>
          {WHO.map((w) => <Pix key={w} className="v2-cell" href={pageOf(w, lang)} current={w === who}>{n.for[w]}</Pix>)}
          <Pix className="v2-cell" href={topicHref("/for/amazon-sellers", lang)} current={path === "/for/amazon-sellers"}>{n.amazonSellers}</Pix>
          {who ? <Pix className="v2-cell" href={DOORS[who].login}>{n.signIn}</Pix> : (
            <div className="v2-drop" data-open={doors ? "1" : undefined} onMouseEnter={() => setDoors(true)} onMouseLeave={() => setDoors(false)}>
              <Pix className="v2-cell" onClick={() => setDoors((o) => !o)} expanded={doors} controls="v2-doors">{n.signIn} <Bits rows={CHEV} size={1.5} /></Pix>
              <div id="v2-doors" className="v2-drop-list">{WHO.map((w) => <Pix key={w} href={DOORS[w].login} className="v2-cell">{n[w]}</Pix>)}</div>
            </div>)}
          {who ? <Pix className="v2-cell hot" href={DOORS[who].join}><span>{joinLabel}</span><Bits rows={RIGHT} size={2} /></Pix> : <Pix className="v2-cell hot" onClick={openCall}><span>{n.call}</span><Bits rows={RIGHT} size={2} /></Pix>}
        </nav>
        <button type="button" className="v2-menu" aria-expanded={menu} aria-controls="v2-menu" onClick={() => setMenu((o) => !o)}>{menu ? n.close : n.menu}<Bits rows={menu ? CROSS : BARS} size={2} /></button>
        <div id="v2-menu" className="v2-sheet" hidden={!menu}>
          <span className="v2-label">{n.what}</span>{(["ugc", "retail"] as const).map((k) => <Link key={k} href={topicHref(TOPIC[k], lang)} prefetch={false} aria-current={path === TOPIC[k] ? "page" : undefined}>{n[k]}</Link>)}
          <span className="v2-label">{n.who}</span>{WHO.map((w) => <Link key={w} href={pageOf(w, lang)} prefetch={false} aria-current={w === who ? "page" : undefined}>{n.for[w]}</Link>)}
          <Link href={topicHref("/for/amazon-sellers", lang)} prefetch={false} aria-current={path === "/for/amazon-sellers" ? "page" : undefined}>{n.amazonSellers}</Link>
          <Link href={who ? DOORS[who].login : "/login"} prefetch={false}>{n.signIn}</Link>
          {who ? <Link className="hot" href={DOORS[who].join} prefetch={false}>{joinLabel}<Bits rows={RIGHT} size={2} /></Link> : <button type="button" className="hot" onClick={() => { shut(); openCall(); }}>{n.call}<Bits rows={RIGHT} size={2} /></button>}
        </div>
      </header>
      <main id="top">{children}</main>
      <CallDialog t={t.call} close={n.close} />
      <div className="v2-grain" aria-hidden />
    </div>
  );
}
