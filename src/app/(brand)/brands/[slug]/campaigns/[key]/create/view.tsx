"use client";
/* eslint-disable @next/next/no-img-element -- competitor ads, the brand's pictures and its new ads, served by the app itself */
import "@xyflow/react/dist/style.css";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { dropKept, jobDismiss, jobEnd, jobOf, jobStart, jobStep, jobWatch, keptValue, useKept } from "@/lib/jobs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Background, BackgroundVariant, BaseEdge, Handle, Panel, Position, ReactFlow, ReactFlowProvider, getBezierPath, useNodesState, useReactFlow, useViewport, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { Modal } from "@/components/modal";
import { ShopifyLogo } from "@/components/logos";
import { Working, type Work } from "@/components/working";
import { mixCombos, mixCount, splitReviews, type Combo } from "@/lib/growth/mix-rules";
import type { DataSignal, Mix } from "@/lib/growth/plans-rules";
import { CharacterPicker, type Character } from "../../../creative/shoots/character-ui";
import type { PicSource, PicturePick, RivalPick } from "@/lib/growth/mix";
import type { Quote } from "@/lib/growth/reviews-rules";
import type { AdPlan } from "@/lib/db/schema";
import type { LibInfo } from "@/lib/research/libinfo";
import { better, passes, totalOf, type AdCheck } from "@/lib/creative/rubric";
import type { Decoded } from "@/lib/research/decode";
import { addRivalShot, findReviewsFor, learnFromCompetitors, mixAds, prefillMix, uploadPicture } from "../../actions";
import { suggestCasting } from "../../../creative/shoots/actions";

/**
 * Create ads as a pipeline on a canvas, the way Shoots works: every data source is a node — the product from Shopify, competitor ads that
 * kept running, what customers say, the brand's own pictures, its Brand page and its own results — wired into the creative director
 * (Iris and Remy), wired into the ads. Each source opens to choose what goes in; the director shows exactly which competitor ad and which
 * review each ad is built from before anything is paid for. Then the wires run, every picture is drawn at once and Otto checks each.
 */
type Props = {
  slug: string; planKey: string; title: string; product: string; price: number; image: string | null; back: string; ai: boolean; audience: string; currency: string;
  frame: number | null; clipSecond: number | null; // what one video frame and one second of film cost
  rivals: RivalPick[]; pictures: PicturePick[]; saved: Mix | null; kind: Format | null; addPerson?: boolean; note: string; each: number | null;
  identity: { filled: number; colors: string[]; words: string[]; avoid: string[]; audiences: { name: string; context: string }[] } | null; lessons: string[];
  competitors: string[]; // the brand's competitors by name, to learn from their buyers' reviews
  characters: Character[]; signals: Sig[]; sheetPrice: number | null; // people for the ads, and the numbers the ads can aim at
};
type Sig = DataSignal & { group: string };
type Draw = { adId: string; i: number; ref: string | null; card?: number | null; video?: boolean; state: "draw" | "fix" | "done" | "fail"; image?: string; check?: AdCheck | null; error?: string; tries?: number };
/** A video ad after its frames: each frame filmed for four seconds, then cut with captions and the end card. */
type Film = { state: "film" | "cut" | "done" | "fail"; got?: number; of?: number; video?: string; error?: string };
const BEATS = 2, BEAT_SECONDS = 4; // a video ad: two beats of four seconds, then a three-second end card
type Format = "static" | "carousel" | "video";
type Phase = "pick" | "write" | "draw" | "film" | "done";
type Src = "product" | "rivals" | "reviews" | "pictures" | "brand" | "results" | "character" | "signal";
type Pick = "rivals" | "reviews" | "pictures" | "character" | "signal";
const INPUTS: Src[] = ["product", "rivals", "reviews", "pictures", "brand", "results", "character", "signal"];
const ADDED = new Set<string>(["character", "signal"]); // inputs the brand adds to the pipeline; the others are always there
const L = (i: number) => String.fromCharCode(65 + i);
const stamp = () => Date.now(); // when a long step started, for its timer (only ever called from a press)
const MAX_RIVALS = 4, MAX_REVIEWS = 4, MAX_PICS = 3, REDRAWS = 3;
// One colour a source, used for its node and its wire.
const COLOR: Record<Src | "director" | "ads", string> = { product: "#22A46E", rivals: "#7C5CD6", reviews: "#B7791F", pictures: "#4C7BD9", brand: "#C2577D", results: "#1AA7C8", character: "#0E9F8E", signal: "#596579", director: "#121212", ads: "#EB7A3C" };
const SEL = "#1AA7C8";

type Api = {
  props: Props; phase: Phase; n: number; combos: Combo[]; chosen: RivalPick[]; reviews: Quote[]; pics: PicturePick[]; draws: Draw[]; plan: AdPlan | null;
  setCount: (n: number) => void; open: (k: Pick) => void; remove: (k: "character" | "signal") => void; review: () => void; empty: (k: Src) => boolean;
  character: Character | null; signal: Sig | null;
  casting: { state: "reading" | "busy" | "ready" | "open"; preset: { name: string; description: string } | null; why?: string; faces: number } | null; // the Character node waiting for its person
  castOpen: () => void;
  decoded: Record<string, Decoded | "fail">; openSheet: (id: string) => void;
  formatOf: (i: number) => Format; setFormat: (i: number, f: Format) => void; films: Record<string, Film>;
};
const Ctx = createContext<Api | null>(null);
const useApi = () => useContext(Ctx)!;

export function CreateAds(props: Props) {
  return <ReactFlowProvider><Studio {...props} /></ReactFlowProvider>;
}

