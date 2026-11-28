// Scroll view (like Word / Canva's "scroll" page view): every page stacked top to bottom in the workspace.
// The page being edited is the real canvas; the others are pictures of their pages, drawn only when they come
// near the screen. Scrolling another page into view (or clicking it) makes that page the one being edited.
import { h } from './ui.js';
import { renderPage, canvasObjectURL } from './export.js';
import { pageDims } from './pagesize.js';

export const scrollview = {
  /** Turn the scroll view on/off (remembered in this browser). */
  toggleScrollView(on = !this.scrollMode) {
    this.scrollMode = !!on;
    try { localStorage.setItem('lai-view', on ? 'scroll' : 'page'); } catch { /* storage blocked */ }
    const ws = this.$('[data-ws]');
    ws.classList.toggle('scroll-mode', this.scrollMode);
    this.$('[data-act="view-scroll"]')?.classList.toggle('on', this.scrollMode);
    if (!this.scrollMode) {
      this._svObs?.disconnect();
      ws.querySelectorAll('.sv-page').forEach((e) => e.remove());
      this._svSig = null;
      this.fitZoom();
      ws.scrollTop = 0;
      return;
    }
    this.fitZoom();
    this.layoutScroll(true);
  },

  /** Zoom for the scroll view: the widest page fills the workspace width (pages are read top to bottom). */
  scrollZoomValue() {
    const ws = this.$('[data-ws]');
    const pad = window.innerWidth < 760 ? 16 : 56;
    const widest = Math.max(...this.design.pages.map((p) => pageDims(this.design, p).width));
    const z = (ws.clientWidth - pad - 2 * this.pad) / widest;
    return z > 0 ? Math.min(z, 1) : 0.3;
  },

  /** Put the page pictures around the live canvas, in page order. */
  layoutScroll(scrollToCur = false) {
    if (!this.scrollMode) return;
    const ws = this.$('[data-ws]'), wrap = this.$('[data-wrap]');
    const M = this.pad, z = this.zoom;
    this._svSig = this.svSignature();
    ws.querySelectorAll('.sv-page').forEach((e) => e.remove());
    this._svObs?.disconnect();
    this._svObs = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) this.renderScrollPage(+en.target.dataset.sv); }), { root: ws, rootMargin: '800px 0px' });
    this._svImgs = this._svImgs || new Map(); // page id → { json, key, url }
    this.design.pages.forEach((p, i) => {
      if (i === this.cur) { ws.appendChild(wrap); return; }
      const d = pageDims(this.design, p);
      const w = Math.round(d.width * z), hh = Math.round(d.height * z);
      const el = h(`<div class="sv-page ${p.hidden ? 'is-hidden' : ''}" data-sv="${i}" style="width:${w + 2 * M}px;height:${hh + 2 * M}px" title="คลิกเพื่อแก้ไขหน้า ${i + 1}">
          <div class="sv-paper" style="left:${M}px;top:${M}px;width:${w}px;height:${hh}px"><img alt="หน้า ${i + 1}" draggable="false"></div>
          <span class="sv-num">${i + 1}${p.hidden ? ' · ซ่อนอยู่' : ''}</span></div>`);
      ws.appendChild(el);
      this._svObs.observe(el);
      const c = this._svImgs.get(p.id);
      if (c && c.json === p.json && c.key === z) el.querySelector('img').src = c.url;
    });
    wrap.dataset.svNum = this.cur + 1;
    if (scrollToCur) requestAnimationFrame(() => { ws.scrollTop = Math.max(0, wrap.offsetTop - 16); });
  },

  /** Picture of page i at the current zoom (drawn from its saved JSON). */
  async renderScrollPage(i) {
    const p = this.design.pages[i];
    if (!p || i === this.cur) return;
    const z = this.zoom;
    const c = this._svImgs.get(p.id);
    const set = (url) => { const img = this.$(`.sv-page[data-sv="${i}"] img`); if (img && this.design.pages[i] === p) img.src = url; };
    if (c && c.json === p.json && c.key === z) return set(c.url);
    if (c?.pending === p.json + z) return;
    this._svImgs.set(p.id, { ...(c || {}), pending: p.json + z });
    try {
      const sc = await renderPage(this.design, p, { forceBg: '#ffffff' });
      const url = await canvasObjectURL(sc, { multiplier: Math.min(2, z * (window.devicePixelRatio || 1)), format: 'jpeg', quality: 0.85 });
      sc.dispose();
      if (c?.url) URL.revokeObjectURL(c.url);
      this._svImgs.set(p.id, { json: p.json, key: z, url });
      set(url);
    } catch (e) { console.error(e); this._svImgs.delete(p.id); }
  },

  /** Pages, their order, sizes and the page on screen — when this changes the stack is laid out again. */
  svSignature() {
    return [this.cur, this.zoom, ...this.design.pages.map((p) => `${p.id}:${p.width || ''}x${p.height || ''}:${p.hidden ? 1 : 0}`)].join('|');
  },

  /** Called after page changes / zoom: re-stack when needed. */
  syncScrollView() {
    if (this.scrollMode && this.svSignature() !== this._svSig) this.layoutScroll();
  },

  /** Scrolling: the page that fills most of the screen becomes the one being edited. */
  onScrollViewScroll() {
    if (!this.scrollMode) return;
    clearTimeout(this._svT);
    this._svT = setTimeout(() => {
      if (!this.scrollMode || this.loading || this.canvas.getActiveObject()?.isEditing || this._crop) return;
      const ws = this.$('[data-ws]');
      const r = ws.getBoundingClientRect();
      const seen = (el) => { const b = el.getBoundingClientRect(); return Math.max(0, Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top)) / Math.max(1, Math.min(b.height, r.height)); };
      const wrap = this.$('[data-wrap]');
      if (seen(wrap) >= 0.5) return;
      let best = null, bv = 0;
      ws.querySelectorAll('.sv-page').forEach((el) => { const v = seen(el); if (v > bv) { bv = v; best = el; } });
      if (best && bv >= 0.5) this.scrollViewGoto(+best.dataset.sv);
    }, 160);
  },

  /** Make page i the one being edited without moving the view. */
  async scrollViewGoto(i) {
    const ws = this.$('[data-ws]');
    const el = this.$(`.sv-page[data-sv="${i}"]`);
    const before = el ? el.getBoundingClientRect().top : null;
    await this.gotoPage(i);
    this.syncScrollView();
    const wrap = this.$('[data-wrap]');
    if (before !== null) ws.scrollTop += wrap.getBoundingClientRect().top - before;
  },
};
