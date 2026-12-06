// Tailored files that keep the resume's own format (extension pages only).
// PDF: pdf.js finds every line's position, size and font; pdf-lib (MIT) covers
// only the approved lines and writes the new wording in the same place, size and
// font style. Everything else in the file is untouched. DOCX: the paragraph's
// text is replaced in word/document.xml, keeping its first run's formatting.
import * as pdfjs from "../dist/pdf/pdf.min.mjs";
import { PDFDocument, StandardFonts, rgb } from "../dist/pdf/pdf-lib.esm.min.js";

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("dist/pdf/pdf.worker.min.mjs");

const BULLETS = new Set(["•", "●", "▪", "◦", "‣", "■", "○", "-", "–", "*"]);

// A PDF font name → the closest standard font (same family, weight and slant).
function standardFont(name = "") {
  const n = name.replace(/^[A-Z]{6}\+/, "");
  const bold = /bold|black|heavy|semibold|demi/i.test(n), italic = /italic|oblique/i.test(n);
  if (/times|georgia|garamond|cambria|serif|minion|palatino|book ?antiqua|caslon/i.test(n) && !/sans/i.test(n)) {
    return bold && italic ? StandardFonts.TimesRomanBoldItalic : bold ? StandardFonts.TimesRomanBold : italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman;
  }
  if (/courier|mono|consol/i.test(n)) return bold ? StandardFonts.CourierBold : StandardFonts.Courier;
  return bold && italic ? StandardFonts.HelveticaBoldOblique : bold ? StandardFonts.HelveticaBold : italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica;
}

/**
 * The resume as logical lines with their place on the page:
 * [{i, text, page, bullet, rows: [{y, x0, x1, h, font}]}]. A bullet that wraps
 * over three visual rows is one line with three rows.
 */
export async function pdfLayout(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
  const lines = [];
  const fontCount = new Map();
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    await page.getOperatorList(); // loads the fonts, so their real names are known
    const { items } = await page.getTextContent();
    const fontName = (id) => { try { return page.commonObjs.get(id)?.name || id; } catch { return id; } };
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
      let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, h * 0.45));
      if (!row) rows.push((row = { y, h, parts: [] }));
      row.h = Math.max(row.h, h);
      row.parts.push({ x, end: x + (it.width || 0), s: it.str, font: fontName(it.fontName) });
    }
    rows.sort((a, b) => b.y - a.y);
    let cur = null;
    for (const row of rows) {
      row.parts.sort((a, b) => a.x - b.x);
      let parts = row.parts, bullet = false;
      if (BULLETS.has(parts[0].s.trim()) && parts.length > 1) { bullet = true; parts = parts.slice(1); }
      const glued = parts[0].s.trim()[0];
      // A bullet glyph inside the same text run is erased with the line, so keep it to redraw.
      let lead = "";
      if (!bullet && BULLETS.has(glued) && parts[0].s.trim().length > 2 && parts[0].s.trim()[1] === " ") { bullet = true; lead = `${glued} `; }
      // Text of the row. A wide gap (a right-aligned date) marks a "split" row:
      // a title/date line, never merged with others and never edited.
      let text = "", end = null, split = false;
      for (const p of parts) {
        if (end !== null) {
          const gap = p.x - end;
          if (gap > row.h * 2) { text += "\t"; split = true; }
          else if (gap > row.h * 0.15 && !text.endsWith(" ") && !p.s.startsWith(" ")) text += " ";
        }
        text += p.s;
        end = p.end;
      }
      const font = parts[0].font;
      fontCount.set(font, (fontCount.get(font) || 0) + text.length);
      const r = { y: row.y, x0: parts[0].x, x1: end, h: row.h, font, split };
      text = text.replace(/ {2,}/g, " ").trim();
      if (bullet) text = text.replace(/^[•●▪◦‣■○*–-]\s*/, "");
      const prev = cur && cur.rows.at(-1);
      const continues = cur && !bullet && !r.split && !cur.split && cur.page === n
        && Math.abs(r.x0 - cur.rows[0].x0) < 3 && prev.y - r.y < r.h * 1.7
        && !/[.:!?]$/.test(cur.text) && Math.abs(r.h - prev.h) < 0.6;
      if (continues) { cur.text += ` ${text}`; cur.rows.push(r); continue; }
      cur = { i: lines.length, text, page: n, bullet, lead, split: r.split, rows: [r] };
      lines.push(cur);
    }
  }
  const mainFont = [...fontCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return { lines, mainFont };
}

// Wrap words into widths; returns null when it needs more rows than allowed.
function wrap(text, font, size, widths) {
  const words = text.split(/\s+/).filter(Boolean);
  const out = [];
  let line = "";
  for (const w of words) {
    const tryLine = line ? `${line} ${w}` : w;
    const max = widths[Math.min(out.length, widths.length - 1)];
    if (font.widthOfTextAtSize(tryLine, size) <= max || !line) line = tryLine;
    else { out.push(line); line = w; if (out.length >= widths.length) return null; }
  }
  if (line) out.push(line);
  return out.length <= widths.length ? out : null;
}

// Standard fonts speak WinAnsi only: map the few characters they lack.
const safeText = (font, s) => [...s].map((c) => { try { font.encodeText(c); return c; } catch { return { "→": "->", "≥": ">=", "≤": "<=", "✓": "", "…": "..." }[c] ?? "?"; } }).join("");

/**
 * Apply approved edits to a PDF in place. `edits`: [{i, revised}].
 * Returns {bytes, applied: [i], refused: [{i, why}]}.
 */