function Studio(props: Props) {
  const { slug, planKey, back, ai, image, each, rivals: all, pictures, saved } = props;
  const router = useRouter();
  const [extra, setExtra] = useState<RivalPick[]>([]);
  // One list: the server already joins an ad found both ways (same Meta id or same words) into one, with its picture.
  const rivals = useMemo(() => [...extra, ...all], [extra, all]);
  const [picked, setPicked] = useState<string[]>((saved?.rivals ?? []).filter((id) => all.some((r) => r.id === id)).slice(0, MAX_RIVALS));
  // Iris decodes each picked competitor ad in the background (angle, hook, camera, edit); a breakdown already made comes back at once.
  const [decoded, setDecoded] = useState<Record<string, Decoded | "fail">>({});
  const [metaOf, setMetaOf] = useState<Record<string, LibInfo | null>>({}); // Meta's Ad Library record of each picked ad
  const [sheet, setSheet] = useState<string | null>(null);
  const asked = useRef(new Set<string>());
  const decode = useCallback((r: RivalPick, force = false) => {
    asked.current.add(r.id);
    return fetch("/api/decode-ad", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, ad: r, force }) })
      .then((x) => x.json() as Promise<{ decoded?: Decoded; meta?: LibInfo | null; error?: string }>).catch(() => ({ decoded: undefined, meta: undefined }))
      .then((j) => { setDecoded((m) => ({ ...m, [r.id]: j.decoded ?? "fail" })); if (j.meta !== undefined) setMetaOf((m) => ({ ...m, [r.id]: j.meta ?? null })); });
  }, [slug]);
  const [reviews, setReviews] = useState<Quote[]>((saved?.reviews ?? []).map((v) => (typeof v === "string" ? { text: v, source: "Pasted", quotable: true } : v)).slice(0, MAX_REVIEWS));
  // What a run makes lives outside this screen (lib/jobs): leaving the page doesn't stop it, and coming back shows where it is.
  const kk = `ca:${planKey}:`, job = `create:${planKey}`;
  const [plan, setPlan] = useKept<AdPlan | null>(`${kk}plan`, null);
  const [extraPics, setExtraPics] = useState<PicturePick[]>([]);
  const allPics = useMemo(() => { const seen = new Set<string>(); return [...extraPics, ...pictures].filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true))); }, [extraPics, pictures]);
  const [pics, setPics] = useState<string[]>((saved?.pictures ?? []).filter((k) => pictures.some((x) => x.key === k)).slice(0, MAX_PICS));
  const [note] = useState(props.note);
  const [count, setCount] = useState<number | null>(null);
  // Each ad is a single picture or a carousel of 3 cards; one built on a competitor's carousel starts as a carousel.
  const [formats, setFormats] = useState<Record<number, Format>>({});
  const [phase, setPhase] = useKept<Phase>(`${kk}phase`, "pick");
  const [draws, setDraws] = useKept<Draw[]>(`${kk}draws`, []);
  const [films, setFilms] = useKept<Record<string, Film>>(`${kk}films`, {});
  const [err, setErr] = useKept<string | null>(`${kk}err`, null);
  const [work, setWork] = useKept<Work | null>(`${kk}work`, null);
  // This screen shows the run itself; the agent dock shows it only while the brand is elsewhere.
  useEffect(() => {
    // A run that ended and was seen is over: this visit starts from what the server has.
    if (keptValue<Phase>(`${kk}phase`) === "done" && !jobOf(job)) dropKept(kk);
    jobWatch(job, 1);
    return () => {
      jobWatch(job, -1);
      const ph = keptValue<Phase>(`${kk}phase`);
      if (!ph || ph === "pick" || ph === "done") { dropKept(kk); if (jobOf(job)?.end) jobDismiss(job); }
    };
  }, [job, kk]);
  const [picker, setPicker] = useState<Pick | null>(null);
  // Added inputs: a person in every picture, and the number the ads aim at. Each shows on the canvas as its own source, wired in.
  const [characterId, setCharacterId] = useState<string | null>(saved?.character && props.characters.some((c) => c.id === saved.character) ? saved.character : null);
  const [signal, setSignal] = useState<Sig | null>(saved?.signal ? props.signals.find((x) => x.key === saved.signal!.key) ?? { ...saved.signal, group: "" } : null);
  const character = props.characters.find((c) => c.id === characterId) ?? null;
  const [noPerson, setNoPerson] = useState(saved?.character === "none"); // the brand said: no person in these ads
  // Video ads from the chat (with a person wanted): the Character node is on the canvas from the start, waiting for its person.
  const [wantPerson, setWantPerson] = useState((props.kind === "video" || saved?.format === "video" || Boolean(props.addPerson)) && saved?.character !== "none" && !character);
  const [cast, setCast] = useState<{ busy: boolean; preset: { name: string; description: string } | null; why?: string } | null>(null); // a person Remy cast like the winning ads
  const flow = useReactFlow<PipeNodeT, PipeEdgeT>();
  const [tool, setTool] = useState<"select" | "hand">("select"); // move boxes, or only pan the canvas
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.closest("input, textarea, [contenteditable=true], [role=dialog]")) return;
      if (e.key === "v" || e.key === "V") setTool("select"); else if (e.key === "h" || e.key === "H") setTool("hand");
      else if (e.key === "=" || e.key === "+") void flow.zoomIn({ duration: 150 }); else if (e.key === "-") void flow.zoomOut({ duration: 150 });
      else if (e.key === "1" && e.shiftKey) void flow.fitView({ padding: 0.08, maxZoom: 1, duration: 200 });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [flow]);
  const clear = useCallback(() => setWork(null), [setWork]);

  const chosen = picked.map((id) => rivals.find((r) => r.id === id)).filter((r): r is RivalPick => Boolean(r));
  useEffect(() => { for (const r of chosen) if (!asked.current.has(r.id)) void decode(r); }, [chosen, decode]);
  const n = count ?? mixCount(chosen.length, reviews.length), combos = mixCombos(chosen.length, reviews.length, n);
  // The kind of ads chosen in the chat; else one built on a competitor's carousel starts as a carousel.
  const formatOf = (i: number): Format => formats[i] ?? props.kind ?? saved?.formats?.[i] ?? (saved?.format ? saved.format : combos[i]?.rival != null && chosen[combos[i].rival!]?.kind === "carousel" ? "carousel" : "static");
  const pictures_n = combos.reduce((a, _, i) => a + (formatOf(i) === "carousel" ? 3 : formatOf(i) === "video" ? 0 : 1), 0);
  const videos_n = combos.filter((_, i) => formatOf(i) === "video").length;
  const cost = each != null ? each * pictures_n + videos_n * BEATS * ((props.frame ?? each) + BEAT_SECONDS * (props.clipSecond ?? 0)) : null;
  const busy = phase === "write" || phase === "draw" || phase === "film";
  // Who Iris saw on camera in the picked winning ads. A video ad copying one with a person needs the same person in every frame — a character.
  // Each one as a casting note: who is on camera, who the ad speaks to, its persona, where it's filmed.
  const faces = chosen.flatMap((r) => { const d = decoded[r.id]; return d && d !== "fail" ? [{ r, d }] : []; })
    .filter(({ d }) => d.camera.talent && !/\b(no (person|one|people|human|talent)|nobody|none|hands? only|product only)\b/i.test(d.camera.talent))
    .map(({ r, d }) => [`On camera: ${d.camera.talent}`, d.audience && `Speaks to: ${d.audience}`, r.tags?.persona && `Persona: ${r.tags.persona}`, d.camera.setting && `Films in: ${d.camera.setting}`].filter(Boolean).join(" · "));
  // Switched to video here, or picked video ads with people: a bar asks. (From the chat, the node is already there.)
  const needPerson = phase === "pick" && !character && !noPerson && !wantPerson && (combos.some((_, i) => formatOf(i) === "video") || chosen.some((r) => r.kind === "video")) && faces.length > 0;
  const reading = chosen.some((r) => !decoded[r.id]); // Iris hasn't read every picked ad yet
  // With the node waiting, Remy casts on his own once Iris has seen who is on camera; the sheet is made only when the brand presses it.
  const castAsked = useRef(false), facesKey = faces.join("\n");
  useEffect(() => {
    if (!wantPerson || character || castAsked.current || !facesKey || reading) return;
    castAsked.current = true;
    void suggestCasting(slug, { product: props.product, talent: facesKey.split("\n") }).then(
      (r) => setCast({ busy: false, preset: r.name && r.description ? { name: r.name, description: r.description } : null, why: r.why }),
      () => setCast({ busy: false, preset: null }));
  }, [wantPerson, character, facesKey, reading, slug, props.product]);
  const casting = wantPerson && !character ? { state: cast?.preset ? "ready" as const : !cast && facesKey && !reading ? "busy" as const : !cast && reading && chosen.length ? "reading" as const : "open" as const, preset: cast?.preset ?? null, why: cast?.why, faces: faces.length } : null;
  const castLike = async () => {
    if (cast?.preset) { setPicker("character"); return; }
    setPicker("character");
    if (!faces.length) { setCast(null); return; }
    setCast({ busy: true, preset: null });
    const r = await suggestCasting(slug, { product: props.product, talent: faces }).catch(() => ({ name: undefined, description: undefined, why: undefined }));
    setCast({ busy: false, preset: r.name && r.description ? { name: r.name, description: r.description } : null, why: r.why });
  };
  const skipPerson = () => { setNoPerson(true); void prefillMix(slug, planKey, { rivals: [], reviews: [], pictures: [], character: "none" }).catch(() => undefined); };
  const empty = (k: Src) => (k === "rivals" ? !chosen.length : k === "reviews" ? !reviews.length : k === "pictures" ? !pics.length : k === "brand" ? !props.identity : k === "results" ? !props.lessons.length : k === "character" ? !character : k === "signal" ? !signal : !image);
  const money = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(v);

  const draw = (plan: AdPlan, d: Draw, revise?: string[], keep?: string) => fetch("/api/campaign-ads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, key: planKey, plan, i: d.i, ref: d.ref, revise, keep, character: characterId }) })
    .then((r) => r.json() as Promise<{ error?: string; image?: string; check?: AdCheck | null }>).catch((e: Error) => ({ error: e.message, image: undefined, check: undefined }));
  const make = async () => {
    const vidsAhead = combos.some((_, i) => formatOf(i) === "video");
    jobStart({ id: job, who: "builder", title: `${n} ads · ${props.product}`, href: `/brands/${slug}/campaigns/${encodeURIComponent(planKey)}/create`, steps: [
      { key: "write", label: "Remy writes the ads", state: "run", note: [chosen.length ? `${chosen.length} competitor ads` : null, reviews.length ? `${reviews.length} reviews` : null, props.identity ? "Brand kit" : null].filter(Boolean).join(" · ") },
      { key: "plan", label: "Iris plans each picture", state: "run" },
      { key: "draw", label: "Drawing the pictures", state: "wait" },
      { key: "check", label: "Otto checks each one", state: "wait" },
      ...(vidsAhead ? [{ key: "film", label: "Filming the videos", state: "wait" as const }, { key: "cut", label: "Cutting with captions and the end card", state: "wait" as const }] : []),
    ] });
    setErr(null); setPhase("write");
    setWork({ who: "builder", what: `Remy is writing ${n} ads from your sources`, usually: "About a minute or two", since: stamp() });
    const r = await mixAds(slug, planKey, { rivals: picked, reviews, pictures: pics, note, count: n, formats: combos.map((_, i) => formatOf(i)), character: characterId, signal: signal ? { key: signal.key, data: signal.data, value: signal.value, evidence: signal.evidence } : null }).catch((e: Error) => ({ error: e.message, plan: undefined, items: undefined }));
    if (r.error || !r.plan || !r.items?.length) { setErr(r.error ?? "The ads didn’t come back — try again."); setWork({ done: r.error ?? "The ads didn’t come back", bad: true }); setPhase("pick"); jobEnd(job, { text: "The ads didn’t come back", bad: true }); return; }
    jobStep(job, "write", { state: "done" }); jobStep(job, "plan", { state: "done", note: `${r.items.length} pictures` });
    const plan = r.plan, start = r.items.map((x) => ({ ...x, state: "draw" as const }));
    setPlan(plan);
    setDraws(start); setPhase("draw");
    setWork({ who: "builder", what: start.length > n ? `Drawing ${n} ads — ${start.length} pictures — at once` : `Drawing ${start.length} ads at once`, usually: start.length > 6 ? "Usually five to eight minutes" : "Usually two to four minutes", since: stamp() });
    const set = (k: number, v: Partial<Draw>) => setDraws((x) => x.map((d, j) => (j === k ? { ...d, ...v } : d)));
    let drawn = 0, sent = 0, passed = 0;
    const tick = () => { jobStep(job, "draw", { note: `${drawn}/${start.length}` }); jobStep(job, "check", { note: `${passed} passed${sent ? ` · ${sent} sent back` : ""}` }); };
    jobStep(job, "draw", { state: "run", note: `0/${start.length}` }); jobStep(job, "check", { state: "run" });
    // Otto scores each ad; under 85 he writes himself the fixes and it is drawn again — up to three times, aiming for 90. The best try is kept.
    // Six pictures at a time (a carousel is three): the rest wait for a free place.
    const one = async (d: Draw, k: number) => {
      const first = await draw(plan, d);
      drawn++; tick();
      if (first.error) { set(k, { state: "fail", error: first.error }); return; }
      // A video's frame is drawn once: Otto's score is kept, and the film shows the product moving.
      if (d.video) { set(k, { state: "done", image: first.image, check: first.check ?? null }); return; }
      let best = first, last = first;
      for (let t = 1; t <= REDRAWS && best.check && !passes(best.check); t++) {
        const score = best.check.scores ? totalOf(best.check.scores) : null;
        const fixes = [...(last.check?.fixes ?? best.check.fixes ?? []).slice(0, 3), `Otto scored the last try ${score ?? "under 85"} of 100 — this one must reach 90: fix every point above and keep the product exact.`];
        set(k, { state: "fix", image: best.image, check: best.check, tries: t });
        sent++; tick();
        const again = await draw(plan, d, fixes);
        if (again.error || !again.check) continue;
        last = again;
        if (better(best.check, again.check) === again.check) best = again;
      }
      // The last try is the ad's picture on the server; an earlier, better one is put back.
      if (best !== last && best.image) { const id = /\/api\/assets\/([0-9a-f-]{36})/.exec(best.image)?.[1]; if (id) await draw(plan, d, undefined, id); }
      if (best.check && passes(best.check)) { passed++; tick(); }
      set(k, { state: "done", image: best.image, check: best.check ?? null, tries: undefined });
    };
    const queue = start.map((d, k) => ({ d, k }));
    const outcome: { adId: string; ok: boolean }[] = [];
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => { for (let x = queue.shift(); x; x = queue.shift()) { await one(x.d, x.k); } }));
    // Video ads: every frame of the ad drawn → each filmed (Higgsfield) → cut with captions and the end card. All the videos at once.
    jobStep(job, "draw", { state: "done" }); jobStep(job, "check", { state: "done" });
    const vids = [...new Set(start.filter((d) => d.video).map((d) => d.adId))];
    if (!vids.length) { jobStep(job, "film", { state: "skip" }); jobStep(job, "cut", { state: "skip" }); }
    if (vids.length) {
      const clipsGot: Record<string, number> = {};
      jobStep(job, "film", { state: "run", note: `0/${vids.length * BEATS} clips` });
      setPhase("film");
      setWork({ who: "builder", what: `Filming ${vids.length} video${vids.length === 1 ? "" : "s"} — ${BEATS} clips each, then the cut`, usually: "Usually three to six minutes", since: stamp() });
      const film = (adId: string, v: Partial<Film>) => setFilms((m) => ({ ...m, [adId]: { ...(m[adId] ?? { state: "film" as const }), ...v } }));
      const post = (body: Record<string, unknown>) => fetch("/api/campaign-video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, key: planKey, ...body }) })
        .then((x) => x.json() as Promise<{ error?: string; jobs?: unknown[]; clips?: (string | null)[]; video?: string }>).catch((e: Error) => ({ error: e.message, jobs: undefined, clips: undefined, video: undefined }));
      await Promise.all(vids.map(async (adId) => {
        film(adId, { state: "film", got: 0, of: BEATS });
        const s = await post({ step: "start", adId });
        if (!s.jobs?.length) { film(adId, { state: "fail", error: s.error ?? "The frames couldn’t be filmed." }); outcome.push({ adId, ok: false }); return; }
        let clips: (string | null)[] = [];
        for (let t = 0; t < 60; t++) { // up to about twelve minutes
          await new Promise((ok) => setTimeout(ok, 12_000));
          const p = await post({ step: "poll", adId, jobs: s.jobs });
          if (p.error && !p.clips?.some(Boolean)) { film(adId, { state: "fail", error: p.error }); outcome.push({ adId, ok: false }); return; }
          clips = p.clips ?? [];
          film(adId, { got: clips.filter(Boolean).length, of: s.jobs.length });
          clipsGot[adId] = clips.filter(Boolean).length;
          jobStep(job, "film", { note: `${Object.values(clipsGot).reduce((a, b) => a + b, 0)}/${vids.length * BEATS} clips` });
          if (clips.length && clips.every(Boolean)) break;
        }
        if (!clips.length || !clips.every(Boolean)) { film(adId, { state: "fail", error: "The clips took too long — make the ad again." }); outcome.push({ adId, ok: false }); return; }
        film(adId, { state: "cut" });
        jobStep(job, "film", { state: "done" }); jobStep(job, "cut", { state: "run" });
        const c = await post({ step: "cut", adId, clips });
        if (!c.video) { film(adId, { state: "fail", error: c.error ?? "The cut didn’t finish." }); outcome.push({ adId, ok: false }); return; }
        film(adId, { state: "done", video: c.video }); outcome.push({ adId, ok: true });
      }));
    }
    setPhase("done");
    const bad = outcome.filter((x) => !x.ok).length;
    jobEnd(job, bad ? { text: `${bad} video${bad === 1 ? "" : "s"} didn’t finish — the rest are ready`, bad: true, href: back } : { text: `${start.length > n ? n : start.length} ads ready to review`, href: back });
    setWork(outcome.some((x) => !x.ok) ? { done: `${outcome.filter((x) => !x.ok).length} video${outcome.filter((x) => !x.ok).length === 1 ? "" : "s"} didn’t finish — the rest are ready on the campaign`, bad: true } : { done: "Your ads are ready — say yes or no to each on the campaign" });
    router.refresh();
  };

  const api: Api = { props, phase, n, combos, chosen, reviews, plan, decoded, openSheet: setSheet, formatOf, films, setFormat: (i, f) => setFormats((m) => ({ ...m, [i]: f })), pics: pics.map((k) => allPics.find((x) => x.key === k)).filter((x): x is PicturePick => Boolean(x)), draws, setCount: (k) => setCount(k), open: (k) => setPicker(k), remove: (k) => { if (k === "character") { setCharacter(null); setWantPerson(false); setNoPerson(true); } else setAim(null); }, casting, castOpen: () => void castLike(), review: () => router.push(back), empty, character, signal };
  // Fixed places, left to right: the sources, the director, the ads. Dragging is allowed; nothing depends on where a node sits.
  const node = (id: string, x: number, y: number): PipeNodeT => ({ id, type: "pipe", position: { x, y }, data: {} });
  const [nodes, setNodes, onNodesChange] = useNodesState<PipeNodeT>([
    ...([["product", 0, 0], ["rivals", 0, 132], ["reviews", 0, 370], ["pictures", 0, 600], ["brand", 0, 760], ["results", 0, 920], ["director", 450, 300], ["ads", 890, 230]] as const).map(([id, x, y]) => node(id, x, y)),
    ...(character || wantPerson ? [node("character", 0, 1140)] : []), ...(signal ? [node("signal", 0, character || wantPerson ? 1290 : 1140)] : []),
  ]);
  // An added input appears under the others, wired to the director, and the canvas moves to show it; removing it takes it away.
  const place = (id: "character" | "signal", on: boolean) => {
    setNodes((cur) => {
      const has = cur.some((x) => x.id === id);
      if (!on) return has ? cur.filter((x) => x.id !== id) : cur;
      if (has) return cur;
      const low = Math.max(1100, ...cur.filter((x) => x.position.x < 200).map((x) => x.position.y + (x.measured?.height ?? 200)));
      return [...cur, node(id, 0, low + 32)];
    });
    if (on) setTimeout(() => void flow.fitView({ nodes: [{ id }], padding: 0.6, maxZoom: 1, duration: 350 }), 60);
  };
  const setCharacter = (id: string | null) => { setCharacterId(id); place("character", Boolean(id)); };
  const setAim = (v: Sig | null) => { setSignal(v); place("signal", Boolean(v)); };
  const focus = (id: string) => void flow.fitView({ nodes: [{ id }], padding: 0.6, maxZoom: 1, duration: 350 });
  const edges: PipeEdgeT[] = [
    ...INPUTS.filter((s) => !ADDED.has(s) || (s === "character" ? character || wantPerson : signal)).map((s): PipeEdgeT => ({ id: `${s}-d`, source: s, target: "director", type: "pipe", data: { color: COLOR[s], off: empty(s), flow: phase === "write" } })),
    { id: "d-ads", source: "director", target: "ads", type: "pipe", data: { color: COLOR.ads, off: false, flow: phase === "draw" || phase === "film" } },
  ];

  return (
    <div className="col" style={{ flex: 1, minHeight: 0, height: "100%" }}>
      <div className="row g10" style={{ height: 52, flexShrink: 0, padding: "0 16px", borderBottom: "1px solid var(--line)", background: "#fff" }}>
        <Link href={back} className="btn quiet sm" aria-label="Back to the campaign"><Icon name="arrow-l" size={13} /></Link>
        {image && <img src={image} alt="" width={30} height={30} style={{ borderRadius: 7, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} />}
        <span className="col" style={{ minWidth: 0 }}><span className="sm w5" style={{ lineHeight: "18px" }}>Create ads</span><span className="xs i3 ell" style={{ lineHeight: "16px" }}>{props.title}</span></span>
        <span className="fill" />
        <span className="row g10 xs i2" style={{ whiteSpace: "nowrap" }}>{([["Sources", COLOR.product], ["Creative director", COLOR.director], ["Ads", COLOR.ads]] as const).map(([t, c]) => <span key={t} className="row g4"><span style={{ width: 6, height: 6, borderRadius: 99, background: c }} />{t}</span>)}</span>
        <span style={{ width: 1, height: 22, background: "var(--line)" }} />
        {phase === "done" ? <button type="button" className="btn dark" onClick={() => router.push(back)}>Review them in the campaign<Icon name="arrow-r" size={12} color="#fff" /></button>
          : <>{cost != null && <span className="xs i3 tnum" style={{ whiteSpace: "nowrap" }} title={videos_n ? `Each picture Otto sends back costs the same again; each video is ${BEATS} frames and ${BEATS * BEAT_SECONDS} seconds of film` : "Each ad Otto sends back to be redrawn costs the same again, up to three times"}>About {money(cost)}+</span>}
            <button type="button" className="btn dark" disabled={!ai || !image || busy} onClick={() => void make()} title={!ai ? "Remy needs the Claude API key" : !image ? "This product has no photo on Shopify" : undefined}>
              {busy ? <Icon name="spinner" size={13} className="spin" color="#fff" /> : <Icon name="play" size={12} color="#fff" weight="fill" />}{busy ? (phase === "write" ? "Writing…" : phase === "film" ? "Filming…" : "Drawing…") : `Create ${n} ads`}</button></>}
      </div>
      {err && <div className="row g8 sm" style={{ padding: "8px 16px", background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" />{err}</div>}
      <div className="row" style={{ flex: 1, minHeight: 0, alignItems: "stretch" }}>
        <Inputs api={api} pickable={phase === "pick"} focus={focus} open={picker} rivalsTotal={rivals.filter((r) => !r.id.startsWith("asset:")).length} picsTotal={allPics.length} />
      <div style={{ position: "relative", flex: 1, minHeight: 0, minWidth: 0 }}>
        <Ctx.Provider value={api}>
          <ReactFlow<PipeNodeT, PipeEdgeT> nodes={nodes} onNodesChange={onNodesChange} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodesConnectable={false} elementsSelectable={false} nodesDraggable={tool === "select"}
            panOnDrag panOnScroll zoomOnPinch zoomOnDoubleClick={false} fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }} minZoom={0.35} maxZoom={1.4} proOptions={{ hideAttribution: true }} style={{ background: "#F3F2EF", cursor: tool === "hand" ? "grab" : undefined }}>
            <Panel position="bottom-center"><CanvasTools tool={tool} setTool={setTool} /></Panel>
            {needPerson && <Panel position="top-center">
              <div className="row g10" style={{ padding: "8px 8px 8px 12px", borderRadius: 12, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 8px 24px rgba(18,18,18,.08)" }}>
                <AgentFace kind="analyst" size={24} />
                <span className="col" style={{ lineHeight: 1.3, minWidth: 0 }}>
                  <span className="sm w5">{faces.length ? `${faces.length} of ${chosen.length} winning ads have a person on camera` : "Your videos need a person"}</span>
                  <span className="xs i3">{faces.length ? "Add a character like them, made for your brand" : "The same face in every video"}</span></span>
                <button type="button" className="btn dark sm" onClick={() => void castLike()}><Icon name="user" size={12} color="#fff" />Add a character</button>
                <button type="button" className="btn quiet sm" onClick={skipPerson}>No person</button>
              </div></Panel>}
            <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#DEDBD6" />
            <Panel position="bottom-left">
              <div className="row g8" style={{ padding: "8px 12px", background: "#fff", borderRadius: 10, boxShadow: "0 0 0 1px var(--line)" }}>
                <AgentFace kind="builder" size={18} mood={busy ? "focus" : "happy"} />
                <span className="xs i2">{phase === "pick" ? <><span className="w5 i1">{n} ads</span> · you approve each one</> : phase === "write" ? "Remy is writing, then Iris plans each picture…" : phase === "draw" ? `Drawing ${draws.length > 6 ? "six pictures at a time" : "every ad at once"} · Otto checks each…` : phase === "film" ? "Filming the videos, then the cut with captions…" : <><span className="w5 i1">Done</span> · {draws.filter((d) => d.state === "done").length} of {draws.length} drawn</>}</span>
              </div>
            </Panel>
          </ReactFlow>
        </Ctx.Provider>
      </div>
      </div>

      {sheet && rivals.some((r) => r.id === sheet) && <DecodeSheet r={rivals.find((r) => r.id === sheet)!} d={decoded[sheet]} m={metaOf[sheet]} onAgain={() => { const r = rivals.find((x) => x.id === sheet)!; setDecoded((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== r.id))); void decode(r, true); }} onClose={() => setSheet(null)} />}
      {picker === "rivals" && <RivalPicker slug={slug} rivals={rivals} picked={picked} onPick={setPicked} onAdd={(r) => { setExtra((x) => [r, ...x]); setPicked((x) => (x.length >= MAX_RIVALS ? x : [...x, r.id])); }} onClose={() => setPicker(null)} />}
      {picker === "reviews" && <ReviewPicker slug={slug} planKey={planKey} reviews={reviews} onChange={setReviews} onClose={() => setPicker(null)} competitors={[...new Set([...chosen.map((r) => r.page), ...props.competitors])].slice(0, 8)} preset={[...new Set(chosen.map((r) => r.page))].slice(0, 3)} />}
      {picker === "pictures" && <PicturePicker slug={slug} product={props.product} image={image} pictures={allPics} picked={pics} onChange={setPics} onAdd={(x) => { setExtraPics((v) => [x, ...v]); setPics((v) => (v.length >= MAX_PICS ? v : [...v, x.key])); }} onClose={() => setPicker(null)} />}
      {picker === "character" && <Modal icon={<Icon name="user" size={16} />} title="A person in the ads" sub="The same face in every picture — a character sheet, or a real creator’s photo with their yes" onClose={() => { setPicker(null); setCast(null); }} width={480}
        footer={<>{character && <button type="button" className="btn quiet sm" onClick={() => { setCharacter(null); setPicker(null); }}>No person</button>}<span className="fill" /><button type="button" className="btn dark sm" onClick={() => setPicker(null)}>Done</button></>}>
        {cast?.busy && <div className="row g8 sm i2" style={{ padding: "4px 0 10px" }}><Icon name="spinner" size={13} className="spin" />Remy is casting someone like the people in your winning ads…</div>}
        {!cast?.busy && <CharacterPicker key={cast?.preset ? "cast" : "plain"} talent={faces} preset={cast?.preset ?? null} note={cast?.preset ? cast.why || "Like the people in your winning ads · made for your brand" : undefined} slug={slug} characters={props.characters} value={characterId} onChange={setCharacter} price={props.sheetPrice ?? each ?? 0} signal={signal?.key ?? null} product={props.product} onView={(id) => window.open(`/api/assets/${id}`, "_blank", "noopener")} />}
      </Modal>}
      {picker === "signal" && <SignalPicker slug={slug} signals={props.signals} value={signal} onChange={setAim} onClose={() => setPicker(null)} />}
      <Working work={work} onClear={clear} lift={84} /> {/* above the canvas toolbar */}
    </div>
  );
}

/** The canvas toolbar: move boxes or only pan, zoom out and in (the figure goes back to 100%), and fit everything on screen. */
function CanvasTools({ tool, setTool }: { tool: "select" | "hand"; setTool: (t: "select" | "hand") => void }) {
  const rf = useReactFlow(), { zoom } = useViewport();
  const btn: React.CSSProperties = { width: 30, height: 30, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" };
  return (
    <div className="row g2" role="toolbar" aria-label="Canvas" style={{ padding: 4, borderRadius: 12, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 6px 18px rgba(18,18,18,.08)" }}>
      {([["pointer", "select", "Select and move (V)"], ["hand", "hand", "Pan (H)"]] as const).map(([icon, k, label]) => { const on = tool === k; return (
        <button key={k} type="button" aria-label={label} aria-pressed={on} onClick={() => setTool(k)} className={on ? undefined : "hv"} style={{ ...btn, background: on ? "var(--ink)" : "transparent" }}><Icon name={icon} size={15} color={on ? "#fff" : "#55534F"} /></button>); })}
      <span style={{ width: 1, height: 18, background: "var(--line)", margin: "0 4px" }} />
      <button type="button" className="hv" aria-label="Zoom out (−)" onClick={() => void rf.zoomOut({ duration: 150 })} style={btn}><Icon name="minus" size={14} color="#55534F" /></button>
      <button type="button" className="hv xs w5 tnum" aria-label="Back to 100%" onClick={() => void rf.zoomTo(1, { duration: 200 })} style={{ ...btn, width: 48 }}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="hv" aria-label="Zoom in (+)" onClick={() => void rf.zoomIn({ duration: 150 })} style={btn}><Icon name="plus" size={14} color="#55534F" /></button>
      <span style={{ width: 1, height: 18, background: "var(--line)", margin: "0 4px" }} />
      <button type="button" className="hv" aria-label="Fit everything (⇧1)" onClick={() => void rf.fitView({ padding: 0.08, maxZoom: 1, duration: 200 })} style={btn}><Icon name="squares" size={14} color="#55534F" /></button>
    </div>
  );
}

// ---------------------------------------------------------------- the inputs bar: every source feeding the ads, and what can be added
function Inputs({ api: s, pickable, focus, open, rivalsTotal, picsTotal }: { api: Api; pickable: boolean; focus: (id: string) => void; open: Pick | null; rivalsTotal: number; picsTotal: number }) {
  const p = s.props;
  const [last, setLast] = useState<string | null>(null);
  const on = (id: string) => (open ?? last) === id; // the row being changed, or the one last pressed: a flat highlight, like a table row
  const pages = new Set(s.chosen.map((r) => r.page)).size;
  const rows: { id: Src; name: string; icon: IconName; sub: string; pick?: Pick; href?: string }[] = [
    { id: "product", name: "Product", icon: "box", sub: p.image ? `${p.product} · kept exact` : "No photo on Shopify" },
    { id: "rivals", name: "Competitor ads", icon: "megaphone", pick: "rivals", sub: s.chosen.length ? `${s.chosen.length} picked · ${pages} brand${pages === 1 ? "" : "s"}` : `${rivalsTotal} to pick from` },
    { id: "reviews", name: "What customers say", icon: "msg", pick: "reviews", sub: s.reviews.length ? `${s.reviews.length} picked` : "Store, web, Trustpilot" },
    { id: "pictures", name: "Your pictures", icon: "image", pick: "pictures", sub: s.pics.length ? `${s.pics.length} picked · the look` : `${picsTotal} to pick from` },
    { id: "brand", name: "Brand kit", icon: "swatches", sub: p.identity ? `${p.identity.filled} of 5 parts` : "Not filled in yet", href: p.identity ? undefined : `/brands/${p.slug}/brand` },
    { id: "results", name: "What wins", icon: "trend-up", sub: p.lessons.length ? `${p.lessons.length} lesson${p.lessons.length === 1 ? "" : "s"} from your ads` : "Learns once your ads sell" },
  ];
  const adds: { id: "character" | "signal"; name: string; icon: IconName; sub: string; on: boolean }[] = [
    { id: "character", name: "Character", icon: "user", sub: s.character ? s.character.name : "A person in every picture", on: Boolean(s.character) },
    { id: "signal", name: "Data signal", icon: "database", sub: s.signal ? s.signal.data : p.signals.length ? `${p.signals.length} Shopify numbers to aim at` : "Aim at a Shopify number", on: Boolean(s.signal) },
  ];
  const used = [...rows, ...adds].filter((r) => !s.empty(r.id)).length;
  const tile = (id: Src, icon: IconName) => <span style={{ width: 28, height: 28, borderRadius: 8, background: `${COLOR[id]}1A`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{id === "product" ? <ShopifyLogo size={13} /> : <Icon name={icon} size={14} color={COLOR[id]} />}</span>;
  const rowStyle = (id: string): React.CSSProperties => ({ width: "100%", minHeight: 50, padding: "7px 10px", borderRadius: 8, textAlign: "left", background: on(id) ? "var(--tray)" : "transparent" });
  const press = (id: string, run: () => void) => { setLast(id); run(); };
  return (
    <aside className="col" aria-label="Inputs" style={{ width: 252, flexShrink: 0, borderRight: "1px solid var(--line)", background: "#fff", overflowY: "auto" }}>
      <div className="row g8" style={{ padding: "14px 14px 6px" }}><span className="sm w5 fill">Inputs</span><span className="xs i3 tnum">{used}/{rows.length + adds.length} in use</span></div>
      <div className="col" style={{ padding: "0 6px" }}>
        <span className="xs i3" style={{ padding: "8px 10px 4px", fontWeight: 500 }}>Sources</span>
        {rows.map((r) => { const has = !s.empty(r.id), inner = <>
          {tile(r.id, r.icon)}
          <span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}><span className="sm w5">{r.name}</span><span className="xs i3 ell">{r.sub}</span></span>
          {has ? <Icon name="check-circle" size={15} weight="fill" color="#1F8A5B" /> : r.pick ? <span className="xs w5" style={{ color: "var(--blue)" }}>Add</span> : <span style={{ width: 10, height: 2, borderRadius: 2, background: "#D9D6D1" }} />}
        </>;
          return r.href ? <Link key={r.id} href={r.href} className="row g10 hv" style={rowStyle(r.id)}>{inner}</Link>
            : <button key={r.id} type="button" className="row g10 hv" style={rowStyle(r.id)} disabled={Boolean(r.pick) && !pickable} onClick={() => press(r.id, () => (r.pick ? s.open(r.pick) : focus(r.id)))}>{inner}</button>; })}
        <span className="xs i3" style={{ padding: "14px 10px 4px", fontWeight: 500 }}>Add to the pipeline</span>
        {adds.map((r) => (
          <div key={r.id} className="row g10 hv" style={{ ...rowStyle(r.id), padding: 0 }}>
            <button type="button" className="row g10 fill" disabled={!pickable} onClick={() => press(r.id, () => s.open(r.id))} style={{ ...rowStyle(r.id), background: "transparent", minWidth: 0 }}>
              {tile(r.id, r.icon)}
              <span className="col fill" style={{ minWidth: 0, lineHeight: 1.3 }}><span className="sm w5">{r.name}</span><span className="xs i3 ell">{r.sub}</span></span>
              {!r.on && <Icon name="plus" size={13} color="#8B8883" />}
            </button>
            {r.on && <button type="button" className="hv-2" aria-label={`Remove ${r.name}`} disabled={!pickable} onClick={() => s.remove(r.id)} style={{ width: 28, height: 28, marginRight: 8, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="x" size={12} color="#8B8883" /></button>}
          </div>))}
      </div>
      <span className="fill" />
      <div className="row top g8 xs i3" style={{ padding: 14, borderTop: "1px solid var(--line)", lineHeight: "16px" }}><AgentFace kind="builder" size={16} />Every input is wired into the creative director. Change any of them, then create the ads.</div>
    </aside>
  );
}

/** The numbers an ad can aim at — who they are about, from the brand's own Shopify and Meta data, and from market research. */
function SignalPicker({ slug, signals, value, onChange, onClose }: { slug: string; signals: Sig[]; value: Sig | null; onChange: (v: Sig | null) => void; onClose: () => void }) {
  const groups = [...new Set(signals.map((x) => x.group || "Your data"))];
  return (
    <Modal icon={<Icon name="database" size={16} />} title="Aim the ads at" sub="A real number from your store — Remy writes every ad for those people" onClose={onClose} width={520}
      footer={<>{value && <button type="button" className="btn quiet sm" onClick={() => { onChange(null); onClose(); }}>No signal</button>}<span className="fill" /><button type="button" className="btn dark sm" onClick={onClose}>Done</button></>}>
      {!signals.length ? <div className="col g6" style={{ padding: 20, alignItems: "center", textAlign: "center" }}><span className="sm">No data signals yet</span><span className="xs i3">They come from your Shopify orders and customers</span><Link className="btn sm" href={`/brands/${slug}/integrations`}>Connect Shopify</Link></div>
        : <div className="col g16" style={{ maxHeight: 440, overflowY: "auto" }}>{groups.map((g) => (
          <div key={g} className="col"><span className="xs i3" style={{ fontWeight: 500, padding: "0 12px 6px" }}>{g}</span>
            {signals.filter((x) => (x.group || "Your data") === g).map((x) => { const on = value?.key === x.key; return (
              <button key={x.key} type="button" aria-pressed={on} onClick={() => onChange(on ? null : x)} className="row top g10 hv" style={{ padding: "10px 12px", borderRadius: 8, textAlign: "left", background: on ? "var(--tray)" : "transparent", borderTop: "1px solid var(--line)" }}>
                <span className="col g2 fill" style={{ minWidth: 0, lineHeight: 1.35 }}>
                  <span className="xs i3">{x.data}</span>
                  {x.value && <span className="sm w5 i1 tnum">{x.value}</span>}
                  {(x.evidence ?? []).length > 0 && <span className="xs i3">{(x.evidence ?? []).slice(0, 2).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>}</span>
                <span style={{ paddingTop: 2, flexShrink: 0 }}>{on ? <Icon name="check-circle" size={16} weight="fill" color={COLOR.signal} /> : <span style={{ display: "block", width: 16, height: 16, borderRadius: 99, boxShadow: "inset 0 0 0 1.5px var(--line-2)" }} />}</span>
              </button>); })}
          </div>))}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- nodes
type PipeNodeT = Node<Record<string, never>, "pipe">;
type PipeEdgeT = Edge<{ color: string; off: boolean; flow: boolean }, "pipe">;
const META: Record<string, { kind: string; title: string; icon: IconName; w: number }> = {
  product: { kind: "SOURCE", title: "Product", icon: "box", w: 330 }, rivals: { kind: "SOURCE", title: "Winning competitor ads", icon: "megaphone", w: 330 },
  reviews: { kind: "SOURCE", title: "What customers say", icon: "msg", w: 330 }, pictures: { kind: "SOURCE", title: "Your pictures", icon: "image", w: 330 },
  brand: { kind: "SOURCE", title: "Brand kit", icon: "swatches", w: 330 }, results: { kind: "SOURCE", title: "What wins", icon: "trend-up", w: 330 },
  character: { kind: "SOURCE", title: "Character", icon: "user", w: 330 }, signal: { kind: "SOURCE", title: "Data signal", icon: "database", w: 330 },
  director: { kind: "AGENT", title: "Creative director", icon: "brain", w: 340 }, ads: { kind: "OUTPUT", title: "Ads", icon: "squares", w: 380 },
};

function PipeNode({ id }: NodeProps<PipeNodeT>) {
  const s = useApi(), m = META[id], color = COLOR[id as keyof typeof COLOR], running = (id === "director" && s.phase === "write") || (id === "ads" && (s.phase === "draw" || s.phase === "film"));
  const off = id in COLOR && id !== "director" && id !== "ads" && s.empty(id as Src);
  const pick = id === "rivals" || id === "reviews" || id === "pictures" || id === "character" || id === "signal";
  return (
    <div className="col" style={{ width: m.w, background: "#fff", borderRadius: 12, boxShadow: running ? `0 0 0 1.5px ${SEL}, 0 8px 24px rgba(26,167,200,.18)` : "0 0 0 1px var(--line), 0 4px 14px rgba(18,18,18,0.05)", opacity: off ? 0.92 : 1 }}>
      {!INPUTS.includes(id as Src)
        ? <Handle type="target" position={Position.Left} style={{ width: 11, height: 11, background: "#fff", border: `1.5px solid ${color}` }} />
        : null}
      {id !== "ads" && <Handle type="source" position={Position.Right} style={{ width: 11, height: 11, background: off ? "#fff" : color, border: `1.5px solid ${color}` }} />}
      <div className="row g6" style={{ height: 34, padding: "0 10px", borderBottom: "1px solid var(--line)" }}>
        <span style={{ width: 20, height: 20, borderRadius: 6, background: `${color}1A`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{id === "product" ? <ShopifyLogo size={11} /> : <Icon name={m.icon} size={12} color={color} />}</span>
        <span style={{ fontSize: 9.5, color: "var(--ink-4)", letterSpacing: "0.04em", fontFamily: "ui-monospace, monospace" }}>{m.kind}</span>
        <span className="xs w5 i1 fill ell">{m.title}</span>
        {running ? <Icon name="spinner" size={12} className="spin" color={SEL} /> : id === "director" ? <span className="row"><AgentFace kind="analyst" size={16} /><span style={{ marginLeft: -4 }}><AgentFace kind="builder" size={16} /></span></span>
          : id === "ads" ? <AgentFace kind="qa" size={16} /> : off ? (pick && s.phase === "pick" ? null : <span className="xs i3">{id === "results" ? "none yet" : "optional"}</span>) : <Icon name="check-circle" size={13} weight="fill" color="#1F8A5B" />}
        {pick && s.phase === "pick" && <button type="button" className="nodrag btn sm" style={{ height: 22, padding: "0 8px", fontSize: 11 }} onClick={() => s.open(id as Pick)}>{off ? "Add" : "Change"}</button>}
        {ADDED.has(id) && s.phase === "pick" && <button type="button" className="nodrag" aria-label="Remove from the pipeline" title="Remove" onClick={() => s.remove(id as "character" | "signal")} style={{ display: "flex", padding: 2 }}><Icon name="x" size={11} color="#8B8883" /></button>}
      </div>
      {running && <div className="run-bar" />}
      <div className="col g8" style={{ padding: 10 }}><Body id={id} /></div>
    </div>
  );
}

function Body({ id }: { id: string }) {
  const s = useApi(), p = s.props;
  if (id === "product") return (
    <div className="row g10">
      {p.image ? <img src={p.image} alt="" style={{ width: 52, height: 52, borderRadius: 8, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} /> : <span style={{ width: 52, height: 52, borderRadius: 8, background: "var(--tray)" }} />}
      <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{p.product}</span><span className="xs i3">From Shopify · kept exact</span></span>
    </div>);
  if (id === "rivals") return s.chosen.length ? (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>{s.chosen.map((r, i) => <MiniAd key={r.id} r={r} letter={L(i)} d={s.decoded[r.id]} onOpen={() => s.openSheet(r.id)} />)}</div>
      {(() => { const done = s.chosen.filter((r) => typeof s.decoded[r.id] === "object").length, busy = s.chosen.filter((r) => !s.decoded[r.id]).length;
        return <span className="row g6 xs i3">{busy ? <><Icon name="spinner" size={11} className="spin" />Iris is decoding {busy}</> : <><AgentFace kind="analyst" size={14} />Decoded {done}/{s.chosen.length} · press one</>}</span>; })()}
    </>) : <Hint icon="megaphone" text="Ads competitors kept running 30+ days" onClick={() => s.open("rivals")} />;
  if (id === "reviews") return s.reviews.length ? (
    <div className="col g4">{s.reviews.slice(0, 3).map((v, i) => <span key={v.text} className="row top g6 xs"><span className="tnum w5" style={{ color: COLOR.reviews, flexShrink: 0 }}>{i + 1}</span><span className="col" style={{ minWidth: 0 }}><span className="i2" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>“{v.text}”</span><span className="row g4 i3" style={{ fontSize: 10 }}>{/trustpilot/i.test(v.source) && <TpMark size={10} />}{v.source}{v.kind === "need" ? " · a need to answer" : v.quotable ? "" : " · its point, not quoted"}</span></span></span>)}
      {s.reviews.length > 3 && <span className="xs i3">+{s.reviews.length - 3} more</span>}</div>)
    : <Hint icon="msg" text="From your store and the web — Kaviar finds them" onClick={() => s.open("reviews")} />;
  if (id === "pictures") return s.pics.length ? (
    <div className="row g6">{s.pics.map((x) => <img key={x.key} src={x.src} alt="" title={x.name} style={{ width: 52, height: 52, borderRadius: 8, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} />)}<span className="xs i3">The look</span></div>)
    : <Hint icon="image" text="Your own photos, for the look" onClick={() => s.open("pictures")} />;
  if (id === "brand") return p.identity ? (
    <div className="col g6">
      <span className="row g4">{p.identity.colors.slice(0, 6).map((c) => <span key={c} style={{ width: 18, height: 18, borderRadius: 5, background: c, boxShadow: "inset 0 0 0 1px rgba(18,18,18,.12)" }} />)}<span className="xs i3" style={{ marginLeft: 4 }}>{p.identity.filled} of 5 parts</span></span>
      {p.identity.words.length > 0 && <span className="xs i2 ell">{p.identity.words.map((w) => `“${w}”`).join(" · ")}</span>}
      <Link href={`/brands/${p.slug}/brand`} className="nodrag row g4 xs" style={{ color: "var(--blue)", alignSelf: "flex-start" }}>Open Brand<Icon name="arrow-r" size={10} /></Link>
    </div>) : <Hint icon="swatches" text="Voice, audiences, colours" href={`/brands/${p.slug}/brand`} cta="Read my brand" />;
  if (id === "results") return p.lessons.length ? (
    <div className="col g4"><span className="xs i3">What your own ads taught Remy — he follows these</span>{p.lessons.map((l) => <span key={l} className="row top g6 xs i2"><Icon name="check" size={11} color="#1F8A5B" style={{ marginTop: 2, flexShrink: 0 }} /><span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{l}</span></span>)}<Link href={`/brands/${p.slug}/creative/insights`} className="nodrag row g4 xs" style={{ color: "var(--blue)", alignSelf: "flex-start" }}>Where these come from<Icon name="arrow-r" size={10} /></Link></div>)
    : <span className="xs i3">Learns once your ads have sold</span>;
  if (id === "character") return s.character ? (
    <div className="row g10">
      <img src={`/api/assets/${s.character.id}?w=480`} alt="" style={{ width: 52, height: 52, borderRadius: 8, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} />
      <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{s.character.name}</span><span className="xs i3" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{s.character.description || (s.character.uploaded ? "Real creator · photo" : "Character sheet")}</span><span className="xs i2">In every picture · same face</span></span>
    </div>) : s.casting ? (
    // Waiting for its person: Iris reads who is on camera, Remy casts someone like them, the brand makes the sheet.
    <div className="col g8">
      {s.casting.state === "ready" && s.casting.preset ? <>
        <span className="row g6 xs w5"><AgentFace kind="builder" size={14} />{s.casting.preset.name} · cast for your brand</span>
        {s.casting.why && <span className="xs i3">{s.casting.why}</span>}
        <span className="xs i2" style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{s.casting.preset.description}</span>
        <button type="button" className="nodrag btn dark sm" style={{ alignSelf: "flex-start" }} onClick={s.castOpen}><Icon name="pencil" size={11} color="#fff" />Check and make the sheet</button>
      </> : s.casting.state === "busy" ? <span className="row g6 xs i2"><Icon name="spinner" size={12} className="spin" />Remy is casting someone like the people in your winning ads…</span>
        : s.casting.state === "reading" ? <span className="row g6 xs i2"><Icon name="spinner" size={12} className="spin" />Iris is reading who is on camera in your winning ads…</span>
        : <>
          <span className="xs i2">The same person in every video</span>
          <button type="button" className="nodrag btn sm" style={{ alignSelf: "flex-start" }} onClick={s.castOpen}><Icon name="user" size={11} />Choose or make one</button>
        </>}
    </div>) : null;
  if (id === "signal") return s.signal ? (
    <div className="col g4">
      <span className="xs i3">{s.signal.data}</span>
      {s.signal.value && <span className="sm w5 tnum" style={{ lineHeight: "18px" }}>{s.signal.value}</span>}
      {(s.signal.evidence ?? []).slice(0, 2).map(([k, v]) => <span key={k} className="row between xs"><span className="i3">{k}</span><span className="i2 tnum">{v}</span></span>)}
      <span className="xs i3">Remy aims every ad at these people</span>
    </div>) : null;
  if (id === "director") return (
    <>
      <Tags />
      <span className="xs i3">For <span className="i1 w5">{p.audience}</span> · one recipe an ad</span>
      <div className="col g4">{s.combos.map((c, i) => { const r = c.rival != null ? s.chosen[c.rival] : null; return (
        <span key={i} className="row g6 xs" style={{ height: 26, padding: "0 8px", borderRadius: 7, background: "var(--tray)" }}>
          <span className="w5 i3 tnum" style={{ width: 34 }}>Ad {i + 1}</span>
          {r ? <span className="row g4" style={{ minWidth: 0, flex: 1 }}><span style={{ width: 16, height: 16, borderRadius: 99, background: COLOR.rivals, color: "#fff", fontSize: 9, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{L(c.rival!)}</span><span className="ell">{r.page}</span></span> : <span className="i3" style={{ flex: 1 }}>Remy’s own angle</span>}
          {c.review != null && <span className="row g4" style={{ color: COLOR.reviews, flexShrink: 0 }}><Icon name="msg" size={10} color={COLOR.reviews} />{c.review + 1}</span>}
          {(() => { const f = s.formatOf(i); return (
            <button type="button" className="nodrag row g4" disabled={s.phase !== "pick"} onClick={() => s.setFormat(i, f === "static" ? "carousel" : f === "carousel" ? "video" : "static")} title={f === "carousel" ? "A carousel of 3 cards — press for a video" : f === "video" ? "An 8-second video — press for a single picture" : "A single picture — press for a carousel of 3 cards"}
              style={{ height: 18, padding: "0 6px", borderRadius: 5, background: f !== "static" ? "var(--ink)" : "#fff", color: f !== "static" ? "#fff" : "var(--ink-2)", boxShadow: f !== "static" ? "none" : "0 0 0 1px var(--line)", fontSize: 10, flexShrink: 0, cursor: s.phase === "pick" ? "pointer" : "default" }}>
              <Icon name={f === "carousel" ? "copy" : f === "video" ? "video" : "image"} size={10} color={f !== "static" ? "#fff" : "var(--ink-2)"} />{f === "carousel" ? "Carousel" : f === "video" ? "Video" : "Image"}</button>); })()}
        </span>); })}</div>
      {s.phase === "pick" && <span className="row between nodrag"><span className="xs i3">Ads to make</span><div className="seg">{[2, 3, 4, 6].map((k) => <button key={k} type="button" className={`o${s.n === k ? " on" : ""}`} style={{ height: 22, padding: "0 8px" }} onClick={() => s.setCount(k)}>{k}</button>)}</div></span>}
    </>);
  // the ads: one tile a picture — a carousel shows each card, a video one tall tile that plays once it is cut
  const KIND = (i: number) => s.formatOf(i);
  type Tile = { key: string; ad: number; kind: Format; card: number | null; draws: Draw[] };
  const order = [...new Set(s.draws.map((d) => d.adId))];
  const tiles: Tile[] = s.draws.length
    ? order.flatMap((adId, a): Tile[] => {
      const ds = s.draws.filter((d) => d.adId === adId), kind: Format = ds.some((d) => d.video) ? "video" : ds.some((d) => d.card != null) ? "carousel" : "static";
      return kind === "video" ? [{ key: adId, ad: a + 1, kind, card: null, draws: ds }] : ds.map((d) => ({ key: `${adId}:${d.card ?? "-"}`, ad: a + 1, kind, card: d.card ?? null, draws: [d] }));
    })
    : s.combos.flatMap((_, i) => (KIND(i) === "carousel" ? [0, 1, 2] : [null]).map((card) => ({ key: `slot${i}:${card ?? "-"}`, ad: i + 1, kind: KIND(i), card, draws: [] })));
  const anyVideo = tiles.some((t) => t.kind === "video");
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, alignItems: "start" }}>
        {tiles.map((t) => {
          const x = t.draws[0], film = t.kind === "video" ? s.films[t.draws[0]?.adId ?? ""] : undefined;
          const shown = t.kind === "video" ? t.draws.find((d) => d.image)?.image : x?.image;
          const state = t.kind === "video"
            ? (film?.state ?? (t.draws.length ? (t.draws.some((d) => d.state === "fail") ? "fail" : t.draws.every((d) => d.state === "done") ? "film" : "draw") : null))
            : x?.state ?? (s.phase === "write" ? "draw" : null);
          const note = t.kind === "video" ? (film?.state === "film" ? `Filming ${film.got ?? 0}/${film.of ?? BEATS}` : film?.state === "cut" ? "Cutting…" : t.draws.length && !film ? `Frames ${t.draws.filter((d) => d.state === "done").length}/${t.draws.length}` : null) : x?.state === "fix" ? `Otto: redraw ${x.tries ?? 1}/${REDRAWS}${x.check?.scores ? ` · ${totalOf(x.check.scores)}` : ""}` : null;
          return (
            <div key={t.key} className="col" style={{ borderRadius: 8, overflow: "hidden", boxShadow: "0 0 0 1px var(--line)" }}>
              <span style={{ aspectRatio: t.kind === "video" ? "9 / 16" : t.card != null ? "1 / 1" : "4 / 5", background: t.kind === "video" && film?.video ? "#121212" : "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", position: "relative", border: state ? undefined : "1px dashed var(--line-2)" }}>
                {film?.video ? <video src={film.video} poster={shown ? `${shown}?w=480` : undefined} muted loop playsInline autoPlay style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  : shown ? <img src={`${shown}?w=480`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", opacity: x?.state === "fix" || (t.kind === "video" && film?.state !== "done") ? 0.55 : 1 }} />
                  : state === "fail" ? <Icon name="warning-circle" size={16} color="#C8423B" /> : state ? <Icon name="spinner" size={16} className="spin" color="#8B8883" /> : <Icon name={t.kind === "video" ? "video" : "image"} size={16} color="#C9C5BF" />}
                {note && <span className="xs w5 tnum row g4" style={{ position: "absolute", padding: "3px 6px", borderRadius: 6, background: "#fff", fontSize: 10 }}>{t.kind === "video" && <Icon name="spinner" size={9} className="spin" />}{note}</span>}
                {t.kind === "video" && film?.video && <span style={{ position: "absolute", left: 4, top: 4, width: 16, height: 16, borderRadius: 5, background: "rgba(18,18,18,.65)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={8} weight="fill" color="#fff" /></span>}
              </span>
              <span className="row between" style={{ padding: "4px 6px", fontSize: 10 }}><span className="i3 row g4">Ad {t.ad}{t.card != null && <><Icon name="copy" size={9} />{t.card + 1}/3</>}{t.kind === "video" && <><Icon name="video" size={9} />{BEATS * BEAT_SECONDS + 3}s</>}</span>
                {t.kind === "video" ? (film?.state === "done" ? <span className="w5" style={{ color: "var(--green)" }}>cut</span> : state === "fail" ? <span style={{ color: "var(--red)" }} title={film?.error ?? t.draws.find((d) => d.error)?.error}>failed</span> : null)
                  : x?.state === "done" && x.check?.scores ? <span className="tnum w5" style={{ color: passes(x.check) ? "var(--green)" : "var(--amber)" }}>{totalOf(x.check.scores)}</span> : x?.state === "fail" ? <span style={{ color: "var(--red)" }} title={x.error}>failed</span> : x?.state === "done" ? <span className="i3">drawn</span> : null}</span>
            </div>); })}
      </div>
      <span className="xs i3">{s.phase === "done" ? "Waiting for your yes on the campaign" : anyVideo ? `Videos: ${BEATS} beats of ${BEAT_SECONDS} s, captions and an end card · 9:16` : "4:5 feed · Otto redraws under 85, up to 3 times"}</span>
      {s.phase === "done" && <button type="button" className="nodrag btn dark sm" onClick={s.review}>Review them in the campaign<Icon name="arrow-r" size={11} color="#fff" /></button>}
    </>);
}

function Hint({ icon, text, onClick, href, cta }: { icon: IconName; text: string; onClick?: () => void; href?: string; cta?: string }) {
  const inner = <><Icon name={icon} size={14} color="#B5B2AC" /><span className="xs i3" style={{ flex: 1 }}>{text}</span>{cta && <span className="xs w5" style={{ color: "var(--blue)" }}>{cta}</span>}</>;
  const st: React.CSSProperties = { padding: "10px", borderRadius: 8, border: "1px dashed var(--line-2)", textAlign: "left", alignItems: "flex-start" };
  return href ? <Link href={href} className="nodrag row g8" style={st}>{inner}</Link> : <button type="button" className="nodrag row g8" style={st} onClick={onClick}>{inner}</button>;
}
/** A competitor ad in miniature: its picture, or its first words when only the words are known. */
function MiniAd({ r, letter, d, onOpen }: { r: RivalPick; letter: string; d?: Decoded | "fail"; onOpen: () => void }) {
  const [bad, setBad] = useState(false);
  return (
    <button type="button" className="nodrag" onClick={onOpen} title={`${r.page}${r.days != null ? ` · ran ${r.days} days` : ""} — see how Iris decoded it`} style={{ position: "relative", aspectRatio: "4 / 5", borderRadius: 6, overflow: "hidden", background: "#fff", boxShadow: `0 0 0 1px var(--line)`, padding: 0, cursor: "pointer" }}>
      {(r.asset || r.image) && !bad ? <img src={r.asset ? `/api/assets/${r.asset}?w=480` : r.image!} alt="" onError={() => setBad(true)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        : <span style={{ display: "-webkit-box", WebkitLineClamp: 5, WebkitBoxOrient: "vertical", overflow: "hidden", padding: "16px 5px 0", fontSize: 8.5, lineHeight: "11px", fontWeight: 600, color: "var(--ink-2)" }}>{r.text}</span>}
      <span style={{ position: "absolute", left: 3, top: 3, width: 14, height: 14, borderRadius: 99, background: COLOR.rivals, color: "#fff", fontSize: 8.5, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>{letter}</span>
      {r.days != null && <span style={{ position: "absolute", right: 3, bottom: 3, padding: "0 3px", borderRadius: 3, background: "rgba(18,18,18,.75)", color: "#fff", fontSize: 8, lineHeight: "12px" }}>{r.days}d</span>}
      {!d ? <span style={{ position: "absolute", right: 3, top: 3, width: 14, height: 14, borderRadius: 99, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="spinner" size={9} className="spin" /></span>
        : d !== "fail" && <span style={{ position: "absolute", right: 3, top: 3, width: 14, height: 14, borderRadius: 99, background: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={9} color="#fff" /></span>}
    </button>);
}

function PipeEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<PipeEdgeT>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const c = data?.off ? "#D9D6D1" : data?.color ?? "#C9C5BF";
  return <>
    <BaseEdge id={id} path={path} style={{ stroke: c, strokeWidth: data?.off ? 1.3 : 2, strokeDasharray: data?.off ? "4 5" : undefined, strokeLinecap: "round", opacity: data?.flow && !data.off ? 0.35 : 1 }} />
    {data?.flow && !data.off && <>
      <path d={path} fill="none" stroke={data.color} strokeWidth={2.4} strokeLinecap="round" className="wire-flow" style={{ pointerEvents: "none" }} />
      <circle r={4} fill={data.color} style={{ pointerEvents: "none" }}><animateMotion dur="1.3s" repeatCount="indefinite" path={path} /></circle>
    </>}
  </>;
}
const nodeTypes = { pipe: PipeNode };
const edgeTypes = { pipe: PipeEdge };

// ---------------------------------------------------------------- pickers
const tint = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 45% 92%)`; };
/** A competitor ad as it ran: who ran it, its words, its picture when Kaviar has one, and how long they kept paying for it. */
/** The ad's picture or video at its own shape, the way it ran (a Pinterest-style column keeps each one whole). A link that won't load shows a plain tile. */
function AdMedia({ r }: { r: RivalPick }) {
  // A carousel whose cover won't load shows its next card instead.
  const pics = r.asset ? [`/api/assets/${r.asset}?w=480`] : [...new Set([r.image, ...(r.cards ?? [])].filter((u): u is string => Boolean(u)))];
  const [at, setAt] = useState(0);
  const bad = at >= pics.length && !r.video, setBad = () => setAt((n) => n + 1);
  const src = pics[at] ?? null;
  const box = { display: "block", width: "100%", height: "auto", borderRadius: 8 } as const;
  if (bad || (!src && !r.video)) return r.kind === "text" ? null : (
    <span style={{ ...box, aspectRatio: "1 / 1", background: tint(r.page), display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name={r.kind === "video" ? "play" : "image"} size={22} color="rgba(18,18,18,.35)" /></span>);
  return (
    <span style={{ position: "relative", display: "block" }}>
      {r.video && !r.asset ? <video src={r.video} poster={r.image ?? undefined} muted loop playsInline preload="none" onError={() => setBad()} onMouseEnter={(e) => void e.currentTarget.play().catch(() => undefined)} onMouseLeave={(e) => e.currentTarget.pause()} style={{ ...box, background: "#121212", minHeight: 120 }} />
        : <img key={src} src={src!} alt="" loading="lazy" onError={setBad} style={box} />}
      {r.kind === "video" && <span style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", width: 38, height: 38, borderRadius: 99, background: "rgba(18,18,18,.45)", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}><Icon name="play" size={15} weight="fill" color="#fff" /></span>}
      {r.kind === "carousel" && <span style={{ position: "absolute", right: 8, top: 8, padding: "2px 6px", borderRadius: 6, background: "rgba(18,18,18,.6)", color: "#fff", display: "flex", alignItems: "center", gap: 4, fontSize: 10, pointerEvents: "none" }}><Icon name="copy" size={10} color="#fff" />{r.cards?.length ? `${r.cards.length} cards` : "Carousel"}</span>}
    </span>);
}
/**
 * A Pinterest-style grid: as many columns as fit, each ad placed left to right in order (so the longest-running read across the top),
 * every column stacking its own ads with no holes.
 */
function Masonry({ min = 210, gap = 12, children }: { min?: number; gap?: number; children: React.ReactNode[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setCols(Math.max(1, Math.floor((e.contentRect.width + gap) / (min + gap)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min, gap]);
  const lanes = Array.from({ length: cols }, () => [] as React.ReactNode[]);
  children.forEach((c, i) => lanes[i % cols].push(c));
  return <div ref={ref} className="row" style={{ gap, alignItems: "flex-start" }}>{lanes.map((l, i) => <div key={i} className="col" style={{ flex: 1, minWidth: 0, gap }}>{l}</div>)}</div>;
}
const hostOf = (u: string | null | undefined) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : null; } catch { return null; } };

/** A competitor ad as it ran, the way Foreplay shows one: who ran it and for how long, its words, its picture or video at its own shape, and where it sends people. */
function AdCard({ r, letter, on, disabled, onClick }: { r: RivalPick; letter: string | null; on: boolean; disabled: boolean; onClick: () => void }) {
  const host = hostOf(r.link);
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="col g8" style={{ width: "100%", textAlign: "left", padding: "10px 10px 8px", borderRadius: 12, background: "#fff", boxShadow: on ? "0 0 0 2px var(--ink), 0 8px 20px rgba(18,18,18,.08)" : "0 0 0 1px var(--line)", opacity: disabled ? 0.45 : 1, position: "relative" }}>
      <span className="row g8" style={{ minWidth: 0 }}>
        <span style={{ width: 24, height: 24, borderRadius: 99, background: on ? "var(--ink)" : tint(r.page), display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10.5, fontWeight: 700, color: on ? "#fff" : "var(--ink-2)", flexShrink: 0 }}>{on ? letter : r.page.slice(0, 1).toUpperCase()}</span>
        <span className="sm w5 ell fill" style={{ minWidth: 0 }}>{r.page}</span>
        {r.days != null && <span className="row g4 xs w5 tnum" title={`${r.running ? "Still running" : "Ran"} ${r.days} days`} style={{ flexShrink: 0, color: r.proven ? "var(--green)" : "var(--ink-3)" }}><span style={{ width: 6, height: 6, borderRadius: 99, background: r.running ? "var(--green)" : "var(--line-2)" }} />{r.days.toLocaleString("en-US")}D</span>}
      </span>
      {r.text && <span style={{ fontSize: 12.5, lineHeight: "17px", color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word" }}>{r.text}</span>}
      <AdMedia r={r} />
      {r.tags && (r.tags.content.length > 0 || r.tags.emotions.length > 0) && <span className="row g4" style={{ flexWrap: "wrap" }}>
        {r.tags.content.map((t) => <span key={t} className="xs" style={{ padding: "1px 7px", borderRadius: 99, background: "var(--tray)", color: "var(--ink-2)" }}>{t}</span>)}
        {r.tags.emotions.slice(0, 2).map((t) => <span key={t} className="xs" style={{ padding: "1px 7px", borderRadius: 99, boxShadow: "inset 0 0 0 1px var(--line)", color: "var(--ink-3)" }}>{t}</span>)}
      </span>}
      {(host || r.title) && <span className="col" style={{ padding: "6px 8px", borderRadius: 8, background: "var(--tray)", minWidth: 0 }}>
        {host && <span className="ell" style={{ fontSize: 10, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--ink-3)" }}>{host}</span>}
        {r.title && <span className="xs w5 ell">{r.title}</span>}
      </span>}
      <span className="row between xs i3" style={{ minWidth: 0 }}>
        <span className="ell">{sourceOf(r) === "yours" ? "Your screenshot" : r.kind === "video" ? "Video" : r.kind === "carousel" ? `Carousel${r.cards?.length ? ` · ${r.cards.length} cards` : ""}` : r.kind === "text" ? "Text" : "Image"}</span>
        <Icon name={r.kind === "video" ? "play" : r.kind === "carousel" ? "copy" : r.kind === "text" ? "file" : "image"} size={12} color="var(--ink-3)" />
      </span>
    </button>);
}

/** One competitor ad as Iris decoded it: the idea, the camera, the edit and the layout — what Remy builds the new ad's structure on. */
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const region = (c: string) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c) ?? c; } catch { return c; } };
/** Meta's Ad Library record of a competitor ad: who it reached in the EU and UK, where, what was targeted, who paid. */
function LibRecord({ m }: { m: LibInfo }) {
  if (!m.match) return <span className="row g6 xs i3" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}><Icon name="minus" size={11} />Not listed — it ran outside the EU and UK, where Meta shares no numbers</span>;
  const cell = (k: string, v: React.ReactNode) => <div className="col g2" style={{ padding: "8px 10px", borderRadius: 8, background: "var(--tray)", minWidth: 0 }}><span className="xs i3">{k}</span><span className="sm w5 ell">{v}</span></div>;
  const t = m.target;
  return (
    <div className="col g8" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}>
      <span className="xs i3">{m.match === "ad" ? "This ad" : "The same words on their Pages"}{m.copies > 1 ? ` · ${m.copies} copies` : ""}</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
        {cell("Reached · EU and UK", m.reach != null ? <span className="tnum">{big(m.reach)}</span> : "—")}
        {cell("Biggest group", m.audience ? <>{m.audience.top} <span className="i3 tnum">{Math.round(m.audience.topShare * 100)}%</span></> : "—")}
        {cell("Women", m.audience ? <span className="tnum">{Math.round(m.audience.women * 100)}%</span> : "—")}
        {cell("Where", m.countries.length ? m.countries.slice(0, 3).map((c) => region(c.code)).join(", ") : "—")}
        {cell("Targeted", t ? [t.ages, t.gender && t.gender.toLowerCase() !== "all" ? t.gender.toLowerCase() : null].filter(Boolean).join(" · ") || "Everyone" : "—")}
        {cell("Ran", m.days != null ? <span className="tnum">{m.days.toLocaleString("en-US")} days{m.stop ? "" : " · live"}</span> : "—")}
      </div>
      {m.audience && m.audience.ages.length > 1 && <div className="row g4" style={{ alignItems: "flex-end", height: 44 }}>{m.audience.ages.map((a) => (
        <span key={a.age} className="col g2" style={{ flex: 1, alignItems: "center" }} title={`${a.age}: ${Math.round(a.share * 100)}%`}><span style={{ width: "100%", height: Math.max(2, Math.round(a.share * 90)), maxHeight: 30, borderRadius: 3, background: COLOR.rivals, opacity: 0.75 }} /><span className="tnum i3" style={{ fontSize: 9.5 }}>{a.age}</span></span>))}</div>}
      {m.payer && <span className="xs i3 ell">Paid by {m.payer}</span>}
    </div>);
}
function DecodeSheet({ r, d, m, onAgain, onClose }: { r: RivalPick; d?: Decoded | "fail"; m?: LibInfo | null; onAgain: () => void; onClose: () => void }) {
  const row = (k: string, v: string | null | undefined) => (v && !/^(not visible|none|n\/a)\.?$/i.test(v.trim()) ? (
    <div key={k} className="row top g12" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}><span className="xs i3" style={{ width: 78, flexShrink: 0, paddingTop: 2 }}>{k}</span><span className="sm fill" style={{ lineHeight: "19px" }}>{v}</span></div>) : null);
  const part = (t: string, kids: React.ReactNode) => <div className="col"><span className="xs w5 i2" style={{ paddingBottom: 6, textTransform: "uppercase", letterSpacing: ".05em" }}>{t}</span>{kids}</div>;
  const ok = d && d !== "fail" ? d : null;
  return (
    <Modal icon={<AgentFace kind="analyst" size={18} mood={d ? "happy" : "focus"} />} title={`${r.page} · decoded`} sub={ok ? `Iris read ${ok.seen}` : d === "fail" ? "Iris couldn’t read it" : "Iris is reading it…"} onClose={onClose} width={1000}
      footer={<><span className="xs i3" style={{ marginRight: "auto" }}>Remy takes the structure, camera and edit — never the words</span>
        <button type="button" className="btn" disabled={!d} onClick={onAgain}><Icon name="repeat" size={12} />Decode again</button><button type="button" className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="row top g20">
        <div className="col g8" style={{ width: 280, flexShrink: 0 }}>
          {r.video && !r.asset ? <video src={r.video} poster={r.image ?? undefined} controls playsInline preload="metadata" style={{ width: "100%", borderRadius: 10, background: "#121212" }} /> : <AdMedia r={r} />}
          <span className="row g6 xs i3">{r.days != null && <span className="tnum" style={{ color: r.proven ? "var(--green)" : undefined }}>{r.running ? "Running" : "Ran"} {r.days.toLocaleString("en-US")} days</span>}<span>· {r.kind === "video" ? "Video" : r.kind === "carousel" ? "Carousel" : r.kind === "text" ? "Text" : "Image"}</span></span>
          {r.text && <span className="xs i2" style={{ display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{r.text}</span>}
        </div>
        <div className="col g18 fill" style={{ maxHeight: "66vh", overflowY: "auto", minWidth: 0, paddingRight: 4 }}>
          {!d ? <div className="col g8" style={{ padding: "60px 0", alignItems: "center" }}><Icon name="spinner" size={18} className="spin" /><span className="sm i2">{r.kind === "video" ? "Watching the video — frames, cuts and what it says" : "Reading the ad"}</span></div>
            : !ok ? <div className="col g8" style={{ padding: "60px 0", alignItems: "center" }}><span className="sm i2">Iris couldn’t read this ad</span><button type="button" className="btn sm" onClick={onAgain}>Try again</button></div>
            : <>
              {m && part("Who it reached", <LibRecord m={m} />)}
              {r.tags && part("Tags", <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                {([["Content", r.tags.content.join(", ")], ["Emotions", r.tags.emotions.join(", ")], ["Persona", r.tags.persona], ["Niche", r.tags.niches.join(", ")], ["Category", r.tags.category], ["Market", r.tags.market]] as const).filter(([, v]) => v).map(([k, v]) => (
                  <div key={k} className="col g2" style={{ padding: "8px 10px", borderRadius: 8, background: "var(--tray)", minWidth: 0 }}><span className="xs i3">{k}</span><span className="sm w5 ell" title={v ?? undefined}>{v}</span></div>))}
                {r.tags.targeting && <span className="xs i2" style={{ gridColumn: "1 / -1" }}>{r.tags.targeting}</span>}
              </div>)}
              {part("Idea", <>{row("Angle", ok.angle)}{row("Hook", ok.hook)}{row("Audience", ok.audience)}{row("Proof", ok.proof)}{row("Why it ran", ok.why)}</>)}
              {part("Camera", <>{row("Shot", ok.camera.shot)}{row("Angle", ok.camera.angle)}{row("Light", ok.camera.light)}{row("Set", ok.camera.setting)}{row("Talent", ok.camera.talent)}{row("Movement", ok.camera.movement)}</>)}
              {part("Edit", <>
                {ok.edit.beats.length > 0 && <div className="col g6" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>{ok.edit.beats.map((b, i) => (
                  <div key={i} className="row top g10"><span className="xs w5 tnum" style={{ minWidth: 62, padding: "1px 6px", borderRadius: 5, background: "var(--tray)", textAlign: "center", flexShrink: 0 }}>{b.at}</span><span className="sm fill" style={{ lineHeight: "19px" }}>{b.what}</span></div>))}</div>}
                {row("Pace", ok.edit.pace)}{row("On screen", ok.edit.text)}{row("Sound", ok.edit.sound)}</>)}
              {part("Layout", row("Where", ok.layout))}
              {ok.borrow.length > 0 && part("Remy takes", <div className="col g6" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>{ok.borrow.map((b, i) => <span key={i} className="row top g8 sm"><Icon name="check" size={13} color="var(--green)" style={{ marginTop: 3, flexShrink: 0 }} />{b}</span>)}</div>)}
            </>}
        </div>
      </div>
    </Modal>);
}

/** Where a competitor ad came from: Foreplay, Meta's own Ad Library, or a screenshot the brand added. */
type Source = "foreplay" | "meta" | "yours";
const sourceOf = (r: { id: string }): Source => (r.id.startsWith("asset:") ? "yours" : r.id.startsWith("fp:") ? "foreplay" : "meta");
function RivalPicker({ slug, rivals, picked, onPick, onAdd, onClose }: { slug: string; rivals: RivalPick[]; picked: string[]; onPick: (v: string[]) => void; onAdd: (r: RivalPick) => void; onClose: () => void }) {
  const proven = rivals.filter((r) => r.proven).length;
  const [only, setOnly] = useState(proven > 0);
  const [who, setWho] = useState<string | null>(null);
  const [kind, setKind] = useState<RivalPick["kind"] | null>(null);
  const [content, setContent] = useState<string | null>(null); // the kind of content: Testimonial, UGC, Promotion…
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const pages = [...new Set(rivals.map((r) => r.page))];
  const base0 = rivals.filter((r) => (!only || r.proven || r.id.startsWith("asset:") || picked.includes(r.id)) && (!who || r.page === who));
  const base = base0;
  const kinds = (["image", "video", "carousel", "text"] as const).map((k) => [k, base.filter((r) => r.kind === k).length] as const).filter(([, c]) => c > 0);
  const typed = base.filter((r) => !kind || r.kind === kind);
  const contents = [...typed.reduce((m, r) => { for (const t of r.tags?.content ?? []) m.set(t, (m.get(t) ?? 0) + 1); return m; }, new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 7);
  const list = typed.filter((r) => !content || r.tags?.content.includes(content)).slice(0, 150);
  const toggle = (id: string) => onPick(picked.includes(id) ? picked.filter((v) => v !== id) : picked.length >= MAX_RIVALS ? picked : [...picked, id]);
  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("file", f); fd.set("competitor", "");
    const r = await addRivalShot(slug, fd).catch((e: Error) => ({ error: e.message, id: undefined }));
    setBusy(false);
    if (r.error || !r.id) { setErr(r.error ?? "Couldn’t add it"); return; }
    onAdd({ id: r.id, page: "Added by you", text: "", title: null, days: null, running: false, reach: null, asset: r.id.slice(6), kind: "image", proven: false });
  };
  return (
    <Modal icon={<Icon name="megaphone" size={16} color={COLOR.rivals} />} title="Winning competitor ads" sub="Ads competitors kept paying for — longest-running first. Pick up to four." onClose={onClose} width={1080}
      footer={<><button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()} style={{ marginRight: "auto" }}>{busy ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="upload" size={12} />}Add a screenshot</button>
        <span className="xs i3 tnum">{picked.length} of {MAX_RIVALS} picked</span><button type="button" className="btn dark" onClick={onClose}>Done</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></>}>
      <div className="col g12">
        <div className="row g8" style={{ flexWrap: "wrap" }}>
          {proven > 0 && <div className="seg">{([[true, `Ran 30+ days · ${proven}`], [false, `All · ${rivals.length}`]] as const).map(([v, t]) => <button key={t} type="button" className={`o${only === v ? " on" : ""}`} onClick={() => setOnly(v)}>{t}</button>)}</div>}
          <span style={{ width: 1, height: 20, background: "var(--line)" }} />
          {[null, ...pages].map((pg) => <button key={pg ?? "all"} type="button" className="chip" style={{ height: 28, ...(who === pg ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : {}) }} onClick={() => setWho(pg)}>{pg ?? "Every brand"}</button>)}
          <span className="fill" />
        {kinds.length > 1 && <div className="seg">
          {([[null, "Every type", base.length], ...kinds.map(([k, c]) => [k, k === "image" ? "Image" : k === "video" ? "Video" : k === "carousel" ? "Carousel" : "Text", c] as const)] as const).map(([k, t, c]) => (
            <button key={t} type="button" className={`o${kind === k ? " on" : ""}`} onClick={() => setKind(k)}>
              {k && <Icon name={k === "video" ? "play" : k === "carousel" ? "copy" : k === "text" ? "file" : "image"} size={11} />}{t}<span className="tnum i3" style={{ marginLeft: 4 }}>{c}</span></button>))}
        </div>}
        </div>
        {contents.length > 0 && <div className="row g6" style={{ flexWrap: "wrap" }}>
          {([[null, "Any content", typed.length], ...contents.map(([t, c]) => [t, t, c] as const)] as const).map(([k, t, c]) => (
            <button key={t} type="button" className="chip" style={{ height: 26, ...(content === k ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : {}) }} onClick={() => setContent(k)}>{t}<span className="tnum" style={{ marginLeft: 4, opacity: 0.6 }}>{c}</span></button>))}
        </div>}
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
        {list.length === 0 ? <div className="col g6" style={{ padding: "30px 0", alignItems: "center" }}><span className="sm i2">No competitor ads yet</span><Link className="btn sm" href={`/brands/${slug}/competitors`}>Read your competitors’ ads<Icon name="arrow-r" size={11} /></Link></div>
          : <div style={{ maxHeight: "62vh", overflowY: "auto", padding: 2 }}><Masonry>
            {list.map((r) => { const at = picked.indexOf(r.id); return <AdCard key={r.id} r={r} letter={at >= 0 ? L(at) : null} on={at >= 0} disabled={at < 0 && picked.length >= MAX_RIVALS} onClick={() => toggle(r.id)} />; })}
          </Masonry></div>}
      </div>
    </Modal>);
}

/** One review or need on one line of source: its words, where it came from (opened by the arrow), and what Remy may do with it. */
function QuoteRow({ q, i, on, onClick, disabled, onRemove }: { q: Quote; i?: number; on?: boolean; onClick?: () => void; disabled?: boolean; onRemove?: () => void }) {
  const tp = /trustpilot/i.test(q.source);
  return (
    <div role={onClick ? "button" : undefined} tabIndex={onClick && !disabled ? 0 : undefined} aria-pressed={onClick ? Boolean(on) : undefined}
      onClick={disabled ? undefined : onClick} onKeyDown={(e) => { if (onClick && !disabled && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onClick(); } }}
      className="row top g10" style={{ width: "100%", padding: "10px 12px", borderRadius: 10, background: on || i != null ? "#fff" : "var(--tray)", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)", opacity: disabled ? 0.45 : 1, cursor: onClick && !disabled ? "pointer" : "default" }}>
      {i != null ? <span className="tnum xs w5" style={{ width: 18, height: 18, marginTop: 1, borderRadius: 99, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: COLOR.reviews }}>{i + 1}</span>
        : <span style={{ width: 18, height: 18, marginTop: 1, borderRadius: 5, flexShrink: 0, background: on ? "var(--ink)" : "#fff", boxShadow: on ? "none" : "inset 0 0 0 1.5px var(--line-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>{on && <Icon name="check" size={11} color="#fff" />}</span>}
      <span className="col g4 fill" style={{ minWidth: 0 }}>
        <span className="sm" style={{ lineHeight: "19px" }}>{q.kind === "need" ? q.text : `“${q.text}”`}</span>
        <span className="row g6 xs i3" style={{ minWidth: 0, whiteSpace: "nowrap" }}>
          {q.stars ? <span style={{ color: tp ? "#00B67A" : "#B7791F", flexShrink: 0 }}>{"★".repeat(Math.round(q.stars))}</span> : null}
          {tp && <TpMark size={11} />}
          <span className="ell" style={{ minWidth: 0 }}>{q.source}</span>
          {q.kind === "need" ? <span style={{ padding: "0 6px", borderRadius: 4, background: "var(--blue-bg)", color: "var(--blue)", flexShrink: 0 }} title="Something competitors’ buyers want — your ad answers it, never naming them">Need</span>
            : !q.quotable ? <span style={{ padding: "0 6px", borderRadius: 4, background: "var(--amber-bg)", color: "var(--amber)", flexShrink: 0 }} title="A public site’s review: Remy uses its point in the ad’s own words, never quotes it">Point only</span>
            : <span style={{ padding: "0 6px", borderRadius: 4, background: "var(--green-bg)", color: "var(--green)", flexShrink: 0 }} title="Your own customer’s words — the ad may quote them">Quotable</span>}
        </span>
      </span>
      {q.url && <a href={q.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="btn quiet sm ic" aria-label="Open where it was said" title="Open where it was said"><Icon name="external" size={11} /></a>}
      {onRemove && <button type="button" className="btn quiet sm ic" aria-label="Remove" onClick={(e) => { e.stopPropagation(); onRemove(); }}><Icon name="x" size={11} /></button>}
    </div>);
}

/** One competitor however its name was written: "ANUA_Global", "Anua" and "anua official" are the same brand — the shortest name is kept. */
const brandKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(global|official|store|shop|usa|us|uk|kr|korea|beauty)+$/g, "") || n.toLowerCase();
const sameBrands = (names: string[]) => {
  const by = new Map<string, string>();
  for (const n of names) { const k = brandKey(n), had = by.get(k); if (!had || n.length < had.length) by.set(k, n); }
  return by;
};

type ReviewTab = "picked" | "store" | "web" | "buyers" | "paste";
/**
 * What customers say, found for the brand: Kaviar reads the reviews on its own product pages (whatever review app the store uses) and
 * searches the public web — Trustpilot, Amazon, Reddit and others. The store's reviews are quoted word for word; a public site's review
 * lends its point, said in the ad's own words. The brand can also learn what competitors' buyers want, or paste its own.
 */
function ReviewPicker({ slug, planKey, reviews, onChange, onClose, competitors, preset }: { slug: string; planKey: string; reviews: Quote[]; onChange: (v: Quote[]) => void; onClose: () => void; competitors: string[]; preset: string[] }) {
  const names = useMemo(() => sameBrands(competitors), [competitors]);
  const brands = [...names.values()];
  const [tab, setTab] = useState<ReviewTab>(reviews.length ? "picked" : "store");
  const [draft, setDraft] = useState("");
  const [found, setFound] = useState<{ store: Quote[]; web: Quote[]; app: string | null; trustpilot: { ready: boolean; found: boolean; reviews: number | null; score: number | null } | null } | null>(null);
  const [who, setWho] = useState<string[]>(() => [...new Set((preset.length ? preset : competitors).map((n) => names.get(brandKey(n)) ?? n))].slice(0, 3));
  const [needs, setNeeds] = useState<Quote[] | null>(null);
  const [learning, setLearning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const learn = () => { setLearning(true); setErr(null); learnFromCompetitors(slug, planKey, who).then((r) => { setNeeds(r.needs); if (r.error) setErr(r.error); }).catch((e: Error) => setErr(e.message)).finally(() => setLearning(false)); };
  const has = (q: Quote) => reviews.some((x) => x.text === q.text);
  const full = reviews.length >= MAX_REVIEWS;
  const toggle = (q: Quote) => onChange(has(q) ? reviews.filter((x) => x.text !== q.text) : full ? reviews : [...reviews, q]);
  const add = () => { const more = splitReviews(draft).map((text) => ({ text, source: "Pasted", quotable: true })); if (!more.length) return; onChange([...reviews, ...more.filter((v) => !has(v))].slice(0, MAX_REVIEWS)); setDraft(""); setTab("picked"); };
  const find = () => { setBusy(true); setErr(null); findReviewsFor(slug, planKey).then((r) => { if (r.error) setErr(r.error); setFound({ store: r.store, web: r.web, app: r.app, trustpilot: r.trustpilot }); }).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false)); };
  const list = (qs: Quote[]) => qs.map((q) => <QuoteRow key={q.text} q={q} on={has(q)} disabled={!has(q) && full} onClick={() => toggle(q)} />);
  const empty = (t: string) => <span className="xs i3" style={{ padding: "18px 2px", textAlign: "center" }}>{t}</span>;
  const finder = (
    <div className="row g10" style={{ padding: "12px 14px", borderRadius: 12, background: "var(--tray)" }}>
      <AgentFace kind="analyst" size={26} mood={busy ? "focus" : "happy"} />
      <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{busy ? "Iris is looking…" : "Iris finds them"}</span><span className="xs i3 ell">Product pages · Trustpilot · Amazon · Reddit</span></span>
      <button type="button" className="btn dark sm" disabled={busy} onClick={find}>{busy ? <Icon name="spinner" size={12} className="spin" color="#fff" /> : <Icon name="search" size={12} color="#fff" />}{found ? "Look again" : "Find reviews"}</button>
    </div>);
  const TABS: [ReviewTab, string, number | null][] = [["picked", "Picked", reviews.length], ["store", "Your store", found ? found.store.length : null], ["web", "Web", found ? found.web.length : null], ["buyers", "Competitors’ buyers", needs ? needs.length : null], ["paste", "Paste", null]];
  return (
    <Modal icon={<Icon name="msg" size={16} color={COLOR.reviews} />} title="What customers say" sub="Real customers only" onClose={onClose} width={720}
      footer={<><span className="xs i3 tnum" style={{ marginRight: "auto" }}>{reviews.length} of {MAX_REVIEWS} picked</span><button type="button" className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="col g12">
        <div className="seg" style={{ alignSelf: "flex-start", flexWrap: "wrap" }}>{TABS.map(([k, t, c]) => (
          <button key={k} type="button" className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{k === "web" && <TpMark size={11} />}{t}{c != null && <span className="tnum i3" style={{ marginLeft: 4 }}>{c}</span>}</button>))}</div>
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
        <div className="col g8" style={{ height: "52vh", overflowY: "auto", padding: 2 }}>
          {tab === "picked" && (reviews.length ? reviews.map((q, i) => <QuoteRow key={q.text} q={q} i={i} onRemove={() => onChange(reviews.filter((x) => x.text !== q.text))} />)
            : <div className="col g10" style={{ padding: "24px 0", alignItems: "center" }}><span className="sm i2">Nothing picked yet</span>
              <div className="row g6"><button type="button" className="btn sm" onClick={() => setTab("store")}>Find reviews</button><button type="button" className="btn sm" onClick={() => setTab("buyers")}>Competitors’ buyers</button><button type="button" className="btn sm" onClick={() => setTab("paste")}>Paste</button></div></div>)}
          {tab === "store" && <>{finder}{found && (found.store.length ? <><span className="row g6 xs i2 w5"><ShopifyLogo size={11} />{found.app ?? "Your product pages"}</span>{list(found.store)}</>
            : empty(found.app ? `${found.app} loads reviews in the shopper’s browser — paste your best ones` : "No reviews on your product pages"))}</>}
          {tab === "web" && <>{finder}{found && <>
            <span className="row g6 xs i3"><TpMark size={11} />{found.trustpilot?.found ? `Trustpilot · ${found.trustpilot.score ?? "–"} · ${found.trustpilot.reviews ?? 0} reviews` : found.trustpilot?.ready ? "Not on Trustpilot" : "Trustpilot not connected"}</span>
            {found.web.length ? list(found.web) : empty("No public reviews found for this product")}</>}</>}
          {tab === "buyers" && <>
            <div className="row g6" style={{ flexWrap: "wrap", alignItems: "center" }}>
              {brands.map((n) => { const on = who.includes(n); return <button key={n} type="button" className="chip" onClick={() => setWho(on ? who.filter((x) => x !== n) : who.length >= 3 ? who : [...who, n])} style={{ height: 28, ...(on ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : {}) }}>{on && <Icon name="check" size={11} color="#fff" />}{n}</button>; })}
              {!brands.length && <span className="xs i3">Pick competitor ads first</span>}
              <button type="button" className="btn dark sm" style={{ marginLeft: "auto" }} disabled={learning || !who.length} onClick={learn}>{learning ? <Icon name="spinner" size={12} className="spin" color="#fff" /> : <Icon name="search" size={12} color="#fff" />}{learning ? "Reading…" : needs ? "Look again" : "What they want"}</button>
            </div>
            {needs ? (needs.length ? list(needs) : empty("Nothing found about their buyers")) : empty("What their buyers praise, complain about and still want — never named in your ads")}
          </>}
          {tab === "paste" && <>
            <textarea className="input" value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} placeholder={"One review per line"} style={{ height: "auto", padding: "8px 10px", resize: "vertical", font: "inherit" }} />
            <button type="button" className="btn dark sm" style={{ alignSelf: "flex-start" }} disabled={!splitReviews(draft).length || full} onClick={add}><Icon name="plus" size={12} color="#fff" />Add {splitReviews(draft).length || ""}</button></>}
        </div>
      </div>
    </Modal>);
}

/** The director's five parts, each opening what it will be for these ads — before Remy writes, what he will work from; after, what he wrote. */
function Tags() {
  const s = useApi(), p = s.props, [open, setOpen] = useState<string | null>(null);
  const c = s.plan?.concepts ?? [];
  const body: Record<string, React.ReactNode> = {
    Audience: <>{s.plan?.audience ? <span>{s.plan.audience}</span> : <span>For <b>{p.audience}</b></span>}
      {p.identity?.audiences.length ? <span className="col g2" style={{ marginTop: 4 }}>{p.identity.audiences.slice(0, 4).map((a) => <span key={a.name} className="i3"><b className="i2">{a.name}</b>{a.context ? ` — ${a.context.slice(0, 90)}` : ""}</span>)}</span> : null}</>,
    Angle: c.length ? <span className="col g2">{c.map((x, i) => <span key={i}><b>Ad {i + 1}</b> · {x.angle}</span>)}</span>
      : <span className="col g2">{s.combos.map((x, i) => { const r = x.rival != null ? s.chosen[x.rival] : null, d = r ? s.decoded[r.id] : null; return <span key={i}><b>Ad {i + 1}</b> · {d && d !== "fail" ? d.angle : r ? `the angle of ${r.page}’s ad that ran ${r.days ?? "–"} days` : "Remy picks a different one"}</span>; })}</span>,
    Hook: c.length ? <span className="col g2">{c.map((x, i) => <span key={i}><b>Ad {i + 1}</b> · “{x.headline || x.message}”</span>)}</span>
      : <span>One per ad, under 8 words, in your voice — written when you press Create{s.chosen.length ? `; each follows the kind of opening its competitor ad used` : ""}</span>,
    Words: p.identity ? <span className="col g2"><span><b>Use</b> · {p.identity.words.length ? p.identity.words.map((w) => `“${w}”`).join(", ") : "–"}</span><span><b>Avoid</b> · {p.identity.avoid.length ? p.identity.avoid.map((w) => `“${w}”`).join(", ") : "–"}</span></span> : <span>From your Brand page once it is read</span>,
    Layout: <span className="col g2">{s.combos.map((x, i) => { const r = x.rival != null ? s.chosen[x.rival] : null, d = r ? s.decoded[r.id] : null; return <span key={i}><b>Ad {i + 1}</b> · {c[i]?.layout ? c[i].layout.slice(0, 90) : d && d !== "fail" ? `${d.camera.shot} · ${d.layout}`.slice(0, 120) : r?.asset || r?.image ? `built on ${r.page}’s ad layout` : "Remy’s own layout, from your brand kit"}</span>; })}</span>,
  };
  return (
    <div className="col g6">
      <div className="row g4 nodrag" style={{ flexWrap: "wrap" }}>{Object.keys(body).map((t) => (
        <button key={t} type="button" className="xs" onClick={() => setOpen(open === t ? null : t)} style={{ height: 22, padding: "0 8px", borderRadius: 5, background: open === t ? "var(--ink)" : "var(--tray)", color: open === t ? "#fff" : "var(--ink)", border: `1px solid ${open === t ? "var(--ink)" : "var(--line)"}`, cursor: "pointer" }}>{t}</button>))}</div>
      {open && <div className="xs i2 nodrag" style={{ padding: "8px 10px", borderRadius: 8, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 6px 16px rgba(18,18,18,.08)", lineHeight: "16px", maxHeight: 180, overflowY: "auto" }}>{body[open]}</div>}
    </div>);
}

const PIC_TABS: [PicSource | "all", string][] = [["all", "All"], ["product", "This product"], ["shopify", "Shopify store"], ["instagram", "Instagram"], ["kaviar", "Made by Kaviar"], ["upload", "Your uploads"]];
/** The brand's pictures by where they live, like a media library: pick up to three for the look and light of the ads. */
function PicturePicker({ slug, product, image, pictures, picked, onChange, onAdd, onClose }: { slug: string; product: string; image: string | null; pictures: PicturePick[]; picked: string[]; onChange: (v: string[]) => void; onAdd: (x: PicturePick) => void; onClose: () => void }) {
  const [tab, setTab] = useState<PicSource | "all">("all");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const count = (t: PicSource | "all") => (t === "all" ? pictures.length : pictures.filter((x) => x.source === t).length);
  const list = pictures.filter((x) => tab === "all" || x.source === tab);
  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("file", f);
    const r = await uploadPicture(slug, fd).catch((e: Error) => ({ error: e.message, key: undefined }));
    setBusy(false);
    if (r.error || !r.key) { setErr(r.error ?? "Couldn’t add it"); return; }
    onAdd({ key: r.key, src: `/api/assets/${r.key}?w=480`, name: f.name, source: "upload", mine: false });
    setTab("upload");
  };
  const LABEL: Record<PicSource, string> = { product: "Product", shopify: "Shopify", instagram: "Instagram", kaviar: "Kaviar", upload: "Upload" };
  return (
    <Modal icon={<Icon name="image" size={16} color={COLOR.pictures} />} title="Your pictures" sub={`For the look and light of the ads — pick up to ${MAX_PICS}. The product photo is always used.`} onClose={onClose} width={1000}
      footer={<><button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()} style={{ marginRight: "auto" }}>{busy ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="upload" size={12} />}Upload</button>
        <span className="xs i3 tnum">{picked.length} of {MAX_PICS}</span><button type="button" className="btn dark" onClick={onClose}>Done</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></>}>
      <div className="col g12">
        <div className="row g6" style={{ flexWrap: "wrap" }}>
          {PIC_TABS.map(([t, label]) => { const n = count(t); return (
            <button key={t} type="button" className="chip" disabled={!n && t !== "all"} onClick={() => setTab(t)} style={{ height: 30, opacity: !n && t !== "all" ? 0.45 : 1, ...(tab === t ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : {}) }}>
              {t === "shopify" || t === "product" ? <ShopifyLogo size={11} /> : t === "instagram" ? <Icon name="instagram" size={12} color={tab === t ? "#fff" : undefined} /> : null}{label}<span className="v" style={{ color: tab === t ? "rgba(255,255,255,.6)" : undefined }}>{n}</span></button>); })}
        </div>
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
        {tab === "instagram" && !count("instagram") && <span className="sm i3">Connect Instagram in Brand assets to pick from your posts</span>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10, maxHeight: "58vh", overflowY: "auto", padding: 2 }}>
          {(tab === "all" || tab === "product") && image && <span style={{ position: "relative" }} title={product}><img src={image} alt="" style={{ width: "100%", aspectRatio: "1 / 1", borderRadius: 10, objectFit: "cover", boxShadow: "0 0 0 2px var(--ink)", display: "block" }} /><span style={{ position: "absolute", left: 6, bottom: 6, padding: "0 5px", borderRadius: 4, fontSize: 10, lineHeight: "16px", background: "rgba(18,18,18,.8)", color: "#fff" }}>Product · always</span></span>}
          {list.filter((x) => x.src !== image).map((x) => { const on = picked.includes(x.key); return (
            <button key={x.key} type="button" title={x.name} disabled={!on && picked.length >= MAX_PICS} onClick={() => onChange(on ? picked.filter((y) => y !== x.key) : [...picked, x.key])} style={{ position: "relative", borderRadius: 10, opacity: !on && picked.length >= MAX_PICS ? 0.45 : 1 }}>
              <img src={x.src} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "1 / 1", borderRadius: 10, objectFit: "cover", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)", display: "block", background: "var(--tray)" }} />
              {tab === "all" && <span style={{ position: "absolute", left: 6, bottom: 6, padding: "0 5px", borderRadius: 4, fontSize: 10, lineHeight: "16px", background: "rgba(255,255,255,.92)", color: "var(--ink-2)" }}>{LABEL[x.source]}</span>}
              {on && <span style={{ position: "absolute", top: 6, right: 6, width: 20, height: 20, borderRadius: 99, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={11} color="#fff" /></span>}
            </button>); })}
        </div>
      </div>
    </Modal>);
}

/** Trustpilot's mark — a star on its green — beside a review that came from Trustpilot. */
function TpMark({ size = 12 }: { size?: number }) {
  return <span title="From Trustpilot" aria-label="Trustpilot" style={{ width: size, height: size, borderRadius: 2, background: "#00B67A", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <svg width={size * 0.78} height={size * 0.78} viewBox="0 0 24 24" aria-hidden><path fill="#fff" d="M12 2.5l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.7l7.1-.6z" /></svg></span>;
}
