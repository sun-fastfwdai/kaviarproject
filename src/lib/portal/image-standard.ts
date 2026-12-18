/**
 * An additional Online Retail image has to meet the KAVIAR standard or it is refused:
 * JPG or PNG, at least 3,000 × 4,500, sRGB, 300 ppi. A product holds 5–10 of them.
 */
export const EXTRA_MIN = 5;
export const EXTRA_MAX = 10;
const MIN_W = 3000;
const MIN_H = 4500;
const PPI = 300;
/** 300 ppi as pixels per metre, the unit a PNG pHYs chunk uses. Writers round 300 / 0.0254 either way. */
const PPM = [11810, 11811, 11812];

const num = (n: number) => new Intl.NumberFormat("en-US").format(n);

/** Why this file cannot be an additional image, or nothing when it meets the standard. */
export function additionalImageProblem(buf: Buffer): string | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return pngProblem(buf);
  if (buf[0] === 0xff && buf[1] === 0xd8) return jpegProblem(buf);
  return "Additional images are JPG or PNG.";
}

function sizeProblem(width: number, height: number): string | null {
  if (width >= MIN_W && height >= MIN_H) return null;
  return `This image is ${num(width)} × ${num(height)}. Additional images must be at least ${num(MIN_W)} × ${num(MIN_H)}.`;
}

function ppiProblem(ppi: number | null): string | null {
  if (ppi == null) return "This image doesn’t say it is 300 ppi.";
  if (Math.round(ppi) !== PPI) return `This image is ${Math.round(ppi)} ppi. Additional images must be 300 ppi.`;
  return null;
}

function pngProblem(buf: Buffer): string | null {
  const chunks = pngChunks(buf);
  const ihdr = chunks.get("IHDR")?.[0];
  if (!ihdr || ihdr.length < 8) return "This image couldn’t be read.";
  const sized = sizeProblem(ihdr.readUInt32BE(0), ihdr.readUInt32BE(4));
  if (sized) return sized;
  const phys = chunks.get("pHYs")?.[0];
  const ppm = phys && phys.length >= 9 && phys[8] === 1 ? phys.readUInt32BE(0) : null;
  const ppi = ppm == null ? null : PPM.includes(ppm) ? PPI : ppm * 0.0254;
  const density = ppiProblem(ppi);
  if (density) return density;
  const named = chunks.get("iCCP")?.[0]?.toString("latin1").split("\u0000")[0]?.toLowerCase() ?? "";
  if (chunks.has("sRGB") || named.startsWith("srgb")) return null;
  return "This image isn’t sRGB.";
}

function jpegProblem(buf: Buffer): string | null {
  let width = 0, height = 0, jfif: number | null = null, exifPpi: number | null = null, exifSrgb: boolean | null = null;
  const icc: Buffer[] = [];
  for (const part of segments(buf)) {
    if (part.marker === 0xe0 && part.data.toString("ascii", 0, 5) === "JFIF\0" && part.data.length >= 12 && part.data[7] === 1) jfif = part.data.readUInt16BE(8);
    if (part.marker === 0xe1 && part.data.toString("ascii", 0, 6) === "Exif\0\0") {
      const exif = readExif(part.data.subarray(6));
      if (exif) { exifPpi = exif.ppi; exifSrgb = exif.srgb; }
    }
    if (part.marker === 0xe2 && part.data.toString("ascii", 0, 12) === "ICC_PROFILE\0" && part.data.length > 14) icc.push(part.data.subarray(14));
    if (part.marker >= 0xc0 && part.marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(part.marker) && part.data.length >= 5) {
      height = part.data.readUInt16BE(1);
      width = part.data.readUInt16BE(3);
    }
  }
  if (!width || !height) return "This image couldn’t be read.";
  const sized = sizeProblem(width, height);
  if (sized) return sized;
  const said = [jfif, exifPpi].filter((n): n is number => n != null);
  const density = ppiProblem(said.length ? said[0] : null);
  if (density) return density;
  if (said.some((n) => Math.round(n) !== PPI)) return ppiProblem(said.find((n) => Math.round(n) !== PPI) ?? null);
  const profile = Buffer.concat(icc).toString("latin1");
  const iccSrgb = /sRGB/i.test(profile) && !/Adobe RGB/i.test(profile);
  const iccOther = profile.length > 0 && !iccSrgb;
  if (iccOther || exifSrgb === false) return "This image isn’t sRGB.";
  if (exifSrgb || iccSrgb) return null;
  return "This image isn’t sRGB.";
}

function segments(buf: Buffer): { marker: number; data: Buffer }[] {
  const out: { marker: number; data: Buffer }[] = [];
  let o = 2;
  while (o + 4 < buf.length) {
    if (buf[o] !== 0xff) break;
    while (o < buf.length && buf[o] === 0xff) o++;
    const marker = buf[o++];
    if (marker === 0xd9 || marker === 0xda) break;
    const len = buf.readUInt16BE(o);
    if (len < 2 || o + len > buf.length) break;
    out.push({ marker, data: buf.subarray(o + 2, o + len) });
    o += len;
  }
  return out;
}

function pngChunks(buf: Buffer): Map<string, Buffer[]> {
  const map = new Map<string, Buffer[]>();
  let o = 8;
  while (o + 12 <= buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString("ascii", o + 4, o + 8);
    if (o + 12 + len > buf.length) break;
    const list = map.get(type) ?? [];
    list.push(buf.subarray(o + 8, o + 8 + len));
    map.set(type, list);
    o += 12 + len;
    if (type === "IEND") break;
  }
  return map;
}

/** Resolution and color space from the EXIF block. `srgb` is null when EXIF doesn’t say. */
function readExif(tiff: Buffer): { ppi: number | null; srgb: boolean | null } | null {
  if (tiff.length < 8) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null;
  const u16 = (o: number) => (o < 0 || o + 2 > tiff.length ? null : le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (o < 0 || o + 4 > tiff.length ? null : le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const ifd = (offset: number) => {
    const n = u16(offset);
    if (n == null || n > 200 || offset + 2 + n * 12 > tiff.length) return null;
    const tags = new Map<number, { type: number; value: number }>();
    for (let i = 0; i < n; i++) {
      const e = offset + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), value = u32(e + 8);
      if (tag == null || type == null || value == null) return null;
      tags.set(tag, { type, value });
    }
    return tags;
  };
  const first = ifd(u32(4) ?? -1);
  if (!first) return null;
  const inline = (type: number, value: number) => (type === 3 ? (le ? value & 0xffff : value >>> 16) : value);
  const ratio = (tag: number) => {
    const t = first.get(tag);
    if (!t || t.type !== 5) return null;
    const n = u32(t.value), d = u32(t.value + 4);
    return n == null || !d ? null : n / d;
  };
  const unit = first.get(0x0128);
  const x = ratio(0x011a), y = ratio(0x011b);
  const ppi = unit && inline(unit.type, unit.value) === 2 && x != null && y != null ? x : null;
  const pointer = first.get(0x8769);
  const nested = pointer ? ifd(pointer.value) : null;
  const color = nested?.get(0xa001);
  const space = color ? inline(color.type, color.value) : null;
  return { ppi, srgb: space == null ? null : space === 1 };
}
