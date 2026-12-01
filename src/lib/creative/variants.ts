/**
 * One approved ad, made in every shape Meta shows: the feed ad as it is, a Story (9:16) and a square (1:1) with the same words, and
 * an eight-second Story video — the ad moving slowly, then an end card with the brand and its button. Rendered by Creatomate from
 * RenderScript (creatomate.com/docs/api/render-script). The ad is never cropped: it sits whole on the brand's own background. Pure (tested).
 */
export type Variant = "story" | "square" | "video";
export const VARIANTS: Record<Variant, { name: string; w: number; h: number; format: "jpg" | "mp4" }> = {
  story: { name: "Story 9:16", w: 1080, h: 1920, format: "jpg" },
  square: { name: "Square 1:1", w: 1080, h: 1080, format: "jpg" },
  video: { name: "Video 9:16 · 8 s", w: 1080, h: 1920, format: "mp4" },
};
export const VARIANT_KEYS = Object.keys(VARIANTS) as Variant[];
export type Look = { picture: string; bg: string; ink: string; accent: string; brand: string; cta: string };

/** The brand's colours from its Brand page, with calm defaults: a background, a text colour and an accent for the button. */
export function lookOf(colors: { hex: string; role: string }[]): Pick<Look, "bg" | "ink" | "accent"> {
  const by = (r: string) => colors.find((c) => c.role === r)?.hex;
  const ink = by("Text") ?? "#121212", bg = by("Background") ?? "#F3F2EF";
  return { bg, ink, accent: by("Accent") ?? by("Primary") ?? ink };
}

/** The RenderScript for one shape of the ad. */
export function variantScript(v: Variant, o: Look): Record<string, unknown> {
  const { w, h, format } = VARIANTS[v];
  const backdrop = { type: "composition", name: "Background", track: 1, fill_color: o.bg, elements: [] };
  const wash = { type: "image", name: "Wash", track: 2, source: o.picture, fit: "cover", opacity: "16%" }; // the ad's own colours, faint, behind it
  const ad = { type: "image", name: "Ad", track: 3, source: o.picture, fit: "contain", x: "50%", y: "50%", width: "100%", height: v === "square" ? "100%" : "72%" };
  if (format === "jpg") return { output_format: "jpg", width: w, height: h, elements: [backdrop, wash, ad] };
  const zoom = (from: string, to: string) => [{ time: 0, value: from }, { time: 6, value: to, easing: "linear" }];
  return {
    output_format: "mp4", width: w, height: h, duration: 8, frame_rate: 30,
    elements: [
      backdrop, wash,
      { ...ad, duration: 6, x_scale: zoom("100%", "106%"), y_scale: zoom("100%", "106%"), animations: [{ time: 0, duration: 0.6, type: "fade" }] },
      { type: "composition", name: "End card", track: 4, time: 6, duration: 2, fill_color: o.bg, animations: [{ time: 0, duration: 0.5, type: "fade" }], elements: [
        { type: "text", name: "Brand", text: o.brand, font_weight: 700, font_size: "9 vmin", fill_color: o.ink, x: "50%", y: "44%", width: "80%", height: "14%", x_alignment: "50%", y_alignment: "50%" },
        { type: "text", name: "Button", text: o.cta, font_weight: 600, font_size: "5 vmin", fill_color: o.bg, background_color: o.accent, background_x_padding: "60%", background_y_padding: "40%", background_border_radius: "50%", x: "50%", y: "58%", width: "60%", height: "8%", x_alignment: "50%", y_alignment: "50%" },
      ] },
    ],
  };
}

/** The editor's starting point: the ad's picture as the bottom layer of a 4:5 feed ad, for the brand to add words, shapes and its logo on top. */
export const editScript = (picture: string): Record<string, unknown> => ({
  output_format: "png", width: 1080, height: 1350,
  elements: [{ type: "image", name: "Picture", track: 1, source: picture, fit: "cover" }],
});

/** What the editor sends back, made safe to render: a 4:5 PNG of at most 40 elements, nothing but plain data. */
export function cleanEdit(source: unknown): Record<string, unknown> | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const s = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
  const els = Array.isArray(s.elements) ? s.elements.slice(0, 40) : [];
  if (!els.length) return null;
  return { ...s, output_format: "png", width: 1080, height: 1350, elements: els };
}
