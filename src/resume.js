// Reading the text out of an uploaded resume (extension pages only).
// PDF: Mozilla pdf.js (Apache-2.0, bundled in dist/pdf, no remote code).
// DOCX: unzipped with the browser's own DecompressionStream; paragraphs from
// word/document.xml. The text then goes to the Rust engine (resume.rs), which
// splits it into jobs and schools. Everything stays on this computer.
import * as pdfjs from "../dist/pdf/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("dist/pdf/pdf.worker.min.mjs");

/** PDF bytes → lines; a wide gap between words on one line (a right-aligned date) becomes a tab. */
export async function pdfText(bytes) {
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  const lines = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue; // pdf.js gives the space before a right-aligned date as its own blank piece: skip it so the gap shows
      const x = it.transform[4], y = it.transform[5], h = it.height || Math.abs(it.transform[3]) || 10;
      let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, h * 0.45));
      if (!row) rows.push((row = { y, parts: [] }));
      row.parts.push({ x, end: x + (it.width || 0), s: it.str, h });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
      row.parts.sort((a, b) => a.x - b.x);
      let line = "", end = null;
      for (const p of row.parts) {
        if (end !== null) {
          const gap = p.x - end;
          if (gap > p.h * 2) line += "\t";
          else if (gap > p.h * 0.15 && !line.endsWith(" ") && !p.s.startsWith(" ")) line += " ";
        }
        line += p.s;
        end = p.end;
      }
      line = line.replace(/ {2,}/g, " ").trim();
      if (line) lines.push(line);
    }
  }
  return lines.join("\n");
}

// The one file we need from a .docx (a zip): find it in the central directory and inflate it.
async function zipEntry(buf, name) {
  const dv = new DataView(buf);
  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip file");
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(off + 10, true), size = dv.getUint32(off + 20, true);
    const nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), local = dv.getUint32(off + 42, true);
    if (new TextDecoder().decode(new Uint8Array(buf, off + 46, nlen)) === name) {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, size);
      if (method === 0) return new TextDecoder().decode(data);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    off += 46 + nlen + elen + clen;
  }
  throw new Error(`${name} not found`);
}

/** DOCX bytes → one line per paragraph, tabs kept. */
export async function docxText(buf) {
  const xml = new DOMParser().parseFromString(await zipEntry(buf, "word/document.xml"), "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const lines = [];
  for (const p of xml.getElementsByTagNameNS(W, "p")) {
    let line = "";
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.namespaceURI === W && c.localName === "t") line += c.textContent;
        else if (c.namespaceURI === W && c.localName === "tab") line += "\t";
        else if (c.namespaceURI === W && (c.localName === "br" || c.localName === "cr")) line += "\n";
        else if (c.nodeType === 1) walk(c);
      }
    };
    walk(p);
    for (const l of line.split("\n")) if (l.trim()) lines.push(l.trim());
  }
  return lines.join("\n");
}

/** A saved resume ({name, dataUrl}) or a File → plain text. */
export async function resumeText(fileOrSaved) {
  let buf, name;
  if (fileOrSaved instanceof Blob) { buf = await fileOrSaved.arrayBuffer(); name = fileOrSaved.name || ""; }
  else { buf = await (await fetch(fileOrSaved.dataUrl)).arrayBuffer(); name = fileOrSaved.name || ""; }
  const head = new Uint8Array(buf, 0, 4);
  if (head[0] === 0x25 && head[1] === 0x50) return pdfText(new Uint8Array(buf)); // %PDF
  if (head[0] === 0x50 && head[1] === 0x4b) return docxText(buf); // PK (docx)
  throw new Error(`${name || "This file"} isn't a PDF or Word (.docx) file.`);
}

/** Read a resume and split it into jobs and schools with the engine. */
export async function readResume(fileOrSaved) {
  const text = await resumeText(fileOrSaved);
  const res = await new Promise((r) => chrome.runtime.sendMessage({ type: "ENGINE", op: "parseResume", text }, r));
  if (!res || res.error) throw new Error(res?.error || "The engine didn't answer.");
  return { ...res, text };
}
