/*
 * Screen audit: open every screen, panel, toolbar, popover and dialog, take a screenshot of each,
 * and check the DOM for display problems (broken images, empty icons, "undefined"/"NaN" text,
 * clipped labels, menus off-screen, toolbar overflow, page errors).
 *
 *   npm run dev   (port 5173)  then   node tests/screen-audit.cjs
 *   AUDIT_URL=http://localhost:4179/ to audit a preview build instead.
 * Output: tests/report-screens/  (one PNG per state + ISSUES.md)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const URL = process.env.AUDIT_URL || 'http://localhost:5173/';
const OUT = path.join(__dirname, 'report-screens');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let page;
let n = 0;
const issues = [];
const errors = [];
const wait = (ms) => page.waitForTimeout(ms);

function auditDOM() {
  const vis = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0; };
  const out = [];
  const where = (e) => { const t = e.closest('[title]'); return (t && t.title) || e.className?.baseVal || e.className || e.tagName; };
  document.querySelectorAll('img').forEach((i) => { if (vis(i) && i.getAttribute('src') && i.complete && i.naturalWidth === 0) out.push('รูปเสีย: ' + i.getAttribute('src').slice(0, 60) + ' @' + where(i)); });
  document.querySelectorAll('svg.ic').forEach((s) => { if (vis(s) && !s.innerHTML.trim()) out.push('ไอคอนว่าง @' + where(s.parentElement)); });
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = w.nextNode())) {
    if (/\b(undefined|NaN|null)\b|\[object /.test(t.textContent) && vis(t.parentElement) && !t.parentElement.closest('textarea,script,style')) out.push('ข้อความผิด: "' + t.textContent.trim().slice(0, 60) + '"');
  }
  document.querySelectorAll('[title],[placeholder],[aria-label]').forEach((e) => {
    for (const a of ['title', 'placeholder', 'aria-label']) { const v = e.getAttribute(a); if (v && /\b(undefined|NaN)\b|\[object /.test(v) && vis(e)) out.push(`${a} ผิด: "${v.slice(0, 60)}"`); }
  });
  document.querySelectorAll('input').forEach((e) => { if (vis(e) && /^(undefined|NaN|null)$/.test(e.value)) out.push('ค่าในช่องผิด: ' + e.value + ' @' + where(e)); });
  document.querySelectorAll('.popover, .modal, .ctxmenu, .ctx-menu, .sheet, .toast').forEach((e) => {
    if (!vis(e)) return;
    const r = e.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`ล้นจอ: .${String(e.className).split(' ').join('.')} [${[r.left, r.top, r.right, r.bottom].map(Math.round)}] จอ ${innerWidth}x${innerHeight}`);
  });
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push('หน้าเลื่อนแนวนอนได้ ' + document.documentElement.scrollWidth + ' > ' + innerWidth);
  document.querySelectorAll('button, label, h1, h2, h3, h4, b, small, span, .tpl-name, kbd, td, th, option').forEach((e) => {
    if (!vis(e) || e.closest('.hscroll, .font-list, .canvas-container, svg')) return;
    const cs = getComputedStyle(e);
    if (cs.overflow === 'visible' || cs.textOverflow === 'ellipsis' || /auto|scroll/.test(cs.overflowX)) return;
    if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && e.textContent.trim()) out.push(`ตัวอักษรถูกตัด: <${e.tagName.toLowerCase()} class="${e.className}"> "${e.textContent.trim().slice(0, 30)}" ${e.scrollWidth}>${e.clientWidth}`);
  });
  // a child sticking out of a box that hides overflow (e.g. a button cut off at the edge of a toolbar or panel)
  document.querySelectorAll('.ctxbar, .panel-body, .modal-body, .popover, .topbar, .pagebar').forEach((box) => {
    if (!vis(box)) return;
    const cs = getComputedStyle(box);
    const br = box.getBoundingClientRect();
    if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) {
      if (box.scrollWidth > box.clientWidth + 2 && cs.overflowX !== 'hidden') out.push(`กล่องเลื่อนแนวนอน: .${String(box.className).split(' ')[0]} ${box.scrollWidth}>${box.clientWidth}`);
      return;
    }
    [...box.querySelectorAll('button, input, select, label')].forEach((c) => {
      if (!vis(c)) return;
      const r = c.getBoundingClientRect();
      if (r.right > br.right + 2 || r.left < br.left - 2) out.push(`ปุ่มเกินขอบ .${String(box.className).split(' ')[0]}: "${(c.title || c.textContent).trim().slice(0, 30)}" [${Math.round(r.left)}–${Math.round(r.right)}] กล่อง [${Math.round(br.left)}–${Math.round(br.right)}]`);
    });
  });
  // an empty panel / modal body
  document.querySelectorAll('.panel-body, .modal-body').forEach((b) => { if (vis(b) && !b.textContent.trim() && !b.querySelector('img,canvas,svg,input')) out.push('เนื้อหาว่าง: .' + b.className); });
  return out;
}

async function snap(label) {
  await wait(250);
  n++;
  const file = `${String(n).padStart(3, '0')}-${label.replace(/[^\w฀-๿-]+/g, '_').slice(0, 60)}.png`;
  await page.screenshot({ path: path.join(OUT, file) });
  const found = await page.evaluate(auditDOM);
  const uniq = [...new Set(found)];
  if (uniq.length) issues.push({ label, file, list: uniq });
  process.stdout.write(`${uniq.length ? '✗' : '✓'} ${label}${uniq.length ? `\n    ${uniq.slice(0, 6).join('\n    ')}` : ''}\n`);
}
const esc = async (k = 2) => { for (let i = 0; i < k; i++) { await page.keyboard.press('Escape'); await wait(60); } };
const closeAll = () => page.evaluate(() => { document.querySelectorAll('.popover').forEach((p) => p.remove()); document.querySelectorAll('.modal-back').forEach((m) => m.querySelector('[data-close], .modal-close')?.click()); });

async function editorReady() {
  await page.waitForSelector('.canvas-container', { timeout: 30000 });
  await page.waitForFunction(() => window.__lai && window.__lai.canvas, null, { timeout: 30000 });
  await wait(600);
}
async function panel(name) {
  const on = await page.$(`.rail-btn.active[data-panel="${name}"]`);
  if (!on) await page.click(`.rail-btn[data-panel="${name}"]`);
  await wait(400);
}
async function clearPage() {
  await page.evaluate(() => { const c = __lai.canvas; c.discardActiveObject(); c.remove(...c.getObjects()); c.backgroundColor = '#ffffff'; c.backgroundImage = null; c.requestRenderAll(); __lai.commit(); });
}
async function selectLast() {
  await page.evaluate(() => { const c = __lai.canvas; const o = c.getObjects().at(-1); if (o) c.setActiveObject(o); c.requestRenderAll(); __lai.renderCtx(); });
  await wait(150);
}
/** Open every popover / colour picker on the current toolbar, one at a time. */
async function ctxPops(kind) {
  const acts = await page.$$eval('.ctxbar [data-act]', (b) => b.map((x) => x.dataset.act).filter((a) => /^(pop:|color:|text-align|smart-edit|shape-text-edit)/.test(a)));
  for (const a of [...new Set(acts)]) {
    const el = await page.$(`.ctxbar [data-act="${a}"]`);
    if (!el || !(await el.isVisible())) { issues.push({ label: `${kind} ${a}`, file: '-', list: ['ปุ่มในแถบเครื่องมือมองไม่เห็น (ถูกซ่อน/ล้น)'] }); continue; }
    await el.click();
    await wait(450);
    await snap(`${kind} › ${a}`);
    await closeAll();
    await esc(1);
    await selectLast();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--lang=th-TH'] });
  for (const vp of (process.env.VP || 'desktop,mobile').split(',')) {
    const mobile = vp === 'mobile';
    const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1366, height: 768 } });
    page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`[${vp}] ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${vp}] console: ${m.text()}`); });
    page.on('dialog', (d) => d.dismiss());
    const P = (s) => `${vp} ${s}`;

    // ---------------------------------------------------------------- home
    await page.goto(URL);
    await page.waitForSelector('.preset[data-preset="0"]');
    await wait(1500);
    await snap(P('หน้าแรก บนสุด'));
    for (let y = 1; y <= 4; y++) { await page.mouse.wheel(0, 650); await wait(1800); await snap(P(`หน้าแรก เลื่อน ${y}`)); }
    await page.evaluate(() => window.scrollTo(0, 0));
    const cats = await page.$$eval('[data-cat]', (b) => b.length);
    for (let i = 0; i < cats; i++) {
      await page.click(`[data-cat="${i}"]`, { force: true }).catch(() => {});
      await wait(600);
      if (await page.$('.modal-back')) await snap(P(`หมวดเริ่มดีไซน์ ${i}`));
      await closeAll(); await esc();
    }
    await page.click('.fab'); await wait(500); await snap(P('สร้างงานออกแบบ (ปุ่ม +)')); await closeAll(); await esc();
    await page.click('[data-act="all-templates"]'); await wait(3500); await snap(P('เทมเพลตทั้งหมด'));
    const tcats = await page.$$eval('.modal [data-cat], .modal .tb-cats button, .modal [data-tb-cat]', (b) => b.length);
    if (tcats > 2) { const b = await page.$$('.modal [data-tb-cat], .modal .tb-cats button'); if (b[2]) { await b[2].click(); await wait(2500); await snap(P('เทมเพลต หมวดที่ 3')); } }
    await closeAll(); await esc();
    const menu = await page.$('[data-menu]');
    if (menu) { await menu.click(); await wait(400); await snap(P('เมนูงานออกแบบ (…)')); await closeAll(); await esc(); }

    // ---------------------------------------------------------------- editor
    await page.click('.preset[data-preset="5"]', { force: true });
    await editorReady();
    await snap(P('ตัวแก้ไข เปิดครั้งแรก'));
    const panels = await page.$$eval('.rail-btn[data-panel]', (b) => b.map((x) => x.dataset.panel));
    for (const p of panels) {
      await panel(p);
      await wait(p === 'photos' || p === 'templates' ? 2500 : 600);
      await snap(P(`แผง ${p}`));
      const tall = await page.evaluate(() => { const b = document.querySelector('[data-panel-body]'); return b ? Math.ceil(b.scrollHeight / b.clientHeight) : 0; });
      for (let s = 1; s < Math.min(tall, 8); s++) {
        await page.evaluate((s) => { const b = document.querySelector('[data-panel-body]'); b.scrollTop = b.clientHeight * s; }, s);
        await wait(700);
        await snap(P(`แผง ${p} เลื่อน ${s}`));
      }
      if (mobile) { await page.click('[data-act="close-panel"]').catch(() => {}); await wait(300); }
    }
    if (!mobile) {
      // templates panel: open a multi-page pro deck
      await panel('templates'); await wait(1200);
      const deck = await page.$('[data-panel-body] [data-act^="tpl:"]');
      if (deck) { await deck.click(); await wait(1500); await snap(P('แผงเทมเพลต เปิดชุด')); }
      await panel('elements');
      await page.fill('[data-el-search]', 'ดอกไม้'); await wait(900); await snap(P('ค้นหาองค์ประกอบ ดอกไม้'));
      await page.fill('[data-el-search]', 'zzzxxq'); await wait(700); await snap(P('ค้นหาองค์ประกอบ ไม่พบ'));
      await page.fill('[data-el-search]', ''); await wait(400);
    }
    if (mobile) await page.click('[data-act="close-panel"]').catch(() => {});

    // ---------------------------------------------------------------- every object kind + its toolbar popovers
    const kinds = [
      ['ข้อความหัวเรื่อง', () => panel('text').then(() => page.click('[data-panel-body] [data-act^="text:"]'))],
      ['สี่เหลี่ยม', () => page.evaluate(() => __lai.addShape(0))],
      ['วงกลม', () => page.evaluate(() => __lai.addShape(1))],
      ['เส้นตรง', () => panel('elements').then(() => page.click('[data-panel-body] [data-act^="line:"]'))],
      ['รูปภาพ', () => page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 400, 300); gr.addColorStop(0, '#f80'); gr.addColorStop(1, '#08f'); g.fillStyle = gr; g.fillRect(0, 0, 400, 300); await __lai.addImage(c.toDataURL()); })],
      ['รูปจากคลัง', () => panel('photos').then(() => wait(1500)).then(() => page.click('[data-panel-body] [data-act^="photo:"]'))],
      ['กรอบรูป', () => panel('elements').then(() => page.click('[data-panel-body] [data-act^="frame:"]'))],
      ['กรอบตกแต่ง', () => panel('elements').then(async () => { const b = await page.$('[data-panel-body] [data-act^="deco:"]'); if (!b) throw new Error('ไม่พบปุ่มกรอบตกแต่งในแผงองค์ประกอบ'); await b.scrollIntoViewIfNeeded(); await b.click(); })],
      ['กราฟิก', () => panel('elements').then(async () => { const b = await page.$('[data-panel-body] [data-act^="gfx:"]'); if (b) await b.click(); })],
      ['สติกเกอร์', () => panel('elements').then(async () => { const b = await page.$('[data-panel-body] [data-act^="sticker:"]'); if (b) await b.click(); })],
      ['ตาราง', () => page.evaluate(() => __lai.addSmart('table'))],
      ['QR', () => page.evaluate(() => __lai.addSmart('qr'))],
      ['สมการ', () => page.evaluate(() => __lai.addSmart('equation'))],
      ['ไอคอน', () => page.evaluate(() => __lai.addSmart('icon-star'))],
      ['ม็อกอัป', () => page.evaluate(() => __lai.addSmart('mockup-phone'))],
      ['กราฟแท่ง', () => page.evaluate(() => __lai.addSmart('bar'))],
      ['กราฟโดนัท', () => page.evaluate(() => __lai.addSmart('donut'))],
      ['รูปทรงมีข้อความ', () => page.evaluate(async () => { __lai.addShape(0); __lai.canvas.setActiveObject(__lai.canvas.getObjects().at(-1)); if (__lai.editShapeText) await __lai.editShapeText(__lai.canvas.getActiveObject()); })],
    ];
    if (mobile) kinds.splice(6); // the phone run checks the toolbars of the common kinds only
    for (const [name, add] of kinds) {
      await clearPage();
      try { await add(); } catch (e) { issues.push({ label: P(name), file: '-', list: ['เพิ่มวัตถุไม่ได้: ' + e.message.split('\n')[0]] }); continue; }
      await wait(1200);
      await page.keyboard.press('Escape').catch(() => {}); // leave text editing
      if (mobile) await page.click('[data-act="close-panel"]').catch(() => {});
      await selectLast();
      const kind = await page.$eval('.ctxbar', (b) => b.dataset.kind);
      await snap(P(`วัตถุ ${name} (${kind})`));
      await ctxPops(P(name));
    }
    // smart editors for every chart type
    if (!mobile) {
      const types = await page.evaluate(async () => (await import('/src/charts.js')).CHART_TYPES.map((t) => t[0]));
      for (const t of types) {
        await clearPage();
        await page.evaluate((t) => __lai.addSmart(t), t);
        await wait(700);
        await selectLast();
        await snap(P(`กราฟ ${t}`));
      }
      await page.click('.ctxbar [data-act="smart-edit"]'); await wait(700); await snap(P('ตัวแก้ไขกราฟ (stat)')); await closeAll(); await esc();
      // multi selection, group, locked
      await clearPage();
      await page.evaluate(() => { __lai.addShape(0); __lai.addShape(1); });
      await wait(300);
      await page.keyboard.press('Control+a'); await wait(300); await snap(P('เลือกหลายชิ้น'));
      await ctxPops(P('เลือกหลายชิ้น'));
      await page.keyboard.press('Control+a'); await page.keyboard.press('Control+g'); await wait(300); await selectLast(); await snap(P('กลุ่ม'));
      await page.evaluate(() => { const o = __lai.canvas.getActiveObject(); o.locked = true; __lai.applyLock(o); __lai.renderCtx(); }); await wait(200); await snap(P('ล็อกอยู่'));
      // context menu
      await clearPage(); await page.evaluate(() => __lai.addShape(0)); await selectLast();
      const pt = await page.evaluate(() => { const c = __lai.canvas; const o = c.getActiveObject(); const p = o.getCenterPoint(); const v = c.viewportTransform; const r = c.upperCanvasEl.getBoundingClientRect(); return { x: r.left + p.x * v[0] + v[4], y: r.top + p.y * v[3] + v[5] }; });
      await page.mouse.click(pt.x, pt.y, { button: 'right' }); await wait(400); await snap(P('คลิกขวาที่วัตถุ'));
      await esc();
      await page.mouse.click(pt.x, 700, { button: 'right' }).catch(() => {}); await wait(300); await esc();
      // crop mode
      await clearPage();
      await kinds[4][1](); await wait(800); await selectLast();
      await page.click('.ctxbar [data-act="crop-mode"]'); await wait(400); await snap(P('โหมดครอบตัด'));
      await page.click('.ctxbar [data-act="crop-cancel"]').catch(() => {});
    }

    // ---------------------------------------------------------------- menus and dialogs
    await clearPage();
    await page.evaluate(() => __lai.addText && __lai.addText('heading'));
    await esc(); await page.evaluate(() => __lai.canvas.discardActiveObject());
    await page.click('[data-act="file-menu"]'); await wait(400); await snap(P('เมนูไฟล์'));
    const items = await page.$$eval('.popover [data-m]', (b) => b.map((x) => x.dataset.m));
    await closeAll(); await esc();
    for (const m of items.filter((m) => !['new', 'copy', 'save-project', 'open-project', 'print', 'present'].includes(m))) {
      await page.click('[data-act="file-menu"]'); await wait(300);
      await page.click(`.popover [data-m="${m}"]`); await wait(900);
      await snap(P(`ไฟล์ › ${m}`));
      if (m === 'export') {
        for (const f of await page.$$eval('.modal .fmt input', (x) => x.map((i) => i.value))) { await page.click(`.modal .fmt:has(input[value="${f}"])`); await wait(250); await snap(P(`ดาวน์โหลด ${f}`)); }
      }
      await closeAll(); await esc(2);
    }
    for (const a of ['resize', 'page-notes', 'page-grid']) {
      const b = await page.$(`[data-act="${a}"]`);
      if (!b || !(await b.isVisible())) continue;
      await b.click(); await wait(800); await snap(P(`ปุ่ม ${a}`)); await closeAll(); await esc(2);
    }
    await page.evaluate(() => __lai.canvas.discardActiveObject());
    await page.click('.ctxbar [data-act^="color:"]').catch(() => {}); await wait(400); await snap(P('สีพื้นหลังหน้า')); await closeAll(); await esc();
    // pages bar with several pages
    for (let i = 0; i < 4; i++) await page.evaluate(() => __lai.addPage());
    await wait(1200); await snap(P('หลายหน้า'));
    // presentation
    if (!mobile) {
      await page.evaluate(() => __lai.gotoPage(0)); await wait(500);
      await page.click('[data-act="present"]'); await wait(1200); await snap(P('โหมดนำเสนอ'));
      await page.keyboard.press('ArrowRight'); await wait(500); await snap(P('นำเสนอ หน้าถัดไป'));
      await esc(2); await wait(500);
    }
    await ctx.close();
  }
  await browser.close();

  const md = ['# Screen audit', '', `URL ${URL} · ${n} หน้าจอ · ปัญหา ${issues.length} จุด · error ${errors.length}`, ''];
  for (const i of issues) md.push(`## ${i.label}  (${i.file})`, ...i.list.map((x) => `- ${x}`), '');
  if (errors.length) md.push('## Page errors', ...[...new Set(errors)].map((e) => `- ${e}`));
  fs.writeFileSync(path.join(OUT, 'ISSUES.md'), md.join('\n'));
  console.log(`\n${n} screens, ${issues.length} with issues, ${errors.length} page errors → ${path.relative(process.cwd(), OUT)}/ISSUES.md`);
  if (errors.length) console.log([...new Set(errors)].slice(0, 15).join('\n'));
})().catch((e) => { console.error(e); process.exit(1); });
