/**
 * The brand's identity as Kaviar holds it: what it does and what makes it special (company), how it talks (voice), the needs its category
 * sells to (category), who it sells to (audiences) and how it looks (kit). Read from the brand's own Shopify store, website, Instagram and
 * market research, then edited by the brand — and given to every agent that writes or draws its ads. Pure (tested).
 */
export type Audience = { name: string; context: string };
export type Swatch = { hex: string; role: string };
export type Identity = {
  at: string; sources: string[]; edited?: string | null; // when Kaviar last read it, from where; when the brand last changed it
  what: string; claims: string[]; // company
  tone: string; use: string[]; avoid: string[]; // voice
  category: string; needs: string[]; // category
  audiences: Audience[];
  colors: Swatch[]; fonts: { heading: string; body: string }; logo: string | null; // kit (logo: a Brand assets id)
};
export const ROLES = ["Primary", "Secondary", "Accent", "Background", "Text"] as const;

const str = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const list = (v: unknown, n: number, each: number) => {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) { const s = str(x, each).replace(/^["“”']+|["“”']+$/g, "").trim(); if (s && !out.some((y) => y.toLowerCase() === s.toLowerCase())) out.push(s); }
  return out.slice(0, n);
};
export const hexOf = (v: unknown): string | null => { const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(v ?? "").trim()); if (!m) return null; const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1]; return `#${h.toUpperCase()}`; };

/** Whatever came back (from a model or the screen), made into a well-formed identity with every field bounded. */
export function cleanIdentity(v: unknown, at = new Date().toISOString()): Identity {
  const x = (v ?? {}) as Partial<Identity>;
  const colors: Swatch[] = [];
  for (const c of Array.isArray(x.colors) ? x.colors : []) { const hex = hexOf(c?.hex); if (hex && !colors.some((y) => y.hex === hex)) colors.push({ hex, role: str(c?.role, 24) || "Accent" }); }
  return {
    at: str(x.at, 40) || at, sources: list(x.sources, 8, 40), edited: x.edited ? str(x.edited, 40) : null,
    what: str(x.what, 600), claims: list(x.claims, 8, 200),
    tone: str(x.tone, 800), use: list(x.use, 24, 60), avoid: list(x.avoid, 24, 60),
    category: str(x.category, 80), needs: list(x.needs, 12, 120),
    audiences: (Array.isArray(x.audiences) ? x.audiences : []).map((a) => ({ name: str(a?.name, 80), context: str(a?.context, 400) })).filter((a) => a.name).slice(0, 8),
    colors: colors.slice(0, 8), fonts: { heading: str(x.fonts?.heading, 60), body: str(x.fonts?.body, 60) },
    logo: /^[0-9a-f-]{36}$/i.test(String(x.logo ?? "")) ? String(x.logo) : null,
  };
}

/** How many of the identity's parts are filled in — what the Brand page and the ad pipeline show as "ready". */
export function filled(i: Identity | null): { done: number; of: number } {
  if (!i) return { done: 0, of: 5 };
  const parts = [Boolean(i.what || i.claims.length), Boolean(i.tone || i.use.length), Boolean(i.category || i.needs.length), i.audiences.length > 0, i.colors.length > 0];
  return { done: parts.filter(Boolean).length, of: parts.length };
}

/** The identity as one short block an agent reads before it writes or designs an ad. */
export function identityBrief(i: Identity | null): Record<string, unknown> | null {
  if (!i) return null;
  return {
    whatWeDo: i.what || null, whatMakesUsSpecial: i.claims, toneOfVoice: i.tone || null, wordsWeUse: i.use, wordsWeAvoid: i.avoid,
    category: i.category || null, categoryNeeds: i.needs, audiences: i.audiences, colours: i.colors.map((c) => `${c.role}: ${c.hex}`), fonts: [i.fonts.heading, i.fonts.body].filter(Boolean),
  };
}
