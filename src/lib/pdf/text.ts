/**
 * A plain text PDF: a title, then blocks of wrapped text, over as many A4 pages as it takes. Built by hand, so no dependency.
 * Helvetica in WinAnsi: curly quotes and dashes become plain ones, anything else outside Latin-1 becomes "?".
 */
export type PdfBlock = { text: string; size?: number; bold?: boolean; gap?: number; grey?: boolean };

const W = 595, H = 842, M = 56;
const latin = (s: string) => s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/[·•]/g, "-").replace(/ /g, " ").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Greedy wrap by an average Helvetica width: 0.52em a character is close enough for body text. */
function wrap(text: string, size: number): string[] {
  const max = Math.max(20, Math.floor((W - 2 * M) / (size * 0.52)));
  return latin(text).split("\n").flatMap((para) => {
    const out: string[] = [];
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= max) line += ` ${word}`;
      else { out.push(line); line = word; }
      while (line.length > max) { out.push(line.slice(0, max)); line = line.slice(max); }
    }
    out.push(line);
    return out;
  });
}

export function textPdf(blocks: PdfBlock[]): Buffer {
  const pages: string[][] = [[]];
  let y = H - M;
  for (const b of blocks) {
    const size = b.size ?? 11, lead = Math.round(size * 1.45);
    y -= b.gap ?? 0;
    for (const line of wrap(b.text, size)) {
      if (y - lead < M) { pages.push([]); y = H - M; }
      y -= lead;
      pages[pages.length - 1].push(`BT /${b.bold ? "F2" : "F1"} ${size} Tf ${b.grey ? "0.42 0.42 0.4 rg" : "0.05 0.05 0.05 rg"} ${M} ${y} Td (${esc(line)}) Tj ET`);
    }
  }
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalog = add(""), tree = add("");
  const regular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = pages.map((ops) => {
    const stream = ops.join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => { const at = Buffer.byteLength(pdf, "latin1"); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
