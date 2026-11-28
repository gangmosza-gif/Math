import { StaticCanvas, Rect as FRect, Text as FText, Textbox as FTextbox } from 'fabric';
import { hasDoc, docDecorations, decorationObjects, decorationFonts, visibleNumber } from './docsetup.js';
const fabricNS = { Rect: FRect, Text: FText, Textbox: FTextbox };
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import { ensureFonts, fontsInJSON, fontFaceInline, FONT_NAMES } from './fonts.js';
import { buildCmykPdf } from './cmyk.js';
import { forPage } from './pagesize.js';
import { util as fabricUtil, Point } from 'fabric';
import sarabunURL from './assets/Sarabun-Regular.ttf?url';

// ---------------------------------------------------------------- searchable PDF text layer
let fontB64 = null;
async function textLayerFont(pdf) {
  if (!fontB64) {
    const buf = new Uint8Array(await (await fetch(sarabunURL)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    fontB64 = btoa(bin);
  }
  pdf.addFileToVFS('LaiText.ttf', fontB64);
  pdf.addFont('LaiText.ttf', 'LaiText', 'normal');
}

/**
 * Invisible text over the page picture so the PDF can be searched, selected and copied
 * (like an OCR'd scan). Visible rendering stays the exact picture, so Thai shaping is never at risk.
 * f = PDF units per design pixel, (ox, oy) = where the page picture starts, ptPerUnit converts font sizes.
 */
async function addTextLayer(pdf, design, pageJSON, f, ox, oy, ptPerUnit) {
  const sc = await renderPage(design, pageJSON);
  const texts = [];
  const walk = (objs) => objs.forEach((o) => {
    if (!o.visible) return;
    if (/text/i.test(o.type) && String(o.text || '').trim()) texts.push(o);
    if (o.getObjects) walk(o.getObjects());
  });
  walk(sc.getObjects());
  if (texts.length) {
    pdf.setFont('LaiText', 'normal');
    for (const o of texts) {
      const m = o.calcTransformMatrix();
      const dec = fabricUtil.qrDecompose(m);
      const left = o._getLeftOffset(), top = o._getTopOffset();
      let acc = 0;
      o._textLines.forEach((chars, i) => {
        // emoji / pictographs are not in the text font: leave them out of the search layer
        const line = chars.join('').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}]/gu, ' ');
        const hImpl = o.getHeightOfLineImpl ? o.getHeightOfLineImpl(i) : o.getHeightOfLine(i);
        const baseline = top + acc + hImpl - (hImpl / o.lineHeight) * o._fontSizeFraction;
        acc += o.getHeightOfLine(i);
        if (!line.trim()) return;
        const p = new Point(left + o._getLineLeftOffset(i), baseline).transform(m);
        const fontPx = (o.getHeightOfLine(i) / (o.lineHeight * o._fontSizeMult)) * Math.abs(dec.scaleY);
        const size = Math.max(1, fontPx * f * ptPerUnit);
        pdf.setFontSize(size);
        const measured = pdf.getTextWidth(line);
        const target = o.getLineWidth(i) * Math.abs(dec.scaleX) * f;
        pdf.text(line, ox + p.x * f, oy + p.y * f, { renderingMode: 'invisible', angle: -dec.angle, horizontalScale: measured > 0 ? target / measured : 1 });
      });
    }
  }
  sc.dispose();
}

/** Render one page (serialized JSON string) to an offscreen fabric canvas. */
/**
 * Pages can be passed as their JSON (string or object) or as the page record itself (`design.pages[i]`).
 * Passing the record tells exactly which page it is (two identical pages share the same JSON) —
 * needed for page numbers in the document setup.
 */
export function pageRef(design, p) {
  if (p && typeof p === 'object' && typeof p.json === 'string') return { json: p.json, idx: design.pages.indexOf(p) };
  return { json: p, idx: typeof p === 'string' ? design.pages.findIndex((x) => x.json === p) : -1 };
}

