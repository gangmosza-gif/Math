// "Use this template's style" (like Canva): take a template's main colours and its heading/body fonts and put
// them on the design the user already made — positions, text and pictures stay as they are.
// Colours: the design's own colours are ranked by how much of the page they cover and swapped, rank for rank,
// with the template's. Neutrals (white, black, greys) are left alone so pages and body text stay readable.
// Fonts: big text (≥ 5.5% of the page's short side) gets the template's heading font, the rest its body font.
import { Color } from 'fabric';

const HEAD = 0.055;
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;

function rgba(c) {
  if (typeof c !== 'string' || !COLOR_RE.test(c.trim())) return null;
  try { return new Color(c.trim()).getSource(); } catch { return null; }
}
const toHex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  const s = mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn);
  return { s, l };
}
/** White, black and greys: kept as they are. */
export function isNeutral(c) {
  const v = rgba(c);
  if (!v) return true;
  const { s, l } = hsl(v);
  return s < 0.18 || l > 0.94 || l < 0.07;
}
function hueOf([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
function fromHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const areaOf = (o) => Math.abs((o.width || 0) * (o.scaleX || 1) * (o.height || 0) * (o.scaleY || 1)) || 1;
const isText = (o) => /text/i.test(o.type || '');

/** Every colour of a page with a weight (≈ area it covers). */
function collectColors(json, W, H, add) {
  const paint = (p, w) => {
    if (!p) return;
    if (typeof p === 'string') return add(p, w);
    if (p.colorStops) p.colorStops.forEach((s) => add(s.color, w / p.colorStops.length));
  };
  paint(json.background, W * H);
  const walk = (o, k = 1) => {
    if (!o || o.visible === false) return;
    const a = areaOf(o) * k;
    if (o.type !== 'image') {
      paint(o.fill, isText(o) ? a * 0.5 : a);
      paint(o.stroke, a * 0.05);
    }
    (o.objects || []).forEach((c) => walk(c, k * Math.abs((o.scaleX || 1) * (o.scaleY || 1))));
  };
  (json.objects || []).forEach((o) => walk(o));
}

/** Ranked chromatic colours (similar shades merged). */
function rankColors(entries) {
  const groups = [];
  for (const [c, w] of entries) {
    const v = rgba(c);
    if (!v || v[3] === 0 || isNeutral(c)) continue;
    const g = groups.find((x) => dist(x.rgb, v) < 28);
    if (g) g.w += w; else groups.push({ rgb: v.slice(0, 3), w, hex: toHex(v) });
  }
  return groups.sort((a, b) => b.w - a.w);
}

function collectFonts(json, U) {
  const heads = new Map(), bodies = new Map();
  const walk = (o, k = 1) => {
    if (!o) return;
    if (isText(o) && o.fontFamily) {
      const size = (o.fontSize || 0) * Math.abs(o.scaleY || 1) * k;
      const m = size >= U * HEAD ? heads : bodies;
      m.set(o.fontFamily, (m.get(o.fontFamily) || 0) + Math.max(1, String(o.text || '').length) * size);
    }
    (o.objects || []).forEach((c) => walk(c, k * Math.abs(o.scaleY || 1)));
  };
  (json.objects || []).forEach((o) => walk(o));
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return { heading: top(heads), body: top(bodies) };
}

/** Style of a template page JSON (object or string). */
export function extractStyle(json, W, H) {
  const j = typeof json === 'string' ? JSON.parse(json) : json;
  const entries = [];
  collectColors(j, W, H, (c, w) => entries.push([c, w]));
  const fonts = collectFonts(j, Math.min(W, H));
  return { colors: rankColors(entries).map((g) => g.hex), heading: fonts.heading || fonts.body, body: fonts.body || fonts.heading };
}

/**
 * Restyle the design's pages in place. `pages`: [{ json, width, height }], style from extractStyle.
 * Returns { pages: pages changed, colors: design colours swapped, fonts: texts given another font }.
 */
export function applyStyle(pages, style) {
  // the design's colours, ranked over all pages together
  const entries = [];
  for (const p of pages) collectColors(JSON.parse(p.json), p.width, p.height, (c, w) => entries.push([c, w]));
  const own = rankColors(entries);
  const target = style.colors || [];
  const swap = (c) => {
    if (!target.length || typeof c !== 'string') return c;
    const v = rgba(c);
    if (!v || isNeutral(c)) return c;
    let best = 0, bd = Infinity;
    own.forEach((g, i) => { const d = dist(g.rgb, v); if (d < bd) { bd = d; best = i; } });
    let t = rgba(target[best % target.length]);
    if (!t) return c;
    // a pale tint (page or box background) stays a pale tint: the template's hue at the original lightness
    const src = hsl(v);
    if (src.l > 0.82) t = fromHsl(hueOf(t), Math.min(0.9, hsl(t).s), src.l);
    return v[3] < 1 ? `rgba(${Math.round(t[0])},${Math.round(t[1])},${Math.round(t[2])},${v[3]})` : toHex(t);
  };
  const paint = (p) => {
    if (typeof p === 'string') return swap(p);
    if (p && p.colorStops) p.colorStops.forEach((s) => { s.color = swap(s.color); });
    return p;
  };
  let changed = 0, fonts = 0;
  const swapDeep = (x) => {
    // colours inside table/chart data (rebuilt from it): every colour string, anywhere
    if (Array.isArray(x)) return x.map(swapDeep);
    if (x && typeof x === 'object') { for (const k of Object.keys(x)) x[k] = swapDeep(x[k]); return x; }
    if (typeof x === 'string' && rgba(x)) return swap(x);
    return x;
  };
  for (const p of pages) {
    const j = JSON.parse(p.json);
    const U = Math.min(p.width, p.height);
    const before = JSON.stringify([j.background, j.objects]);
    j.background = paint(j.background);
    const walk = (o, k = 1) => {
      if (!o) return;
      if (o.type !== 'image') {
        o.fill = paint(o.fill);
        if (typeof o.stroke === 'string') o.stroke = swap(o.stroke);
      }
      if (isText(o)) {
        if (Array.isArray(o.styles)) o.styles.forEach((s) => { if (s?.style) { if (s.style.fill) s.style.fill = swap(s.style.fill); delete s.style.fontFamily; } });
        const size = (o.fontSize || 0) * Math.abs(o.scaleY || 1) * k;
        const want = size >= U * HEAD ? style.heading : style.body;
        if (want && o.fontFamily !== want && !o.autoPage && !o.autoToc) { o.fontFamily = want; fonts++; }
      }
      if (o.smart) {
        swapDeep(o.smart);
        if (o.smart.fontFamily && style.body) o.smart.fontFamily = style.body;
        o.smart._dirty = true;
      }
      (o.objects || []).forEach((c) => walk(c, k * Math.abs(o.scaleY || 1)));
    };
    (j.objects || []).forEach((o) => walk(o));
    if (JSON.stringify([j.background, j.objects]) !== before) { changed++; p.json = JSON.stringify(j); }
  }
  return { pages: changed, colors: target.length ? own.length : 0, fonts };
}
