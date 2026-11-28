// Brand kit, part 2: company templates (a design saved for everyone at the office to start from) and moving the
// whole kit — colours, fonts, logos, company templates — to another computer as one file.
// Everything stays local: IndexedDB on this computer, a .json file the user carries.
import { esc, toast, promptDialog, confirmDialog } from './ui.js';
import { ensureFonts, fontsInJSON } from './fonts.js';
import { pageThumb, downloadBlob, safeName } from './export.js';
import { listUploads, saveUpload, uid, listOrgTemplates, getOrgTemplate, saveOrgTemplate, deleteOrgTemplate } from './storage.js';
import { pageDims, setPageDims } from './pagesize.js';

const KIT = 'lai-brand-kit';

export const brandkit = {
  /** Save every page of the design (as it is now) as a company template. */
  async saveAsOrgTemplate() {
    this.flushText();
    this.design.pages[this.cur].json = this.serialize();
    const name = await promptDialog('ชื่อเทมเพลตองค์กร', this.design.name || 'เทมเพลตองค์กร');
    if (name === null || !String(name).trim()) return;
    const d = this.design;
    const pages = d.pages.map((p) => {
      const dims = pageDims(d, p);
      const out = { id: uid(), json: p.json, ...(p.title ? { title: p.title } : {}), ...(p.notes ? { notes: p.notes } : {}) };
      if (dims.width !== d.width || dims.height !== d.height) Object.assign(out, { width: dims.width, height: dims.height, ...(dims.mm ? { mm: dims.mm } : {}) });
      return out;
    });
    let thumb = '';
    try { thumb = await pageThumb(d, d.pages[0], 240); } catch { /* no thumbnail */ }
    await saveOrgTemplate({ id: uid(), name: String(name).trim(), width: d.width, height: d.height, mm: d.mm || null, doc: d.doc || null, pages, thumb, createdAt: Date.now() });
    toast(`บันทึก "${String(name).trim()}" เป็นเทมเพลตองค์กรแล้ว (${pages.length} หน้า) — อยู่ในแผงแบรนด์ แผงเทมเพลต และหน้าแรก`, 'ok', 4000);
    if (this.panel === 'brand' || this.panel === 'templates') this.renderPanel();
  },

  /** Put a company template's pages into this design (the empty page on screen is used for the first one). */
  async useOrgTemplate(id) {
    const t = await getOrgTemplate(id);
    if (!t) return toast('ไม่พบเทมเพลตนี้', 'error');
    toast('กำลังใช้เทมเพลตองค์กร…');
    this.flushText();
    this.design.pages[this.cur].json = this.serialize();
    const fonts = new Set();
    t.pages.forEach((p) => fontsInJSON(JSON.parse(p.json)).forEach((f) => fonts.add(f)));
    await Promise.race([ensureFonts([...fonts]), new Promise((r) => setTimeout(r, 3000))]);
    const fresh = t.pages.map((p) => {
      const dims = pageDims(t, p); // its own size: a template made at another size keeps its pages' size
      const out = { id: uid(), json: p.json, ...(p.title ? { title: p.title } : {}), ...(p.notes ? { notes: p.notes } : {}) };
      setPageDims(this.design, out, dims.width, dims.height, dims.mm);
      return out;
    });
    const empty = this.canvas.getObjects().length === 0 && !this.pageLocked();
    const at = empty ? this.cur : this.cur + 1;
    this.design.pages.splice(at, empty ? 1 : 0, ...fresh);
    await this.loadPage(at, { fit: true });
    this.pushHistory();
    this.scheduleSave();
    this.thumbAllPages(true);
    toast(`ใส่เทมเพลตองค์กร "${t.name}" ${fresh.length} หน้า${empty ? '' : ' (เป็นหน้าใหม่)'} แล้ว`, 'ok');
    if (window.innerWidth < 760) this.openPanel(null);
  },

  async deleteOrgTemplate(id) {
    const t = (await listOrgTemplates()).find((x) => x.id === id);
    if (!t) return;
    if (!(await confirmDialog(`ลบเทมเพลตองค์กร "${t.name}"? (งานที่สร้างจากเทมเพลตนี้แล้วไม่หายไป)`, 'ลบ', true))) return;
    await deleteOrgTemplate(id);
    toast('ลบเทมเพลตองค์กรแล้ว');
    this.renderPanel();
  },

  /** One file with the whole kit, to bring to another computer. */
  async exportBrandKit() {
    toast('กำลังรวมชุดแบรนด์…');
    const logos = (await listUploads()).filter((u) => u.brand).map((u) => ({ name: u.name || 'โลโก้', url: u.url }));
    const templates = [];
    for (const m of await listOrgTemplates()) {
      const t = await getOrgTemplate(m.id);
      if (t) templates.push({ name: t.name, width: t.width, height: t.height, mm: t.mm || null, doc: t.doc || null, thumb: t.thumb || '', pages: t.pages.map(({ id, ...p }) => p) });
    }
    const kit = { app: 'lai-studio', kind: KIT, version: 1, createdAt: new Date().toISOString(), colors: this.brandColors(), fonts: this.brandFonts(), logos, templates };
    const blob = new Blob([JSON.stringify(kit)], { type: 'application/json' });
    await downloadBlob(blob, `${safeName('ชุดแบรนด์')}.lai-brand.json`);
    toast(`ส่งออกชุดแบรนด์แล้ว: สี ${kit.colors.length} · ฟอนต์ ${Object.keys(kit.fonts).length} · โลโก้ ${logos.length} · เทมเพลต ${templates.length}`, 'ok', 4000);
  },

  /** Merge a kit file into this computer's kit (nothing already here is removed). */
  async importBrandKit(file) {
    let kit;
    try { kit = JSON.parse(await file.text()); } catch { kit = null; }
    if (!kit || kit.app !== 'lai-studio' || kit.kind !== KIT) return toast('ไฟล์นี้ไม่ใช่ชุดแบรนด์ของ Lai Studio (.lai-brand.json)', 'error', 4000);
    let nc = 0, nl = 0, nt = 0;
    for (const c of (kit.colors || []).slice().reverse()) {
      if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) && !this.brandColors().includes(c)) { this.addBrandColor(c); nc++; }
    }
    const fonts = kit.fonts && typeof kit.fonts === 'object' ? kit.fonts : {};
    for (const [k, f] of Object.entries(fonts)) if (typeof f === 'string' && f) this.setBrandFont(k, f);
    const have = new Set((await listUploads()).filter((u) => u.brand).map((u) => u.url));
    for (const l of kit.logos || []) {
      if (typeof l?.url !== 'string' || !/^data:image\//.test(l.url) || have.has(l.url)) continue;
      await saveUpload({ id: uid(), url: l.url, name: String(l.name || 'โลโก้').slice(0, 80), createdAt: Date.now(), brand: true });
      nl++;
    }
    const existing = new Set((await listOrgTemplates()).map((t) => `${t.name}|${t.pageCount ?? 0}`));
    for (const t of kit.templates || []) {
      if (!t || !Array.isArray(t.pages) || !t.pages.length || !t.width || !t.height) continue;
      if (existing.has(`${t.name}|${t.pages.length}`)) continue;
      const pages = t.pages.filter((p) => typeof p.json === 'string').map((p) => ({ ...p, id: uid() }));
      await saveOrgTemplate({ id: uid(), name: String(t.name || 'เทมเพลตองค์กร').slice(0, 120), width: +t.width, height: +t.height, mm: t.mm || null, doc: t.doc || null, thumb: typeof t.thumb === 'string' && t.thumb.startsWith('data:image/') ? t.thumb : '', pages, createdAt: Date.now() });
      nt++;
    }
    await ensureFonts(Object.values(fonts).filter(Boolean));
    this.renderPanel();
    toast(`นำเข้าชุดแบรนด์แล้ว: สีใหม่ ${nc} · ฟอนต์ ${Object.keys(fonts).length} · โลโก้ใหม่ ${nl} · เทมเพลตใหม่ ${nt}`, 'ok', 4500);
  },
};

/** HTML of company template cards (brand panel and templates panel). */
export function orgCardsHTML(list, { del = true } = {}) {
  return list.map((t) => `<div class="org">
      <button class="org-img" data-act="org-use:${t.id}" title="ใช้เทมเพลตองค์กร ${esc(t.name)}">${t.thumb ? `<img src="${t.thumb}" alt="">` : '<span>⭐</span>'}</button>
      <span class="org-name">${esc(t.name)} <small>${t.pageCount ?? t.pages?.length ?? 0} หน้า</small></span>
      ${del ? `<button class="up-del" data-act="org-del:${t.id}" title="ลบเทมเพลตองค์กร ${esc(t.name)}">×</button>` : ''}
    </div>`).join('');
}