export async function renderPage(design, pageArg, { transparent = false, forceBg = null, bleed = 0, deco = true } = {}) {
  const { json: pageJSON, idx: pageIdx } = pageRef(design, pageArg);
  design = forPage(design, pageIdx >= 0 ? design.pages[pageIdx] : null); // pages can have their own size
  // header/footer, page number, watermark and page border (document setup) — only for real pages of the design
  let num = null;
  if (deco && hasDoc(design)) {
    const idx = typeof deco === 'object' ? -2 : pageIdx;
    num = typeof deco === 'object' ? deco : idx >= 0 ? visibleNumber(design, idx) : null;
  }
  const json = typeof pageJSON === 'string' ? JSON.parse(pageJSON) : pageJSON;
  await ensureFonts([...fontsInJSON(json), ...(num ? decorationFonts(design) : [])]);
  const decoSpecs = num && num.i >= 0 ? docDecorations(design, num.i, num.n) : [];
  const el = document.createElement('canvas');
  const sc = new StaticCanvas(el, { width: design.width + bleed * 2, height: design.height + bleed * 2, enableRetinaScaling: false, renderOnAddRemove: false });
  await sc.loadFromJSON(json);
  if (bleed) {
    // extend the page by `bleed` px on each side (print bleed)
    sc.viewportTransform = [1, 0, 0, 1, bleed, bleed];
    sc.backgroundVpt = false;
    const bi = sc.backgroundImage;
    if (bi) {
      const k = Math.max((design.width + bleed * 2) / bi.width, (design.height + bleed * 2) / bi.height);
      bi.set({ scaleX: k, scaleY: k, originX: 'left', originY: 'top', left: (design.width + bleed * 2 - bi.width * k) / 2, top: (design.height + bleed * 2 - bi.height * k) / 2 });
    }
  }
  if (decoSpecs.length) decorationObjects(fabricNS, decoSpecs, false).forEach((o) => sc.add(o));
  if (transparent) sc.backgroundColor = '';
  else if (!sc.backgroundColor && forceBg) sc.backgroundColor = forceBg;
  // no sc.renderAll() here: every caller draws the page itself (toDataURL / toCanvasElement at its own size) or
  // only reads the objects — drawing the full-size page first doubled the cost of every thumbnail and slide
  return sc;
}

/** Links on a page: [{ url, left, top, width, height }] in design pixels. */
export async function pageLinks(design, pageArg) {
  const { json: pageJSON } = pageRef(design, pageArg);
  const json = typeof pageJSON === 'string' ? JSON.parse(pageJSON) : pageJSON;
  if (!(json.objects || []).some((o) => o.link)) return [];
  const sc = await renderPage(design, json, { deco: false });
  const out = sc.getObjects().filter((o) => o.link && o.visible).map((o) => ({ url: o.link, ...o.getBoundingRect() }));
  sc.dispose();
  return out;
}

export function safeURL(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (!/^(https?:|mailto:|tel:)/i.test(u)) u = /^[\w.-]+@[\w.-]+\.\w+$/.test(u) ? 'mailto:' + u : 'https://' + u.replace(/^\/+/, '');
  // PDF link targets must be plain ASCII: percent-encode Thai and other characters
  try { u = encodeURI(decodeURI(u)); } catch { u = encodeURI(u); }
  return u;
}

export async function pageToDataURL(design, pageJSON, { format = 'png', multiplier = 1, quality = 0.92, transparent = false, bleed = 0 } = {}) {
  const sc = await renderPage(design, pageJSON, { transparent: transparent && format === 'png', forceBg: format === 'png' ? null : '#ffffff', bleed });
  const url = sc.toDataURL({ format, multiplier, quality, enableRetinaScaling: false });
  sc.dispose();
  return url;
}

export async function pageToSVG(design, pageArg) {
  const { json: pageJSON, idx } = pageRef(design, pageArg);
  const json = typeof pageJSON === 'string' ? JSON.parse(pageJSON) : pageJSON;
  const sc = await renderPage(design, pageArg);
  design = forPage(design, idx >= 0 ? design.pages[idx] : null);
  let svg = sc.toSVG({ width: design.width, height: design.height, viewBox: { x: 0, y: 0, width: design.width, height: design.height } });
  sc.dispose();
  const fonts = fontsInJSON(json).filter((f) => FONT_NAMES.includes(f));
  if (fonts.length) {
    // fonts travel inside the file (no internet link), so the SVG looks right anywhere, offline too
    const faces = (await Promise.all(fonts.map((f) => fontFaceInline(f).catch(() => '')))).join('\n');
    if (faces) svg = svg.replace(/<defs>/, `<defs>\n<style type="text/css"><![CDATA[\n${faces}\n]]></style>`);
  }
  return svg;
}

