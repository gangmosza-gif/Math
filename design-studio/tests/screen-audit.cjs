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
const OUT = path.join(__dirname, 'report-screens' + (process.env.OUT_SUFFIX || '')); // OUT_SUFFIX: run several screen sizes side by side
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
    // content inside a scrolling box (e.g. a long sheet in a dialog) is seen through that box: check the box
    let sc = e.parentElement;
    while (sc && sc !== document.body && !/auto|scroll/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    if (sc && sc !== document.body && sc.contains(e)) e = sc;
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
      const inner = c.parentElement.closest('.pages, .hscroll, .ctx-more-list');
      if (inner && box.contains(inner) && /auto|scroll/.test(getComputedStyle(inner).overflowX + getComputedStyle(inner).overflowY)) return; // inside its own scroller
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

/** The controls a person needs all the time must be on screen (not hidden, not cut off, not under something). */
async function essentials(label, mobile) {
  const need = [['[data-act="home"]', 'ปุ่มหน้าแรก'], ['[data-act="undo"]', 'เลิกทำ'], ['[data-act="redo"]', 'ทำซ้ำ'], ['[data-act="export"]', 'ดาวน์โหลด'],
    ['.name-input[data-name]', 'ชื่องาน', !mobile], ['[data-act="present"]', 'นำเสนอ', (prof_w) => prof_w >= 1000], ['[data-act="page-add"]', 'เพิ่มหน้า'], ['.page-thumb', 'ภาพย่อหน้า'],
    ['[data-act="zoom-in"]', 'ซูม', !mobile], ['.canvas-container', 'หน้ากระดาษ']];
  const rails = await page.$$eval('.rail-btn[data-panel]', (b) => b.map((x) => x.dataset.panel));
  rails.forEach((r) => need.push([`.rail-btn[data-panel="${r}"]`, 'แผง ' + r]));
  const w = page.viewportSize().width;
  need.forEach((x) => { if (typeof x[2] === 'function') x[2] = x[2](w); }); // below 1000 px "present" is in the File menu
  const bad = await page.evaluate((need) => need.filter(([sel, , must = true]) => must).map(([sel, name]) => {
    const e = document.querySelector(sel);
    if (!e) return name + ': ไม่มี';
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return name + ': ซ่อนอยู่';
    // a scrolling bar may hold it out of view: that is fine if the bar scrolls
    const sc = e.closest('.hscroll, .rail, nav, .pages, [data-pages]');
    const inView = r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    if (!inView && !(sc && (sc.scrollWidth > sc.clientWidth || sc.scrollHeight > sc.clientHeight))) return `${name}: อยู่นอกจอ [${[r.left, r.top, r.right, r.bottom].map(Math.round)}]`;
    if (inView) { const t = document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2), Math.min(innerHeight - 1, r.top + r.height / 2)); if (t && !e.contains(t) && !t.contains(e) && !t.closest('.toast')) return `${name}: ถูกบังโดย <${t.tagName.toLowerCase()} class="${t.className}">`; }
    return null;
  }).filter(Boolean), need);
  if (bad.length) issues.push({ label: label + ' — ปุ่มหลัก', file: '-', list: bad });
  process.stdout.write(`${bad.length ? '✗' : '✓'} ${label} — ปุ่มหลักเห็นครบ${bad.length ? '\n    ' + bad.join('\n    ') : ''}\n`);
}
/** Every button of the object toolbar is reachable: on screen, or the bar scrolls / has a "more" menu. */
async function toolbarReach(label) {
  const r = await page.evaluate(() => {
    const bar = document.querySelector('.ctxbar');
    if (!bar) return [];
    const br = bar.getBoundingClientRect();
    const scrolls = bar.scrollWidth > bar.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(bar).overflowX);
    const more = bar.querySelector('[data-act="ctx-more"], [data-act="more"], .ctx-more');
    return [...bar.querySelectorAll('button, input, select')].filter((b) => {
      const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
      if (cs.display === 'none' || b.closest('[hidden]')) return false; // moved to a "more" menu on purpose
      return (r.right > Math.min(br.right, innerWidth) + 2 || r.left < Math.max(0, br.left) - 2) && !scrolls && !more;
    }).map((b) => (b.title || b.textContent || b.dataset.act || '').trim().slice(0, 30));
  });
  if (r.length) issues.push({ label: label + ' — แถบเครื่องมือ', file: '-', list: r.map((x) => 'ปุ่มหลุดขอบ/เข้าถึงไม่ได้: ' + x) });
}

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
    let el = await page.$(`.ctxbar [data-act="${a}"]`);
    // narrow screens: tools that do not fit are in the toolbar's "⋯ more" menu — open it and use the tool from there
    if (el && !(await el.isVisible()) && (await el.evaluate((e) => e.classList.contains('ctx-over')))) {
      await page.click('.ctxbar .ctx-more'); await wait(250);
      el = await page.$(`.ctx-more-list [data-act="${a}"]`);
    }
    if (!el || !(await el.isVisible())) { issues.push({ label: `${kind} ${a}`, file: '-', list: ['ปุ่มในแถบเครื่องมือมองไม่เห็น (ถูกซ่อน/ล้น และไม่อยู่ในเมนู ⋯)'] }); continue; }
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
  // screen sizes people really use (office PCs, laptops with Windows scaling, tablets, phones)
  const PROFILES = {
    desktop: { viewport: { width: 1366, height: 768 } },                       // most common office laptop
    fhd: { viewport: { width: 1920, height: 1080 } },                           // full HD monitor
    scaled: { viewport: { width: 1536, height: 864 } },                         // 1920×1080 with Windows 125 %
    hd: { viewport: { width: 1280, height: 720 } },                             // small laptop / projector
    xga: { viewport: { width: 1024, height: 768 } },                            // old 4:3 screen / projector
    tablet: { viewport: { width: 1180, height: 820 }, hasTouch: true },         // iPad landscape
    tabletp: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true }, // iPad portrait
    mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, // iPhone 14
    android: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, // common Android
    se: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },    // iPhone SE
  };
  for (const vp of (process.env.VP || 'desktop,mobile').split(',')) {
    const prof = PROFILES[vp];
    if (!prof) throw new Error('unknown VP ' + vp + ' (' + Object.keys(PROFILES) + ')');
    const mobile = prof.viewport.width < 760;
    const ctx = await browser.newContext(prof);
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
    await essentials(P('ตัวแก้ไข'), mobile);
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
      ['กรอบตกแต่ง', () => panel('elements').then(async () => { if (!(await page.$('[data-panel-body] [data-act^="deco:"]'))) { await page.click('[data-panel-body] [data-el-view="frames"]'); await wait(500); } const b = await page.$('[data-panel-body] [data-act^="deco:"]'); if (!b) throw new Error('ไม่พบปุ่มกรอบตกแต่งในแผงองค์ประกอบ'); await b.scrollIntoViewIfNeeded(); await b.click(); ; await page.evaluate(() => { __lai._elView = ''; })})],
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
      await toolbarReach(P(`วัตถุ ${name} (${kind})`));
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
      // below 1000 px "present" lives in the File menu (the top bar has no room)
      if (await page.isVisible('[data-act="present"]')) await page.click('[data-act="present"]');
      else { await page.click('[data-act="file-menu"]'); await wait(300); await page.click('.popover [data-m="present"]'); }
      await wait(1200); await snap(P('โหมดนำเสนอ'));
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
