// Width × height fields with a unit picker (px / mm / cm / inch) and an aspect-ratio lock.
// Physical units map to pixels at 150 dpi — the same density the paper presets use
// (A4 = 1240 × 1754 px) — and keep `mm` on the design so PDF/print get the real paper size.
import { esc } from './ui.js';

export const DPI = 150;
export const MIN_PX = 16, MAX_PX = 8000;
const UNITS = {
  px: { label: 'px', perMm: null, dp: 0 },
  mm: { label: 'มม.', perMm: 1, dp: 1 },
  cm: { label: 'ซม.', perMm: 0.1, dp: 2 },
  in: { label: 'นิ้ว', perMm: 1 / 25.4, dp: 2 },
};
const PX_PER_MM = DPI / 25.4;
const round = (v, dp) => { const k = 10 ** dp; return Math.round(v * k) / k; };

/** px value → number shown in `unit` (px designs without mm stay exact) */
function fromPx(px, unit) { const u = UNITS[unit]; return u.perMm == null ? Math.round(px) : round((px / PX_PER_MM) * u.perMm, u.dp); }
function toMm(v, unit) { return v / UNITS[unit].perMm; }

/**
 * HTML for the fields. `size` = { w, h, mm } in px (+ optional mm pair); the unit starts
 * as mm when the design already has a paper size, else px.
 */
export function sizeFieldsHTML({ w, h, mm } = {}, { compact = false } = {}) {
  const unit = mm ? 'mm' : 'px';
  const vw = mm ? mm[0] : w, vh = mm ? mm[1] : h;
  const opts = Object.entries(UNITS).map(([k, u]) => `<option value="${k}"${k === unit ? ' selected' : ''}>${esc(u.label)}</option>`).join('');
  const cls = compact ? 'input xs' : 'input';
  return `<div class="size-form${compact ? ' compact' : ''}" data-size-form>
      <label>กว้าง <input class="${cls}" type="number" step="any" min="0" data-w value="${vw}"></label>
      <button type="button" class="size-lock" data-lock aria-pressed="false" title="ล็อกอัตราส่วน" aria-label="ล็อกอัตราส่วน">🔓</button>
      <label>สูง <input class="${cls}" type="number" step="any" min="0" data-h value="${vh}"></label>
      <label class="size-unit">หน่วย <select class="${cls}" data-unit aria-label="หน่วย">${opts}</select></label>
    </div>`;
}

/**
 * Wires the fields inside `root`. Returns { read() } → { w, h, mm } in px, or { error } with a
 * Thai message (range given in the chosen unit).
 */
export function bindSizeFields(root, onFocus) {
  const f = root.querySelector('[data-size-form]');
  const iw = f.querySelector('[data-w]'), ih = f.querySelector('[data-h]');
  const sel = f.querySelector('[data-unit]'), lock = f.querySelector('[data-lock]');
  let unit = sel.value, ratio = 0;
  const num = (i) => parseFloat(i.value);
  const setLock = (on) => {
    lock.setAttribute('aria-pressed', on ? 'true' : 'false');
    lock.textContent = on ? '🔒' : '🔓';
    lock.classList.toggle('on', on);
    ratio = on && num(iw) > 0 && num(ih) > 0 ? num(iw) / num(ih) : 0;
  };
  lock.onclick = () => setLock(!ratio);
  const follow = (src, dst, r) => {
    if (!ratio || !(num(src) > 0)) return;
    const v = r(num(src));
    dst.value = round(v, UNITS[unit].dp);
  };
  iw.addEventListener('input', () => follow(iw, ih, (v) => v / ratio));
  ih.addEventListener('input', () => follow(ih, iw, (v) => v * ratio));
  sel.onchange = () => {
    const next = sel.value;
    for (const i of [iw, ih]) {
      const v = num(i);
      if (!(v > 0)) continue;
      const px = unit === 'px' ? v : toMm(v, unit) * PX_PER_MM;
      i.value = fromPx(px, next);
    }
    unit = next;
  };
  if (onFocus) [iw, ih, sel].forEach((i) => i.addEventListener('focus', onFocus));
  return {
    read() {
      const vw = num(iw), vh = num(ih);
      const toPx = (v) => (unit === 'px' ? Math.round(v) : Math.round(toMm(v, unit) * PX_PER_MM));
      const w = toPx(vw), h = toPx(vh);
      if (!(w >= MIN_PX && h >= MIN_PX && w <= MAX_PX && h <= MAX_PX)) {
        const lo = fromPx(MIN_PX, unit), hi = fromPx(MAX_PX, unit);
        return { error: `ขนาดต้องอยู่ระหว่าง ${lo} – ${hi} ${UNITS[unit].label}` };
      }
      const mm = unit === 'px' ? null : [round(toMm(vw, unit), 1), round(toMm(vh, unit), 1)];
      return { w, h, mm };
    },
  };
}