export function dataURLToBlob(url) {
  const [head, body] = url.split(',');
  const mime = head.match(/:(.*?);/)[1];
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

// When the app runs as a claude.ai Artifact, the page cannot download directly: files are offered
// through the platform's `downloads` capability (the viewer confirms). Elsewhere: a normal download.
let hostDownloads;
export function hostDownloadsReady() {
  if (hostDownloads === undefined) {
    const c = typeof window !== 'undefined' && window.claude;
    hostDownloads = c && typeof c.use === 'function' ? Promise.resolve(c.use('downloads')).catch(() => null) : Promise.resolve(null);
  }
  return hostDownloads;
}

export async function downloadBlob(blob, filename) {
  const host = await hostDownloadsReady();
  if (host) {
    try { await host.save({ filename, data: blob }); } catch (e) { if (e && e.code !== 'declined') console.warn('download', e); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** A file name from the design name: characters file systems reject become '-', runs of '-'/spaces collapse. */
export const safeName = (n) => (n || 'design').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s*-[\s-]*/g, '-').replace(/\s+/g, ' ').replace(/^[-\s.]+|[-\s.]+$/g, '').slice(0, 120) || 'design';

/**
 * Export the design.
 * opts: { format: png|jpg|webp|svg|pdf|json, pages: [index], scale, quality, transparent, onProgress }
 */
export async function exportDesign(design, opts) {
  const { format, pages, scale = 1, quality = 0.92, transparent = false, onProgress = () => {} } = opts;
  const name = safeName(design.name);
  const list = pages.map((i) => ({ i, page: design.pages[i] }));

  if (format === 'json') {
    const blob = new Blob([JSON.stringify({ app: 'lai-studio', version: 1, design })], { type: 'application/json' });
    return downloadBlob(blob, `${name}.lai.json`);
  }

  if (format === 'pptx' && opts.editable !== false) {
    const { buildPptx } = await import('./office.js');
    return downloadBlob(await buildPptx(design, list.map((x) => x.page), onProgress), `${name}.pptx`);
  }
  if (format === 'docx') {
    const { buildDocx } = await import('./office.js');
    return downloadBlob(await buildDocx(design, list.map((x) => x.page), onProgress, { mode: opts.docxMode || 'layout' }), `${name}.docx`);
  }
  if (format === 'pptx') {
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    const D0 = forPage(design, list[0]?.page);
    const wIn = D0.width / 96, hIn = D0.height / 96;
    const k = Math.min(1, 13.33 / Math.max(wIn, hIn) * 1.0);
    pptx.defineLayout({ name: 'LAI', width: Math.max(1, wIn * k), height: Math.max(1, hIn * k) });
    pptx.layout = 'LAI';
    for (let n = 0; n < list.length; n++) {
      onProgress(n, list.length);
      const url = await pageToDataURL(design, list[n].page, { format: 'png', multiplier: Math.max(1, scale) });
      // PowerPoint has one slide size: a page of another size is fitted inside it
      const D = forPage(design, list[n].page);
      const f = Math.min(D0.width / D.width, D0.height / D.height);
      const w = (D.width * f) / 96 * k, h = (D.height * f) / 96 * k;
      pptx.addSlide().addImage({ data: url, x: (wIn * k - w) / 2, y: (hIn * k - h) / 2, w, h });
    }
    onProgress(list.length, list.length);
    const blob = await pptx.write({ outputType: 'blob' });
    return downloadBlob(blob, `${name}.pptx`);
  }

  if (format === 'pdf' && opts.print && opts.cmyk) return exportCmykPDF(design, list, name, onProgress, opts.protect);
  if (format === 'pdf' && opts.print) return exportPrintPDF(design, list, name, onProgress, opts.searchable !== false, opts.protect);

  if (format === 'pdf') {
    // one unit for the whole file (mm when any page is paper-sized); every page keeps its own size and orientation
    const unit = list.some((x) => forPage(design, x.page).mm) ? 'mm' : 'pt';
    const dims = (D) => (D.mm ? (unit === 'mm' ? D.mm : D.mm.map((v) => (v / 25.4) * 72)) : [D.width * 0.75, D.height * 0.75].map((v) => (unit === 'mm' ? (v / 72) * 25.4 : v)));
    const [pw0, ph0] = dims(forPage(design, list[0]?.page));
    const pdf = new jsPDF({ orientation: pw0 > ph0 ? 'landscape' : 'portrait', unit, format: [pw0, ph0], compress: true });
    if (opts.searchable !== false) await textLayerFont(pdf);
    for (let k = 0; k < list.length; k++) {
      onProgress(k, list.length);
      const D = forPage(design, list[k].page);
      const [pw, ph] = dims(D);
      if (k > 0) pdf.addPage([pw, ph], pw > ph ? 'landscape' : 'portrait');
      const url = await pageToDataURL(design, list[k].page, { format: 'jpeg', multiplier: scale, quality: 0.95 });
      pdf.addImage(url, 'JPEG', 0, 0, pw, ph, undefined, 'FAST');
      if (opts.searchable !== false) await addTextLayer(pdf, D, list[k].page, pw / D.width, 0, 0, unit === 'mm' ? 72 / 25.4 : 1);
      const f = pw / D.width;
      for (const l of await pageLinks(design, list[k].page)) pdf.link(l.left * f, l.top * f, l.width * f, l.height * f, { url: l.url });
    }
    onProgress(list.length, list.length);
    return savePDF(pdf.output('blob'), `${name}.pdf`, opts.protect);
  }

  const ext = format === 'jpg' ? 'jpg' : format;
  const files = [];
  for (let k = 0; k < list.length; k++) {
    onProgress(k, list.length);
    const { i, page } = list[k];
    let blob;
    if (format === 'svg') {
      blob = new Blob([await pageToSVG(design, page)], { type: 'image/svg+xml' });
    } else {
      const f = format === 'jpg' ? 'jpeg' : format;
      blob = dataURLToBlob(await pageToDataURL(design, page, { format: f, multiplier: scale, quality, transparent }));
    }
    files.push({ blob, filename: list.length > 1 ? `page-${String(i + 1).padStart(2, '0')}.${ext}` : `${name}.${ext}` });
  }
  onProgress(list.length, list.length);

  if (files.length === 1) return downloadBlob(files[0].blob, files[0].filename);
  const zip = new JSZip();
  files.forEach((f) => zip.file(f.filename, f.blob));
  const blob = await zip.generateAsync({ type: 'blob' });
  return downloadBlob(blob, `${name}.zip`);
}

/** Every PDF leaves through here: with `protect` ({ userPassword, print, copy }) it is AES-256 encrypted. */
async function savePDF(data, filename, protect) {
  let blob = data instanceof Blob ? data : new Blob([data], { type: 'application/pdf' });
  if (protect && protect.userPassword) {
    const { encryptPDF } = await import('./pdfcrypt.js');
    blob = await encryptPDF(blob, protect);
  }
  return downloadBlob(blob, filename);
}

/** Open the browser print dialog with every page as an image. */
export async function printDesign(design) {
  // ~300 dpi of the paper: an A4 design (already 2480 px wide) is printed as is, a small social post is doubled.
  // (A fixed ×2 made every A4 page a 4960×7016 PNG — seconds per page and hundreds of MB for a long document.)
  // every page prints on paper of its own size (named @page rules), so a landscape page comes out landscape
  const sizes = [];
  const imgs = [];
  for (const p of design.pages.filter((x) => !x.hidden)) {
    const D = forPage(design, p);
    const targetW = D.mm ? (D.mm[0] / 25.4) * 300 : D.width * 2;
    const multiplier = Math.max(1, Math.min(2, targetW / D.width));
    const size = D.mm ? `${D.mm[0]}mm ${D.mm[1]}mm` : `${D.width * 0.75}pt ${D.height * 0.75}pt`;
    let n = sizes.indexOf(size);
    if (n < 0) n = sizes.push(size) - 1;
    imgs.push({ src: await pageToDataURL(design, p, { format: 'jpeg', quality: 0.95, multiplier }), n });
  }
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  const pageCSS = sizes.map((sz, n) => `@page s${n}{size:${sz};margin:0}.s${n}{page:s${n}}`).join('');
  doc.write(`<!doctype html><html><head><style>@page{size:${sizes[0] || 'auto'};margin:0}${pageCSS}html,body{margin:0}img{display:block;width:100%;height:100vh;object-fit:contain;page-break-after:always;break-after:page}</style></head><body>${imgs.map((x) => `<img class="s${x.n}" src="${x.src}">`).join('')}</body></html>`);
  doc.close();
  // print only when every page picture is decoded (a fixed wait printed blank pages for big documents)
  await Promise.all([...doc.images].map((im) => (im.decode ? im.decode().catch(() => {}) : null)));
  await new Promise((r) => setTimeout(r, 50));
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60000);
}

/**
 * Picture of a rendered page as an object URL, encoded off the main thread (canvas.toBlob). For previews that
 * only live in this session: toDataURL encoded synchronously and froze the page while template previews were made.
 */
export function canvasObjectURL(sc, { multiplier = 1, format = 'jpeg', quality = 0.82 } = {}) {
  const el = sc.toCanvasElement(multiplier);
  return new Promise((resolve, reject) => el.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error('toBlob'))), `image/${format}`, quality));
}

