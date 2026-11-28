// Check a design before it is downloaded or printed (like Canva's "found 1 warning"):
// text cut by its box or by the page edge, things lying outside the page, pictures that will print blurry,
// empty picture frames, sample text nobody replaced and fonts that are missing or not loaded.
// Nothing is changed — the list only points at the object so it can be fixed.
import { util } from 'fabric';
import { renderPage } from './export.js';
import { FONTS, ensureFonts } from './fonts.js';
import { pageDims } from './pagesize.js';

/** Text the editor puts in a new text box — left as is, it is almost surely a mistake in a finished file. */
export const SAMPLE_TEXTS = ['เพิ่มหัวข้อ', 'เพิ่มหัวข้อย่อย', 'เพิ่มเนื้อความ', 'ข้อความ', 'พิมพ์ข้อความที่นี่'];
const SAMPLE_RE = /lorem ipsum/i;
const SYSTEM_FONTS = /^(sans-serif|serif|monospace|arial|helvetica|tahoma|times new roman|verdana|georgia|courier new|segoe ui|system-ui)$/i;
const MIN_DPI = 150; // print
const MAX_UPSCALE = 1.5; // screen designs: picture shown 1.5× larger than its pixels

const isTextObj = (o) => o && (o.type === 'textbox' || o.type === 'i-text' || o.type === 'text');
const isImg = (o) => o && o.type === 'image';

function bbox(o) {
  const pts = o.getCoords();
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

function label(o) {
  if (isTextObj(o)) return `“${(o.text || '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'ข้อความ'}”`;
  if (isImg(o)) return o.name || 'รูปภาพ';
  return o.name || 'วัตถุ';
}

/** Pixels of the picture behind one pixel of the page (1 = sharp at the design size). */
function upscale(o) {
  const m = util.qrDecompose(o.calcTransformMatrix());
  return Math.max(Math.abs(m.scaleX), Math.abs(m.scaleY));
}

/**
 * Check every visible page. Returns [{ page, path, kind, level, text }] — `path` is the index of the
 * top-level object on that page (what the editor can select), `level` is 'warn' or 'info'.
 */
export async function checkDesign(design, { pages = null } = {}) {
  const list = (pages || design.pages.map((_, i) => i)).filter((i) => !design.pages[i].hidden);
  const issues = [];
  const known = new Set(FONTS.map((f) => f[0]));
  const fontsSeen = new Map(); // family → { page, path } where it is first used

  for (const i of list) {
    const { width: W, height: H, mm } = pageDims(design, design.pages[i]); // pages can have their own size
    const pxPerInch = mm ? W / (mm[0] / 25.4) : null;
    const tol = Math.max(2, W * 0.002);
    const sc = await renderPage(design, design.pages[i], { deco: false });
    const add = (path, kind, text, level = 'warn') => issues.push({ page: i, path, kind, level, text });
    sc.getObjects().forEach((top, path) => {
      if (top.visible === false) return;
      const tb = bbox(top);
      // completely outside the page: invisible in the file, usually left there by mistake
      if (tb.r <= 0 || tb.b <= 0 || tb.l >= W || tb.t >= H) {
        add(path, 'outside', `${label(top)} อยู่นอกหน้า (จะไม่เห็นในไฟล์)`);
        return;
      }
      const walk = (o) => {
        if (o.visible === false) return;
        if (o.getObjects && o.type !== 'activeselection') o.getObjects().forEach(walk);
        if (isTextObj(o)) {
          const t = (o.text || '').trim();
          if (o.fontFamily && !fontsSeen.has(o.fontFamily)) fontsSeen.set(o.fontFamily, { page: i, path });
          if (!o.autoPage && !o.autoToc && !o.autoText && (SAMPLE_TEXTS.includes(t) || SAMPLE_RE.test(t))) add(path, 'sample', `ข้อความตัวอย่างยังไม่ได้แก้: ${label(o)}`);
          // a word wider than its box sticks out of it
          const widest = Math.max(0, ...(o.__lineWidths || []));
          if (o.type === 'textbox' && widest > o.width + 1) add(path, 'overflow', `ข้อความยาวเกินกล่อง: ${label(o)}`);
          const b = bbox(o);
          if (b.l < -tol || b.t < -tol || b.r > W + tol || b.b > H + tol) add(path, 'edge', `ข้อความล้นขอบหน้า ถูกตัด: ${label(o)}`);
        }
        if (isImg(o)) {
          if (o.placeholder) { add(path, 'empty', `${o.name || 'ช่องรูป'} ยังว่าง (ยังไม่ได้ใส่รูป)`); return; }
          const k = upscale(o);
          if (pxPerInch) {
            const dpi = Math.round(pxPerInch / k);
            if (dpi < MIN_DPI) add(path, 'lowres', `${label(o)} ความละเอียดต่ำ (${dpi} dpi เมื่อพิมพ์ ควรไม่ต่ำกว่า ${MIN_DPI}) อาจพิมพ์ออกมาแตก`);
          } else if (k > MAX_UPSCALE) add(path, 'lowres', `${label(o)} ถูกขยายเกินขนาดจริง ${k.toFixed(1)} เท่า อาจดูแตก`);
        }
      };
      walk(top);
    });
    sc.dispose();
  }

  // fonts: not shipped with the program → shown in a fallback font; shipped but not loaded → wrong spacing
  if (fontsSeen.size) await Promise.race([ensureFonts([...fontsSeen.keys()].filter((f) => known.has(f))), new Promise((r) => setTimeout(r, 3000))]);
  for (const [fam, { page, path }] of fontsSeen) {
    if (!known.has(fam) && !SYSTEM_FONTS.test(fam)) issues.push({ page, path, kind: 'font', level: 'warn', text: `ฟอนต์ "${fam}" ไม่มีในโปรแกรม จะแสดงเป็นฟอนต์สำรอง` });
    else if (known.has(fam) && !document.fonts.check(`16px "${fam}"`, 'กA')) issues.push({ page, path, kind: 'font', level: 'warn', text: `ฟอนต์ "${fam}" ยังโหลดไม่เสร็จ ตัวอักษรอาจผิดรูป` });
  }
  return issues;
}

