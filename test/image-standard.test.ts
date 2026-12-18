import { describe, expect, it } from "vitest";
import { additionalImageProblem } from "@/lib/portal/image-standard";

const crc = (buf: Buffer) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  const out = Buffer.alloc(4);
  out.writeUInt32BE(~c >>> 0);
  return out;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, body, crc(body)]);
};
const png = (w: number, h: number, ppm: number | null, srgb: boolean) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr)];
  if (ppm != null) {
    const phys = Buffer.alloc(9);
    phys.writeUInt32BE(ppm, 0);
    phys.writeUInt32BE(ppm, 4);
    phys[8] = 1;
    parts.push(chunk("pHYs", phys));
  }
  if (srgb) parts.push(chunk("sRGB", Buffer.from([0])));
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
};
const app = (marker: number, data: Buffer) => {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, data]);
};
const jpeg = (w: number, h: number, dpi: number, profile: string) => {
  const jfif = Buffer.alloc(14);
  jfif.write("JFIF\0", 0, "ascii");
  jfif[5] = 1;
  jfif[6] = 1;
  jfif[7] = 1;
  jfif.writeUInt16BE(dpi, 8);
  jfif.writeUInt16BE(dpi, 10);
  const icc = Buffer.concat([Buffer.from("ICC_PROFILE\0", "ascii"), Buffer.from([1, 1]), Buffer.from(profile)]);
  const sof = Buffer.alloc(15);
  sof[0] = 8;
  sof.writeUInt16BE(h, 1);
  sof.writeUInt16BE(w, 3);
  sof[5] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app(0xe0, jfif), app(0xe2, icc), app(0xc0, sof), Buffer.from([0xff, 0xd9])]);
};

describe("additional retail images", () => {
  it("accepts a large sRGB PNG at 300 ppi", () => {
    expect(additionalImageProblem(png(3000, 4500, 11811, true))).toBeNull();
  });
  it("refuses a PNG that is too small, the wrong density, or not sRGB", () => {
    expect(additionalImageProblem(png(2000, 3000, 11811, true))).toMatch(/3,000 × 4,500/);
    expect(additionalImageProblem(png(3000, 4500, 2835, true))).toMatch(/72 ppi/);
    expect(additionalImageProblem(png(3000, 4500, 11811, false))).toMatch(/isn’t sRGB/);
  });
  it("accepts a JPG with a 300 ppi header and an sRGB profile, and refuses the others", () => {
    expect(additionalImageProblem(jpeg(3000, 4500, 300, "sRGB IEC61966-2.1"))).toBeNull();
    expect(additionalImageProblem(jpeg(3000, 4500, 72, "sRGB IEC61966-2.1"))).toMatch(/72 ppi/);
    expect(additionalImageProblem(jpeg(3000, 4500, 300, "Adobe RGB (1998)"))).toMatch(/isn’t sRGB/);
  });
  it("refuses a file that is not a JPG or PNG", () => {
    expect(additionalImageProblem(Buffer.from("GIF89a"))).toMatch(/JPG or PNG/);
  });
});