/** Small thumbnail data URL for a page. */
export async function pageThumb(design, pageJSON, width = 240) {
  const { idx } = pageRef(design, pageJSON);
  const D = forPage(design, idx >= 0 ? design.pages[idx] : null);
  return pageToDataURL(design, pageJSON, { format: 'jpeg', multiplier: width / D.width, quality: 0.8 });
}

/** Print-ready PDF: 300 dpi, 3 mm bleed and crop marks. */
async function exportPrintPDF(design, list, name, onProgress, searchable = true, protect = null) {
  const bleedMM = 3, slugMM = 8;
  const trim = (D) => {
    const pxPerMM = D.mm ? D.width / D.mm[0] : 96 / 25.4;
    const tw = D.mm ? D.mm[0] : D.width / pxPerMM, th = D.mm ? D.mm[1] : D.height / pxPerMM;
    return { pxPerMM, tw, th, pw: tw + 2 * (bleedMM + slugMM), ph: th + 2 * (bleedMM + slugMM) };
  };
  const t0 = trim(forPage(design, list[0]?.page));
  const pdf = new jsPDF({ orientation: t0.pw > t0.ph ? 'landscape' : 'portrait', unit: 'mm', format: [t0.pw, t0.ph], compress: true });
  if (searchable) await textLayerFont(pdf);
  for (let k = 0; k < list.length; k++) {
    onProgress(k, list.length);
    const D = forPage(design, list[k].page);
    const { pxPerMM, tw, th, pw, ph } = trim(D);
    const multiplier = Math.max(1, (300 / 25.4) / pxPerMM);
    if (k > 0) pdf.addPage([pw, ph], pw > ph ? 'landscape' : 'portrait');
    const url = await pageToDataURL(design, list[k].page, { format: 'jpeg', multiplier, quality: 0.95, bleed: Math.round(bleedMM * pxPerMM) });
    pdf.addImage(url, 'JPEG', slugMM, slugMM, tw + 2 * bleedMM, th + 2 * bleedMM, undefined, 'FAST');
    const f = tw / D.width, o = slugMM + bleedMM;
    if (searchable) await addTextLayer(pdf, D, list[k].page, f, o, o, 72 / 25.4);
    for (const l of await pageLinks(design, list[k].page)) pdf.link(o + l.left * f, o + l.top * f, l.width * f, l.height * f, { url: l.url });
    // crop marks at the trim edges, drawn in the slug area
    pdf.setDrawColor(0);
    pdf.setLineWidth(0.25);
    const x0 = slugMM + bleedMM, y0 = slugMM + bleedMM, x1 = x0 + tw, y1 = y0 + th;
    const len = slugMM - 1.5;
    for (const x of [x0, x1]) { pdf.line(x, 0.5, x, 0.5 + len); pdf.line(x, ph - 0.5 - len, x, ph - 0.5); }
    for (const y of [y0, y1]) { pdf.line(0.5, y, 0.5 + len, y); pdf.line(pw - 0.5 - len, y, pw - 0.5, y); }
  }
  onProgress(list.length, list.length);
  return savePDF(pdf.output('blob'), `${name}-print.pdf`, protect);
}

/** Print PDF in CMYK (300 dpi, 3 mm bleed, crop marks). */
async function exportCmykPDF(design, list, name, onProgress, protect = null) {
  const pages = [];
  for (let k = 0; k < list.length; k++) {
    onProgress(k, list.length);
    const D = forPage(design, list[k].page);
    const pxPerMM = D.mm ? D.width / D.mm[0] : 96 / 25.4;
    const tw = D.mm ? D.mm[0] : D.width / pxPerMM;
    const th = D.mm ? D.mm[1] : D.height / pxPerMM;
    const multiplier = Math.max(1, (300 / 25.4) / pxPerMM);
    const sc = await renderPage(design, list[k].page, { forceBg: '#ffffff', bleed: Math.round(3 * pxPerMM) });
    const canvas = sc.toCanvasElement(multiplier);
    sc.dispose();
    pages.push({ canvas, trimW: tw, trimH: th, bleed: 3, slug: 8 });
  }
  onProgress(list.length, list.length);
  return savePDF(buildCmykPdf(pages, design.name), `${name}-print-cmyk.pdf`, protect);
}