export async function applyPdfEdits(bytes, layout, edits) {
  const pdf = await PDFDocument.load(bytes.slice(0));
  const pages = pdf.getPages();
  const fonts = new Map();
  const embed = async (name) => fonts.get(name) || fonts.set(name, await pdf.embedFont(name)).get(name);
  // The right edge of the text on each page: a wrapped line may use the full width.
  const right = new Map();
  for (const l of layout.lines) for (const r of l.rows) right.set(l.page, Math.max(right.get(l.page) || 0, r.x1));
  const applied = [], refused = [];
  for (const e of edits) {
    const line = layout.lines[e.i];
    if (!line) { refused.push({ i: e.i, why: "line not found" }); continue; }
    const page = pages[line.page - 1];
    const first = line.rows[0];
    const font = await embed(standardFont(first.font));
    const text = safeText(font, `${line.lead || ""}${e.revised.replace(/\s+/g, " ").trim()}`);
    const edge = Math.max(right.get(line.page) || 0, ...line.rows.map((r) => r.x1));
    const widths = line.rows.map((r) => edge - r.x0);
    let size = first.h, rows = null;
    for (const k of [1, 0.97, 0.94, 0.91, 0.88, 0.85]) { rows = wrap(text, font, first.h * k, widths); if (rows) { size = first.h * k; break; } }
    if (!rows) { refused.push({ i: e.i, why: "doesn't fit in the space the original line had; make it shorter" }); continue; }
    for (const r of line.rows) page.drawRectangle({ x: r.x0 - 0.6, y: r.y - r.h * 0.3, width: r.x1 - r.x0 + 1.2, height: r.h * 1.28, color: rgb(1, 1, 1) });
    rows.forEach((t, k) => page.drawText(t, { x: line.rows[k].x0, y: line.rows[k].y, size, font, color: rgb(0, 0, 0) }));
    applied.push(e.i);
  }
  return { bytes: await pdf.save(), applied, refused };
}

/** A cover letter as a PDF in the resume's font family. */
export async function letterPdf({ name = "", contact = "", body = "", fontName = "" }) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(standardFont(fontName.replace(/bold|black|semibold/gi, "")));
  const bold = await pdf.embedFont(standardFont(`${fontName.replace(/bold|black|semibold/gi, "")}-Bold`));
  const W = 612, H = 792, M = 72, width = W - 2 * M;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const write = (t, f, size, gap, color = rgb(0, 0, 0)) => {
    for (const row of wrap(safeText(f, t), f, size, [width]) || [t]) {
      if (y < M) { page = pdf.addPage([W, H]); y = H - M; }
      page.drawText(row, { x: M, y, size, font: f, color });
      y -= gap;
    }
  };
  if (name) write(name, bold, 18, 22);
  if (contact) write(contact, regular, 10, 14, rgb(0.33, 0.33, 0.36));
  y -= 14;
  write(new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), regular, 11, 26);
  for (const para of body.split(/\n\s*\n/)) {
    for (const ln of para.split("\n")) write(ln, regular, 11, 15.5);
    y -= 9;
  }
  return pdf.save();
}

// ---------- DOCX ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

async function unzip(buf) {
  const dv = new DataView(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const files = [];
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(off + 10, true), size = dv.getUint32(off + 20, true);
    const nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), local = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, off + 46, nlen));
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = new Uint8Array(buf, start, size);
    const data = method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    files.push({ name, data });
    off += 46 + nlen + elen + clen;
  }
  return files;
}

function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint32(14, crc, true); head.setUint32(18, n, true); head.setUint32(22, n, true); head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + n;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const norm = (s) => s.replace(/\s+/g, " ").replace(/^[•●▪◦‣■○*–-]\s*/, "").trim();

/** DOCX paragraphs as lines: [{i, text}]. */
export async function docxLines(buf) {
  const doc = await docxDoc(buf);
  return [...doc.xml.getElementsByTagNameNS(W_NS, "p")].map((p, i) => ({ i, text: [...p.getElementsByTagNameNS(W_NS, "t")].map((t) => t.textContent).join("") })).filter((l) => l.text.trim());
}
async function docxDoc(buf) {
  const files = await unzip(buf);
  const main = files.find((f) => f.name === "word/document.xml");
  return { files, main, xml: new DOMParser().parseFromString(new TextDecoder().decode(main.data), "application/xml") };
}

/** Apply edits to a DOCX in place: each paragraph keeps its first run's formatting. */
export async function applyDocxEdits(buf, edits) {
  const { files, main, xml } = await docxDoc(buf);
  const paras = [...xml.getElementsByTagNameNS(W_NS, "p")];
  const applied = [], refused = [];
  for (const e of edits) {
    const p = paras[e.i];
    const runs = p ? [...p.getElementsByTagNameNS(W_NS, "r")].filter((r) => r.getElementsByTagNameNS(W_NS, "t").length) : [];
    if (!runs.length) { refused.push({ i: e.i, why: "paragraph not found" }); continue; }
    const t = runs[0].getElementsByTagNameNS(W_NS, "t")[0];
    for (const extra of [...runs[0].getElementsByTagNameNS(W_NS, "t")].slice(1)) extra.remove();
    t.textContent = e.revised.replace(/\s+/g, " ").trim();
    t.setAttribute("xml:space", "preserve");
    for (const r of runs.slice(1)) r.remove();
    applied.push(e.i);
  }
  main.data = new TextEncoder().encode(new XMLSerializer().serializeToString(xml));
  return { blob: zip(files), applied, refused };
}

export { norm };
