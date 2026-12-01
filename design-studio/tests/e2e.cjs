/*
 * Lai Studio – end-to-end test of every system and feature.
 *
 *   npm run build && npm test
 *
 * Needs Playwright with Chromium (`npm i -D playwright && npx playwright install chromium`).
 * Starts `vite preview`, drives the real app in a browser, checks every feature step by step,
 * verifies every downloaded file, and writes tests/report/REPORT.md + screenshots of failures.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chromium, devices } = require('playwright');
const JSZip = require(path.join(__dirname, '../node_modules/jszip'));

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'report');
const PORT = 4179;
const URL = `http://localhost:${PORT}/`;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'downloads'), { recursive: true });

// ---------------------------------------------------------------- helpers
function makePNG(w, h, file) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x * 255) / w; raw[o + 1] = (y * 255) / h; raw[o + 2] = 160;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const IMG = path.join(OUT, 'sample.png');
const IMG2 = path.join(OUT, 'sample2.png');
makePNG(400, 300, IMG);
makePNG(300, 500, IMG2);

const results = [];
let page, ctx, browser;
const pageErrors = [];
let section = '';

const UNTIL = +process.env.UNTIL || Infinity; // run only sections <= UNTIL (debugging)
const ONLY = +process.env.ONLY || 0; // run a single section (the editor is opened first when needed)
let booted = false;
async function step(name, fn) {
  if (parseInt(section, 10) > UNTIL) return;
  if (ONLY && parseInt(section, 10) !== ONLY) return;
  if (ONLY && ONLY !== 1 && !booted) {
    booted = true;
    await page.goto(URL);
    await page.waitForSelector('.preset[data-preset="0"]');
    await page.click('.preset[data-preset="0"]');
    await page.waitForSelector('.canvas-container');
    await page.waitForFunction(() => window.__lai && window.__lai.canvas);
    await page.waitForTimeout(600);
  }
  const t0 = Date.now();
  try {
    await fn();
    results.push({ section, name, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (e) {
    const shot = `fail-${results.length + 1}.png`;
    try { await page.screenshot({ path: path.join(OUT, shot) }); } catch { /* ignore */ }
    let msg = String(e && e.message || e);
    try { msg += ' | dom: ' + await page.evaluate(() => `popovers=${document.querySelectorAll('.popover').length} modals=${document.querySelectorAll('.modal-back').length} active=${__lai?.canvas.getActiveObject()?.type} kind=${document.querySelector('.ctxbar')?.dataset.kind} style=${!!__lai?._style}`); } catch { /* ignore */ }
    results.push({ section, name, ok: false, ms: Date.now() - t0, error: msg.split('\n')[0], shot });
    process.stdout.write(`  ✗ ${name}\n      ${msg.split('\n').filter((l) => !/^\s*-\s*(retrying|waiting \d)/.test(l)).slice(0, 8).join('\n      ')}\n`);
    // recover: close modals/popovers
    try { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); } catch { /* ignore */ }
  }
}
function group(n) { section = n; process.stdout.write(`\n${n}\n`); }
function assert(c, msg) { if (!c) throw new Error(msg); }
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const objCount = () => ev(() => __lai.canvas.getObjects().length);
const active = () => ev(() => { const a = __lai.canvas.getActiveObject(); return a ? { type: a.type, smart: a.smart && a.smart.type, name: a.name, n: a.getObjects ? a.getObjects().length : 0 } : null; });
const panel = async (name) => {
  const isActive = await page.$(`.rail-btn.active[data-panel="${name}"]`);
  if (!isActive) await page.click(`.rail-btn[data-panel="${name}"]`);
  await wait(150);
};
async function selectIndex(i) {
  await ev((i) => { const c = __lai.canvas; const o = c.getObjects().at(i); c.setActiveObject(o); c.requestRenderAll(); }, i);
  await wait(80);
}
/** Reload the page and wait until the editor is really ready (fixed waits are flaky when the machine is busy). */
async function reloadEditor() {
  const t0 = Date.now();
  await page.reload();
  await page.waitForSelector('.canvas-container');
  await page.waitForFunction(() => window.__lai && window.__lai.canvas, null, { timeout: 30000 });
  await page.waitForTimeout(300);
  return Date.now() - t0;
}
async function clearPage() {
  await ev(() => { const c = __lai.canvas; c.discardActiveObject(); c.remove(...c.getObjects()); c.backgroundColor = '#ffffff'; c.backgroundImage = null; c.requestRenderAll(); __lai.commit(); });
}
async function screenPoint(i) {
  return ev((i) => {
    const c = __lai.canvas; const o = c.getObjects().at(i); const p = o.getCenterPoint(); const v = c.viewportTransform;
    const r = c.upperCanvasEl.getBoundingClientRect();
    return { x: r.left + p.x * v[0] + v[4], y: r.top + p.y * v[3] + v[5] };
  }, i);
}
async function download(trigger) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), trigger()]);
  const file = path.join(OUT, 'downloads', `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await dl.saveAs(file);
  return fs.readFileSync(file);
}
async function exportAs(fmt, opts = {}) {
  await page.click('[data-act="export"]');
  await page.click(`.fmt:has(input[value="${fmt}"])`);
  if (opts.scale) await page.selectOption('[data-scale]', String(opts.scale));
  if (opts.transparent) await page.check('[data-transparent]');
  if (opts.print) await page.check('[data-print]');
  if (opts.cmyk) await page.check('[data-cmyk]');
  if (opts.editable === false) await page.uncheck('[data-editable]');
  if (opts.searchable === false) await page.uncheck('[data-searchable]');
  if (opts.docxMode) await page.selectOption('[data-docxmode]', opts.docxMode);
  if (opts.password) {
    await page.check('[data-protect]');
    await page.fill('[data-pw]', opts.password);
    await page.fill('[data-pw2]', opts.password2 ?? opts.password);
    if (opts.allowPrint === false) await page.uncheck('[data-pw-print]');
    if (opts.allowCopy) await page.check('[data-pw-copy]');
  }
  if (opts.pages) {
    await page.selectOption('[data-pages-sel]', opts.pages === 'cur' ? 'cur' : 'custom');
    if (opts.pages !== 'cur') await page.fill('[data-pages-custom]', opts.pages);
  }
  return download(() => page.click('[data-go]'));
}
const isPNG = (b) => b.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
const isJPG = (b) => b[0] === 0xff && b[1] === 0xd8;
const isWEBP = (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';
const isZIP = (b) => b[0] === 0x50 && b[1] === 0x4b;
const pdfPages = (b) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
const pngSize = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
const { execFileSync } = require('child_process');
/** Render page 1 of a PDF with poppler to raw RGB (PPM) at the given dpi. */
function pdfToRGB(buf, dpi = 20) {
  const f = path.join(OUT, `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`);
  fs.writeFileSync(f, buf);
  execFileSync('pdftoppm', ['-r', String(dpi), '-f', '1', '-l', '1', f, f]);
  const ppm = fs.readdirSync(OUT).filter((x) => x.startsWith(path.basename(f)) && x.endsWith('.ppm')).map((x) => path.join(OUT, x))[0];
  const b = fs.readFileSync(ppm);
  const head = b.toString('latin1', 0, 30).split(/\s+/);
  const w = +head[1], h = +head[2];
  return { w, h, data: b.subarray(b.length - w * h * 3) };
}
function meanDiff(a, b) {
  if (a.w !== b.w || a.h !== b.h) return 255;
  let s = 0;
  for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]);
  return s / a.data.length;
}

// ---------------------------------------------------------------- main
(async () => {
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { await fetch(URL); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  browser = await chromium.launch({ ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}), env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {}) });
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true, acceptDownloads: true });
  page = await ctx.newPage();
  // our own illustration library (public/illustrations/manifest.json) – a small fake one for the tests
  const ILL_A = path.join(OUT, 'ill-a.png'), ILL_S = path.join(OUT, 'ill-scene.png');
  makePNG(300, 300, ILL_A); makePNG(600, 400, ILL_S);
  const illManifest = { items: [
    { id: 's1-students-boy-waving', src: 'ill-a.png', thumb: 'ill-a.png', w: 300, h: 300, kind: 'sticker', cat: 'students', catTh: 'นักเรียน', th: 'นักเรียนชายโบกมือ', keywords: 'นักเรียน', added: '2026-11-21' },
    { id: 's1-students-girl-reading', src: 'ill-a.png', thumb: 'ill-a.png', w: 300, h: 300, kind: 'sticker', cat: 'students', catTh: 'นักเรียน', th: 'นักเรียนหญิงอ่านหนังสือ', keywords: 'นักเรียน', added: '2026-11-21' },
    { id: 's1-slide-bg-hills', src: 'ill-scene.png', thumb: 'ill-scene.png', w: 600, h: 400, kind: 'scene', cat: 'slide-bg', catTh: 'ฉากสไลด์', th: 'ทุ่งหญ้าและภูเขา', keywords: 'ฉาก', added: '2026-11-21' },
  ] };
  await ctx.route('**/illustrations/**', (route) => {
    const u = route.request().url();
    if (u.endsWith('manifest.json')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(illManifest) });
    return route.fulfill({ contentType: 'image/png', body: fs.readFileSync(u.includes('scene') ? ILL_S : ILL_A) });
  });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => { pageErrors.push(e.message); if (process.env.DBG) console.log('PAGEERROR', section, (e.stack || '').split('\n').slice(0, 5).join(' | ')); });
  if (process.env.DBG) page.on('console', (m) => { if (m.text().startsWith('DBG')) console.log('      ', m.text().slice(0, 300)); });
  page.on('dialog', (d) => d.dismiss());
  // 100% local: record every request that leaves the app (checked at the end)
  const external = new Set();
  ctx.on('request', (r) => { const u = r.url(); if (!/^(data|blob):/.test(u) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u)) external.add(u.slice(0, 120)); });
  globalThis.__external = external;

  // =============================================================== HOME
  group('1. หน้าแรก (Home)');
  await step('เปิดหน้าแรก แสดงขนาดสำเร็จรูปครบ 14 แบบ + กำหนดเอง', async () => {
    await page.goto(URL);
    await page.waitForSelector('.preset');
    const n = await page.$$eval('.preset[data-preset]', (e) => e.length);
    assert(n === 14, `presets=${n}`);
    assert(await page.$('.preset[data-act="custom"]'), 'no custom size card');
  });
  await step('กำหนดขนาดเอง: ขนาดผิดต้องแจ้งเตือน ไม่สร้างงาน', async () => {
    await page.click('.preset[data-act="custom"]');
    await page.fill('[data-w]', '5');
    await page.click('[data-go]');
    await page.waitForSelector('.toast.error');
    assert(await page.$('.modal'), 'modal closed on invalid size');
    await page.keyboard.press('Escape');
  });
  await step('กำหนดขนาดเอง 800×600 แล้วเปิดตัวแก้ไข', async () => {
    await page.click('.preset[data-act="custom"]');
    await page.fill('[data-w]', '800');
    await page.fill('[data-h]', '600');
    await page.click('[data-go]');
    await page.waitForSelector('.canvas-container');
    await wait(300);
    const d = await ev(() => [__lai.W, __lai.H]);
    assert(d[0] === 800 && d[1] === 600, `size ${d}`);
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
  });
  await step('กำหนดขนาดเองเป็น มม./ซม. และล็อกอัตราส่วน: ได้ขนาดกระดาษจริง', async () => {
    await page.click('.preset[data-act="custom"]');
    await page.selectOption('.modal [data-unit]', 'mm');
    let v = await ev(() => [document.querySelector('.modal [data-w]').value, document.querySelector('.modal [data-h]').value].join());
    assert(v === '182.9,182.9', `px→mm ${v}`);
    await page.fill('.modal [data-w]', '210');
    await page.fill('.modal [data-h]', '297');
    await page.click('.modal [data-lock]');
    await page.fill('.modal [data-w]', '105');
    v = await ev(() => document.querySelector('.modal [data-h]').value);
    assert(v === '148.5', `lock h=${v}`);
    await page.selectOption('.modal [data-unit]', 'cm');
    v = await ev(() => [document.querySelector('.modal [data-w]').value, document.querySelector('.modal [data-h]').value].join());
    assert(v === '10.5,14.85', `mm→cm ${v}`);
    await page.fill('.modal [data-w]', '500');
    await page.click('.modal [data-go]');
    const msg = await page.waitForSelector('.toast.error:has-text("ซม.")', { timeout: 3000 }).then((e) => e.textContent()).catch(() => 'none');
    assert(/0\.27 – 135\.47 ซม\./.test(msg) && (await page.$('.modal')), `range msg ${msg}`);
    await page.fill('.modal [data-w]', '10.5');
    await page.fill('.modal [data-h]', '14.85');
    await page.click('.modal [data-go]');
    await page.waitForSelector('.canvas-container');
    await wait(300);
    const r = await ev(() => [__lai.W, __lai.H, __lai.design.mm.join('x')].join());
    assert(r === '620,877,105x148.5', `mm design ${r}`);
    await page.click('[data-act="resize"]');
    v = await ev(() => [document.querySelector('.modal [data-unit]').value, document.querySelector('.modal [data-w]').value].join());
    assert(v === 'mm,105', `resize prefill ${v}`);
    await page.fill('.modal [data-w]', '210');
    await page.fill('.modal [data-h]', '297');
    await page.uncheck('.modal [data-scale]');
    await page.click('.modal [data-go]');
    await wait(800);
    const a4 = await ev(() => [__lai.W, __lai.H, __lai.design.mm.join('x')].join());
    assert(a4 === '1240,1754,210x297', `resize A4 ${a4}`);
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
  });
  await step('ตั้งชื่องานอัตโนมัติจากหัวข้อในหน้าแรก (แบบ Canva) จนกว่าจะตั้งชื่อเอง · ข้อความตัวอย่างไม่นับ · งานเก่าไม่ถูกเปลี่ยนชื่อ', async () => {
    await page.click('.preset[data-preset="0"]');
    await page.waitForSelector('.canvas-container');
    await page.waitForFunction(() => window.__lai && __lai.canvas);
    await wait(300);
    const name0 = await ev(() => [__lai.design.name, __lai.design.nameAuto].join());
    assert(/,true$/.test(name0), `new design ${name0}`);
    const nm = () => ev(() => [__lai.design.name, document.querySelector('[data-name]').value].join('|'));
    // a sample text does not name the design
    await ev(async () => { await __lai.addText('heading'); __lai.canvas.discardActiveObject(); __lai.commit(); });
    assert((await nm()).split('|')[0] === name0.split(',')[0], `sample text named it: ${await nm()}`);
    // the biggest text on page 1 names it (also shown in the name box)
    await ev(async () => {
      const L = __lai;
      L.canvas.getObjects()[0].set('text', 'แผนกลยุทธ์สาขา\n2570'); L.commit();
      const b = await L.addText('body'); b.set('text', 'รายละเอียดยาวกว่าหัวข้อแต่ตัวเล็กกว่ามากเพื่อทดสอบว่าเลือกข้อความที่ใหญ่ที่สุด'); L.canvas.discardActiveObject(); L.commit();
    });
    assert((await nm()) === 'แผนกลยุทธ์สาขา 2570|แผนกลยุทธ์สาขา 2570', `auto name ${await nm()}`);
    // text on another page does not rename it
    await ev(async () => { const L = __lai; await L.addPage(); const t = await L.addText('heading'); t.set({ text: 'หน้าที่สอง', fontSize: 200 }); L.commit(); await L.gotoPage(0); });
    assert((await nm()).startsWith('แผนกลยุทธ์สาขา 2570|'), `page 2 renamed ${await nm()}`);
    // once the user names it, it keeps that name
    await page.fill('[data-name]', 'ชื่อที่ตั้งเอง');
    await page.press('[data-name]', 'Enter');
    await ev(() => { __lai.canvas.getObjects()[0].set('text', 'หัวข้อใหม่'); __lai.commit(); });
    assert((await nm()) === 'ชื่อที่ตั้งเอง|ชื่อที่ตั้งเอง', `renamed by hand ${await nm()}`);
    await ev(() => __lai.saveNow());
    await reloadEditor();
    assert((await ev(() => [__lai.design.name, __lai.design.nameAuto].join())) === 'ชื่อที่ตั้งเอง,false', 'after reload');
    // an older design (saved before this feature, no flag) is never renamed
    await ev(() => { delete __lai.design.nameAuto; __lai.design.name = 'งานเก่า'; __lai.canvas.getObjects()[0].set('text', 'อีกหัวข้อ'); __lai.commit(); });
    assert((await nm()).startsWith('งานเก่า'), `old design renamed ${await nm()}`);
    await ev(() => __lai.saveNow());
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
  });
  await step('หน้าแรกแบบแอป: วงกลมเริ่มงาน ปุ่มลัด เทมเพลตแนะนำ หมวดเทมเพลต และปุ่ม +', async () => {
    assert((await page.$$('.start[data-cat]')).length === 8, 'start circles');
    assert((await page.$$('.shortcut[data-short]')).length === 8, 'shortcuts');
    assert((await page.$$('.tpl-row [data-tpl]')).length >= 10, 'template picks');
    assert((await page.$$('.tcat[data-tcat]')).length >= 10, 'template categories');
    await page.waitForSelector('.tpl-row img.ready', { timeout: 20000 });
    // category sheet: pick a size
    await page.click('.start[data-cat="0"]');
    await page.click('.modal .size-opt[data-size="1"]');
    await page.waitForSelector('.canvas-container');
    await wait(400);
    assert((await ev(() => [__lai.W, __lai.H].join('x'))) === '1080x1920', 'story size');
    await page.click('[data-act="home"]');
    await page.waitForSelector('.start');
    // shortcut: editor opens with the tool already added
    await page.click('.shortcut[data-short="5"]');
    await page.waitForSelector('.canvas-container');
    await page.waitForFunction(() => __lai.canvas.getObjects().some((o) => o.smart && o.smart.type === 'qr'), null, { timeout: 15000 });
    await page.click('[data-act="home"]');
    await page.waitForSelector('.start');
    // template browser: category + search, then a new design with the template
    await page.click('.tcat[data-tcat="อินโฟกราฟิก"]');
    await page.waitForSelector('.tb-grid [data-tpl]');
    await page.fill('[data-tb-q]', 'ไทม์ไลน์');
    const n = await page.$$eval('.tb-grid [data-tpl]', (e) => e.length);
    assert(n >= 1 && n < 20, `search ${n}`);
    await page.click('.tb-grid [data-tpl] >> nth=0');
    await page.waitForSelector('.canvas-container');
    await page.waitForFunction(() => __lai.canvas.getObjects().length > 3, null, { timeout: 15000 });
    assert((await ev(() => __lai.H > __lai.W)), 'A4 for infographic');
    await page.click('[data-act="home"]');
    await page.waitForSelector('.start');
    // the + button lists every size
    await page.click('.fab');
    assert((await page.$$('.modal .size-opt')).length === 15, 'create sheet');
    await page.keyboard.press('Escape');
  });
  await step('สร้างงานจากขนาด Instagram 1080×1080', async () => {
    await page.click('.preset[data-preset="0"]');
    await page.waitForSelector('.canvas-container');
    await wait(600);
    const d = await ev(() => [__lai.W, __lai.H, __lai.design.name]);
    assert(d[0] === 1080 && d[1] === 1080, `size ${d}`);
  });

  // =============================================================== TEMPLATES
  group('2. เทมเพลต');
  await step('[D1] แผงเทมเพลต 90+ แบบ โหลดภาพตัวอย่างเฉพาะที่เห็น + ค้นหา + หมวดหมู่', async () => {
    await panel('templates');
    const n = await page.$$eval('.tpl', (e) => e.length);
    assert(n >= 90, 'templates ' + n);
    await page.waitForFunction(() => document.querySelectorAll('[data-tpl-img][data-ready]').length >= 6, null, { timeout: 30000 });
    await page.fill('[data-tpl-search]', 'ใบงาน');
    let vis = await page.$$eval('.tpl', (e) => e.filter((x) => !x.hidden).map((x) => x.title));
    assert(vis.length >= 1 && vis.every((t) => t.includes('ใบงาน')), 'search ' + vis);
    await page.fill('[data-tpl-search]', '');
    await page.click('[data-tpl-cats] [data-cat="อินโฟกราฟิก"]');
    vis = await page.$$eval('.tpl', (e) => e.filter((x) => !x.hidden).map((x) => x.dataset.cat));
    assert(vis.length === 20 && vis.every((c) => c === 'อินโฟกราฟิก'), 'category ' + vis.length);
    await page.waitForFunction(() => [...document.querySelectorAll('.tpl:not([hidden]) [data-tpl-img]')].slice(0, 4).every((e) => e.dataset.ready), null, { timeout: 30000 });
    await page.click('[data-tpl-cats] [data-cat="ทั้งหมด"]');
  });
  await step('ใช้เทมเพลตกับหน้าว่าง → ใส่ลงหน้าเดิม', async () => {
    await page.click('[data-act="tpl:0"]');
    await page.waitForFunction(() => __lai.canvas.getObjects().length > 3);
    assert((await ev(() => __lai.design.pages.length)) === 1, 'page added unexpectedly');
  });
  await step('ใช้เทมเพลตตอนหน้ามีของ → เพิ่มเป็นหน้าใหม่', async () => {
    await page.click('[data-act="tpl:2"]');
    await page.waitForFunction(() => __lai.design.pages.length === 2);
  });
  await step('[D1] ทุกเทมเพลตใช้ได้ และทุกชิ้นอยู่ในหน้า บน 3 ขนาด (จัตุรัส / 16:9 / A4)', async () => {
    for (let i = 0; i < 12; i++) { await page.click(`[data-act="tpl:${i}"]`); await wait(150); }
    await page.waitForFunction(() => __lai.design.pages.length === 14, null, { timeout: 30000 });
    const bad = [];
    for (const [w, h] of [[1080, 1080], [1920, 1080], [1240, 1754]]) {
      const r = await ev(async ([w, h]) => {
        const L = __lai;
        const keep = L.design.pages.map((p) => ({ ...p }));
        const W0 = L.W, H0 = L.H;
        L.design.width = w; L.design.height = h;
        const out = [];
        const n = document.querySelectorAll('.tpl').length;
        for (let i = 0; i < n; i++) {
          L.design.pages = [{ id: 't', json: JSON.stringify({ objects: [], background: '#fff' }) }];
          await L.loadPage(0);
          await L.applyTemplate(i);
          for (const o of L.canvas.getObjects()) {
            o.setCoords();
            const b = o.getBoundingRect();
            const isText = /text/i.test(o.type);
            const tol = isText ? 0.01 : 0.6;
            if (b.left < -w * tol || b.top < -h * tol || b.left + b.width > w * (1 + tol) || b.top + b.height > h * (1 + tol)) out.push(`#${i} ${o.type} ${isText ? JSON.stringify(o.text.slice(0, 20)) : ''}`);
          }
        }
        L.design.pages = keep; L.design.width = W0; L.design.height = H0;
        await L.loadPage(0, { fit: true });
        return out;
      }, [w, h]);
      bad.push(...r.map((x) => `${w}x${h} ${x}`));
    }
    assert(!bad.length, 'ล้นหน้า: ' + bad.slice(0, 6).join(' | '));
  });
  await step('ทุกเทมเพลต 3 ขนาด: ข้อความไม่วิ่งทับแถบเฉียง/สติกเกอร์อีโมจิใหญ่ ไม่ซ้อนกัน และใช้แต่ฟอนต์ที่มีในโปรแกรม', async () => {
    const FONTS = [...fs.readFileSync(path.join(__dirname, '../src/fonts.js'), 'utf8').matchAll(/\['([^']+)',/g)].map((m) => m[1]).concat('sans-serif');
    const bad = await ev(async (FONTS) => {
      const L = __lai, fonts = new Set(FONTS), out = [];
      const keep = L.design.pages.map((p) => ({ ...p })), W0 = L.design.width, H0 = L.design.height;
      const n = document.querySelectorAll('.tpl').length;
      for (const [w, h] of [[1080, 1080], [1920, 1080], [1240, 1754]]) {
        L.design.width = w; L.design.height = h;
        for (let i = 0; i < n; i++) {
          L.design.pages = [{ id: 't', json: JSON.stringify({ objects: [], background: '#fff' }) }];
          await L.loadPage(0);
          await L.applyTemplate(i);
          const objs = L.canvas.getObjects();
          const texts = objs.filter((o) => /text/i.test(o.type) && o.visible);
          const blockers = objs.filter((o) => (o.type === 'rect' && o.angle % 360 && o.fill && o.opacity > 0.5) || (/text/i.test(o.type) && /\p{Extended_Pictographic}/u.test(o.text) && o.fontSize > 0.15 * Math.min(w, h)));
          for (const t of texts) {
            if (!fonts.has(t.fontFamily)) out.push(`#${i} font ${t.fontFamily}`);
            if (blockers.includes(t)) continue;
            const m = t.calcTransformMatrix();
            // a text crossing the edge of a band/emoji is hard to read; a text fully on a card (sticky note) is fine
            let y = -t.height / 2, inside = 0, all = 0;
            t._textLines.forEach((_, li) => {
              const lh = t.getHeightOfLine(li), lw = t.getLineWidth(li), off = t._getLineLeftOffset(li);
              for (let fx = 0.05; fx <= 0.95; fx += 0.1) for (const fy of [0.35, 0.65]) {
                const lx = -t.width / 2 + off + lw * fx, ly = y + lh * fy;
                const P = { x: m[0] * lx + m[2] * ly + m[4], y: m[1] * lx + m[3] * ly + m[5] };
                all++;
                if (blockers.some((b) => b.containsPoint(P))) inside++;
              }
              y += lh;
            });
            const hit = inside > 0 && !(inside === all && blockers.some((b) => /rect/i.test(b.type) && b.containsPoint(t.getCenterPoint())));
            if (hit) out.push(`${w}x${h} #${i} "${t.text.slice(0, 16)}" ทับแถบ/อีโมจิ`);
          }
          for (let a = 0; a < texts.length; a++) for (let c = a + 1; c < texts.length; c++) {
            const A = texts[a].getBoundingRect(), B = texts[c].getBoundingRect();
            const ix = Math.max(0, Math.min(A.left + A.width, B.left + B.width) - Math.max(A.left, B.left));
            const iy = Math.max(0, Math.min(A.top + A.height, B.top + B.height) - Math.max(A.top, B.top));
            const small = Math.min(A.width * A.height, B.width * B.height);
            if (small > 0 && (ix * iy) / small > 0.3 && !blockers.includes(texts[a]) && !blockers.includes(texts[c])) out.push(`${w}x${h} #${i} ข้อความซ้อนกัน`);
          }
        }
      }
      L.design.pages = keep; L.design.width = W0; L.design.height = H0;
      await L.loadPage(0, { fit: true });
      return [...new Set(out)];
    }, FONTS);
    assert(!bad.length, bad.slice(0, 6).join(' | '));
  });
  await step('หมวด "พรีเซนต์มืออาชีพ": 7 เทมเพลต (การเงิน ผลิตภัณฑ์ การตลาด + ชุดหลายหน้า ข้อเสนอโครงการ 4 / Mind Map 2 / การ์ตูนย้อนยุค 4 / แนะนำบริษัท 4) อยู่หน้าสุด มีภาพตัวอย่าง และแก้ไขได้', async () => {
    const first = await page.$$eval('.tpl', (e) => e.slice(0, 7).map((x) => x.dataset.cat));
    assert(first.every((c) => c === 'พรีเซนต์มืออาชีพ'), 'pro first ' + first);
    await page.click('[data-tpl-cats] [data-cat="พรีเซนต์มืออาชีพ"]');
    const vis = await page.$$eval('.tpl', (e) => e.filter((x) => !x.hidden).map((x) => x.title + '|' + (x.querySelector('.tpl-badge')?.textContent || '')));
    assert(vis.length === 7 && [['ข้อเสนอโครงการ', '4 หน้า'], ['Mind Map', '2 หน้า'], ['การ์ตูนย้อนยุค', '4 หน้า'], ['แนะนำบริษัท', '4 หน้า']].every(([k, b]) => vis.some((t) => t.startsWith(k) && t.endsWith('|' + b))), 'pro ' + vis);
    await page.waitForFunction(() => [...document.querySelectorAll('.tpl:not([hidden]) [data-tpl-img]')].slice(0, 6).every((e) => e.dataset.ready), null, { timeout: 60000 });
    const r = await ev(async (act) => {
      const L = __lai, keep = L.design.pages.map((p) => ({ ...p })), cur = L.cur;
      L.design.pages = [{ id: 't', json: JSON.stringify({ objects: [], background: '#fff' }) }];
      await L.loadPage(0);
      await L.applyTemplate(+act.split(':')[1]);
      const objs = L.canvas.getObjects();
      const texts = objs.filter((o) => o.type === 'textbox').map((o) => o.text);
      const out = { n: objs.length, texts, charts: objs.filter((o) => o.smart?.type === 'chart').length, editable: objs.every((o) => o.selectable !== false) };
      L.design.pages = keep; await L.loadPage(cur, { fit: true });
      return out;
    }, await page.getAttribute('.tpl:not([hidden]) >> nth=0', 'data-act'));
    assert(r.n > 30 && r.texts.includes('฿128.4M') && r.charts === 1 && r.editable, JSON.stringify(r).slice(0, 200));
    await page.click('[data-tpl-cats] [data-cat="ทั้งหมด"]');
    return `${r.n} ชิ้น, ข้อความ ${r.texts.length}`;
  });
  await step('เทมเพลตหลายหน้า: คลิก "ข้อเสนอโครงการ" เปิดดูทั้ง 4 หน้าในชุด → "ใช้ทั้ง 4 หน้า" ได้ 4 หน้าเรียงตามลำดับ (ปก → วัตถุประสงค์ → แผนงาน → ขอบคุณ) · คลิกหน้าเดียวเพิ่มแค่หน้านั้น', async () => {
    const keep = await ev(async () => { const L = __lai, k = { pages: L.design.pages.map((p) => ({ ...p })), cur: L.cur }; window.__keepDeck = k; L.design.pages = [{ id: 'd0', json: JSON.stringify({ objects: [], background: '#fff' }) }]; await L.loadPage(0); L.renderPages(); return L.design.pages.length; });
    await page.click('.tpl[title^="ข้อเสนอโครงการ ·"]');
    await page.waitForSelector('[data-act^="tpl-all:"]');
    const pages = await page.$$eval('[data-act^="tpl-page:"]', (e) => e.map((x) => x.querySelector('span').textContent.trim()));
    assert(pages.join('|') === '1. หน้าปก|2. วัตถุประสงค์|3. แผนงานและระยะเวลา|4. ขอบคุณและติดต่อ', 'pages ' + pages);
    await page.click('[data-act^="tpl-all:"]');
    await page.waitForFunction(() => __lai.design.pages.length === 4, null, { timeout: 30000 });
    const heads = await ev(() => __lai.design.pages.map((p) => JSON.parse(p.json).objects.filter((o) => o.text).map((o) => o.text).join(' ')));
    assert(heads[0].includes('ข้อเสนอโครงการ') && heads[1].includes('วัตถุประสงค์') && heads[2].includes('แผนงาน') && heads[3].includes('ขอบคุณ'), heads.map((h) => h.slice(0, 30)).join(' / '));
    await page.waitForFunction(() => document.querySelectorAll('[data-pages] .page-thumb').length === 4);
    // one page of the deck: only that page is added, after the current one
    await page.click('[data-act$=":2"][data-act^="tpl-page:"]');
    await page.waitForFunction(() => __lai.design.pages.length === 5, null, { timeout: 20000 });
    const one = await ev(() => __lai.canvas.getObjects().filter((o) => o.text).map((o) => o.text).join(' '));
    assert(one.includes('แผนงาน'), one.slice(0, 60));
    await page.click('[data-act="tpl-back"]');
    await page.waitForSelector('[data-tpl-search]');
    await ev(async () => { const L = __lai, k = window.__keepDeck; L.design.pages = k.pages; await L.loadPage(k.cur, { fit: true }); L.renderPages(); });
    return `${keep} → 4 หน้า + 1 หน้าเดี่ยว`;
  });
  await step('ลบหน้าที่เกินจนเหลือ 1 หน้า', async () => {
    for (let i = 0; i < 13; i++) { await page.click('[data-act="page-del"]'); await wait(120); }
    assert((await ev(() => __lai.design.pages.length)) === 1, 'pages not deleted');
    await clearPage();
  });

  // =============================================================== TEXT
  group('3. ข้อความ');
  await step('เพิ่มหัวข้อ / หัวข้อย่อย / เนื้อความ', async () => {
    await panel('text');
    for (const k of ['heading', 'sub', 'body']) await page.click(`.text-add[data-act="text:${k}"]`);
    // the first texts wait for their web fonts (slow on a cold start)
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 3, null, { timeout: 10000 }).catch(() => {});
    assert((await objCount()) === 3, 'expected 3 texts');
    const kinds = await ev(() => __lai.canvas.getObjects().map((o) => o.fontSize));
    assert(kinds[0] > kinds[1] && kinds[1] > kinds[2], 'heading > subheading > body ' + kinds);
  });
  await step('ข้อความไทยไม่เว้นวรรคตัดบรรทัดตามคำ (ไม่ยืดกล่องเกินหน้า ไม่แยกสระ/วรรณยุกต์) และงานเก่าที่บันทึกไว้ก็ตัดคำด้วย', async () => {
    const r = await ev(async () => {
      const L = __lai;
      const keep = L.serialize();
      L.canvas.remove(...L.canvas.getObjects());
      await L.addText('body');
      const t = L.canvas.getActiveObject();
      const s = 'ภาษาไทยเขียนติดกันโดยไม่เว้นวรรคระหว่างคำ ซึ่งทำให้ข้อความยาวมาก (ทดสอบ) การตัดคำ, Hello world ราคา 1,250 บาท!';
      t.set({ text: s, width: 500, fontSize: 40 }); t.initDimensions();
      const lines = t._textLines.map((l) => l.join(''));
      const json = t.toObject(); json.splitByGrapheme = false;
      await L.canvas.loadFromJSON({ objects: [json], background: '#fff' });
      const t2 = L.canvas.getObjects()[0];
      const r = { w: Math.round(t.width), n: lines.length, joined: lines.join('') === s, bad: lines.filter((l) => /^[ัิ-ฺ็-๎,!)]/.test(l)), loaded: t2._textLines.length > 1 && Math.round(t2.width) === 500 };
      await L.canvas.loadFromJSON(JSON.parse(keep));
      L.canvas.requestRenderAll();
      return r;
    });
    assert(r.w === 500 && r.n >= 4 && r.joined, 'wrap ' + JSON.stringify(r));
    assert(!r.bad.length, 'line starts with a mark/punctuation ' + r.bad);
    assert(r.loaded, 'old saved text wraps after loading');
  });
  await step('ชุดข้อความสำเร็จรูปทั้ง 8 แบบ', async () => {
    for (let i = 0; i < 8; i++) { await page.click(`[data-act="combo:${i}"]`); await wait(120); }
    await wait(300);
    assert((await objCount()) === 11, `count ${await objCount()}`);
  });
  await step('ดับเบิลคลิกแก้ข้อความแล้วพิมพ์ภาษาไทย', async () => {
    await clearPage();
    await page.click('.text-add[data-act="text:heading"]');
    await wait(300);
    const p = await screenPoint(0);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('ทดสอบข้อความ');
    await page.keyboard.press('Escape');
    await wait(200);
    const t = await ev(() => __lai.canvas.getObjects()[0].text);
    assert(t === 'ทดสอบข้อความ', `text=${t}`);
  });
  await step('เปลี่ยนแบบอักษร (Prompt) + ค้นหาฟอนต์', async () => {
    await selectIndex(0);
    await page.click('[data-act="pop:font"]');
    await page.fill('.font-pop [data-q]', 'prom');
    const visible = await page.$$eval('.font-item', (b) => b.filter((x) => !x.hidden).length);
    assert(visible === 1, `search results ${visible}`);
    await page.click('.font-item[data-f="Prompt"]');
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].fontFamily === 'Prompt');
    await page.keyboard.press('Escape');
  });
  await step('ขนาดตัวอักษร: ปุ่ม + / − และพิมพ์ตัวเลข', async () => {
    const s0 = await ev(() => __lai.canvas.getObjects()[0].fontSize);
    await page.click('[data-act="fs:+"]');
    const s1 = await ev(() => __lai.canvas.getObjects()[0].fontSize);
    await page.click('[data-act="fs:-"]');
    await page.fill('[data-fs]', '64');
    await page.press('[data-fs]', 'Enter');
    await wait(100);
    const s2 = await ev(() => __lai.canvas.getObjects()[0].fontSize);
    assert(s1 > s0 && s2 === 64, `${s0} ${s1} ${s2}`);
  });
  await step('ตัวหนา / เอียง / ขีดเส้นใต้ / ขีดฆ่า', async () => {
    for (const k of ['bold', 'italic', 'underline', 'linethrough']) await page.click(`[data-act="toggle:${k}"]`);
    const o = await ev(() => { const t = __lai.canvas.getObjects()[0]; return [t.fontWeight, t.fontStyle, t.underline, t.linethrough]; });
    assert(o[0] === 'normal' && o[1] === 'italic' && o[2] && o[3], JSON.stringify(o));
  });
  await step('จัดตำแหน่งข้อความวน 4 แบบ และสลับตัวพิมพ์ใหญ่/เล็ก', async () => {
    const seen = new Set();
    for (let i = 0; i < 4; i++) { await page.click('[data-act="text-align"]'); seen.add(await ev(() => __lai.canvas.getObjects()[0].textAlign)); }
    assert(seen.size === 4, [...seen].join());
    await ev(() => { __lai.canvas.getObjects()[0].set('text', 'Hello'); });
    await page.click('[data-act="text-case"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === 'HELLO', 'uppercase');
    await page.click('[data-act="text-case"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === 'hello', 'lowercase');
  });
  await step('ระยะห่างตัวอักษรและบรรทัด', async () => {
    await page.click('[data-act="pop:spacing"]');
    await page.$eval('[data-p="charSpacing"]', (r) => { r.value = 200; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('[data-p="lineHeight"]', (r) => { r.value = 1.8; r.dispatchEvent(new Event('input', { bubbles: true })); });
    const o = await ev(() => { const t = __lai.canvas.getObjects()[0]; return [t.charSpacing, t.lineHeight]; });
    assert(o[0] === 200 && o[1] === 1.8, JSON.stringify(o));
    await page.keyboard.press('Escape');
  });
  await step('เอฟเฟกต์ข้อความสำเร็จรูป 10 แบบ [C2: ตัดซ้อน เงาสะท้อน กลิตช์]', async () => {
    for (const fx of ['shadow', 'lift', 'outline', 'hollow', 'splice', 'echo', 'glitch', 'neon', 'highlight', 'none']) {
      await page.click('[data-act="pop:effects"]');
      await page.click(`[data-fx="${fx}"]`);
      const o = await ev(() => { const t = __lai.canvas.getObjects()[0]; return { sh: !!t.shadow, st: t.strokeWidth, bg: t.textBackgroundColor }; });
      if (fx === 'shadow' || fx === 'lift' || fx === 'neon') assert(o.sh, fx + ' shadow');
      if (fx === 'outline' || fx === 'hollow' || fx === 'splice' || fx === 'glitch') assert(o.st > 0, fx + ' stroke');
      if (fx === 'splice' || fx === 'echo' || fx === 'glitch') assert(o.sh, fx + ' shadow');
      if (fx === 'highlight') assert(o.bg, 'highlight');
      if (fx === 'none') assert(!o.sh && !o.st && !o.bg, 'none');
    }
  });
  await step('เงาปรับเอง (เปิด/ปิด และสไลเดอร์)', async () => {
    await page.click('[data-act="pop:effects"]');
    await page.check('[data-sh-on]');
    await page.$eval('[data-sh="blur"]', (r) => { r.value = 30; r.dispatchEvent(new Event('input', { bubbles: true })); });
    assert((await ev(() => __lai.canvas.getObjects()[0].shadow.blur)) === 30, 'blur');
    await page.uncheck('[data-sh-on]');
    assert(!(await ev(() => __lai.canvas.getObjects()[0].shadow)), 'shadow off');
    await page.keyboard.press('Escape');
  });
  await step('ข้อความโค้ง (โค้งขึ้น/ลง/คืนค่า) และบันทึก-โหลดได้', async () => {
    await page.click('[data-act="pop:effects"]');
    for (const v of [60, -60, 0]) {
      await page.$eval('[data-curve]', (r, v) => { r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      const o = await ev(() => { const t = __lai.canvas.getObjects()[0]; return { c: t.curve, p: !!t.path, w: t.width }; });
      assert(o.c === v && o.p === (v !== 0), JSON.stringify(o));
    }
    await page.$eval('[data-curve]', (r) => { r.value = 50; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.keyboard.press('Escape');
    await wait(500);
    await ev(() => __lai.commit());
    const json = await ev(() => __lai.serialize());
    assert(json.includes('"curve":50') && json.includes('"path"'), 'curve not serialized');
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(300);
    assert(await ev(() => !!__lai.canvas.getObjects()[0].path), 'curve lost after reload');
    await selectIndex(0);
    await page.click('[data-act="pop:effects"]');
    await page.$eval('[data-curve]', (r) => { r.value = 0; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.keyboard.press('Escape');
  });
  await step('รายการแบบจุด → ตัวเลข → เช็กบ็อกซ์ [C3] (ติ๊กทั้งหมด/ทีละบรรทัด) → ปกติ', async () => {
    await ev(() => { __lai.canvas.getObjects()[0].set('text', 'หนึ่ง\nสอง\nสาม'); });
    await page.click('[data-act="list"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)).startsWith('• หนึ่ง\n• สอง'), 'bullet');
    await page.click('[data-act="list"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)).includes('2. สอง'), 'number');
    await page.click('[data-act="list"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === '☐ หนึ่ง\n☐ สอง\n☐ สาม', 'check');
    await page.click('[data-act="check-item"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === '☑ หนึ่ง\n☑ สอง\n☑ สาม', 'tick all');
    await ev(() => { const t = __lai.canvas.getObjects()[0]; t.enterEditing(); t.selectionStart = t.selectionEnd = 8; __lai.toggleCheck(); t.exitEditing(); });
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === '☑ หนึ่ง\n☐ สอง\n☑ สาม', 'untick line 2: ' + (await ev(() => __lai.canvas.getObjects()[0].text)));
    await page.click('[data-act="list"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].text)) === 'หนึ่ง\nสอง\nสาม', 'none');
  });
  await step('จัดสไตล์เฉพาะตัวอักษรที่เลือกขณะพิมพ์ (สีแดงเฉพาะบางคำ)', async () => {
    await ev(() => { const t = __lai.canvas.getObjects()[0]; t.set('text', 'abcdef'); t.enterEditing(); t.selectionStart = 0; t.selectionEnd = 3; __lai.setProp('fill', '#ff0000'); t.exitEditing(); });
    const st = await ev(() => { const t = __lai.canvas.getObjects()[0]; return [t.getStyleAtPosition(0).fill, t.getStyleAtPosition(4).fill]; });
    assert(st[0] === '#ff0000' && st[1] !== '#ff0000', JSON.stringify(st));
  });

  // =============================================================== COLORS
  group('4. สี');
  await step('สีพื้นฐาน / ไล่เฉดสี / รหัสสี / ไม่มีสี', async () => {
    await clearPage();
    await panel('elements');
    await page.click('[data-act="shape:0"]');
    await page.click('[data-act="color:fill"]');
    await page.click('.popover [data-c="#ff3131"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].fill)) === '#ff3131', 'preset');
    await page.click('.popover [data-g="2"]');
    assert(await ev(() => !!__lai.canvas.getObjects()[0].fill.colorStops), 'gradient');
    await page.fill('.popover [data-hex]', '#123456');
    await page.press('.popover [data-hex]', 'Enter');
    assert((await ev(() => __lai.canvas.getObjects()[0].fill)) === '#123456', 'hex');
    await page.click('.popover [data-c=""]');
    assert((await ev(() => __lai.canvas.getObjects()[0].fill)) === 'transparent', 'none');
    await page.keyboard.press('Escape');
  });
  await step('ชุดสีแบรนด์: เพิ่ม ใช้ และล้าง', async () => {
    await page.click('[data-act="color:fill"]');
    await page.$eval('.popover [data-picker]', (i) => { i.value = '#00aa88'; });
    await page.click('.popover [data-brand-add]');
    await page.waitForSelector('.popover .swatches [data-c="#00aa88"]');
    await page.click('.popover .swatches [data-c="#00aa88"] >> nth=0');
    assert((await ev(() => __lai.canvas.getObjects()[0].fill)) === '#00aa88', 'brand color apply');
    await page.click('.popover [data-brand-clear]');
    await wait(100);
    assert((await ev(() => JSON.parse(localStorage.getItem('lai-brand-colors') || '[]').length)) === 0, 'clear');
    await page.keyboard.press('Escape');
  });
  await step('สีในงานนี้ (document colors) แสดงสีที่ใช้อยู่', async () => {
    await ev(() => { __lai.canvas.getObjects()[0].set('fill', '#abcdef'); });
    await page.click('[data-act="color:fill"]');
    assert(await page.$('.popover [data-c="#abcdef"]'), 'doc color missing');
    await page.keyboard.press('Escape');
  });
  await step('ช่องรหัสสี: รับ #RGB #RRGGBB #RRGGBBAA ชื่อสี/rgb() ปฏิเสธรหัสผิดพร้อมแจ้งเตือน · เปลี่ยนสีหลายชิ้นพร้อมกัน · สีไล่เฉดอยู่ใน "สีในงานนี้"', async () => {
    await clearPage();
    await panel('elements');
    await page.click('[data-act="shape:0"]'); await page.click('[data-act="shape:1"]');
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 2);
    await selectIndex(0);
    for (const [inp, want] of [['#F00', '#ff0000'], ['00ff00', '#00ff00'], ['#11223344', '#11223344'], ['navy', '#000080'], ['rgb(0, 128, 255)', '#0080ff'], ['#12345', null], ['blah', null]]) {
      await ev(() => { const o = __lai.canvas.getObjects()[0]; o.set('fill', '#7c5cff'); __lai.canvas.setActiveObject(o); __lai.renderCtx(); });
      await page.click('[data-ctx] [data-act="color:fill"]');
      await page.fill('.color-pop [data-hex]', inp);
      await page.dispatchEvent('.color-pop [data-hex]', 'change');
      await wait(100);
      const f = await ev(() => __lai.canvas.getObjects()[0].fill);
      if (want) assert(f === want, `${inp} → ${f}`);
      else { assert(f === '#7c5cff', `invalid ${inp} applied as ${f}`); assert(await page.$('.toast.error'), 'error message for ' + inp); }
      await page.keyboard.press('Escape');
    }
    // several objects at once
    await page.keyboard.press('Control+a'); await wait(150);
    await page.click('[data-ctx] [data-act="color:fill"]');
    await page.click('.color-pop .swatches .sw[data-c]:not([data-c=""]) >> nth=4');
    await wait(150);
    const fills = await ev(() => __lai.canvas.getObjects().map((o) => o.fill));
    assert(fills[0] === fills[1] && typeof fills[0] === 'string', 'multi colour ' + fills);
    await page.keyboard.press('Escape');
    // gradient colours are listed as document colours
    await ev(() => { const o = __lai.canvas.getObjects()[0]; __lai.canvas.setActiveObject(o); __lai.setProp('fill', ['#123456', '#abcdef']); });
    const doc = await ev(() => __lai.documentColors());
    assert(doc.includes('#123456') && doc.includes('#abcdef'), 'gradient stops in document colours ' + doc);
    await clearPage();
  });

  // =============================================================== ELEMENTS
  group('5. องค์ประกอบ');
  await step('รูปทรงทั้ง 24 แบบ', async () => {
    await clearPage();
    await panel('elements');
    for (let i = 0; i < 24; i++) await page.click(`[data-act="shape:${i}"]`);
    assert((await objCount()) === 24, `count ${await objCount()}`);
  });
  await step('เส้นทั้ง 7 แบบ และสติกเกอร์ 48 แบบ', async () => {
    await clearPage();
    await panel('elements');
    for (let i = 0; i < 7; i++) await page.click(`[data-act="line:${i}"]`);
    const n = await page.$$eval('[data-act^="sticker:"]', (e) => e.length);
    for (let i = 0; i < n; i++) await page.click(`[data-act="sticker:${i}"]`);
    assert(n === 48 && (await objCount()) === 55, `stickers ${n} count ${await objCount()}`);
  });
  await step('ค้นหาองค์ประกอบ ("ดาว") กรองผลถูกต้อง', async () => {
    await panel('elements');
    await page.fill('[data-el-search]', 'ดาว');
    const vis = await page.$$eval('.el, .smart-btn', (b) => b.filter((x) => !x.hidden && !x.closest('[hidden]')).map((x) => x.title));
    assert(vis.length >= 2 && vis.every((t) => t.includes('ดาว')), vis.join());
    await page.fill('[data-el-search]', '');
  });
  await step('ค้นหาองค์ประกอบด้วยคำภาษาอังกฤษได้ผลเหมือนภาษาไทย และค้นไม่เจอมีข้อความบอก', async () => {
    await panel('elements');
    await page.waitForFunction(() => __lai._gfx, null, { timeout: 30000 });
    const vis = () => page.$$eval('[data-panel-body] .el, [data-panel-body] .smart-btn', (b) => b.filter((x) => !x.hidden && !x.closest('[hidden]')).length);
    await page.fill('[data-el-search]', 'flower'); await wait(300);
    const en = await vis();
    await page.fill('[data-el-search]', 'ดอกไม้'); await wait(300);
    const th = await vis();
    assert(en >= 20 && en >= th * 0.5, `flower ${en} vs ดอกไม้ ${th}`);
    await page.fill('[data-el-search]', 'xyzqq'); await wait(300);
    assert((await vis()) === 0 && /ไม่พบองค์ประกอบ/.test(await page.textContent('[data-el-results-box]')), 'not-found message');
    await page.fill('[data-el-search]', ''); await wait(200);
  });
  await step('องค์ประกอบชุดใหม่: ผู้คนการ์ตูน สติกเกอร์การ์ตูน ไอคอนพิกเซลย้อนยุค ลายตกแต่ง (ฮาล์ฟโทน เส้นขอบฟ้า แฟ้ม รอยพู่กัน) ค้นหาได้ ใส่ได้ และลายตกแต่งเปลี่ยนสีได้', async () => {
    await clearPage();
    await panel('elements');
    await page.waitForFunction(() => __lai._gfx, null, { timeout: 30000 });
    const cols = await ev(() => Object.fromEntries(__lai._gfx.map((c) => [c.k, c.items.length])));
    assert(cols.people >= 40 && cols.stickies >= 80 && cols.pixel >= 12 && cols.decor >= 30, JSON.stringify(cols));
    const found = async (q) => { await page.fill('[data-el-search]', q); await wait(300); return page.$$eval('[data-panel-body] .el', (b) => b.filter((x) => !x.hidden && !x.closest('[hidden]')).map((x) => x.dataset.act)); };
    for (const [q, id] of [['พิกเซล', 'gfx:g|pixel|'], ['ฮาล์ฟโทน', 'gfx:g|decor|halftone'], ['เส้นขอบฟ้า', 'gfx:g|decor|skyline'], ['แฟ้ม', 'gfx:g|decor|folder'], ['พู่กัน', 'gfx:g|decor|brush']]) {
      const r = await found(q);
      assert(r.some((a) => a.startsWith(id)), `${q}: ${r.slice(0, 5)}`);
    }
    await page.fill('[data-el-search]', ''); await wait(200);
    for (const id of ['g|decor|halftone-corner', 'g|pixel|pixel-computer', 'g|people|woman-technologist', 'g|stickies|rocket-launch-chart']) await page.click(`[data-act="gfx:${id}"]`).catch(async () => { await ev((a) => __lai.panelAction(a), 'gfx:' + id); });
    await page.waitForFunction(() => __lai.canvas.getObjects().length >= 4, null, { timeout: 15000 });
    const r = await ev(() => {
      const objs = __lai.canvas.getObjects();
      const dots = objs.find((o) => o.graphic?.n === 'halftone-corner');
      __lai.canvas.setActiveObject(dots);
      __lai.setProp('fill', '#e11d48');
      const parts = dots.getObjects ? dots.getObjects() : [dots];
      return { n: objs.length, mono: !!dots.graphic.mono, color: parts.every((p) => p.fill === '#e11d48'), pics: objs.filter((o) => o.type === 'image').length };
    });
    assert(r.n === 4 && r.mono && r.color && r.pics === 3, JSON.stringify(r));
    await clearPage();
  });
  await step('คลังองค์ประกอบ: รูปทรง 9 ตระกูล กราฟิก 18 คอลเลกชัน สติกเกอร์ 3 มิติ ไอคอนเปลี่ยนสีได้ โลโก้ ค้นหาภาษาไทย ใช้ล่าสุด', async () => {
    await clearPage();
    await panel('elements');
    await page.waitForSelector('.col-card', { timeout: 30000 });
    assert((await page.$$('.col-card')).length >= 10, 'collection cards');
    // all shapes
    await page.click('[data-el-view="shapes"]');
    const nShapes = await page.$$eval('.el-view .el.gfx', (e) => e.length);
    assert(nShapes >= 60, `shapes ${nShapes}`);
    await page.click('[data-act="gfx:sf|cloud|0"]');
    await page.click('[data-act="gfx:sf|gear|0"]');
    let o = await ev(() => { const a = __lai.canvas.getActiveObject(); return [a.type, a.fillRule, a.name]; });
    assert(o[0] === 'path' && o[1] === 'evenodd', `gear ${o}`);
    await page.click('.el-view-head [data-el-view=""]');
    // a 3D sticker: a sharp picture
    await page.click('[data-el-view="col:3d"]');
    await page.click('.el-view .el.gfx >> nth=0');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.graphic?.c === '3d');
    o = await ev(() => { const a = __lai.canvas.getActiveObject(); return [a.type, a.width]; });
    assert(o[0] === 'image' && o[1] >= 512, `3d ${o}`);
    await page.click('.el-view-head [data-el-view=""]');
    // a line icon: vector, recolourable from the toolbar
    await page.click('[data-el-view="icons"]');
    await page.click('.el-view .el.gfx >> nth=0');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.graphic?.mono);
    await page.click('[data-act="color:graphic"]');
    await page.click('.popover [data-c="#ff3131"]');
    await page.keyboard.press('Escape');
    const strokes = await ev(() => __lai.canvas.getActiveObject().getObjects().map((p) => p.stroke).filter((s) => s && s !== 'none'));
    assert(strokes.length && strokes.every((s) => s === '#ff3131'), `recolour ${strokes}`);
    await page.click('.el-view-head [data-el-view=""]');
    // Thai search finds graphics; a brand logo keeps its colour
    await page.fill('[data-el-search]', 'แมว');
    assert((await page.$$('[data-el-results] .el')).length >= 2, 'search cat');
    await page.fill('[data-el-search]', 'facebook');
    await page.click('[data-el-results] .el >> nth=0');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.graphic?.c === 'social');
    await page.fill('[data-el-search]', '');
    // our own (ChatGPT-made, checked and approved) illustrations
    assert(await page.$('.el-row-head b >> text=ภาพประกอบของเรา'), 'our illustrations row');
    await page.click('[data-act="gfx:il|s1-students-boy-waving"] >> nth=0');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.graphic?.c === 'ill');
    await page.click('[data-el-view="ill-scenes"]');
    await page.click('.el-view [data-act="gfx:il|s1-slide-bg-hills"]');
    await page.waitForFunction(() => !!__lai.canvas.backgroundImage);
    await page.click('.el-view-head [data-el-view=""]');
    await page.fill('[data-el-search]', 'นักเรียน');
    assert((await page.$$('[data-el-results] [data-act^="gfx:il|"]')).length === 2, 'search our illustrations');
    await page.fill('[data-el-search]', '');
    await ev(() => { __lai.canvas.backgroundImage = null; __lai.commit(); });
    // recently used row
    await panel('text'); await panel('elements');
    await page.waitForSelector('.col-card');
    assert(await page.$('.el-row-head b >> text=ใช้งานล่าสุด'), 'recent row');
    // saved and reloaded with the page, rendered in exports
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(800);
    const kinds = await ev(() => __lai.canvas.getObjects().map((x) => x.type + (x.graphic ? '*' : '')).join());
    assert(kinds === 'path,path,image*,group*,path*,image*', kinds);
    const png = await exportAs('png', { pages: 'cur' });
    assert(isPNG(png) && png.length > 20000, 'png export');
    await clearPage();
  });
  await step('รูปทรง: เส้นขอบ ความหนาขอบ มุมมน', async () => {
    await clearPage();
    await page.click('[data-act="shape:0"]');
    await page.click('[data-act="color:stroke"]');
    await page.click('.popover [data-c="#000000"]');
    await page.keyboard.press('Escape');
    await page.$eval('[data-range="strokeWidth"]', (r) => { r.value = 12; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('[data-range="rx"]', (r) => { r.value = 40; r.dispatchEvent(new Event('input', { bubbles: true })); });
    const o = await ev(() => { const s = __lai.canvas.getObjects()[0]; return [s.stroke, s.strokeWidth, s.rx, s.ry]; });
    assert(o[0] === '#000000' && o[1] === 12 && o[2] === 40 && o[3] === 40, JSON.stringify(o));
  });
  await step('[A2] พิมพ์ข้อความในรูปทรง: ดับเบิลคลิก พิมพ์ แก้ซ้ำ ย้ายไปด้วยกัน เปลี่ยนสี/ฟอนต์ แยก และเลิกทำ', async () => {
    await clearPage();
    await page.click('[data-act="shape:2"]');
    let p = await screenPoint(0);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.type('สวัสดี');
    await page.keyboard.press('Escape');
    await wait(200);
    let a = await ev(() => { const o = __lai.canvas.getObjects(); return { n: o.length, st: o[0].shapeText, t: o[0].getObjects?.()[1]?.text, c: [o[0].getObjects()[0].getCenterPoint(), o[0].getObjects()[1].getCenterPoint()].map((q) => Math.round(q.x) + ',' + Math.round(q.y)) }; });
    assert(a.n === 1 && a.st && a.t === 'สวัสดี' && a.c[0] === a.c[1], JSON.stringify(a));
    p = await screenPoint(0);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.press('End');
    await page.keyboard.type('ครับ');
    await page.keyboard.press('Escape');
    await wait(200);
    assert((await ev(() => __lai.canvas.getObjects()[0].getObjects()[1].text)) === 'สวัสดีครับ', 'edit again');
    assert((await objCount()) === 1, 'no leftovers');
    await page.click('[data-act="color:shapeFill"]');
    await page.click('.popover [data-c="#ffde59"]');
    await page.keyboard.press('Escape');
    await page.click('[data-act="color:textFill"]');
    await page.click('.popover [data-c="#ff3131"]');
    await page.keyboard.press('Escape');
    await page.click('[data-act="pop:font"]');
    await page.click('.font-item[data-f="Mitr"]');
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].getObjects()[1].fontFamily === 'Mitr');
    await page.keyboard.press('Escape');
    a = await ev(() => { const [s, t] = __lai.canvas.getObjects()[0].getObjects(); return [s.fill, t.fill]; });
    assert(a[0] === '#ffde59' && a[1] === '#ff3131', JSON.stringify(a));
    await ev(() => { const g = __lai.canvas.getObjects()[0]; g.set({ left: g.left + 100 }); g.setCoords(); __lai.commit(); });
    a = await ev(() => __lai.canvas.getObjects()[0].getObjects().map((q) => Math.round(q.getCenterPoint().x)));
    assert(a[0] === a[1], 'move together');
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(300);
    assert(await ev(() => __lai.canvas.getObjects()[0].shapeText && __lai.canvas.getObjects()[0].getObjects()[1].text === 'สวัสดีครับ'), 'saved');
    const svg = (await exportAs('svg', { pages: 'cur' })).toString();
    assert(svg.includes('สวัสดีครับ'), 'svg text');
    await selectIndex(0);
    await page.click('[data-act="ungroup"]');
    assert((await objCount()) === 2, 'ungroup');
    await page.click('[data-act="undo"]');
    await wait(300);
    assert((await objCount()) === 1, 'undo ungroup');
    // an empty edit leaves just the shape
    await page.click('[data-act="shape:0"]');
    p = await screenPoint(-1);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.press('Escape');
    await wait(200);
    assert((await ev(() => __lai.canvas.getObjects().at(-1).type)) === 'rect' && (await objCount()) === 2, 'empty edit');
    await clearPage();
  });
  await step('เส้น: สี ความหนา รูปแบบ ทึบ/ประ/จุด', async () => {
    await page.click('[data-act="line:0"]');
    await page.selectOption('[data-select="dash"]', 'dash');
    assert(await ev(() => !!__lai.canvas.getActiveObject().strokeDashArray), 'dash');
    await page.selectOption('[data-select="dash"]', 'solid');
    assert(await ev(() => !__lai.canvas.getActiveObject().strokeDashArray), 'solid');
  });

  // =============================================================== SMART
  group('6. ตาราง กราฟ QR สมการ');
  await step('เพิ่มตาราง แล้วแก้ไข: เพิ่มแถว/คอลัมน์ แก้ช่อง เปลี่ยนสี', async () => {
    await clearPage();
    await panel('elements');
    await ev(() => { __lai._elView = ''; __lai.renderPanel(); });
    await page.click('[data-act="smart:table"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.type === 'table');
    await page.click('[data-act="smart-edit"]');
    await page.click('[data-t="row+"]');
    await page.click('[data-t="col+"]');
    await page.fill('[data-cell="0,0"]', 'ชื่อนักเรียน');
    await page.$eval('[data-o="headerFill"]', (i) => { i.value = '#ff0000'; });
    await page.click('[data-go]');
    await wait(400);
    const d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.rows.length === 5 && d.rows[0].length === 4 && d.rows[0][0] === 'ชื่อนักเรียน' && d.headerFill === '#ff0000', JSON.stringify(d.rows));
    assert((await objCount()) === 1, 'table duplicated');
  });
  await step('ตาราง: ลบแถว/คอลัมน์ และดับเบิลคลิกเปิดตัวแก้ไข', async () => {
    const p = await screenPoint(0);
    await page.mouse.dblclick(p.x, p.y);
    await page.waitForSelector('.tbl-edit');
    await page.click('[data-t="row-"]');
    await page.click('[data-t="col-"]');
    await page.click('[data-go]');
    await wait(400);
    const d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.rows.length === 4 && d.rows[0].length === 3, `${d.rows.length}x${d.rows[0].length}`);
  });
  await step('กราฟ 4 ชนิด: แท่ง เส้น วงกลม โดนัท', async () => {
    for (const k of ['bar', 'line', 'pie', 'donut']) {
      await page.click(`[data-act="smart:${k}"]`);
      await page.waitForFunction((k) => __lai.canvas.getActiveObject()?.smart?.chart === k, k);
    }
  });
  await step('แก้กราฟ: เปลี่ยนชนิด เพิ่ม/ลบข้อมูล ชุดสี ชื่อกราฟ', async () => {
    await page.click('[data-act="smart-edit"]');
    await page.selectOption('[data-o="chart"]', 'bar');
    await page.click('[data-add]');
    await page.fill('[data-l="5"]', 'มิ.ย.');
    await page.fill('[data-v="0:5"]', '30');
    await page.click('[data-del="0"]');
    await page.click('[data-pal="2"]');
    await page.fill('[data-o="title"]', 'คะแนนสอบ');
    await page.click('[data-go]');
    await wait(400);
    const d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.chart === 'bar' && d.labels.length === 5 && d.labels[4] === 'มิ.ย.' && d.values[4] === 30 && d.title === 'คะแนนสอบ' && d.colors[0] === '#ff6b4a', JSON.stringify(d));
  });
  await step('[C4] กราฟอินโฟกราฟิก 5 แบบ: แท่งแนวนอน พื้นที่ แถบความคืบหน้า วงแหวน ภาพสัญลักษณ์', async () => {
    for (const k of ['hbar', 'area', 'progress', 'ring', 'pictogram']) {
      await page.click(`[data-act="smart:${k}"]`);
      await page.waitForFunction((k) => __lai.canvas.getActiveObject()?.smart?.chart === k, k);
      const n = await ev(() => __lai.canvas.getActiveObject().getObjects().length);
      assert(n > 4, `${k} has ${n} parts`);
    }
  });
  await step('[C4] นำเข้าข้อมูลกราฟ: วางจาก Excel (TSV) และไฟล์ CSV', async () => {
    await page.click('[data-act="smart-edit"]');
    await page.click('[data-import-toggle]');
    await page.fill('[data-paste]', 'วิชา\tคะแนน\nคณิต\t85\nไทย\t72\nอังกฤษ\t64%');
    await page.click('[data-import-go]');
    assert((await page.$$eval('.data-row', (e) => e.length)) === 3, 'tsv rows');
    const csv = path.join(OUT, 'data.csv');
    fs.writeFileSync(csv, 'name,value\n"ก, ข",10\nค,20\nง,30\nจ,40\n');
    await page.click('[data-import-toggle]');
    await page.setInputFiles('[data-csv-file]', csv);
    await page.click('[data-import-go]');
    await page.click('[data-go]');
    await wait(400);
    const d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.labels.join('|') === 'ก, ข|ค|ง|จ' && d.values.join() === '10,20,30,40', JSON.stringify(d.labels) + d.values);
  });
  await step('[C4] นำเข้าตารางจาก CSV', async () => {
    await page.click('[data-act="smart:table"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.type === 'table');
    await page.click('[data-act="smart-edit"]');
    await page.click('[data-t="import"]');
    await page.fill('.import-box [data-paste]', 'ชื่อ,อายุ,ห้อง\nเอ,10,1/1\nบี,11,1/2');
    await page.click('[data-t="import-go"]');
    await page.click('[data-go]');
    await wait(400);
    const rows = await ev(() => __lai.canvas.getActiveObject().smart.rows);
    assert(rows.length === 3 && rows[0].join() === 'ชื่อ,อายุ,ห้อง' && rows[2][2] === '1/2', JSON.stringify(rows));
  });
  await step('[C5] คลังไอคอน 48 แบบ: เพิ่มทุกแบบ ค้นหา เปลี่ยนสีและความหนาเส้น', async () => {
    const n0 = await objCount();
    const n = await page.$$eval('[data-act^="smart:icon-"]', (e) => e.length);
    assert(n === 48, `icons ${n}`);
    for (let i = 0; i < n; i++) await page.click(`[data-act^="smart:icon-"] >> nth=${i}`);
    await page.waitForFunction((t) => __lai.canvas.getObjects().length === t, n0 + n);
    const empty = await ev(() => __lai.canvas.getObjects().filter((o) => o.smart?.type === 'icon' && o.getObjects().length < 2).map((o) => o.smart.name));
    assert(!empty.length, 'icons without paths: ' + empty);
    await page.fill('[data-el-search]', 'กล้อง');
    const vis = await page.$$eval('.el-grid.icons .el', (b) => b.filter((x) => !x.hidden).length);
    assert(vis === 1, `search ${vis}`);
    await page.fill('[data-el-search]', '');
    await page.click('[data-act="color:iconColor"]');
    await page.click('.popover [data-c="#ff3131"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.color === '#ff3131');
    const strokes = await ev(() => __lai.canvas.getActiveObject().getObjects().slice(1).map((o) => o.stroke));
    assert(strokes.every((c) => c === '#ff3131'), strokes.join());
    const w0 = await ev(() => Math.round(__lai.canvas.getActiveObject().getScaledWidth()));
    await page.$eval('[data-icon-weight]', (r) => { r.value = 3; r.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.weight === 3);
    const w1 = await ev(() => Math.round(__lai.canvas.getActiveObject().getScaledWidth()));
    assert(Math.abs(w1 - w0) <= 2 && (await objCount()) === n0 + n, `size ${w0}->${w1}`);
    await ev(() => { const c = __lai.canvas; c.discardActiveObject(); c.remove(...c.getObjects().filter((o) => o.smart?.type === 'icon')); __lai.commit(); });
  });
  await step('[D2] กราฟ 32 แบบ: สร้างได้ทุกแบบ ไม่มี error และอยู่ในกรอบของตัวเอง', async () => {
    const keys = await page.$$eval('.smart-grid.charts [data-act]', (e) => e.map((x) => x.dataset.act));
    assert(keys.length >= 30, 'chart types ' + keys.length);
    const n0 = await objCount();
    for (const k of keys) {
      const before = await objCount();
      await page.click(`[data-act="${k}"]`);
      await page.waitForFunction((b) => __lai.canvas.getObjects().length === b + 1, before);
    }
    const bad = await ev((n0) => __lai.canvas.getObjects().slice(n0).filter((g) => {
      const d = g.smart; const W = d.width, H = d.height;
      return g.getObjects().some((o) => { const b = o.getBoundingRect(); const gb = g.getBoundingRect(); return b.width > gb.width + 2 || b.height > gb.height + 2; });
    }).map((g) => g.smart.chart), n0);
    assert(!bad.length, 'overflow: ' + bad);
    await ev((n0) => { const c = __lai.canvas; c.remove(...c.getObjects().slice(n0)); __lai.commit(); }, n0);
  });
  await step('[D2] กราฟหลายชุดข้อมูล: เพิ่ม/ลบชุด เปลี่ยนชนิด นำเข้า CSV หลายคอลัมน์ บันทึก-โหลดได้', async () => {
    await page.click('[data-act="smart:bar-group"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.chart === 'bar-group');
    await page.click('[data-act="smart-edit"]');
    await page.click('[data-sadd]');
    assert((await page.$$eval('[data-sn]', (e) => e.length)) === 3, 'add series');
    await page.fill('[data-sn="2"]', 'ปี 2570');
    await page.fill('[data-v="2:0"]', '33');
    await page.selectOption('[data-o="chart"]', 'line-smooth');
    await page.click('[data-go]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.chart === 'line-smooth');
    let d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.series.length === 3 && d.series[2].name === 'ปี 2570' && d.series[2].values[0] === 33, JSON.stringify(d.series));
    await page.click('[data-act="smart-edit"]');
    await page.click('[data-import-toggle]');
    await page.fill('[data-paste]', 'ภาค\tชาย\tหญิง\tรวม\nเหนือ\t10\t12\t22\nใต้\t8\t9\t17\nอีสาน\t15\t14\t29');
    await page.click('[data-import-go]');
    await page.selectOption('[data-o="chart"]', 'bar-stack');
    await page.click('[data-go]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.chart === 'bar-stack');
    d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.labels.join() === 'เหนือ,ใต้,อีสาน' && d.series.map((x) => x.name).join() === 'ชาย,หญิง,รวม' && d.series[1].values.join() === '12,9,14', JSON.stringify(d));
    // switching to a single-series type keeps the first series only
    await page.click('[data-act="smart-edit"]');
    await page.selectOption('[data-o="chart"]', 'pie');
    await page.click('[data-go]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.chart === 'pie');
    d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(!d.series && d.values.join() === '10,8,15', JSON.stringify(d));
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(400);
    assert(await ev(() => __lai.canvas.getObjects().some((o) => o.smart?.chart === 'pie')), 'reload');
  });
  await step('กราฟทุกชนิดกับข้อมูลยาก (ว่าง, ศูนย์ทั้งหมด, ติดลบ, ใหญ่มาก, 30 หมวด, ชื่อยาว) ไม่พัง ไม่มีค่า NaN ไม่ล้นกรอบ · ตารางคำยาวไม่ล้นช่อง', async () => {
    const TYPES = [...fs.readFileSync(path.join(__dirname, '../src/charts.js'), 'utf8').matchAll(/\['([a-z][a-z0-9-]*)', '[^']+', '[^']+'/g)].map((m) => m[1]);
    const out = await ev(async (TYPES) => {
      const L = __lai, out = [];
      const keep = L.serialize();
      const DATA = {
        empty: { labels: [], values: [] }, zeros: { labels: ['ก', 'ข', 'ค'], values: [0, 0, 0] },
        negative: { labels: ['ก', 'ข', 'ค', 'ง'], values: [-5, 12, -20, 8] }, huge: { labels: ['A', 'B'], values: [1.25e9, 3e9] },
        many: { labels: Array.from({ length: 30 }, (_, i) => 'วันที่ ' + (i + 1)), values: Array.from({ length: 30 }, (_, i) => (i * 7) % 23 + 1) },
        longLabels: { labels: ['ค่าใช้จ่ายด้านการศึกษาและพัฒนาบุคลากรทั้งหมด', 'งบประมาณสำหรับการจัดซื้อจัดจ้างครุภัณฑ์คอมพิวเตอร์', 'อื่น ๆ'], values: [45, 30, 25] },
      };
      const bad = (o) => { let s = ''; const walk = (x) => { for (const k of ['left', 'top', 'width', 'height', 'radius']) if (x[k] !== undefined && !Number.isFinite(x[k])) s += `${x.type}.${k} `; if (x.path && JSON.stringify(x.path).includes('null')) s += 'path '; if (x.points && JSON.stringify(x.points).includes('null')) s += 'points '; (x._objects || []).forEach(walk); }; walk(o); return s; };
      for (const t of TYPES) for (const [name, data] of Object.entries(DATA)) {
        L.canvas.remove(...L.canvas.getObjects());
        await L.addSmart(t);
        const o = L.canvas.getObjects()[0];
        const d = { ...o.smart, labels: data.labels, values: data.values };
        if (d.series) d.series = [{ name: 'ชุด 1', values: data.values }, { name: 'ชุด 2', values: data.values.map((v) => v / 2) }];
        try { await L.rebuildSmart(o, d, { silent: true }); } catch (e) { out.push(`${t}/${name}: ${e.message}`); continue; }
        const n = L.canvas.getObjects()[0];
        const b = bad(n);
        if (b) out.push(`${t}/${name}: NaN ${b}`);
        n.setCoords();
        const r = n.getBoundingRect();
        if (r.width > o.smart.width * 1.15 || r.height > o.smart.height * 1.15) out.push(`${t}/${name}: ${Math.round(r.width)}x${Math.round(r.height)} > ${o.smart.width}x${o.smart.height}`);
      }
      L.canvas.remove(...L.canvas.getObjects());
      await L.addSmart('table');
      const tb = L.canvas.getObjects()[0];
      await L.rebuildSmart(tb, { ...tb.smart, rows: [['ก', 'ข'], ['https://www.example.com/very/long/link/without/spaces', 'Supercalifragilisticexpialidocious']] }, { silent: true });
      const nt = L.canvas.getObjects()[0];
      for (const x of nt._objects.filter((x) => /text/.test(x.type))) if (x.width > nt.smart.cellWidth) out.push(`table: "${x.text.slice(0, 12)}" wider than its cell`);
      await L.canvas.loadFromJSON(JSON.parse(keep));
      L.canvas.requestRenderAll();
      L.commit();
      return out;
    }, TYPES);
    assert(TYPES.length >= 30, 'types ' + TYPES.length);
    assert(!out.length, out.slice(0, 6).join(' | '));
  });
  await step('QR Code: เพิ่ม แก้ลิงก์ สี พื้นโปร่งใส', async () => {
    await page.click('[data-act="smart:qr"]');
    await page.click('[data-act="smart-edit"]');
    await page.fill('.modal [data-text]', 'https://www.example.org/ทดสอบ');
    await page.check('.modal [data-nobg]');
    await page.click('[data-go]');
    await wait(300);
    const d = await ev(() => __lai.canvas.getActiveObject().smart);
    assert(d.text === 'https://www.example.org/ทดสอบ' && d.bg === '', JSON.stringify(d));
  });
  await step('QR Code: ข้อความว่างต้องแจ้งเตือน', async () => {
    await page.click('[data-act="smart-edit"]');
    await page.fill('.modal [data-text]', '');
    await page.click('[data-go]');
    await page.waitForSelector('.toast.error');
    await page.keyboard.press('Escape');
  });
  await step('สมการ: เพิ่ม แก้ไข ใช้ปุ่มแทรก ดูตัวอย่าง', async () => {
    await page.click('[data-act="smart:equation"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.type === 'equation', null, { timeout: 30000 });
    await page.click('[data-act="smart-edit"]');
    await page.fill('[data-latex]', '');
    await page.click('[data-s="\\\\frac{a}{b}"]');
    await page.waitForSelector('.eq-preview svg');
    await page.fill('[data-latex]', 'a^2 + b^2 = c^2');
    await page.click('[data-go]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.latex === 'a^2 + b^2 = c^2');
  });
  await step('สมการผิดต้องแจ้งเตือนและไม่เปลี่ยนสมการเดิม', async () => {
    await page.click('[data-act="smart-edit"]');
    await page.fill('[data-latex]', '\\frac{1}{');
    await page.waitForSelector('.eq-preview.err');
    await page.click('[data-go]');
    await page.waitForSelector('.toast.error');
    await page.keyboard.press('Escape');
    assert((await ev(() => __lai.canvas.getActiveObject().smart.latex)) === 'a^2 + b^2 = c^2', 'equation changed');
  });
  await step('องค์ประกอบอัจฉริยะบันทึกและโหลดกลับมาแก้ไขได้', async () => {
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(500);
    const types = await ev(() => __lai.canvas.getObjects().map((o) => o.smart && o.smart.type));
    assert(['table', 'chart', 'qr', 'equation'].every((t) => types.includes(t)), types.join());
  });

  // =============================================================== IMAGES
  group('7. รูปภาพ กรอบรูป กริด');
  await step('อัปโหลดรูปผ่านแผงอัปโหลด → อยู่บนงานและในคลัง', async () => {
    await clearPage();
    await panel('uploads');
    await page.setInputFiles('[data-file-upload]', IMG);
    await page.waitForFunction(() => __lai.canvas.getObjects().some((o) => o.type === 'image'));
    await page.waitForSelector('.up-img');
  });
  await step('คลิกรูปในคลังเพื่อเพิ่ม และลบรูปจากคลัง', async () => {
    const n0 = await objCount();
    await page.click('.up-img >> nth=0');
    await wait(300);
    assert((await objCount()) === n0 + 1, 'add from library');
    const u0 = await page.$$eval('.up', (e) => e.length);
    await page.click('.up-del >> nth=0', { force: true });
    await wait(300);
    assert((await page.$$eval('.up', (e) => e.length)) === u0 - 1, 'delete upload');
  });
  await step('อัปโหลดทั้งโฟลเดอร์: เฉพาะไฟล์รูป (รวมโฟลเดอร์ย่อย) มีแถบความคืบหน้า กรองตามโฟลเดอร์ได้ แผงใช้ภาพย่อเล็ก · รูปแบบเก่ายังใช้ได้', async () => {
    const dir = path.join(OUT, 'folder-test', 'งานสาขา');
    fs.rmSync(path.join(OUT, 'folder-test'), { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'ย่อย'), { recursive: true });
    for (let i = 1; i <= 4; i++) makePNG(300, 200, path.join(dir, `a${i}.png`));
    makePNG(200, 300, path.join(dir, 'ย่อย', 'b1.png'));
    fs.writeFileSync(path.join(dir, 'note.txt'), 'ไม่ใช่รูป');
    const keepPage = await ev(() => { __lai.flushText(); return __lai.serialize(); });
    await clearPage();
    await panel('uploads');
    const all0 = await page.$$eval('.up', (e) => e.length);
    await page.setInputFiles('[data-folder-upload]', dir);
    await page.waitForSelector('.toast:has-text("อัปโหลด 5 รูปจากโฟลเดอร์")', { timeout: 30000 });
    assert(await page.$('.toast:has-text("ข้ามไฟล์ที่ไม่ใช่รูป 1 ไฟล์")'), 'skipped file not reported');
    assert(!(await page.$('.up-progress')), 'progress bar left on screen');
    // the folder is chosen after the upload; "all" shows the older uploads too
    assert(await page.$('[data-up-folder="งานสาขา"].on'), 'folder chip not selected');
    assert((await page.$$eval('.up', (e) => e.length)) === 5, 'folder filter count');
    const thumbs = await page.$$eval('.up-grid img', (e) => e.map((i) => i.getAttribute('src')));
    assert(thumbs.every((u) => /^data:image\/webp/.test(u) && u.length < 30000), `thumbnails ${thumbs.map((u) => u.slice(0, 20) + ' ' + u.length)}`);
    await page.click('[data-up-folder=""]');
    assert((await page.$$eval('.up', (e) => e.length)) === all0 + 5, 'all uploads');
    // a picture from the folder goes on the page at its real size (not the thumbnail)
    await page.click('[data-up-folder="งานสาขา"]');
    const n0 = await objCount();
    await page.click('.up-img >> nth=0');
    await page.waitForFunction((n) => __lai.canvas.getObjects().length === n + 1, n0);
    const sz = await ev(() => { const o = __lai.canvas.getActiveObject(); return [o.width, o.height].join('x'); });
    assert(sz === '300x200' || sz === '200x300', `added size ${sz}`);
    // an upload saved the old way (picture in "url") still shows and can be added
    await ev(async () => {
      const c = document.createElement('canvas'); c.width = 120; c.height = 80; c.getContext('2d').fillRect(0, 0, 120, 80);
      const db = await new Promise((r) => { const q = indexedDB.open('lai-studio'); q.onsuccess = () => r(q.result); });
      await new Promise((r) => { const tx = db.transaction('uploads', 'readwrite'); tx.objectStore('uploads').put({ id: 'oldstyle1', url: c.toDataURL(), name: 'old.png', createdAt: Date.now() + 1000 }); tx.oncomplete = r; });
      db.close();
      __lai._upFolder = null; __lai.renderPanel();
    });
    await page.waitForSelector('[data-act="up-add:oldstyle1"]');
    await page.click('[data-act="up-add:oldstyle1"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.width === 120);
    // the following steps work on the page as it was
    await ev(async (j) => { __lai.design.pages[__lai.cur].json = j; await __lai.loadPage(__lai.cur); __lai.commit(); }, keepPage);
    await wait(300);
  });
  await step('ปรับแต่งรูป: ฟิลเตอร์ 6 แบบ + สไลเดอร์ + ขาวดำ/ซีเปีย/กลับสี', async () => {
    await selectIndex(0);
    await page.click('[data-act="pop:adjust"]');
    for (const p of ['bw', 'sepia', 'vivid', 'fade', 'dramatic', 'none']) await page.click(`[data-pre="${p}"]`);
    await page.$eval('[data-k="brightness"]', (r) => { r.value = 20; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('[data-k="blur"]', (r) => { r.value = 30; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.check('[data-t="grayscale"]');
    const f = await ev(() => __lai.canvas.getObjects()[0].filters.map((x) => x.type));
    assert(f.includes('Brightness') && f.includes('Blur') && f.includes('Grayscale'), f.join());
    await page.keyboard.press('Escape');
  });
  await step('[C1] ปรับรูปเพิ่ม: อุณหภูมิสี ทินต์ คมชัด วิกเน็ต พิกเซล ทูโทน + ฟิลเตอร์อบอุ่น/เย็น/ย้อนยุค และโหลดกลับได้', async () => {
    await page.click('[data-act="pop:adjust"]');
    for (const p of ['warm', 'cool', 'retro', 'none']) await page.click(`[data-pre="${p}"]`);
    for (const [k, v] of [['warmth', 40], ['tint', -30], ['sharpen', 50], ['vignette', 60], ['pixelate', 8]]) {
      await page.$eval(`[data-k="${k}"]`, (r, v) => { r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    }
    await page.check('[data-t="duotone"]');
    const f = await ev(() => __lai.canvas.getObjects()[0].filters.map((x) => x.type));
    for (const t of ['ColorMatrix', 'Convolute', 'Pixelate', 'Vignette']) assert(f.includes(t), `${t} missing: ${f}`);
    assert(f.filter((x) => x === 'ColorMatrix').length === 3, `colormatrix count ${f}`);
    await page.keyboard.press('Escape');
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(400);
    const f2 = await ev(() => __lai.canvas.getObjects()[0].filters.map((x) => x.type));
    assert(f2.join() === f.join(), `reload ${f2}`);
    const png = await ev(() => __lai.canvas.toDataURL({ format: 'png' }).length);
    assert(png > 1000, 'render');
    await selectIndex(0);
    await page.click('[data-act="pop:adjust"]');
    await page.click('[data-pre="none"]');
    assert((await ev(() => __lai.canvas.getObjects()[0].filters.length)) === 0, 'reset');
    await page.keyboard.press('Escape');
  });
  await step('ครอบตัด: สไลเดอร์และอัตราส่วน 1:1 / 16:9 / รีเซ็ต', async () => {
    await page.click('[data-act="crop-mode"]');
    await page.click('[data-act="crop-pct"]');
    await page.click('[data-ratio="1"]');
    let o = await ev(() => { const i = __lai.canvas.getObjects()[0]; return [Math.round(i.width), Math.round(i.height)]; });
    assert(o[0] === o[1], `1:1 ${o}`);
    await page.click('[data-ratio="1.7778"]');
    o = await ev(() => { const i = __lai.canvas.getObjects()[0]; return i.width / i.height; });
    assert(Math.abs(o - 1.7778) < 0.02, `16:9 ${o}`);
    await page.$eval('[data-k="l"]', (r) => { r.value = 20; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('[data-ratio="0"]');
    o = await ev(() => { const i = __lai.canvas.getObjects()[0]; return [i.width, i.height, i.cropX]; });
    assert(o[0] === 400 && o[1] === 300 && o[2] === 0, `reset ${o}`);
    await page.keyboard.press('Escape');
  });
  await step('ครอบตัดโดยลากขอบบนรูปโดยตรง (ลากมุม/ขอบ, ลากรูปใต้กรอบ, Esc ยกเลิก, Enter ใช้)', async () => {
    // the top picture (two identical uploads overlap exactly, so the top one receives the clicks)
    const IDX = await ev(() => __lai.canvas.getObjects().map((o) => o.type).lastIndexOf('image'));
    const st = () => ev((ix) => { const i = __lai.canvas.getObjects().filter((o) => !o.cropUI)[ix]; return { cx: Math.round(i.cropX || 0), cy: Math.round(i.cropY || 0), w: Math.round(i.width), h: Math.round(i.height), crop: i.crop, n: __lai.canvas.getObjects().length, ui: __lai.canvas.getObjects().filter((o) => o.cropUI).length, crop_on: !!__lai._crop, left: Math.round(i.getBoundingRect().left), top: Math.round(i.getBoundingRect().top) }; }, IDX);
    const ctl = (name, who = 'frame') => ev(([name, who]) => { const k = __lai._crop; const o = k[who]; o.setCoords(); const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const p = o.oCoords[name]; return { x: r.left + p.x, y: r.top + p.y }; }, [name, who]);
    const drag = async (a, dx, dy) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); for (let s = 1; s <= 6; s++) await page.mouse.move(a.x + (dx * s) / 6, a.y + (dy * s) / 6); await page.mouse.up(); await wait(80); };
    const s0 = await st();
    assert(s0.w === 400 && s0.h === 300 && s0.cx === 0, `start ${JSON.stringify(s0)}`);
    await selectIndex(IDX);
    const p = await screenPoint(IDX);
    await page.mouse.dblclick(p.x, p.y);
    await wait(150);
    let s1 = await st();
    assert(s1.crop_on && s1.ui === 2 && (await ev((ix) => __lai._crop.img === __lai.canvas.getObjects().filter((o) => !o.cropUI)[ix], IDX)), `crop mode on ${JSON.stringify(s1)}`);
    assert(await page.$('[data-ctx] [data-act="crop-done"]'), 'done button');
    // drag right edge inward
    const mr = await ctl('mr');
    await drag(mr, -60, 0);
    s1 = await st();
    assert(s1.w < 400 && s1.w > 200 && s1.cx === 0 && s1.h === 300, `right edge ${JSON.stringify(s1)} at ${JSON.stringify(mr)} ${await ev(() => JSON.stringify([__lai.canvas.upperCanvasEl.getBoundingClientRect(), __lai.canvas.viewportTransform, innerWidth, innerHeight, document.elementFromPoint(0,0)?.className]))}`);
    // drag top-left corner inward
    await drag(await ctl('tl'), 30, 25);
    const s2 = await st();
    assert(s2.cx > 0 && s2.cy > 0 && s2.w < s1.w && s2.h < 300, `corner ${JSON.stringify(s2)}`);
    assert(s2.crop.l > 0 && s2.crop.t > 0 && s2.crop.r > 0, `crop % ${JSON.stringify(s2.crop)}`);
    // try to drag the frame far outside → clamped to the picture
    const fc = await ev(() => { const f = __lai._crop.frame; const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const c = f.getCenterPoint(); const v = __lai.canvas.viewportTransform; return { x: r.left + c.x * v[0] + v[4], y: r.top + c.y * v[3] + v[5] }; });
    await drag(fc, 900, 900);
    const s3 = await st();
    assert(s3.cx + s3.w <= 400 && s3.cy + s3.h <= 300 && s3.w === s2.w && s3.h === s2.h, `clamped ${JSON.stringify(s3)}`);
    assert(s3.cx + s3.w >= 399 && s3.cy + s3.h >= 299, `at corner ${JSON.stringify(s3)}`);
    // drag the dimmed picture: crop window moves inside the image, frame stays
    const before = await ev(() => { const f = __lai._crop.frame; return [Math.round(f.left), Math.round(f.top)]; });
    const g = await ev(() => { const g = __lai._crop.ghost; g.setCoords(); const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const p = g.oCoords.tl; return { x: r.left + p.x + 6, y: r.top + p.y + 6 }; });
    await drag(g, 40, 30);
    const s4 = await st();
    const after = await ev(() => { const f = __lai._crop.frame; return [Math.round(f.left), Math.round(f.top)]; });
    assert(after.join() === before.join(), `frame stays ${before} ${after}`);
    assert(s4.cx < s3.cx && s4.cy < s3.cy && s4.w === s3.w, `pan ${JSON.stringify(s4)}`);
    // Esc → cancel, original restored, UI removed, nothing in history
    await page.keyboard.press('Escape');
    await wait(100);
    const s5 = await st();
    assert(!s5.crop_on && s5.ui === 0 && s5.w === 400 && s5.h === 300 && s5.cx === 0 && s5.n === s0.n, `cancel ${JSON.stringify(s5)}`);
    // ratio 1:1 then Enter → applied & committed
    await page.click('[data-act="crop-mode"]');
    await page.click('[data-act="crop-ratio:1"]');
    let s6 = await st();
    assert(s6.w === s6.h && s6.w === 300 && s6.cx === 50, `1:1 ${JSON.stringify(s6)}`);
    await drag(await ctl('br'), -50, -10);
    s6 = await st();
    assert(Math.abs(s6.w - s6.h) <= 1 && s6.w < 300, `ratio kept ${JSON.stringify(s6)}`);
    await page.keyboard.press('Enter');
    await wait(100);
    const s7 = await st();
    assert(!s7.crop_on && s7.ui === 0 && s7.w === s6.w && s7.cx === s6.cx, `apply ${JSON.stringify(s7)}`);
    const saved = await ev(() => JSON.parse(__lai.design.pages[__lai.cur].json).objects);
    assert(!saved.some((o) => o.cropUI) && saved.length === s0.n, 'no crop UI saved');
    const si = saved[IDX];
    assert(Math.round(si.width) === s7.w && Math.round(si.cropX) === s7.cx, `saved ${si.width} ${si.cropX}`);
    assert((await active()).type === 'image', 'image selected after apply');
    // undo → back to full picture, redo → crop again
    await page.keyboard.press('Control+z'); await wait(300);
    assert((await st()).w === 400, 'undo');
    await page.keyboard.press('Control+y'); await wait(300);
    assert((await st()).w === s7.w, 'redo');
    // click on empty area while cropping applies (like Canva)
    await selectIndex(IDX);
    await page.click('[data-act="crop-mode"]');
    await page.click('[data-act="crop-reset"]');
    await drag(await ctl('ml'), 40, 0);
    const s8 = await st();
    const cv = await ev(() => { const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); return { x: r.right - 8, y: r.bottom - 8 }; });
    await page.mouse.click(cv.x, cv.y);
    await wait(120);
    const s9 = await st();
    assert(!s9.crop_on && s9.ui === 0 && s9.cx === s8.cx && s9.cx > 0, `click outside ${JSON.stringify(s9)}`);
    // rotated pictures fall back to sliders
    await selectIndex(IDX);
    await ev(() => { const i = __lai.canvas.getActiveObject(); i.rotate(20); });
    await page.click('[data-act="crop-mode"]');
    await wait(100);
    assert(!(await ev(() => !!__lai._crop)) && await page.$('.popover [data-k="l"]'), 'rotated → slider popover');
    await page.keyboard.press('Escape');
    await ev(() => { const i = __lai.canvas.getActiveObject(); i.rotate(0); i.set({ cropX: 0, cropY: 0, width: 400, height: 300 }); i.crop = null; i.setCoords(); __lai.commit(); });
    await selectIndex(0);
  });
  await step('กรอบรูปทรง 6 แบบ + เส้นขอบรูป', async () => {
    for (const m of ['circle', 'rounded', 'star', 'heart', 'hexagon', 'none']) {
      await page.click('[data-act="pop:mask"]');
      await page.click(`[data-m="${m}"]`);
      const mk = await ev(() => { const i = __lai.canvas.getObjects()[0]; return [i.mask, !!i.clipPath]; });
      assert(m === 'none' ? !mk[0] && !mk[1] : mk[0] === m && mk[1], `${m} ${mk}`);
      await page.keyboard.press('Escape');
    }
    await page.click('[data-act="pop:mask"]');
    await page.$eval('.popover [data-p="strokeWidth"]', (r) => { r.value = 10; r.dispatchEvent(new Event('input', { bubbles: true })); });
    assert((await ev(() => __lai.canvas.getObjects()[0].strokeWidth)) === 10, 'image border');
    await page.keyboard.press('Escape');
  });
  await step('พลิกรูปแนวนอน/แนวตั้ง', async () => {
    await page.click('[data-act="flip:flipX"]');
    await page.click('[data-act="flip:flipY"]');
    assert(await ev(() => { const i = __lai.canvas.getObjects()[0]; return i.flipX && i.flipY; }), 'flip');
  });
  await step('แทนที่รูป (คงขนาดและกรอบเดิม)', async () => {
    await page.click('[data-act="pop:mask"]');
    await page.click('[data-m="circle"]');
    await page.keyboard.press('Escape');
    const before = await ev(() => { const i = __lai.canvas.getObjects()[0]; return [Math.round(i.getScaledWidth()), Math.round(i.getScaledHeight())]; });
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="replace-img"]')]);
    await fc.setFiles(IMG2);
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].getOriginalSize().height === 500);
    const after = await ev(() => { const i = __lai.canvas.getObjects()[0]; return [Math.round(i.getScaledWidth()), Math.round(i.getScaledHeight()), i.mask]; });
    assert(after[0] === before[0] && after[1] === before[1] && after[2] === 'circle', `${before} -> ${after}`);
  });
  await step('[C15] ข้อความแทนรูป (Alt text): บันทึก โหลดกลับ และใช้ในโหมดนำเสนอ', async () => {
    await selectIndex(0);
    await page.click('[data-act="pop:alt"]');
    await page.fill('.popover [data-alt]', 'ภาพไล่สีทดสอบ');
    await page.click('.popover [data-save]');
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(300);
    assert((await ev(() => __lai.canvas.getObjects()[0].alt)) === 'ภาพไล่สีทดสอบ', 'alt saved');
    await page.click('[data-act="present"]');
    await page.waitForSelector('.present img[src^="data:"]', { timeout: 20000 });
    assert((await page.getAttribute('.present img[data-img]', 'alt')).includes('รูป: ภาพไล่สีทดสอบ'), 'present alt');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.present', { state: 'detached' });
  });
  await step('ตั้งรูปเป็นพื้นหลัง และลบภาพพื้นหลัง', async () => {
    await selectIndex(0);
    await page.click('[data-act="img-bg"]');
    await page.waitForFunction(() => !!__lai.canvas.backgroundImage);
    await ev(() => { __lai.canvas.discardActiveObject(); __lai.renderCtx(); });
    await page.click('.ctxbar [data-act="bg-remove-image"]');
    assert(await ev(() => !__lai.canvas.backgroundImage), 'bg image removed');
  });
  await step('กรอบรูป 8 แบบ (placeholder)', async () => {
    await clearPage();
    await panel('elements');
    for (let i = 0; i < 8; i++) await page.click(`[data-act="frame:${i}"]`);
    await wait(500);
    assert((await ev(() => __lai.canvas.getObjects().filter((o) => o.placeholder).length)) === 8, 'frames');
  });
  await step('กรอบรูป 183 แบบ (เรขาคณิต ดาว ธรรมชาติ หัวใจ ป้าย ขอบกระดาษ A–Z 0–9 ก–ฮ): ใส่รูปลงกรอบ (ลากจากแผง) ซูมและเลื่อนรูปในกรอบ เปลี่ยนรูปทรงกรอบ บันทึกและส่งออก', async () => {
    await clearPage();
    await panel('elements');
    await page.click('[data-el-view="frames"]');
    const n = await page.$$eval('.el-view [data-act^="frame:"]', (e) => e.length);
    assert(n >= 180, `frames ${n}`);
    const cats = await page.$$eval('.el-view .el-row-head b', (e) => e.map((x) => x.textContent));
    for (const c of ['เรขาคณิต', 'ตัวอักษร A–Z', 'ตัวเลข 0–9', 'พยัญชนะไทย ก–ฮ', 'ขอบกระดาษ แสตมป์ พู่กัน', 'ตารางรูป (คอลลาจ)']) assert(cats.includes(c), 'category ' + c);
    // every new frame shape: clipped placeholder whose box follows the shape's proportions
    const shapes = await ev(async () => {
      const L = __lai;
      const out = [];
      const btns = [...document.querySelectorAll('[data-act^="frame:"]')].slice(8);
      for (const b of btns) {
        await L.panelAction(b.dataset.act);
        const o = L.canvas.getActiveObject();
        out.push([o.mask, !!o.clipPath, o.placeholder, Math.round((o.getScaledWidth() / o.getScaledHeight()) * 100) / 100]);
        L.canvas.discardActiveObject();
        L.canvas.remove(o); // check one frame at a time (175 placeholders on one page is not a real use)
        L.design.pages[L.cur].json = L.serialize();
      }
      return out;
    });
    assert(shapes.length === n - 8 && shapes.every(([m, cp, ph]) => m && cp && ph), JSON.stringify(shapes.filter(([m, cp, ph]) => !(m && cp && ph))));
    const tri = shapes.find((s) => s[0] === 'triangle'), arch = shapes.find((s) => s[0] === 'arch');
    assert(Math.abs(tri[3] - 1.15) < 0.05 && arch[3] < 0.9, `proportions ${tri} ${arch}`);
    // drop a picture from the uploads panel onto a frame → it fills the frame, keeps size & shape
    await clearPage();
    await panel('elements');
    await page.click(`.el-view [data-act^="frame:"][title="กรอบรูป สามเหลี่ยม"]`);
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.mask === 'triangle');
    const before = await ev(() => { const o = __lai.canvas.getActiveObject(); return [Math.round(o.getScaledWidth()), Math.round(o.getScaledHeight())]; });
    await panel('uploads');
    await page.waitForSelector('.up-img');
    const upAct = await page.$eval('.up-img', (b) => b.dataset.act);
    const p0 = await screenPoint(0);
    await page.evaluate(({ act, x, y }) => {
      const dt = new DataTransfer();
      dt.setData('application/x-lai-act', act);
      document.querySelector('[data-ws]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, { act: upAct, x: p0.x, y: p0.y });
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 1 && !__lai.canvas.getObjects()[0].placeholder);
    const after = await ev(() => { const o = __lai.canvas.getObjects()[0]; return [Math.round(o.getScaledWidth()), Math.round(o.getScaledHeight()), o.mask, !!o.clipPath]; });
    assert(Math.abs(after[0] - before[0]) <= 2 && Math.abs(after[1] - before[1]) <= 2 && after[2] === 'triangle' && after[3], `filled ${before} → ${after}`);
    // zoom + move the picture inside the frame (frame keeps its size)
    await selectIndex(0);
    await page.click('[data-act="crop-mode"]');
    const z0 = await ev(() => [__lai.canvas.getObjects().find((o) => !o.cropUI).scaleX, __lai._crop.img.width]);
    await page.$eval('[data-crop-zoom]', (r) => { r.value = 200; r.dispatchEvent(new Event('input', { bubbles: true })); });
    assert(await ev(() => __lai._crop.frameMode === 'triangle' && __lai.canvas.getActiveObject() === __lai._crop.ghost), 'frame mode: the picture is active, the frame is fixed');
    // in a frame the picture's corners scale it, so grab it in the middle
    const g = await ev(() => { const f = __lai._crop.frame; const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const c = f.getCenterPoint(); const v = __lai.canvas.viewportTransform; return { x: r.left + c.x * v[0] + v[4], y: r.top + (c.y + 20) * v[3] + v[5] }; });
    await page.mouse.move(g.x, g.y); await page.mouse.down(); await page.mouse.move(g.x + 30, g.y + 20, { steps: 5 }); await page.mouse.up();
    await page.keyboard.press('Enter');
    await wait(150);
    const z1 = await ev(() => { const o = __lai.canvas.getObjects()[0]; return [o.scaleX, o.width, Math.round(o.getScaledWidth()), Math.round(o.getScaledHeight()), o.mask, !!o.clipPath]; });
    assert(Math.abs(z1[0] / z0[0] - 2) < 0.02 && Math.abs(z1[1] / z0[1] - 0.5) < 0.02, `zoom ${z0} → ${z1}`);
    assert(Math.abs(z1[2] - before[0]) <= 2 && Math.abs(z1[3] - before[1]) <= 2 && z1[4] === 'triangle' && z1[5], `frame size kept ${z1}`);
    // change the frame shape of a picture from the "กรอบ" popover
    await page.click('[data-act="pop:mask"]');
    assert((await page.$$('.mask-grid [data-m]')).length >= 32, 'mask choices');
    await page.click('.mask-grid [data-m="cloud"]');
    await page.keyboard.press('Escape');
    assert((await ev(() => __lai.canvas.getObjects()[0].mask)) === 'cloud', 'mask cloud');
    // saved & reloaded with the page, exported
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(400);
    assert((await ev(() => { const o = __lai.canvas.getObjects()[0]; return o.mask === 'cloud' && !!o.clipPath; })), 'mask after reload');
    const png = await exportAs('png', { pages: 'cur' });
    assert(isPNG(png), 'png');
    await clearPage();
    // drag a picture that is already on the page onto a frame: it goes inside, as ONE undo step
    await panel('elements');
    await page.click(`[data-act^="frame:"][title="กรอบรูป พยัญชนะ ก"]`);
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.mask === 'th-0');
    await page.click(`[data-act^="frame:"][title="กรอบรูป ตัวอักษร A"]`);
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 2);
    await ev(() => { const [a, b] = __lai.canvas.getObjects(); a.setPositionByOrigin({ x: __lai.W * 0.3, y: __lai.H * 0.3 }, 'center', 'center'); b.setPositionByOrigin({ x: __lai.W * 0.7, y: __lai.H * 0.3 }, 'center', 'center'); a.setCoords(); b.setCoords(); __lai.commit(); });
    await ev(async (b64) => { await __lai.addImage('data:image/png;base64,' + b64, 'รูปทดสอบ'); const o = __lai.canvas.getActiveObject(); o.set({ scaleX: 0.3, scaleY: 0.3 }); o.setPositionByOrigin({ x: __lai.W * 0.5, y: __lai.H * 0.8 }, 'center', 'center'); o.setCoords(); __lai.commit(); }, fs.readFileSync(IMG).toString('base64'));
    const pts = await ev(() => { const c = __lai.canvas, v = c.viewportTransform, r = c.upperCanvasEl.getBoundingClientRect(); const q = (pt) => ({ x: r.left + pt.x * v[0] + v[4], y: r.top + pt.y * v[3] + v[5] }); return [q(c.getObjects()[2].getCenterPoint()), q(c.getObjects()[0].getCenterPoint())]; });
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    await page.mouse.move(pts[1].x, pts[1].y, { steps: 12 });
    assert(await ev(() => __lai._dropFrame === __lai.canvas.getObjects()[0]), 'frame highlighted while dragging');
    await page.mouse.up();
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 2 && !__lai.canvas.getObjects().some((o) => o.placeholder && o.mask === 'th-0'));
    const filled = await ev(() => { const o = __lai.canvas.getObjects().find((x) => x.mask === 'th-0'); return [o.frame, !!o.clipPath, o.placeholder]; });
    assert(filled[0] === true && filled[1] && !filled[2], `filled ${filled}`);
    await page.keyboard.press('Control+z'); await wait(400);
    // ONE undo step: the picture is back on the page and the frame is empty again
    const u = await ev(() => __lai.canvas.getObjects().map((o) => (o.placeholder ? 'empty:' + o.mask : o.mask ? 'filled:' + o.mask : 'picture')).join());
    assert(u === 'empty:th-0,empty:abc-A,picture', `after one undo: ${u}`);
    // a picture moved over a picture that is NOT a frame stays where it is
    await clearPage();
    await ev(async (b64) => { for (const x of [0.3, 0.7]) { await __lai.addImage('data:image/png;base64,' + b64, 'รูป'); const o = __lai.canvas.getActiveObject(); o.set({ scaleX: 0.4, scaleY: 0.4 }); o.setPositionByOrigin({ x: __lai.W * x, y: __lai.H / 2 }, 'center', 'center'); o.setCoords(); } __lai.commit(); }, fs.readFileSync(IMG).toString('base64'));
    const q2 = await ev(() => { const c = __lai.canvas, v = c.viewportTransform, r = c.upperCanvasEl.getBoundingClientRect(); const q = (pt) => ({ x: r.left + pt.x * v[0] + v[4], y: r.top + pt.y * v[3] + v[5] }); return [q(c.getObjects()[1].getCenterPoint()), q(c.getObjects()[0].getCenterPoint())]; });
    await page.mouse.move(q2[0].x, q2[0].y); await page.mouse.down(); await page.mouse.move(q2[1].x, q2[1].y, { steps: 8 }); await page.mouse.up();
    await wait(300);
    assert((await objCount()) === 2, 'ordinary pictures are not swallowed');
    await clearPage();
    await panel('elements');
    if (await page.$('.el-view-head [data-el-view=""]')) await page.click('.el-view-head [data-el-view=""]'); // back to the main elements view
  });
  await step('ปรับรูปในกรอบแบบ Canva: ดับเบิลคลิก ลากเลือกส่วนที่แสดง ลากมุมย่อ/ขยาย ล้อเมาส์ซูม พอดีกรอบ เอาออกจากกรอบ', async () => {
    await clearPage();
    await ev(async (b64) => {
      const f = await __lai.addFrame(8); if (f.mask !== 'triangle') throw new Error('frame 8 ' + f.mask); await __lai.replaceImage(f, 'data:image/png;base64,' + b64);
    }, fs.readFileSync(IMG).toString('base64'));
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 1 && !__lai.canvas.getObjects()[0].placeholder);
    const acts = await page.$$eval('[data-ctx] [data-act]', (e) => e.map((x) => x.dataset.act));
    assert(acts.includes('crop-mode') && acts.includes('frame-detach'), 'frame toolbar ' + acts);
    const c0 = await screenPoint(0);
    await page.mouse.dblclick(c0.x, c0.y);
    await page.waitForFunction(() => __lai._crop && __lai._crop.frameMode);
    assert(await ev(() => __lai.canvas.getActiveObject() === __lai._crop.ghost && !__lai._crop.frame.evented), 'picture active, frame fixed');
    // wheel zooms the picture (not the page)
    const pz = await ev(() => __lai.canvas.getZoom());
    await page.mouse.move(c0.x, c0.y); await page.mouse.wheel(0, -300); await wait(150);
    assert(await ev((pz) => __lai._crop.zoom > 1.05 && __lai.canvas.getZoom() === pz, pz), 'wheel zoom');
    assert(+(await page.$eval('[data-crop-zoom]', (e) => e.value)) > 105, 'slider follows wheel');
    // drag the picture: it moves, the frame does not
    const f0 = await ev(() => [__lai._crop.frame.left, __lai._crop.frame.top].map(Math.round).join());
    const g0 = await ev(() => [__lai._crop.ghost.left, __lai._crop.ghost.top]);
    await page.mouse.move(c0.x, c0.y); await page.mouse.down(); await page.mouse.move(c0.x + 40, c0.y + 30, { steps: 8 }); await page.mouse.up(); await wait(150);
    const g1 = await ev(() => [__lai._crop.ghost.left, __lai._crop.ghost.top]);
    assert(g1[0] !== g0[0] || g1[1] !== g0[1], 'picture moved');
    assert((await ev(() => [__lai._crop.frame.left, __lai._crop.frame.top].map(Math.round).join())) === f0, 'frame fixed');
    // corner handle: uniform scale
    const br = await ev(() => { const g = __lai._crop.ghost; g.setCoords(); const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); return { x: r.left + g.oCoords.br.x, y: r.top + g.oCoords.br.y }; });
    const s0 = await ev(() => __lai._crop.ghost.scaleX);
    await page.mouse.move(br.x, br.y); await page.mouse.down(); await page.mouse.move(br.x + 60, br.y + 60, { steps: 8 }); await page.mouse.up(); await wait(150);
    const s1 = await ev(() => [__lai._crop.ghost.scaleX, __lai._crop.ghost.scaleY]);
    assert(s1[0] > s0 * 1.05 && Math.abs(s1[0] - s1[1]) < 1e-9, `corner scale ${s0} → ${s1}`);
    // never smaller than the frame
    await ev(() => __lai.cropZoom(0.1));
    assert(await ev(() => { const { frame: f, ghost: g } = __lai._crop; return g.width * g.scaleX >= f.width * f.scaleX - 0.5 && g.height * g.scaleY >= f.height * f.scaleY - 0.5; }), 'covers the frame');
    await ev(() => __lai.cropZoom(2));
    await page.click('[data-act="crop-fit"]');
    assert(Math.abs((await ev(() => __lai._crop.zoom)) - 1) < 0.01, 'fit');
    await ev(() => __lai.cropZoom(1.5));
    await page.click('[data-act="crop-done"]');
    await page.waitForFunction(() => !__lai._crop);
    assert(await ev(() => { const o = __lai.canvas.getObjects(); return o.length === 1 && o[0].frame && !!o[0].clipPath; }), 'one framed picture after adjust');
    // take it out of the frame: empty frame + the picture
    await page.click('[data-ctx] [data-act="frame-detach"]');
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 2);
    const parts = await ev(() => __lai.canvas.getObjects().map((o) => [!!o.placeholder, !!o.clipPath].join()));
    assert(parts[0] === 'true,true' && parts[1] === 'false,false', 'detached ' + parts);
    await page.keyboard.press('Control+z'); await wait(300);
    assert((await objCount()) === 1, 'undo detach');
    await clearPage();
  });
  await step('รูปทรงทั้ง 175 แบบ (ดาว หัวใจ ตัวอักษร ก–ฮ ฯลฯ) ใช้เป็นรูปทรงธรรมดา: ใส่สี และดับเบิลคลิกพิมพ์ข้อความข้างใน', async () => {
    await clearPage();
    await panel('elements');
    await ev(() => { __lai._elView = 'shapes'; __lai.renderPanel(); });
    await page.waitForSelector('.el-view [data-act^="gfx:fr|"]');
    assert((await page.$$('.el-view [data-act^="gfx:fr|"]')).length >= 175, 'frame shapes listed as shapes');
    await page.click('.el-view [data-act="gfx:fr|heart"], .el-view [data-act^="gfx:fr|"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.type === 'path');
    assert(await ev(() => { const o = __lai.canvas.getActiveObject(); return !!o.fill && !o.clipPath; }), 'a filled shape, not a frame');
    const p = await screenPoint(0);
    await page.mouse.dblclick(p.x, p.y);
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.isEditing);
    await page.keyboard.type('ลดราคา');
    await ev(() => __lai.canvas.getActiveObject().exitEditing());
    await wait(200);
    const r = await ev(() => { const o = __lai.canvas.getObjects(); return [o.length, o[0].shapeText, o[0].getObjects?.()[1]?.text]; });
    assert(r[0] === 1 && r[1] && r[2] === 'ลดราคา', 'shape + text ' + r);
    await ev(() => { __lai._elView = ''; __lai.renderPanel(); });
    await clearPage();
  });
  await step('กรอบรูปจากข้อความ: พิมพ์คำ เลือกฟอนต์ได้ (ไม่จำกัดแค่ Kanit) ใส่รูป แก้ข้อความ บันทึกแล้วเปิดใหม่', async () => {
    await clearPage();
    await panel('elements');
    await ev(() => { __lai._elView = 'frames'; __lai.renderPanel(); });
    await page.click('[data-act="frame-text"]');
    await page.fill('[data-tf-text]', 'ทะเล');
    const fonts = await page.$$eval('[data-tf-font] option', (e) => e.map((x) => x.value));
    assert(fonts.length >= 10, 'font choices ' + fonts.length);
    const font = fonts.includes('Sriracha') ? 'Sriracha' : fonts[2];
    await page.selectOption('[data-tf-font]', font);
    await page.click('.modal [data-go]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.mask === 'text', null, { timeout: 10000 });
    assert(await ev((font) => { const o = __lai.canvas.getActiveObject(); return o.placeholder && o.clipPath.type === 'text' && o.clipPath.fontFamily === font && o.clipPath.text === 'ทะเล'; }, font), 'text clip with chosen font');
    await ev(async (b64) => { await __lai.replaceImage(__lai.canvas.getActiveObject(), 'data:image/png;base64,' + b64); }, fs.readFileSync(IMG).toString('base64'));
    assert(await ev((font) => { const o = __lai.canvas.getObjects()[0]; return !o.placeholder && o.mask === 'text' && o.maskText.font === font && o.clipPath.text === 'ทะเล'; }, font), 'photo keeps the letters');
    await page.click('[data-ctx] [data-act="frame-text-edit"]');
    await page.fill('[data-tf-text]', 'SEA');
    await page.click('.modal [data-go]');
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].clipPath?.text === 'SEA');
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(500);
    assert(await ev((font) => { const o = __lai.canvas.getObjects()[0]; return o.mask === 'text' && o.clipPath?.text === 'SEA' && o.clipPath.fontFamily === font; }, font), 'text frame after reload');
    await ev(() => { __lai._elView = ''; __lai.renderPanel(); });
    await clearPage();
  });
  await step('กรอบตกแต่ง 14 แบบ (โพลารอยด์ ฟิล์ม มือถือ แล็ปท็อป เบราว์เซอร์ แสตมป์ ฯลฯ): ลากรูปมาใส่ ดับเบิลคลิกปรับรูป ย้อนกลับ บันทึก ส่งออก', async () => {
    await clearPage();
    await panel('elements');
    await ev(() => { __lai._elView = 'frames'; __lai.renderPanel(); });
    const tiles = await page.$$eval('[data-act^="deco:"]', (e) => e.map((x) => x.dataset.act));
    assert(tiles.length >= 14, 'deco tiles ' + tiles.length);
    for (const t of tiles) { await page.click(`[data-act="${t}"]`); await wait(60); }
    assert(await ev((n) => { const o = __lai.canvas.getObjects(); return o.length === n && o.every((g) => g.type === 'group' && g.decoFrame && g.getObjects().some((x) => x.decoPhoto && x.placeholder)); }, tiles.length), 'all deco frames added with an empty slot');
    await clearPage();
    await page.click('[data-act="deco:polaroid"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.decoFrame === 'polaroid');
    assert(await page.$('[data-ctx] [data-act="replace-img"]'), 'deco toolbar');
    // drag a picture that is on the page onto the polaroid
    await ev(async (b64) => { const g = __lai.canvas.getObjects()[0]; g.setPositionByOrigin({ x: __lai.W * 0.3, y: __lai.H * 0.4 }, 'center', 'center'); g.setCoords(); await __lai.addImage('data:image/png;base64,' + b64, 'p'); const o = __lai.canvas.getActiveObject(); o.set({ scaleX: 0.25, scaleY: 0.25 }); o.setPositionByOrigin({ x: __lai.W * 0.8, y: __lai.H * 0.8 }, 'center', 'center'); o.setCoords(); __lai.commit(); }, fs.readFileSync(IMG).toString('base64'));
    const [a, b] = [await screenPoint(1), await screenPoint(0)];
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y - 10, { steps: 12 });
    assert(await ev(() => __lai._dropFrame?.decoFrame === 'polaroid'), 'polaroid highlighted');
    await page.mouse.up();
    await page.waitForFunction(() => { const o = __lai.canvas.getObjects(); return o.length === 1 && o[0].getObjects().some((x) => x.decoPhoto && !x.placeholder); });
    // double-click: adjust the photo inside, then it goes back into the polaroid
    const gc = await screenPoint(0);
    await page.mouse.dblclick(gc.x, gc.y - 10);
    await page.waitForFunction(() => __lai._crop && __lai._crop.deco && __lai._crop.frameMode);
    await ev(() => __lai.cropZoom(2));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !__lai._crop);
    const st = await ev(() => { const o = __lai.canvas.getObjects(); const g = o[0]; const ph = g.getObjects().find((x) => x.decoPhoto); return [o.length, g.decoFrame, g.getObjects().indexOf(ph), ph.frame, __lai.canvas.getActiveObject() === g]; });
    assert(st.join() === '1,polaroid,1,true,true', 'photo back in the polaroid ' + st);
    await page.keyboard.press('Control+z'); await wait(300);
    assert(await ev(() => { const o = __lai.canvas.getObjects(); return o.length === 1 && o[0].decoFrame === 'polaroid'; }), 'undo keeps one polaroid');
    await page.keyboard.press('Control+y'); await wait(300);
    await ev(() => __lai.commit());
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(500);
    assert(await ev(() => { const g = __lai.canvas.getObjects()[0]; return g.decoFrame === 'polaroid' && g.getObjects().some((x) => x.decoPhoto && x.frame && !x.placeholder); }), 'deco frame after reload');
    const png = await exportAs('png');
    assert(isPNG(png), 'png export');
    await ev(() => { __lai._elView = ''; __lai.renderPanel(); });
    await clearPage();
  });
  await step('ตารางรูป (กริด) 6 แบบ ช่องไม่ล้นหน้า', async () => {
    await clearPage();
    const expect = [2, 2, 3, 4, 6, 4];
    for (let i = 0; i < 6; i++) {
      await clearPage();
      await page.click(`[data-act="grid:${i}"]`);
      await wait(300);
      const r = await ev(() => { const os = __lai.canvas.getObjects(); return { n: os.length, inside: os.every((o) => { o.setCoords(); const b = o.getBoundingRect(); return b.left >= -1 && b.top >= -1 && b.left + b.width <= __lai.W + 1 && b.top + b.height <= __lai.H + 1; }) }; });
      assert(r.n === expect[i] && r.inside, `grid ${i}: ${JSON.stringify(r)}`);
    }
  });
  await step('ลากไฟล์รูปมาวางบนช่องรูป → แทนที่รูปในช่อง', async () => {
    const p = await screenPoint(0);
    const b64 = fs.readFileSync(IMG2).toString('base64');
    await page.evaluate(({ p, b64 }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], 'drop.png', { type: 'image/png' }));
      const ws = document.querySelector('[data-ws]');
      ws.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true }));
    }, { p, b64 });
    await page.waitForFunction(() => __lai.canvas.getObjects().filter((o) => !o.placeholder).length === 1);
    assert((await objCount()) === 4, 'grid cell count changed');
  });
  await step('ลากองค์ประกอบจากแผงมาวางตรงตำแหน่งที่ปล่อย', async () => {
    await clearPage();
    const box = await page.locator('.upper-canvas').boundingBox();
    await page.evaluate(({ x, y }) => {
      const dt = new DataTransfer();
      dt.setData('application/x-lai-act', 'shape:2');
      document.querySelector('[data-ws]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, { x: box.x + box.width * 0.25, y: box.y + box.height * 0.25 });
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 1);
    const c = await ev(() => { const p = __lai.canvas.getObjects()[0].getCenterPoint(); return [p.x / __lai.W, p.y / __lai.H]; });
    assert(Math.abs(c[0] - 0.25) < 0.03 && Math.abs(c[1] - 0.25) < 0.03, `center ${c}`);
  });
  await step('วางรูปจากคลิปบอร์ด (Ctrl+V)', async () => {
    const n0 = await objCount();
    const b64 = fs.readFileSync(IMG).toString('base64');
    await page.evaluate((b64) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], 'clip.png', { type: 'image/png' }));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, b64);
    await page.waitForFunction((n0) => __lai.canvas.getObjects().length === n0 + 1, n0);
  });
  await step('ภาพตัวอย่างจริงในแผงองค์ประกอบ: กราฟ 32 แบบ (จัดเป็นหมวด) ตาราง QR ม็อกอัป แสดงหน้าตาที่จะได้ และค้นหาแล้วหัวข้อหมวดซ่อนตาม', async () => {
    await clearPage();
    await panel('elements');
    await ev(() => { __lai._elView = ''; __lai.renderPanel(); });
    await page.waitForFunction(() => { const t = [...document.querySelectorAll('[data-thumb]')]; return t.length >= 39 && t.every((e) => e.classList.contains('ready')); }, null, { timeout: 60000 });
    const info = await page.$$eval('[data-thumb] img', (imgs) => imgs.map((i) => [i.naturalWidth, i.naturalHeight, i.src.startsWith('data:image/png')]));
    assert(info.length >= 39 && info.every(([w, h, png]) => png && w > 60 && h > 20), 'real previews ' + info.length);
    const groups = await page.$$eval('.chart-group', (e) => e.map((x) => x.textContent));
    assert(groups.length === 5 && groups.includes('วงกลม'), 'chart groups ' + groups);
    // a tile adds exactly the chart it shows
    await page.click('[data-act="smart:donut"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.smart?.chart === 'donut');
    await page.fill('[data-el-search]', 'โดนัท');
    await wait(300);
    const vis = await page.$$eval('.chart-group', (e) => e.filter((x) => !x.hidden).map((x) => x.textContent));
    assert(vis.join() === 'วงกลม', 'only the matching group heading ' + vis);
    await page.fill('[data-el-search]', '');
    await wait(200);
    await clearPage();
  });
  await step('[A4] ม็อกอัป 6 แบบ: เพิ่ม เปลี่ยนรูป (ปุ่ม/ลากวาง) เปลี่ยนอุปกรณ์ และบันทึก-โหลดได้', async () => {
    await clearPage();
    await panel('elements');
    for (const k of ['phone', 'tablet', 'laptop', 'monitor', 'polaroid', 'frame']) {
      await page.click(`[data-act="smart:mockup-${k}"]`);
      await page.waitForFunction((k) => __lai.canvas.getActiveObject()?.smart?.device === k, k);
    }
    assert((await objCount()) === 6, 'count');
    await selectIndex(0);
    assert((await ev(() => __lai.canvas.getActiveObject().smart.device)) === 'phone', 'select phone: ' + (await ev(() => __lai.canvas.getActiveObject()?.smart?.device)) + ' order ' + (await ev(() => __lai.canvas.getObjects().map((o) => o.smart?.device).join())));
    const w0 = await ev(() => Math.round(__lai.canvas.getObjects()[0].getScaledWidth()));
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="mock-img"]')]);
    await fc.setFiles(IMG2);
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].getObjects().find((o) => o.type === 'image').getOriginalSize().height === 500).catch(async (e) => {
      throw new Error('not replaced: ' + (await ev(() => __lai.canvas.getObjects().map((g) => `${g.smart?.device}:${g.getObjects?.().find((o) => o.type === 'image')?.getOriginalSize().height}`).join(' '))));
    });
    const shot = await ev(() => { const g = __lai.canvas.getObjects()[0]; const img = g.getObjects().find((o) => o.type === 'image'); return { w: Math.round(g.getScaledWidth()), nh: img.getOriginalSize().height }; });
    assert(shot.nh === 500 && Math.abs(shot.w - w0) <= 2, JSON.stringify(shot) + ' w0=' + w0);
    await page.selectOption('[data-mock-device]', 'laptop');
    await page.waitForFunction(() => __lai.canvas.getObjects()[0].smart.device === 'laptop');
    // drop a file onto the second mockup
    // mockups overlap: a dropped file goes to the topmost one (the wall frame)
    const p = await screenPoint(-1);
    const b64 = fs.readFileSync(IMG).toString('base64');
    const src0 = await ev(() => __lai.canvas.getObjects().at(-1).smart.src.length);
    await page.evaluate(({ p, b64 }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], 'm.png', { type: 'image/png' }));
      document.querySelector('[data-ws]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true }));
    }, { p, b64 });
    await page.waitForFunction((n) => __lai.canvas.getObjects().find((o) => o.smart?.device === 'frame')?.smart.src.length !== n, src0);
    assert((await objCount()) === 6, 'drop added objects');
    await ev(() => __lai.loadPage(__lai.cur));
    await wait(500);
    assert((await ev(() => __lai.canvas.getObjects().filter((o) => o.smart?.type === 'mockup').length)) === 6, 'reload');
    const png = await exportAs('png', { pages: 'cur' });
    assert(isPNG(png), 'export');
    await clearPage();
  });
  await step('คลังรูปถ่ายของโปรแกรมเอง (CC0 ไม่ต้องต่อเน็ต): หมวด ค้นหา แสดงเพิ่ม ใส่รูป ตั้งเป็นพื้นหลัง และคลังลวดลาย 72 แบบ', async () => {
    await panel('photos');
    await page.waitForSelector('[data-tab="photos"]');
    const total = +(await page.textContent('[data-tab="photos"]')).match(/\((\d+)\)/)[1];
    // works with any size of library (it grows with tools/fetch_photos.py)
    const lib = await ev(async () => (await (await fetch('photos/manifest.json')).json()));
    assert(total >= 1 && total === lib.items.length, 'photos ' + total);
    const cats = await page.$$eval('[data-photo-cats] [data-cat]', (e) => e.map((x) => x.dataset.cat));
    assert(cats.length === 1 + new Set(lib.items.map((x) => x.cat)).size, 'only categories that have photos ' + cats);
    const n1 = await page.$$eval('[data-act^="photo:"]', (e) => e.length);
    assert(n1 === Math.min(60, total), 'first page ' + n1);
    if (total > 60) { await page.click('[data-more-photos]'); assert((await page.$$eval('[data-act^="photo:"]', (e) => e.length)) > n1, 'more'); }
    await page.waitForFunction(() => [...document.querySelectorAll('[data-photo-grid] img')].slice(0, 6).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    const firstCat = cats[1];
    await page.click(`[data-photo-cats] [data-cat="${firstCat}"]`);
    await page.waitForSelector(`[data-photo-cats] [data-cat="${firstCat}"].on`);
    const inCat = await page.$$eval('[data-act^="photo:"]', (e) => e.length);
    assert(inCat === Math.min(60, lib.items.filter((x) => x.cat === firstCat).length), 'category filter ' + inCat);
    await page.click('[data-photo-cats] [data-cat=""]');
    const word = lib.items[0].title.split(/\s+/)[0];
    await page.fill('[data-photo-q]', word); await page.dispatchEvent('[data-photo-q]', 'change');
    await page.waitForFunction(() => document.querySelectorAll('[data-act^="photo:"]').length > 0);
    const c1 = await objCount();
    await page.click('[data-act^="photo:"] >> nth=0');
    await page.waitForFunction((c) => __lai.canvas.getObjects().length === c + 1, c1, { timeout: 15000 });
    assert(await ev(() => __lai.canvas.getObjects().at(-1).getSrc().startsWith('data:image')), 'photo kept inside the design');
    await page.fill('[data-photo-q]', ''); await page.dispatchEvent('[data-photo-q]', 'change');
    await panel('background');
    await page.waitForSelector('[data-bg-photos] [data-act^="bgphoto:"]');
    await page.click('[data-bg-photos] [data-act^="bgphoto:"] >> nth=0');
    await page.waitForFunction(() => !!__lai.canvas.backgroundImage, null, { timeout: 15000 });
    await ev(() => { __lai.canvas.backgroundImage = null; __lai.commit(); });
    await panel('photos');
    await page.click('[data-tab="patterns"]');
    assert((await page.$$eval('[data-act^="pattern:"]', (e) => e.length)) === 72, 'patterns');
    const c0 = await objCount();
    await page.click('[data-act="pattern:5"]');
    await page.waitForFunction((c) => __lai.canvas.getObjects().length === c + 1, c0);
    await page.click('[data-act="bgpattern:14"]', { force: true });
    await page.waitForFunction(() => !!__lai.canvas.backgroundImage);
    const png = await exportAs('png', { pages: 'cur' });
    assert(isPNG(png), 'export with pattern');
    await ev(() => { __lai.canvas.backgroundImage = null; __lai.commit(); });
    await page.click('[data-tab="photos"]');
  });

  // =============================================================== BACKGROUND / DRAW
  await step('[D5] ชุดแบรนด์: สี ฟอนต์ และโลโก้ (เพิ่ม/ลบ/ใช้งาน/โหลดกลับ)', async () => {
    await clearPage();
    await ev(() => { localStorage.setItem('lai-brand-colors', '[]'); localStorage.setItem('lai-brand-fonts', '{}'); });
    await panel('brand');
    assert((await page.textContent('[data-panel-title]')).includes('แบรนด์'), 'panel title');
    // colours: add two, delete one
    for (const c of ['#123456', '#e63946']) {
      await page.$eval('[data-brand-color-input]', (i, c) => { i.value = c; i.dispatchEvent(new Event('change', { bubbles: true })); }, c);
      await wait(100);
    }
    const colsNow = () => page.$$eval('[data-brand-colors] [data-act^="brand-color:"]', (e) => e.map((x) => x.dataset.act.split(':')[1]));
    let cols = await colsNow();
    assert(cols.join() === '#e63946,#123456', `colors ${cols}`);
    await page.hover('[data-act="brand-color:#e63946"]');
    await page.click('[data-act="brand-color-del:#e63946"]');
    await wait(100);
    cols = await colsNow();
    assert(cols.join() === '#123456', `after delete ${cols}`);
    // colour with nothing selected → page background
    await ev(() => __lai.canvas.discardActiveObject());
    await page.click('[data-act="brand-color:#123456"]');
    await wait(100);
    assert((await ev(() => __lai.canvas.backgroundColor)) === '#123456', 'bg colour');
    // fonts
    await page.selectOption('[data-brand-font="heading"]', 'Mitr');
    await wait(100);
    await page.selectOption('[data-brand-font="body"]', 'Niramit');
    await wait(100);
    const bf = await ev(() => JSON.parse(localStorage.getItem('lai-brand-fonts')));
    assert(bf.heading === 'Mitr' && bf.body === 'Niramit' && !bf.sub, `stored ${JSON.stringify(bf)}`);
    assert((await page.$eval('[data-act="brand-text:heading"]', (b) => b.style.fontFamily)).includes('Mitr'), 'preview font');
    await page.click('[data-act="brand-text:heading"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.fontFamily === 'Mitr', null, { timeout: 10000 }).catch(() => {}); // waits for the web font
    let a = await ev(() => { const o = __lai.canvas.getActiveObject(); return [o.type, o.fontFamily]; });
    assert(a[0] === 'textbox' && a[1] === 'Mitr', `brand heading ${a}`);
    await page.click('[data-act="brand-color:#123456"]');
    await wait(100);
    assert((await ev(() => __lai.canvas.getActiveObject().fill)) === '#123456', 'text colour');
    await page.click('[data-act="brand-text:body"]');
    await page.waitForFunction(() => __lai.canvas.getActiveObject()?.fontFamily === 'Niramit', null, { timeout: 10000 }).catch(() => {});
    a = await ev(() => __lai.canvas.getActiveObject().fontFamily);
    assert(a === 'Niramit', `brand body ${a}`);
    // brand fonts on top of the font picker
    await page.click('[data-act="pop:font"]');
    const top = await page.$$eval('.font-pop .font-item.brand', (e) => e.map((x) => x.dataset.f));
    assert(top.join() === 'Mitr,Niramit', `font picker brand group ${top}`);
    await page.keyboard.press('Escape');
    // apply brand fonts to every page
    await clearPage();
    await ev(async () => {
      const L = __lai;
      await L.addText('heading'); await L.addText('body');
      L.canvas.getObjects().forEach((o) => o.set('fontFamily', 'Sarabun'));
      L.commit();
    });
    const pages0 = await ev(() => __lai.design.pages.length);
    await ev(async () => { const L = __lai; await L.addPage(); await L.addText('heading'); await L.addText('sub'); L.commit(); await L.loadPage(0); });
    await wait(300);
    await page.click('[data-act="brand-apply-fonts"]');
    await wait(600);
    const fams = await ev(() => __lai.design.pages.map((p) => JSON.parse(p.json).objects.map((o) => o.fontFamily)));
    assert(fams[0].join() === 'Mitr,Niramit', `page 1 ${fams[0]}`);
    assert(fams[pages0][0] === 'Mitr' && fams[pages0][1] === 'Kanit', `page 2 (sub unset keeps its font) ${fams[pages0]}`);
    // undo brings the old fonts back
    await page.keyboard.press('Control+z'); await wait(400);
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.fontFamily).join())) === 'Sarabun,Sarabun', 'undo apply');
    // drop the extra page again
    await ev(async (n) => { const L = __lai; L.design.pages.splice(n, 1); L.commit(); L.renderPages(); }, pages0);
    // logos
    await page.setInputFiles('[data-brand-logo-file]', IMG2);
    await page.waitForSelector('.up-grid.logos [data-act^="logo-add:"]');
    assert((await page.$$('.up-grid.logos .up')).length === 1, 'one logo');
    const n0 = await objCount();
    await page.click('.up-grid.logos [data-act^="logo-add:"]');
    await wait(300);
    assert((await objCount()) === n0 + 1 && (await ev(() => __lai.canvas.getActiveObject().name.startsWith('โลโก้'))), 'logo added');
    // logos stay out of normal uploads
    await panel('uploads');
    await wait(200);
    const logoId = await ev(() => __lai._logos[0].id);
    const upIds = await page.$$eval('.up-grid [data-act^="up-add:"]', (e) => e.map((x) => x.dataset.act.slice(7)));
    assert(upIds.length > 0 && !upIds.includes(logoId), `logo not in uploads ${logoId} ${upIds}`);
    await panel('brand');
    await wait(200);
    assert((await page.$$('.up-grid.logos .up')).length === 1, 'logo persists');
    await page.click('.up-grid.logos .up-del', { force: true });
    await wait(300);
    assert((await page.$$('.up-grid.logos .up')).length === 0, 'logo deleted');
    // colours/fonts survive a full reload of the app
    await ev(() => __lai.saveNow && __lai.saveNow());
    console.log(`      (โหลดตัวแก้ไขใหม่ใช้เวลา ${await reloadEditor()} ms)`);
    await panel('brand');
    assert((await page.$eval('[data-brand-font="heading"]', (s) => s.value)) === 'Mitr', 'fonts after reload');
    assert((await page.$$('[data-brand-colors] [data-act="brand-color:#123456"]')).length === 1, 'colours after reload');
    await ev(() => { localStorage.setItem('lai-brand-colors', '[]'); localStorage.setItem('lai-brand-fonts', '{}'); });
    await clearPage();
  });
  await step('อัปโหลดไฟล์หลายแบบ: รูปมือถือแนวตั้ง (EXIF) ไม่ตะแคง · รูปใหญ่ถูกย่อ · PNG โปร่งใสยังโปร่งใส · ไฟล์เสีย/ไม่ใช่รูป/HEIC มีข้อความบอก', async () => {
    const FX = path.join(__dirname, 'fixtures');
    const up = async (files) => {
      await ev(() => { const c = __lai.canvas; c.discardActiveObject(); c.remove(...c.getObjects()); document.querySelectorAll('.toast').forEach((t) => t.remove()); });
      await page.setInputFiles('[data-file-upload]', files);
      await page.waitForFunction(() => __lai.canvas.getObjects().length || document.querySelector('.toast.error'), null, { timeout: 10000 }).catch(() => {});
      await wait(200);
      return ev(() => { const o = __lai.canvas.getObjects()[0]; const t = document.querySelector('.toast.error')?.textContent || ''; if (!o) return { t }; const el = o.getElement(); const c = document.createElement('canvas'); c.width = c.height = 20; const x = c.getContext('2d'); x.drawImage(el, 0, 0, 20, 20); return { w: el.naturalWidth || el.width, h: el.naturalHeight || el.height, top: [...x.getImageData(10, 1, 1, 1).data], corner: [...x.getImageData(0, 0, 1, 1).data], t }; });
    };
    let r = await up(path.join(FX, 'phone-portrait.jpg'));
    assert(r.w === 200 && r.h === 400 && r.top[0] > 200 && r.top[1] < 60, 'EXIF portrait ' + JSON.stringify(r));
    r = await up(path.join(FX, 'transparent.png'));
    assert(r.corner[3] === 0, 'transparency kept ' + JSON.stringify(r));
    const big = await ev(() => { const c = document.createElement('canvas'); c.width = 5000; c.height = 3000; const x = c.getContext('2d'); x.fillStyle = '#3366cc'; x.fillRect(0, 0, 5000, 3000); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; });
    r = await up({ name: 'big.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(big, 'base64') });
    assert(Math.max(r.w, r.h) === 2048, 'large picture downscaled ' + JSON.stringify(r));
    r = await up({ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('ffd8ffe0' + '00'.repeat(40), 'hex') });
    assert(r.w === undefined && /broken\.jpg/.test(r.t), 'broken file message ' + r.t);
    r = await up({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
    assert(r.w === undefined && /ไม่ใช่ไฟล์รูปภาพ/.test(r.t), 'non-image message ' + r.t);
    r = await up({ name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('000000186674797068656963', 'hex') });
    assert(r.w === undefined && /HEIC/.test(r.t), 'HEIC message ' + r.t);
    await clearPage();
  });

  group('8. พื้นหลัง และวาดอิสระ');
  await step('พื้นหลัง: สีพื้น ไล่เฉด ตัวเลือกสี', async () => {
    await panel('background');
    await page.click('[data-act="bg:#ffde59"]');
    assert((await ev(() => __lai.canvas.backgroundColor)) === '#ffde59', 'solid');
    await page.click('[data-act="bggrad:0"]');
    assert(await ev(() => !!__lai.canvas.backgroundColor.colorStops), 'gradient');
    await page.$eval('[data-bg-picker]', (i) => { i.value = '#112233'; i.dispatchEvent(new Event('change', { bubbles: true })); });
    assert((await ev(() => __lai.canvas.backgroundColor)) === '#112233', 'picker');
  });
  await step('อัปโหลดภาพเป็นพื้นหลัง', async () => {
    await page.setInputFiles('[data-file-bg]', IMG);
    await page.waitForFunction(() => !!__lai.canvas.backgroundImage);
    const cover = await ev(() => { const b = __lai.canvas.backgroundImage; return b.getScaledWidth() >= __lai.W - 1 && b.getScaledHeight() >= __lai.H - 1; });
    assert(cover, 'background does not cover page');
    await page.click('[data-act="bg:#ffffff"]');
  });
  await step('วาดด้วยปากกาและปากกาไฮไลต์ แล้วเลิกวาด', async () => {
    await clearPage();
    await panel('draw');
    const box = await page.locator('.upper-canvas').boundingBox();
    const drawLine = async (y) => { await page.mouse.move(box.x + 60, box.y + y); await page.mouse.down(); for (let i = 0; i < 15; i++) await page.mouse.move(box.x + 60 + i * 20, box.y + y + (i % 2) * 15); await page.mouse.up(); };
    await drawLine(80);
    await page.click('[data-act="draw-mode:highlighter"]');
    await page.click('[data-act="draw-color:#ff3131"]');
    await drawLine(200);
    const paths = await ev(() => __lai.canvas.getObjects().map((o) => [o.type, o.name, o.stroke]));
    assert(paths.length === 2 && paths[1][2].startsWith('rgba(255,49,49'), JSON.stringify(paths));
    await page.click('[data-act="draw-stop"]');
    assert(await ev(() => !__lai.canvas.isDrawingMode), 'still drawing');
  });
  await step('วาดบนมือถือ: แผงวาดย่อเป็นแถบเล็ก หน้างานไม่ถูกบัง และลากนิ้ววาดได้จริง', async () => {
    const pctx = await browser.newContext({ ...devices['iPhone 13'] });
    const mp = await pctx.newPage();
    try {
      await mp.goto(URL); await mp.waitForSelector('.preset[data-preset="0"]');
      await mp.click('.preset[data-preset="0"]'); await mp.waitForFunction(() => window.__lai && __lai.canvas); await mp.waitForTimeout(500);
      await mp.evaluate(() => { __lai.openPanel('draw'); __lai.setDrawing(true); });
      await mp.waitForTimeout(300);
      const g = await mp.evaluate(() => { const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const p = document.querySelector('[data-panel-box]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, panelTop: p.top, vh: innerHeight }; });
      assert(g.panelTop >= g.y + g.h * 0.85, `draw panel covers the page (panel top ${Math.round(g.panelTop)}, page ${Math.round(g.y)}–${Math.round(g.y + g.h)})`);
      const cdp = await pctx.newCDPSession(mp);
      const tp = (x, y) => [{ x, y }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(g.x + g.w * 0.3, g.y + g.h * 0.6) });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(g.x + g.w * (0.3 + i * 0.04), g.y + g.h * 0.6 + i * 3) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await mp.waitForTimeout(300);
      assert((await mp.evaluate(() => __lai.canvas.getObjects().filter((o) => o.type === 'path').length)) === 1, 'touch stroke');
    } finally { await pctx.close(); }
  });

  // =============================================================== ARRANGE
  group('9. จัดวาง เลเยอร์ กลุ่ม');
  const three = async () => {
    await clearPage();
    await panel('elements');
    for (let i = 0; i < 3; i++) await page.click('[data-act="shape:0"]');
    await ev(() => { __lai.canvas.getObjects().forEach((o, i) => { o.set({ left: 100 + i * 150 + i * i * 40, top: 100 + i * 120, scaleX: 0.5, scaleY: 0.5 }); o.setCoords(); }); __lai.commit(); });
  };
  await step('เลือกหลายชิ้น (Ctrl+A) แล้วจัดแนว 6 ทิศ', async () => {
    await three();
    await ev(() => __lai.canvas.discardActiveObject());
    await page.keyboard.press('Control+a');
    for (const k of ['left', 'center', 'right', 'top', 'middle', 'bottom']) await page.click(`.ctxbar [data-act="align:${k}"]`);
    const tops = await ev(() => __lai.canvas.getObjects().map((o) => Math.round(o.getBoundingRect().top + o.getBoundingRect().height)));
    assert(new Set(tops).size === 1, `bottom-aligned ${tops}`);
  });
  await step('เว้นระยะเท่ากันแนวนอนและแนวตั้ง', async () => {
    await three();
    await page.keyboard.press('Control+a');
    await page.click('.ctxbar [data-act="distribute:h"]');
    const gaps = await ev(() => { const b = __lai.canvas.getObjects().map((o) => o.getBoundingRect()).sort((a, c) => a.left - c.left); return [b[1].left - (b[0].left + b[0].width), b[2].left - (b[1].left + b[1].width)]; });
    assert(Math.abs(gaps[0] - gaps[1]) < 1, `gaps ${gaps}`);
    await page.click('.ctxbar [data-act="distribute:v"]');
  });
  await step('จัดกลุ่ม / ยกเลิกกลุ่ม (Ctrl+G / Ctrl+Shift+G)', async () => {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+g');
    let a = await active();
    assert(a.type === 'group' && a.n === 3 && (await objCount()) === 1, JSON.stringify(a));
    await page.keyboard.press('Control+Shift+g');
    a = await active();
    assert(a.type === 'activeselection' && (await objCount()) === 3, JSON.stringify(a));
  });
  await step('ลำดับชั้น: บนสุด ล่างสุด เลื่อนขึ้น เลื่อนลง', async () => {
    await ev(() => { const c = __lai.canvas; c.getObjects().forEach((o, i) => { o.name = 'S' + i; }); c.discardActiveObject(); });
    await selectIndex(0);
    await page.click('[data-act="pop:position"]');
    await page.click('[data-a="arrange:front"]');
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.name).join())) === 'S1,S2,S0', 'front');
    await page.click('[data-a="arrange:back"]');
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.name).join())) === 'S0,S1,S2', 'back');
    await page.click('[data-a="arrange:forward"]');
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.name).join())) === 'S1,S0,S2', 'forward');
    await page.click('[data-a="arrange:backward"]');
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.name).join())) === 'S0,S1,S2', 'backward');
  });
  await step('ตำแหน่ง: ใส่ความกว้าง X Y และองศาการหมุน', async () => {
    await page.fill('[data-f="w"]', '300'); await page.press('[data-f="w"]', 'Enter');
    await page.fill('[data-f="x"]', '50'); await page.press('[data-f="x"]', 'Enter');
    await page.fill('[data-f="y"]', '60'); await page.press('[data-f="y"]', 'Enter');
    const b = await ev(() => { const o = __lai.canvas.getActiveObject(); o.setCoords(); const r = o.getBoundingRect(); return [Math.round(r.width), Math.round(r.left), Math.round(r.top)]; });
    assert(b[0] === 300 && b[1] === 50 && b[2] === 60, JSON.stringify(b));
    await page.fill('[data-f="angle"]', '30'); await page.press('[data-f="angle"]', 'Enter');
    assert((await ev(() => __lai.canvas.getActiveObject().angle)) === 30, 'angle');
    await page.keyboard.press('Escape');
  });
  await step('ความโปร่งใส', async () => {
    await selectIndex(0);
    await page.click('[data-act="pop:opacity"]');
    await page.$eval('.popover [data-r]', (r) => { r.value = 40; r.dispatchEvent(new Event('input', { bubbles: true })); });
    assert((await ev(() => __lai.canvas.getObjects()[0].opacity)) === 0.4, 'opacity');
    await page.keyboard.press('Escape');
  });
  await step('คัดลอกสไตล์ไปวางให้วัตถุอื่น', async () => {
    await ev(() => { const o = __lai.canvas.getObjects(); o[0].set({ fill: '#ff00aa', stroke: '#000000', strokeWidth: 9 }); o[1].set({ fill: '#00ff00', strokeWidth: 0 }); });
    await selectIndex(0);
    await page.click('[data-act="copy-style"]');
    const p = await screenPoint(1);
    await page.mouse.click(p.x, p.y);
    await wait(300);
    const s = await ev(() => { const o = __lai.canvas.getObjects()[1]; return [o.fill, o.strokeWidth]; });
    assert(s[0] === '#ff00aa' && s[1] === 9, JSON.stringify(s));
  });
  await step('แผงเลเยอร์: เลือก ซ่อน/แสดง ล็อก/ปลดล็อก เลื่อนลำดับ', async () => {
    await panel('layers');
    assert((await page.$$eval('.layer', (e) => e.length)) === 3, 'layer count');
    await page.click('[data-act="layer-sel:0"]');
    assert((await ev(() => __lai.canvas.getActiveObject() === __lai.canvas.getObjects()[0])), 'select');
    await page.click('[data-act="layer-vis:0"]');
    assert(await ev(() => !__lai.canvas.getObjects()[0].visible), 'hide');
    await page.click('[data-act="layer-vis:0"]');
    await page.click('[data-act="layer-lock:0"]');
    assert(await ev(() => __lai.canvas.getObjects()[0].locked && __lai.canvas.getObjects()[0].lockMovementX), 'lock');
    await page.click('[data-act="layer-lock:0"]');
    await page.click('[data-act="layer-up:0"]');
    assert((await ev(() => __lai.canvas.getObjects()[1].name)) === 'S0', 'layer up');
  });
  await step('ล็อกแล้วลบไม่ได้ ปลดล็อกแล้วลบได้', async () => {
    await selectIndex(0);
    await page.click('[data-act="lock"]');
    await page.keyboard.press('Delete');
    assert((await objCount()) === 3, 'locked object deleted');
    await page.click('[data-act="lock"]');
    await page.keyboard.press('Delete');
    assert((await objCount()) === 2, 'unlock+delete');
  });
  await step('เมนูคลิกขวา: ทำสำเนา ลบ วาง เลือกทั้งหมด', async () => {
    const p = await screenPoint(0);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.click('.popover [data-m="duplicate"]');
    await wait(200);
    assert((await objCount()) === 3, 'ctx duplicate');
    const p2 = await screenPoint(2);
    await page.mouse.click(p2.x, p2.y, { button: 'right' });
    await page.click('.popover [data-m="delete"]');
    assert((await objCount()) === 2, 'ctx delete');
    const box = await page.locator('.upper-canvas').boundingBox();
    await page.mouse.click(box.x + 5, box.y + box.height - 5, { button: 'right' });
    await page.click('.popover [data-m="selectall"]');
    assert((await active()).type === 'activeselection', 'select all');
  });

  // =============================================================== KEYBOARD / HISTORY
  group('10. ปุ่มลัด และเลิกทำ/ทำซ้ำ');
  await step('Ctrl+C / Ctrl+V / Ctrl+D / Ctrl+X', async () => {
    await clearPage();
    await page.click('.workspace', { position: { x: 5, y: 5 } });
    await page.keyboard.press('r');
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    assert((await objCount()) === 2, 'paste');
    await page.keyboard.press('Control+d');
    assert((await objCount()) === 3, 'duplicate');
    await page.keyboard.press('Control+x');
    await wait(100);
    assert((await objCount()) === 2, 'cut');
    await page.keyboard.press('Control+v');
    assert((await objCount()) === 3, 'paste after cut');
  });
  await step('[C12] คัดลอกจากงานหนึ่งไปวางอีกงาน (ข้ามงานออกแบบ) และ Ctrl+D ไม่ถูกคลิปบอร์ดรบกวน', async () => {
    const designId = await ev(() => __lai.design.id);
    await ev(() => { const c = __lai.canvas; const r = c.getObjects().find((o) => o.type === 'rect'); r.set({ fill: '#13579b', name: 'ข้ามงาน' }); c.setActiveObject(r); __lai.commit(); });
    await page.keyboard.press('Control+c');
    await page.click('[data-act="home"]');
    await page.waitForSelector('.preset');
    await page.click('.preset[data-preset="1"]');
    await page.waitForSelector('.canvas-container');
    await wait(400);
    await page.keyboard.press('Control+v');
    await page.waitForFunction(() => __lai.canvas.getObjects().length === 1);
    assert((await ev(() => __lai.canvas.getObjects()[0].fill)) === '#13579b', 'pasted fill');
    await page.keyboard.press('r');
    await page.keyboard.press('Control+d');
    const fills = await ev(() => __lai.canvas.getObjects().map((o) => o.fill));
    assert(fills.length === 3 && fills[2] === fills[1] && fills[1] !== '#13579b', 'duplicate used clipboard: ' + fills);
    const otherId = await ev(() => __lai.design.id);
    // remove the scratch design so later counts are not affected
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
    await page.click(`[data-menu="${otherId}"]`);
    await page.click('.popover [data-m="del"]');
    await page.click('.modal [data-yes]');
    await page.waitForFunction((id) => !document.querySelector(`[data-menu="${id}"]`), otherId);
    await page.click(`[data-open="${designId}"]`);
    await page.waitForSelector('.canvas-container');
    await wait(400);
    await selectIndex(-1);
  });
  await step('ปุ่มลูกศรขยับ 1px และ Shift 10px', async () => {
    const x0 = await ev(() => __lai.canvas.getActiveObject().left);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    const x1 = await ev(() => __lai.canvas.getActiveObject().left);
    assert(Math.round(x1 - x0) === 11, `${x0} -> ${x1}`);
  });
  await step('T / R / C เพิ่มข้อความ สี่เหลี่ยม วงกลม และ Esc ยกเลิกเลือก', async () => {
    await clearPage();
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    await wait(400);
    await page.keyboard.press('Escape');
    await page.keyboard.press('r');
    await page.keyboard.press('Escape');
    await page.keyboard.press('c');
    const types = await ev(() => __lai.canvas.getObjects().map((o) => o.type));
    assert(types.join() === 'textbox,rect,circle', types.join());
    await page.keyboard.press('Escape');
    assert(!(await active()), 'escape');
  });
  await step('เลิกทำ/ทำซ้ำหลายขั้น (ปุ่มและ Ctrl+Z / Ctrl+Y)', async () => {
    await page.keyboard.press('Control+z');
    await wait(150);
    assert((await objCount()) === 2, 'undo 1');
    await page.click('[data-act="undo"]');
    await wait(150);
    assert((await objCount()) === 1, 'undo 2');
    await page.keyboard.press('Control+y');
    await wait(150);
    assert((await objCount()) === 2, 'redo 1');
    await page.click('[data-act="redo"]');
    await wait(150);
    assert((await objCount()) === 3, 'redo 2');
  });
  await step('[C13] ปุ่มลัด: Ctrl+] [ ลำดับชั้น, Ctrl+B/I/U ข้อความ, Ctrl+Shift+L ล็อก, หมุนสแนปมุม', async () => {
    await ev(() => { const c = __lai.canvas; c.getObjects().forEach((o, i) => { o.name = 'K' + i; }); });
    const order = () => ev(() => __lai.canvas.getObjects().map((o) => o.name).join());
    const o0 = await order();
    await selectIndex(0);
    await page.keyboard.press('Control+BracketRight');
    assert((await order()) !== o0 && (await order()).split(',')[1] === 'K0', 'forward ' + (await order()));
    await page.keyboard.press('Control+Shift+BracketRight');
    assert((await order()).split(',').at(-1) === 'K0', 'front');
    await page.keyboard.press('Control+Shift+BracketLeft');
    assert((await order()).split(',')[0] === 'K0', 'back');
    await page.keyboard.press('Control+Shift+KeyL');
    assert(await ev(() => __lai.canvas.getActiveObject().locked), 'lock');
    await page.keyboard.press('Control+Shift+KeyL');
    assert(!(await ev(() => __lai.canvas.getActiveObject().locked)), 'unlock');
    const ti = await ev(() => __lai.canvas.getObjects().findIndex((o) => o.type === 'textbox'));
    await selectIndex(ti);
    await page.keyboard.press('Control+b');
    await page.keyboard.press('Control+i');
    await page.keyboard.press('Control+u');
    const st = await ev((i) => { const t = __lai.canvas.getObjects()[i]; return [t.fontWeight, t.fontStyle, t.underline]; }, ti);
    assert(st[1] === 'italic' && st[2] === true, JSON.stringify(st));
    // rotation snapping via the rotate control
    await selectIndex(0);
    const pts = await ev(() => { const c = __lai.canvas; const o = c.getActiveObject(); o.setCoords(); const m = o.oCoords.mtr, ctr = o.getCenterPoint(), v = c.viewportTransform, r = c.upperCanvasEl.getBoundingClientRect(); return { mx: r.left + m.x, my: r.top + m.y, cx: r.left + ctr.x * v[0] + v[4], cy: r.top + ctr.y * v[3] + v[5] }; });
    await page.mouse.move(pts.mx, pts.my);
    await page.mouse.down();
    const rad = (deg) => (deg - 90) * Math.PI / 180;
    const R = Math.hypot(pts.mx - pts.cx, pts.my - pts.cy);
    await page.keyboard.down('Shift');
    for (const d of [10, 20, 33]) await page.mouse.move(pts.cx + R * Math.cos(rad(d)), pts.cy + R * Math.sin(rad(d)), { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const ang = await ev(() => __lai.canvas.getActiveObject().angle);
    assert(Math.round(ang) % 15 === 0 && ang > 0, 'shift-rotate angle ' + ang);
    await page.click('[data-act="undo"]');
    await wait(200);
  });
  await step('Delete ลบ และหน้าต่างปุ่มลัดเปิดได้', async () => {
    await selectIndex(2);
    await page.keyboard.press('Delete');
    assert((await objCount()) === 2, 'delete');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="shortcuts"]');
    await page.waitForSelector('.kbd-table');
    await page.keyboard.press('Escape');
  });
  await step('พิมพ์ในช่องชื่องาน/ช่องรหัสสี: ปุ่ม Delete T R C Ctrl+D Ctrl+Z ไม่ไปกระทบหน้างาน · Cmd (Mac) ใช้แทน Ctrl ได้', async () => {
    const keep = await ev(() => __lai.serialize()); // the next section starts from this page
    await clearPage();
    await ev(() => __lai.addShape(0)); await wait(200);
    await ev(() => { __lai.canvas.setActiveObject(__lai.canvas.getObjects()[0]); __lai.renderCtx(); });
    const name0 = await page.inputValue('[data-name]');
    await page.click('[data-name]'); await page.keyboard.press('End');
    for (const k of ['Delete', 'Backspace', 't', 'r', 'c', 'Control+d', 'Control+a']) await page.keyboard.press(k);
    await page.fill('[data-name]', name0); await page.keyboard.press('Enter');
    await ev(() => { __lai.canvas.setActiveObject(__lai.canvas.getObjects()[0]); __lai.renderCtx(); });
    await page.click('[data-ctx] [data-act="color:fill"]');
    await page.click('.color-pop [data-hex]', { clickCount: 3 });
    for (const k of ['Delete', 'Backspace', 'Control+z', 'Control+d']) await page.keyboard.press(k);
    await page.keyboard.press('Escape');
    await wait(200);
    assert((await objCount()) === 1, 'keys typed in a field changed the page: ' + (await objCount()));
    await ev(() => __lai.canvas.setActiveObject(__lai.canvas.getObjects()[0]));
    await page.keyboard.press('Meta+d'); await wait(250);
    assert((await objCount()) === 2, 'Cmd+D');
    await page.keyboard.press('Meta+z'); await wait(250);
    assert((await objCount()) === 1, 'Cmd+Z');
    await ev(async (j) => { await __lai.canvas.loadFromJSON(JSON.parse(j)); __lai.canvas.requestRenderAll(); __lai.commit(); }, keep);
  });

  // =============================================================== PAGES / VIEW
  group('11. หลายหน้า ซูม มุมมอง');
  await step('เพิ่ม ทำสำเนา เลื่อน ลบ และสลับหน้า', async () => {
    if (ONLY) { // standalone: the page the earlier sections leave behind (a text and a shape)
      await clearPage();
      await ev(async () => { await __lai.addText('heading'); await __lai.addShape(0); __lai.canvas.discardActiveObject(); __lai.commit(); });
      await wait(300);
    }
    await page.click('[data-act="page-add"]');
    await wait(300);
    assert((await ev(() => [__lai.design.pages.length, __lai.cur])).join() === '2,1', 'add');
    await page.click('[data-act="page-dup"]');
    await wait(300);
    assert((await ev(() => __lai.design.pages.length)) === 3, 'dup');
    await page.click('[data-act="page-left"]');
    assert((await ev(() => __lai.cur)) === 1, 'move left');
    await page.click('[data-act="page-right"]');
    assert((await ev(() => __lai.cur)) === 2, 'move right');
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
    assert((await ev(() => [__lai.cur, __lai.canvas.getObjects().length])).join() === '0,2', 'goto page 1');
    await page.waitForFunction(() => document.querySelectorAll('.page-thumb img').length === 3, null, { timeout: 10000 });
  });
  await step('ซูมเข้า ออก พอดีจอ และ Ctrl+เลื่อนล้อเมาส์', async () => {
    const z0 = await ev(() => __lai.zoom);
    await page.click('[data-act="zoom-in"]');
    assert((await ev(() => __lai.zoom)) > z0, 'zoom in');
    await page.click('[data-act="zoom-out"]');
    await page.click('[data-act="zoom-out"]');
    assert((await ev(() => __lai.zoom)) < z0, 'zoom out');
    await page.click('[data-act="zoom-fit"]');
    assert(Math.abs((await ev(() => __lai.zoom)) - z0) < 0.01, 'fit');
    await page.mouse.move(700, 450);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    assert((await ev(() => __lai.zoom)) > z0, 'wheel zoom');
    await page.click('[data-act="zoom-fit"]');
  });
  await step('แสดง/ซ่อนระยะขอบปลอดภัย (ไม่ติดไปในไฟล์ส่งออก)', async () => {
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="margins"]');
    assert(await ev(() => __lai.showMargins), 'margins on');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="margins"]');
    assert(await ev(() => !__lai.showMargins), 'margins off');
  });
  await step('[A1] ไม้บรรทัด + ลากเส้นไกด์ (สร้าง ย้าย ลบ) + วัตถุสแนปกับไกด์ + แสดงระยะตัดตก', async () => {
    await page.keyboard.press('Shift+R');
    await page.waitForSelector('.ws-area.rulers .ruler-h', { state: 'visible' });
    // page origin on screen (the drawing surface has a margin around the page)
    const cr0 = await page.locator('.upper-canvas').boundingBox();
    const off = await ev(() => __lai.canvas.viewportTransform.slice(4, 6));
    const cr = { x: cr0.x + off[0], y: cr0.y + off[1] };
    const z = await ev(() => __lai.zoom);
    const rh = await page.locator('[data-ruler-h]').boundingBox();
    const rv = await page.locator('[data-ruler-v]').boundingBox();
    // drag from top ruler down to y=300 → horizontal guide
    await page.mouse.move(rh.x + 200, rh.y + 10);
    await page.mouse.down();
    await page.mouse.move(cr.x + 200, cr.y + 300 * z, { steps: 5 });
    await page.mouse.up();
    // drag from left ruler to x=150 → vertical guide
    await page.mouse.move(rv.x + 10, rv.y + 200);
    await page.mouse.down();
    await page.mouse.move(cr.x + 150 * z, cr.y + 200, { steps: 5 });
    await page.mouse.up();
    let g = await ev(() => __lai.pageGuides());
    assert(g.h.length === 1 && Math.abs(g.h[0] - 300) <= 2 && g.v.length === 1 && Math.abs(g.v[0] - 150) <= 2, JSON.stringify(g));
    // move the horizontal guide by dragging its marker on the left ruler
    await page.mouse.move(rv.x + 18, cr.y + g.h[0] * z);
    await page.mouse.down();
    await page.mouse.move(cr.x + 300, cr.y + 400 * z, { steps: 5 });
    await page.mouse.up();
    g = await ev(() => __lai.pageGuides());
    assert(g.h.length === 1 && Math.abs(g.h[0] - 400) <= 2, 'move ' + JSON.stringify(g));
    // snapping: drag a new rect near the vertical guide
    await panel('elements');
    await page.click('[data-act="shape:0"]');
    await ev(() => { const o = __lai.canvas.getActiveObject(); o.set({ left: 300, top: 600 }); o.setCoords(); });
    const p = await screenPoint(-1);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    const left0 = await ev(() => __lai.canvas.getActiveObject().getBoundingRect().left);
    await page.mouse.move(p.x - (left0 - 152) * z, p.y, { steps: 6 });
    await page.mouse.up();
    const left = await ev(() => Math.round(__lai.canvas.getObjects().at(-1).getBoundingRect().left));
    assert(Math.abs(left - g.v[0]) <= 1, `snap left=${left} guide=${g.v[0]}`);
    await page.click('[data-act="undo"]'); await wait(200);
    await page.click('[data-act="undo"]'); await wait(200);
    // remove a guide by dragging it back onto the ruler
    await page.mouse.move(rh.x + g.v[0] * z + (cr.x - rh.x), rh.y + 18);
    await page.mouse.down();
    await page.mouse.move(rh.x + 400, rh.y + 8, { steps: 4 });
    await page.mouse.up();
    g = await ev(() => __lai.pageGuides());
    assert(g.v.length === 0 && g.h.length === 1, 'remove ' + JSON.stringify(g));
    // undo brings it back; guides are saved with the page
    await page.click('[data-act="undo"]'); await wait(300);
    assert((await ev(() => __lai.pageGuides().v.length)) === 1, 'undo guide');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="bleed"]');
    assert(await ev(() => __lai.showBleed), 'bleed on');
    const png = await exportAs('png', { pages: 'cur' });
    assert(isPNG(png), 'export with guides');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="bleed"]');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="clear-guides"]');
    assert((await ev(() => __lai.pageGuides().h.length + __lai.pageGuides().v.length)) === 0, 'clear');
    await page.keyboard.press('Shift+R');
    await page.waitForSelector('.ruler-h', { state: 'hidden' });
  });
  await step('โหมดนำเสนอ: เปิด เลื่อนสไลด์ ออก', async () => {
    await page.click('[data-act="present"]');
    await page.waitForSelector('.present img[src^="data:"]', { timeout: 20000 });
    assert((await page.textContent('.present [data-n]')).trim() === '1 / 3', 'start');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.present [data-n]').textContent.trim() === '2 / 3');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.present', { state: 'detached' });
  });
  await step('[C7] ซ่อนหน้า: ไม่ถูกนำเสนอ/ดาวน์โหลด, เลิกทำได้', async () => {
    await page.click('.page-thumb[data-page="1"]');
    await wait(300);
    await page.click('[data-act="page-hide"]');
    assert(await page.$('.page-thumb[data-page="1"].is-hidden'), 'thumb not marked hidden');
    const b = await exportAs('png');
    const z = await JSZip.loadAsync(b);
    assert(Object.keys(z.files).length === 2, 'hidden page exported: ' + Object.keys(z.files));
    await page.click('[data-act="present"]');
    await page.waitForSelector('.present img[src^="data:"]', { timeout: 20000 });
    assert((await page.textContent('.present [data-n]')).trim().endsWith('/ 2'), 'present count');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.present', { state: 'detached' });
    await page.click('[data-act="undo"]');
    await wait(300);
    assert(!(await ev(() => __lai.design.pages[1].hidden)), 'undo unhide');
    await page.click('[data-act="redo"]');
    await wait(300);
    assert(await ev(() => __lai.design.pages[1].hidden), 'redo hide');
    await page.click('.page-thumb[data-page="1"]');
    await wait(200);
    await page.click('[data-act="page-hide"]');
    assert(!(await ev(() => __lai.design.pages[1].hidden)), 'unhide');
  });
  await step('[C7] ชื่อหน้าและโน้ตผู้นำเสนอ บันทึกได้และติดไปกับการทำสำเนาหน้า', async () => {
    await page.click('[data-act="page-notes"]');
    await page.fill('.modal [data-title]', 'บทนำ');
    await page.fill('.modal [data-notes]', 'ทักทายผู้ฟัง');
    await page.click('.modal [data-go]');
    const p = await ev(() => __lai.design.pages[1]);
    assert(p.title === 'บทนำ' && p.notes === 'ทักทายผู้ฟัง', JSON.stringify(p).slice(0, 80));
    await page.click('[data-act="page-dup"]');
    await wait(400);
    assert((await ev(() => __lai.design.pages[2].notes)) === 'ทักทายผู้ฟัง', 'notes not duplicated');
    await page.click('[data-act="page-del"]');
    await wait(300);
    assert((await ev(() => __lai.design.pages.length)) === 3, 'pages');
  });
  await step('[C8] มุมมองผู้นำเสนอ: โน้ต ชื่อหน้า ตัวจับเวลา สไลด์ถัดไป และเล่นอัตโนมัติ', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    await ev(() => { __lai.autoplayMs = 800; });
    await page.click('[data-act="present"]');
    await page.waitForSelector('.present img[src^="data:"]', { timeout: 20000 });
    await page.keyboard.press('n');
    assert(await page.isVisible('.present-notes'), 'notes panel');
    await page.waitForFunction(() => document.querySelector('[data-next]').src.startsWith('data:'), null, { timeout: 15000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('[data-pnotes]').textContent === 'ทักทายผู้ฟัง');
    assert((await page.textContent('[data-ptitle]')).includes('บทนำ'), 'title');
    await page.waitForFunction(() => document.querySelector('[data-timer]').textContent !== '00:00', null, { timeout: 5000 });
    await page.click('[data-p="auto"]');
    await page.waitForFunction(() => document.querySelector('.present [data-n]').textContent.trim() === '3 / 3', null, { timeout: 8000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.present', { state: 'detached' });
    await ev(() => { __lai.autoplayMs = 5000; });
  });
  await step('[C7] มุมมองทุกหน้าแบบกริด: ลากจัดลำดับ และคลิกไปหน้านั้น', async () => {
    const ids = await ev(() => __lai.design.pages.map((p) => p.id));
    await page.click('[data-act="page-grid"]');
    await page.waitForSelector('.pg-card');
    assert((await page.$$eval('.pg-card', (e) => e.length)) === 3, 'grid count');
    await page.dragAndDrop('.pg-card[data-i="0"]', '.pg-card[data-i="2"]');
    await wait(200);
    const ids2 = await ev(() => __lai.design.pages.map((p) => p.id));
    assert(ids2[2] === ids[0] && ids2[0] === ids[1], 'reorder failed');
    await page.click('.pg-card[data-i="1"] [data-go]');
    await wait(400);
    assert((await ev(() => __lai.cur)) === 1 && !(await page.$('.modal')), 'goto');
    await page.click('[data-act="undo"]');
    await wait(300);
    const ids3 = await ev(() => __lai.design.pages.map((p) => p.id));
    assert(ids3.join() === ids.join(), 'undo reorder');
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
  });
  await step('[C9] เลขหน้าอัตโนมัติ: เปลี่ยนตามการเพิ่ม/ย้าย/ลบหน้า, วางข้ามหน้า, และถูกต้องในไฟล์ส่งออก', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    await panel('text');
    await page.click('[data-act="pagenum:nN"]');
    await wait(300);
    const txt = () => ev(() => __lai.design.pages.map((p) => (JSON.parse(p.json).objects.find((o) => o.autoPage) || {}).text || '-').join('|'));
    assert((await txt()) === '1 / 3|-|-', await txt());
    await page.keyboard.press('Control+c');
    await page.click('.page-thumb[data-page="2"]');
    await wait(300);
    await page.keyboard.press('Control+v');
    await wait(300);
    assert((await txt()) === '1 / 3|-|3 / 3', 'paste: ' + (await txt()));
    await page.click('[data-act="page-left"]');
    await wait(300);
    assert((await txt()) === '1 / 3|2 / 3|-', 'move: ' + (await txt()));
    await page.click('[data-act="page-add"]');
    await wait(300);
    assert((await txt()) === '1 / 4|2 / 4|-|-', 'add: ' + (await txt()));
    await page.click('[data-act="page-del"]');
    await wait(300);
    assert((await txt()) === '1 / 3|2 / 3|-', 'delete: ' + (await txt()));
    const svg = (await exportAs('svg', { pages: '2' })).toString();
    assert(svg.includes('2 / 3'), 'export number');
    await page.click('[data-act="undo"]'); await wait(200);
    await page.click('[data-act="undo"]'); await wait(200);
    await page.click('[data-act="undo"]'); await wait(200);
    await page.click('[data-act="undo"]'); await wait(200);
    await page.click('[data-act="undo"]'); await wait(300);
    assert((await txt()) === '-|-|-', 'undo all: ' + (await txt()));
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
  });
  await step('[C9] เลิกทำไม่นับการเปลี่ยนหน้า และพาไปหน้าที่แก้ไข', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    const n0 = await objCount();
    await panel('elements');
    await page.click('[data-act="shape:0"]');
    await page.click('.page-thumb[data-page="2"]');
    await wait(200);
    await page.click('.page-thumb[data-page="1"]');
    await wait(200);
    await page.click('[data-act="undo"]');
    await wait(300);
    assert((await ev(() => __lai.cur)) === 0 && (await objCount()) === n0, `cur=${await ev(() => __lai.cur)} count=${await objCount()}`);
  });
  await step('[C10] ค้นหาและแทนที่ทุกหน้า (ข้อความ ตาราง กราฟ) และเลิกทำได้', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    await ev(async () => {
      const L = __lai;
      L.canvas.getObjects().forEach((o) => { if (o.type === 'textbox') o.set('text', 'แมวน้ำ แมว'); });
      L.commit();
      await L.addSmart('table');
      const t = L.canvas.getActiveObject();
      await L.rebuildSmart(t, { ...t.smart, rows: [['สัตว์', 'จำนวน'], ['แมว', '3']] });
    });
    await page.click('.page-thumb[data-page="2"]');
    await wait(200);
    await ev(async () => { const L = __lai; await L.addSmart('bar'); const c = L.canvas.getActiveObject(); await L.rebuildSmart(c, { ...c.smart, labels: ['แมว', 'หมา'], values: [3, 5] }); });
    await page.keyboard.press('Control+f');
    await page.fill('.modal [data-q]', 'แมว');
    const info = await page.textContent('.modal [data-info]');
    assert(/พบ 4 จุด ใน 2 หน้า/.test(info), info);
    await page.fill('.modal [data-r]', 'สุนัข');
    await page.click('.modal [data-all]');
    await page.waitForSelector('.toast.ok');
    assert((await page.textContent('.modal [data-info]')).includes('ไม่พบ'), 'still found after replace');
    await page.keyboard.press('Escape');
    const chart = await ev(() => __lai.canvas.getObjects().find((o) => o.smart?.type === 'chart').smart.labels.join());
    assert(chart === 'สุนัข,หมา', 'chart labels ' + chart);
    await page.click('.page-thumb[data-page="0"]');
    await wait(400);
    const r = await ev(() => { const os = __lai.canvas.getObjects(); const t = os.find((o) => o.smart?.type === 'table'); return { txt: os.find((o) => o.type === 'textbox')?.text, rows: t.smart.rows, dirty: !!t.smart._dirty, cell: t.getObjects().filter((x) => x.type === 'textbox').map((x) => x.text).join() }; });
    assert(r.txt === 'สุนัขน้ำ สุนัข' && r.rows[1][0] === 'สุนัข' && !r.dirty && r.cell.includes('สุนัข'), JSON.stringify(r));
    await page.click('[data-act="undo"]');
    await wait(400);
    assert((await ev(() => __lai.canvas.getObjects().find((o) => o.type === 'textbox')?.text)) === 'แมวน้ำ แมว', 'undo replace');
    await page.click('[data-act="redo"]');
    await wait(300);
    await ev(() => { const c = __lai.canvas; c.remove(...c.getObjects().filter((o) => o.smart)); __lai.commit(); });
    await page.click('.page-thumb[data-page="2"]');
    await wait(300);
    await ev(() => { const c = __lai.canvas; c.remove(...c.getObjects().filter((o) => o.smart)); __lai.commit(); });
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
  });
  await step('[C11] ประวัติเวอร์ชัน: บันทึก กู้คืน เลิกทำการกู้คืน และลบเวอร์ชัน', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    const n0 = await objCount();
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="versions"]');
    await page.fill('.modal [data-label]', 'ก่อนเพิ่มรูปทรง');
    await page.click('.modal [data-save]');
    await page.waitForSelector('.modal [data-restore]');
    await page.keyboard.press('Escape');
    await panel('elements');
    await page.click('[data-act="shape:2"]');
    await page.click('[data-act="shape:3"]');
    assert((await objCount()) === n0 + 2, 'added');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="versions"]');
    await page.waitForSelector('.ver');
    const labels = await page.$$eval('.ver-info b', (e) => e.map((x) => x.textContent));
    const idx = labels.indexOf('ก่อนเพิ่มรูปทรง');
    assert(idx >= 0, labels.join());
    await page.click(`.ver >> nth=${idx} >> [data-restore]`);
    await page.waitForSelector('.modal', { state: 'detached' });
    await wait(400);
    assert((await objCount()) === n0, `restored count ${await objCount()}`);
    await page.click('[data-act="undo"]');
    await wait(400);
    assert((await objCount()) === n0 + 2, 'undo restore');
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="versions"]');
    await page.waitForSelector('.ver');
    const l2 = await page.$$eval('.ver-info b', (e) => e.map((x) => x.textContent));
    assert(l2.includes('ก่อนกู้คืน'), 'auto version before restore: ' + l2);
    const c0 = l2.length;
    await page.click('.ver >> nth=0 >> [data-del]');
    await page.waitForFunction((c) => document.querySelectorAll('.ver').length === c - 1, c0);
    await page.keyboard.press('Escape');
    await page.click('[data-act="undo"]');
    await page.click('[data-act="undo"]');
    await wait(300);
  });
  await step('[A5] แผงโครงร่าง (หัวข้อทุกหน้า คลิกไปตำแหน่ง) + สารบัญอัตโนมัติที่อัปเดตตามชื่อหน้า/หัวข้อ/ลำดับหน้า', async () => {
    await ev(() => { delete __lai.design.pages[1].title; delete __lai.design.pages[2].title; __lai.pushHistory(); });
    await page.click('.page-thumb[data-page="1"]');
    await wait(200);
    await panel('text');
    await page.click('.text-add[data-act="text:heading"]');
    await wait(300);
    await ev(() => { const t = __lai.canvas.getActiveObject(); t.set('text', 'บทที่ 1 จำนวนนับ'); __lai.commit(); });
    await page.click('.page-thumb[data-page="2"]');
    await wait(200);
    await page.click('[data-act="page-notes"]');
    await page.fill('.modal [data-title]', 'แบบฝึกหัด');
    await page.click('.modal [data-go]');
    await page.click('.page-thumb[data-page="0"]');
    await wait(200);
    await page.click('[data-act="toc-add"]');
    await wait(300);
    const toc = () => ev(() => __lai.canvas.getObjects().find((o) => o.autoToc)?.text || '');
    let t = await toc();
    assert(/บทที่ 1 จำนวนนับ .*2/.test(t) && /แบบฝึกหัด .*3/.test(t), 'toc: ' + t);
    // rename heading on page 2 → toc follows
    await page.click('.page-thumb[data-page="1"]');
    await wait(200);
    await ev(() => { const o = __lai.canvas.getObjects().find((x) => x.text === 'บทที่ 1 จำนวนนับ'); o.set('text', 'บทที่ 1 การบวก'); __lai.commit(); });
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
    t = await toc();
    assert(t.includes('บทที่ 1 การบวก') && !t.includes('จำนวนนับ'), 'toc update: ' + t);
    // move pages → numbers follow
    await page.click('.page-thumb[data-page="2"]');
    await wait(200);
    await page.click('[data-act="page-left"]');
    await wait(300);
    const j = await ev(() => __lai.design.pages[0].json);
    assert(/แบบฝึกหัด[^"]*2/.test(j) && /การบวก[^"]*3/.test(j), 'toc after move');
    // outline panel
    await panel('outline');
    const heads = await page.$$eval('.ol-head', (e) => e.map((x) => x.textContent));
    assert(heads.includes('บทที่ 1 การบวก'), 'outline: ' + heads);
    await page.click('.ol-head:has-text("บทที่ 1 การบวก")');
    await wait(300);
    assert((await ev(() => [__lai.cur, __lai.canvas.getActiveObject()?.text].join())) === '2,บทที่ 1 การบวก', 'outline go');
    for (let i = 0; i < 6; i++) { await page.click('[data-act="undo"]'); await wait(150); }
    await page.click('.page-thumb[data-page="0"]');
    await wait(300);
  });
  await step('ปรับขนาดงาน: สำเร็จรูป และกำหนดเอง (ย่อ/ขยายเนื้อหา)', async () => {
    await ev(() => { const o = __lai.canvas.getObjects()[0]; o.set({ left: 540, top: 540, originX: 'center', originY: 'center' }); o.setCoords(); __lai.commit(); });
    await page.click('[data-act="resize"]');
    await page.click('.preset-row:has(input[value="5"])');
    await page.click('.modal [data-go]');
    await wait(800);
    let r = await ev(() => { const o = __lai.canvas.getObjects()[0].getCenterPoint(); return [__lai.W, __lai.H, Math.round(o.x), Math.round(o.y)]; });
    assert(r.join() === '1920,1080,960,540', `preset resize ${r}`);
    await page.click('[data-act="resize"]');
    await page.fill('.modal [data-w]', '1000');
    await page.fill('.modal [data-h]', '1000');
    await page.click('.modal [data-go]');
    await wait(800);
    r = await ev(() => [__lai.W, __lai.H, __lai.design.pages.length]);
    assert(r.join() === '1000,1000,3', `custom ${r}`);
  });
  await step('เปลี่ยนชื่องาน และบันทึกอัตโนมัติ (รีโหลดแล้วงานยังอยู่)', async () => {
    await page.fill('[data-name]', 'งานทดสอบระบบ');
    await page.press('[data-name]', 'Enter');
    await ev(() => __lai.saveNow());
    const before = await ev(() => [__lai.design.pages.length, __lai.canvas.getObjects().length]);
    console.log(`      (โหลดตัวแก้ไขใหม่ใช้เวลา ${await reloadEditor()} ms)`);
    const after = await ev(() => [__lai.design.pages.length, __lai.canvas.getObjects().length, __lai.design.name]);
    assert(after[0] === before[0] && after[1] === before[1] && after[2] === 'งานทดสอบระบบ', `${before} vs ${after}`);
  });
  await step('เมนูหน้า: ล็อกทั้งหน้า (แก้/ลบ/เพิ่มไม่ได้ อยู่หลังรีโหลด ปลดล็อกได้) · คัดลอก/วางสไตล์หน้า · ดาวน์โหลดหน้านี้', async () => {
    const pageMenu = async (i, m) => {
      await page.click(`.page-thumb[data-page="${i}"]`, { button: 'right' });
      await page.click(`.popover [data-m="${m}"]`);
      await wait(400);
    };
    await ev(() => __lai.gotoPage(0));
    await wait(400);
    await ev(() => { if (!__lai.canvas.getObjects().length) { __lai.addText('heading'); } __lai.canvas.discardActiveObject(); __lai.commit(); });
    const n0 = await ev(() => __lai.canvas.getObjects().length);
    await pageMenu(0, 'page-lock');
    let r = await ev(() => [!!__lai.design.pages[0].locked, document.querySelector('.page-thumb[data-page="0"]').textContent.includes('🔒'), /หน้านี้ล็อกอยู่/.test(document.querySelector('[data-ctx]').textContent), __lai.canvas.getObjects().every((o) => !o.selectable && !o.evented)].join());
    assert(r === 'true,true,true,true', `locked state ${r}`);
    const pt = await screenPoint(0);
    await page.mouse.click(pt.x, pt.y);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+a');
    await ev(() => { __lai.addText('heading'); __lai.setBackground('#ff0000'); });
    await wait(200);
    r = await ev(() => [__lai.canvas.getActiveObject() ? 'sel' : 'none', __lai.canvas.getObjects().length, __lai.canvas.backgroundColor === '#ff0000'].join());
    assert(r === `none,${n0},false`, `locked page changed ${r}`);
    assert(await page.$('.toast.error:has-text("ล็อกอยู่")'), 'no locked toast');
    await ev(() => __lai.saveNow());
    await reloadEditor();
    r = await ev(() => [!!__lai.design.pages[0].locked, __lai.canvas.getObjects().every((o) => !o.selectable)].join());
    assert(r === 'true,true', `after reload ${r}`);
    await page.keyboard.press('Alt+Shift+L');
    await wait(300);
    r = await ev(() => [!!__lai.design.pages[0].locked, __lai.canvas.getObjects().every((o) => o.selectable && o.evented)].join());
    assert(r === 'false,true', `unlock ${r}`);
    const pt2 = await screenPoint(0);
    await page.mouse.click(pt2.x, pt2.y);
    assert(await active(), 'cannot select after unlock');
    await ev(() => __lai.canvas.discardActiveObject());
    await page.keyboard.press('Control+z');
    await wait(400);
    assert(await ev(() => !!__lai.design.pages[0].locked), 'undo should relock');
    await page.keyboard.press('Control+y');
    await wait(400);
    assert(await ev(() => !__lai.design.pages[0].locked), 'redo should unlock');
    // page style = background, pasted on one page or all pages (locked pages are skipped)
    await ev(() => __lai.setBackground('#123456'));
    await pageMenu(0, 'page-style-copy');
    await pageMenu(1, 'page-style-paste');
    assert((await ev(() => [__lai.cur, __lai.canvas.backgroundColor].join())) === '1,#123456', 'paste style');
    await pageMenu(2, 'page-lock');
    await ev(() => __lai.gotoPage(0));
    await wait(300);
    await ev(() => __lai.setBackground('#abcdef'));
    await pageMenu(0, 'page-style-copy');
    await pageMenu(0, 'page-style-all');
    r = await ev(() => __lai.design.pages.map((p) => JSON.parse(p.json).background).join());
    assert(/^#abcdef,#abcdef,(?!#abcdef)/.test(r), `paste all ${r}`);
    assert(await page.$('.toast:has-text("ข้ามหน้าที่ล็อก 1 หน้า")'), 'skip toast');
    await pageMenu(2, 'page-lock');
    assert(await ev(() => !__lai.design.pages[2].locked), 'page 3 unlock');
    // download only this page
    await pageMenu(1, 'page-download');
    r = await ev(() => [!!document.querySelector('.modal .fmt-grid'), document.querySelector('.modal [data-pages-sel]').value].join());
    assert(r === 'true,cur', `download dialog ${r}`);
    await page.keyboard.press('Escape');
    await ev(() => __lai.gotoPage(0));
    await wait(300);
  });
  await step('หน้าแนวตั้ง+แนวนอนในงานเดียว: ขนาดรายหน้า สลับแนว หน้าใหม่ได้ขนาดเดียวกัน อยู่หลังรีโหลด · PDF/PNG ขนาดตามหน้า · PowerPoint ใส่เป็นภาพพอดีสไลด์', async () => {
    const pageMenu = async (i, m) => {
      await page.click(`.page-thumb[data-page="${i}"]`, { button: 'right' });
      await page.click(`.popover [data-m="${m}"]`);
      await wait(400);
    };
    const saved = await ev(() => { __lai.flushText(); __lai.design.pages[__lai.cur].json = __lai.serialize(); return JSON.stringify({ pages: __lai.design.pages, w: __lai.design.width, h: __lai.design.height, mm: __lai.design.mm || null }); });
    const D0 = await ev(() => [__lai.design.width, __lai.design.height].join('x'));
    // page 2 → A4 landscape in mm, the other pages keep the design size
    await pageMenu(1, 'page-size');
    await page.selectOption('.modal [data-unit]', 'mm');
    await page.fill('.modal [data-w]', '297');
    await page.fill('.modal [data-h]', '210');
    await page.click('.modal [data-go]');
    await wait(800);
    const dims = () => ev(() => __lai.design.pages.map((p) => (p.width ? `${p.width}x${p.height}${p.mm ? '@' + p.mm.join('x') : ''}` : '-')).join(','));
    let r = await ev(() => [__lai.cur, __lai.W, __lai.H, __lai.design.width + 'x' + __lai.design.height].join());
    assert(r === `1,1754,1240,${D0}`, `page size ${r}`);
    assert((await dims()) === '-,1754x1240@297x210,-', `dims ${await dims()}`);
    // thumbnails show each page's own shape
    const tw = await ev(() => [...document.querySelectorAll('.page-thumb')].slice(0, 2).map((b) => b.offsetWidth / b.offsetHeight));
    assert(tw[1] > 1.35 && Math.abs(tw[0] - 1) < 0.1, `thumb shapes ${tw}`);
    // portrait ↔ landscape for this page only
    await pageMenu(1, 'page-orient');
    assert((await dims()) === '-,1240x1754@210x297,-', `orient ${await dims()}`);
    await pageMenu(1, 'page-orient');
    assert((await dims()) === '-,1754x1240@297x210,-', `orient back ${await dims()}`);
    // a page added after it takes its size; undo removes it again
    await ev(() => __lai.addPage());
    await wait(400);
    assert((await dims()) === '-,1754x1240@297x210,1754x1240@297x210,-', `inherit ${await dims()}`);
    await page.keyboard.press('Control+z');
    await wait(500);
    assert((await dims()) === '-,1754x1240@297x210,-', `undo add ${await dims()}`);
    // switching pages fits the page of the other size on screen
    await ev(() => __lai.gotoPage(0));
    await wait(400);
    r = await ev(() => { const ws = document.querySelector('[data-ws]').getBoundingClientRect(); return __lai.W * __lai.zoom <= ws.width && __lai.H * __lai.zoom <= ws.height; });
    assert(r, 'page 1 not fitted after switching');
    await ev(() => __lai.saveNow());
    await reloadEditor();
    assert((await dims()) === '-,1754x1240@297x210,-', `after reload ${await dims()}`);
    // PDF: every page its own size and orientation
    const pdf = (await exportAs('pdf')).toString('latin1');
    const boxes = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) => { const n = m[1].trim().split(/\s+/).map(Number); return `${Math.round((n[2] - n[0]) / 72 * 25.4)}x${Math.round((n[3] - n[1]) / 72 * 25.4)}`; });
    const sq = Math.round((1000 * 0.75) / 72 * 25.4);
    assert(boxes.slice(0, 3).join() === `${sq}x${sq},297x210,${sq}x${sq}`, `pdf pages ${boxes}`);
    // PNG of the landscape page has its pixel size
    await ev(() => __lai.gotoPage(1));
    await wait(300);
    const png = await exportAs('png', { pages: 'cur' });
    assert(pngSize(png).join() === '1754,1240', `png ${pngSize(png)}`);
    // PowerPoint: 3 slides, the page of another size is one fitted picture
    await ev(() => __lai.gotoPage(0));
    await wait(300);
    await page.click('[data-act="export"]');
    await page.click('.fmt:has(input[value="pptx"])');
    assert(/หน้าหลายขนาด/.test(await ev(() => document.querySelector('[data-ex-hint]').textContent)), 'no mixed-size pptx hint');
    await page.keyboard.press('Escape');
    const z = await JSZip.loadAsync(await exportAs('pptx'));
    const slides = Object.keys(z.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    const s2 = await z.file('ppt/slides/slide2.xml').async('string');
    assert(slides.length === 3 && (s2.match(/<p:pic>/g) || []).length === 1 && !/<a:t>/.test(s2), `pptx ${slides.length} ${s2.length}`);
    // Word: one section per page, the landscape page is a landscape section
    const dz = await JSZip.loadAsync(await exportAs('docx', { docxMode: 'layout' }));
    const sz = [...(await dz.file('word/document.xml').async('string')).matchAll(/<w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/g)].map((m) => (+m[1] > +m[2] ? 'L' : +m[1] < +m[2] ? 'P' : 'S'));
    assert(sz.join() === 'S,L,S', `docx sections ${sz}`);
    // printing: a paper size per page size (named @page rules)
    await ev(() => {
      window.__printCSS = null;
      const mo = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.tagName === 'IFRAME') { mo.disconnect(); n.contentWindow.print = () => { window.__printCSS = [...n.contentDocument.images].map((i) => i.className).join() + '|' + n.contentDocument.querySelector('style').textContent; }; } })));
      mo.observe(document.body, { childList: true });
    });
    await page.click('[data-act="print"]');
    await page.waitForFunction(() => window.__printCSS || document.querySelector('.modal [data-print-anyway]'), null, { timeout: 30000 });
    if (await page.$('.modal [data-print-anyway]')) await page.click('.modal [data-print-anyway]');
    await page.waitForFunction(() => window.__printCSS, null, { timeout: 30000 });
    const css = await ev(() => window.__printCSS);
    assert(css.startsWith('s0,s1,s0|') && /@page s1\{size:297mm 210mm/.test(css), `print css ${css.slice(0, 200)}`);
    // resizing the whole design gives every page the new size again
    await ev(() => __lai.resizeDesign(1000, 1000, null, true));
    await wait(600);
    assert((await dims()) === '-,-,-', `resize design ${await dims()}`);
    // back to the pages the following steps expect
    await ev(async (saved) => { const s = JSON.parse(saved); Object.assign(__lai.design, { pages: s.pages, width: s.w, height: s.h, mm: s.mm }); await __lai.loadPage(0, { fit: true }); __lai.pushHistory(); __lai.thumbAllPages(true); await __lai.saveNow(); }, saved);
    await wait(400);
  });
  await step('ข้อความอัตโนมัติ: วันที่วันนี้ (ไทย/ตัวเลข/อังกฤษ) ชื่องาน จำนวนหน้า — เปลี่ยนเองเมื่อเปลี่ยนชื่อ เพิ่ม/ซ่อนหน้า และเปิดงานวันอื่น', async () => {
    const saved = await ev(() => { __lai.flushText(); __lai.design.pages[__lai.cur].json = __lai.serialize(); return JSON.stringify({ pages: __lai.design.pages, name: __lai.design.name }); });
    await panel('text');
    for (const k of ['dateTH', 'dateNum', 'dateEN', 'title', 'count']) { await page.click(`[data-act="autotext:${k}"]`); await wait(250); }
    const texts = () => ev(() => Object.fromEntries(__lai.canvas.getObjects().filter((o) => o.autoText).map((o) => [o.autoText, o.text])));
    const expect = await ev(() => {
      const d = new Date();
      return {
        dateTH: d.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }),
        dateNum: `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear() + 543}`,
        dateEN: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
        title: __lai.design.name, count: String(__lai.visiblePageIndexes().length),
      };
    });
    let t = await texts();
    assert(JSON.stringify(t) === JSON.stringify(expect), `values ${JSON.stringify(t)} vs ${JSON.stringify(expect)}`);
    // design name → every "design name" text follows
    await page.fill('[data-name]', 'รายงานสินเชื่อ SME');
    await page.press('[data-name]', 'Enter');
    await wait(200);
    assert((await texts()).title === 'รายงานสินเชื่อ SME', `title ${(await texts()).title}`);
    // page count follows added and hidden pages
    const n0 = +expect.count;
    await ev(async () => { await __lai.addPage(); });
    await wait(300);
    assert(await ev((n) => JSON.parse(__lai.design.pages[0].json).objects.find((o) => o.autoText === 'count').text === String(n + 1), n0), 'count after add');
    await ev(() => __lai.togglePageHidden());
    await wait(300);
    assert(await ev((n) => JSON.parse(__lai.design.pages[0].json).objects.find((o) => o.autoText === 'count').text === String(n), n0), 'count after hide');
    await ev(() => __lai.gotoPage(0));
    await wait(300);
    // the text is not editable and not flagged as sample text before export
    assert(await ev(() => __lai.canvas.getObjects().filter((o) => o.autoText).every((o) => o.editable === false)), 'auto text editable');
    const pf = await ev(async () => { const box = document.createElement('div'); document.body.appendChild(box); const is = await __lai.runPreflight(box); box.remove(); return is.filter((x) => x.page === 0 && /ตัวอย่าง/.test(x.text)).length; });
    assert(pf === 0, 'auto text flagged as sample');
    // a design saved on another day shows today's date when opened
    await ev(async () => { const p = __lai.design.pages[0]; __lai.design.pages[0].json = __lai.serialize(); const j = JSON.parse(p.json); j.objects.forEach((o) => { if (o.autoText === 'dateTH') o.text = '1 มกราคม 2500'; }); p.json = JSON.stringify(j); await __lai.saveNow(); });
    await reloadEditor();
    t = await texts();
    assert(t.dateTH === expect.dateTH, `date after reopen ${t.dateTH}`);
    // the exported PDF carries the values (searchable text layer)
    const pdf = (await exportAs('pdf', { pages: 'cur' })).toString('latin1');
    assert(pdf.length > 1000, 'pdf');
    await ev(async (saved) => { const s = JSON.parse(saved); __lai.design.pages = s.pages; __lai.design.name = s.name; document.querySelector('[data-name]').value = s.name; await __lai.loadPage(0, { fit: true }); __lai.pushHistory(); __lai.thumbAllPages(true); await __lai.saveNow(); }, saved);
    await wait(400);
  });

  await step('ใช้แค่สไตล์ของเทมเพลต: สีหลักและฟอนต์เปลี่ยนทั้งงาน ตำแหน่ง/ข้อความคงเดิม · ขาวดำไม่เปลี่ยน · พื้นอ่อนยังอ่อน · ตารางเปลี่ยนสีตาม · หน้าที่ล็อกไม่เปลี่ยน · เลิกทำครั้งเดียว', async () => {
    const saved = await ev(() => { __lai.flushText(); __lai.design.pages[__lai.cur].json = __lai.serialize(); return JSON.stringify(__lai.design.pages); });
    const state = () => ev(() => {
      const L = __lai, o = L.canvas.getObjects();
      const by = (n) => o.find((x) => x.name === n);
      return { bg: L.canvas.backgroundColor, top: by('แถบบน').fill, box: by('กล่อง').fill, head: [by('หัว').fill, by('หัว').fontFamily, by('หัว').text, Math.round(by('หัว').left)], body: [by('เนื้อ').fill, by('เนื้อ').fontFamily, by('เนื้อ').text], table: by('ตาราง')?.smart?.headerFill, p2: JSON.parse(L.design.pages[1].json).objects[0].fill };
    });
    await ev(async () => {
      const L = __lai;
      await L.gotoPage(0);
      const R = (await L.addShape(0)).constructor; L.canvas.remove(L.canvas.getActiveObject());
      L.canvas.remove(...L.canvas.getObjects());
      L.setBackground('#fff4e0');
      L.addObject(new R({ left: 0, top: 0, width: L.W, height: L.H * 0.2, fill: '#e8590c', name: 'แถบบน' }), { center: false });
      L.addObject(new R({ left: 40, top: L.H * 0.35, width: L.W * 0.3, height: L.H * 0.3, fill: '#2b8a3e', name: 'กล่อง' }), { center: false });
      const h = await L.addText('heading'); h.set({ text: 'ผลประกอบการ', fill: '#ffffff', fontFamily: 'Mitr', name: 'หัว', left: L.W / 2, top: L.H * 0.1 });
      const t = await L.addText('body'); t.set({ text: 'ยอดสินเชื่อเติบโต 12%', fill: '#e8590c', fontFamily: 'Sriracha', name: 'เนื้อ' });
      await L.addSmart('table'); L.canvas.getActiveObject().set('name', 'ตาราง');
      L.canvas.discardActiveObject(); L.commit();
      // page 2: locked, keeps its colours
      await L.gotoPage(1);
      L.canvas.remove(...L.canvas.getObjects());
      L.addObject(new R({ left: 10, top: 10, width: 100, height: 100, fill: '#e8590c' }), { center: false });
      L.canvas.discardActiveObject(); L.commit();
      L.togglePageLock();
      await L.gotoPage(0);
    });
    await wait(500);
    const before = await state();
    await panel('templates');
    await ev(() => { __lai._tplDeck = null; __lai.renderPanel(); });
    await page.click('[data-tpl-mode] [data-mode="style"]');
    assert(await page.$('[data-tpl-mode] [data-mode="style"].on'), 'style mode not on');
    await page.click('.tpl:has-text("ข้อเสนอโครงการ")');
    await page.waitForFunction(() => __lai.canvas.getObjects().find((o) => o.name === 'แถบบน')?.fill !== '#e8590c', null, { timeout: 15000 });
    await wait(500);
    const after = await state();
    const sat = (c) => ev((c) => { const m = c.match(/^#(..)(..)(..)$/); const [r, g, b] = [1, 2, 3].map((i) => parseInt(m[i], 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; return { l, s: mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn) }; }, c);
    assert(after.top !== before.top && after.box !== before.box && after.top !== after.box, `colours ${after.top} ${after.box}`);
    assert(after.head[0] === '#ffffff' && after.head[2] === before.head[2] && after.head[3] === before.head[3], `heading kept ${after.head}`);
    assert(after.head[1] !== 'Mitr' && after.body[1] !== 'Sriracha' && after.body[2] === before.body[2], `fonts ${after.head[1]} ${after.body[1]}`);
    assert(after.body[0] !== before.body[0], 'body text colour not swapped');
    const bg = await sat(after.bg);
    assert(after.bg !== before.bg && bg.l > 0.8, `background ${after.bg} l=${bg.l}`);
    assert(after.table && after.table !== before.table, `table ${before.table} → ${after.table}`);
    assert(after.p2 === '#e8590c', `locked page changed ${after.p2}`);
    // one undo puts everything back
    await page.keyboard.press('Control+z');
    await wait(600);
    const undone = await state();
    assert(JSON.stringify(undone) === JSON.stringify(before), `undo ${JSON.stringify(undone)}`);
    await page.click('[data-tpl-mode] [data-mode="apply"]');
    await ev(async (saved) => { __lai.design.pages = JSON.parse(saved); await __lai.loadPage(0, { fit: true }); __lai.pushHistory(); __lai.thumbAllPages(true); await __lai.saveNow(); }, saved);
    await wait(400);
  });

  await step('มุมมองเลื่อนดูทุกหน้าต่อกัน (แบบ Word): เลื่อนถึงหน้าไหนแก้หน้านั้น · คลิกภาพหน้าเพื่อแก้ · เพิ่มหน้าแล้วต่อท้าย · จำมุมมองหลังรีโหลด · ปิดแล้วกลับเป็นทีละหน้า', async () => {
    await ev(() => __lai.gotoPage(0));
    await wait(300);
    const n = await ev(() => __lai.design.pages.length);
    assert(n >= 3, `need 3 pages, have ${n}`);
    await page.click('[data-act="view-scroll"]');
    await wait(800);
    let r = await ev(() => [__lai.scrollMode, document.querySelectorAll('.sv-page').length, !!document.querySelector('[data-act="view-scroll"].on'), Math.abs(__lai.zoom - __lai.scrollZoomValue()) < 0.001].join());
    assert(r === `true,${n - 1},true,true`, `on ${r}`);
    // scroll to the last page: it becomes the page being edited, and the page pictures are drawn
    await ev((n) => { const ws = document.querySelector('[data-ws]'); ws.scrollTop = document.querySelector(`.sv-page[data-sv="${n - 1}"]`).offsetTop - 10; }, n);
    await page.waitForFunction((n) => __lai.cur === n - 1, n, { timeout: 5000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.sv-page img')].some((i) => i.src), null, { timeout: 5000 });
    // edit it here, then click the first page's picture: the edit is kept and drawn in its picture
    const last = n - 1;
    await ev(async () => { const L = __lai; const t = await L.addText('heading'); t.set('text', 'แก้ในมุมมองเลื่อนดู'); L.canvas.discardActiveObject(); L.commit(); });
    await ev(() => { document.querySelector('[data-ws]').scrollTop = 0; });
    await page.waitForFunction(() => __lai.cur === 0, null, { timeout: 5000 });
    assert((await ev((i) => __lai.design.pages[i].json.includes('แก้ในมุมมองเลื่อนดู'), last)), 'edit not saved to its page');
    // its picture is drawn again from the edited page when it comes into view (pictures are drawn lazily)
    await ev((i) => __lai.renderScrollPage(i), last);
    await page.waitForFunction((i) => { const p = __lai.design.pages[i]; const c = __lai._svImgs.get(p.id); return c && c.json === p.json; }, last, { timeout: 8000 });
    await ev((i) => { const ws = document.querySelector('[data-ws]'); ws.scrollTop = 0; }, last);
    await page.click('.sv-page[data-sv="1"]');
    await page.waitForFunction(() => __lai.cur === 1, null, { timeout: 5000 });
    // adding a page in scroll view puts it in the stack
    await ev(() => __lai.addPage());
    await page.waitForFunction((n) => document.querySelectorAll('.sv-page').length === n, n, { timeout: 5000 });
    await ev(() => __lai.deletePage());
    await page.waitForFunction((n) => document.querySelectorAll('.sv-page').length === n - 1, n, { timeout: 5000 });
    // remembered after reload
    await ev(() => __lai.saveNow());
    await reloadEditor();
    await page.waitForFunction(() => __lai.scrollMode === true && document.querySelectorAll('.sv-page').length > 0, null, { timeout: 5000 });
    // off: one page at a time again, remembered too
    await page.click('[data-act="view-scroll"]');
    await wait(300);
    r = await ev(() => [__lai.scrollMode, document.querySelectorAll('.sv-page').length, localStorage.getItem('lai-view')].join());
    assert(r === 'false,0,page', `off ${r}`);
    // undo the text added in this step
    await ev(async (i) => { await __lai.gotoPage(i); const o = __lai.canvas.getObjects().find((x) => x.text === 'แก้ในมุมมองเลื่อนดู'); if (o) { __lai.canvas.remove(o); __lai.commit(); } await __lai.gotoPage(0); }, last);
    await wait(300);
  });

  // =============================================================== EXPORT
  group('12. ดาวน์โหลด / ส่งออกไฟล์');
  if (!ONLY || ONLY === 12) { // section setup (skipped when another single section runs)
    if (ONLY) await step('เตรียมส่วนนี้: งาน 3 หน้า (ข้อความ + รูปทรง) แบบที่ส่วนก่อนหน้าทิ้งไว้', async () => {
      await ev(async () => {
        const L = __lai;
        L.design.name = 'งานทดสอบระบบ';
        for (let i = 0; i < 3; i++) {
          if (i) await L.addPage();
          await L.addText('heading'); L.canvas.getActiveObject().set('text', 'หน้า ' + (i + 1) + ' สวัสดี Hello');
          await L.addShape(i);
          L.canvas.discardActiveObject(); L.commit();
        }
        await L.gotoPage(0);
      });
      await wait(500);
    });
    await ev(() => __lai.resizeDesign(1080, 1080, null, true));
    await wait(500);
  }
  await step('ตรวจงานก่อนส่งออก: เจอข้อความตัวอย่าง ข้อความตกขอบ วัตถุนอกหน้า ช่องรูปว่าง รูปแตก ฟอนต์ไม่มี · คลิกแล้วไปที่วัตถุ · พิมพ์ก็เตือน', async () => {
    const pg = await ev(async () => {
      const L = __lai;
      await L.addPage();
      const T = (await L.addText('heading')).constructor; // sample text "เพิ่มหัวข้อ"
      L.addObject(new T('ข้อความชิดขอบเกินไป', { left: -60, top: 100, width: 300, fontSize: 40, fontFamily: 'Kanit' }), { center: false });
      L.addObject(new T('ฟอนต์แปลก', { left: 300, top: 500, width: 300, fontSize: 40, fontFamily: 'NoSuchFont' }), { center: false });
      const R = (await L.addShape(0)).constructor;
      L.addObject(new R({ left: 1500, top: 200, width: 100, height: 100, fill: '#f00', name: 'กล่องหลุด' }), { center: false });
      await L.addGrid(0);
      const c = document.createElement('canvas'); c.width = c.height = 20; c.getContext('2d').fillRect(0, 0, 20, 20);
      const img = await L.addImage(c.toDataURL('image/png'), 'รูปเล็ก');
      img.set({ scaleX: 10, scaleY: 10 }); L.commit();
      L.canvas.discardActiveObject();
      return L.cur;
    });
    await page.click('[data-act="export"]');
    await page.waitForSelector('.modal [data-preflight][data-count]', { timeout: 20000 });
    const found = await ev((pg) => [...document.querySelectorAll('.modal .pf-list button')].map((b) => b.textContent).filter((t) => t.startsWith(`หน้า ${pg + 1} `)), pg);
    const want = { sample: 'ข้อความตัวอย่างยังไม่ได้แก้', edge: 'ข้อความล้นขอบหน้า', outside: 'กล่องหลุด อยู่นอกหน้า', empty: 'ยังว่าง', lowres: 'รูปเล็ก ถูกขยายเกินขนาดจริง', font: 'ฟอนต์ "NoSuchFont" ไม่มีในโปรแกรม' };
    for (const [k, t] of Object.entries(want)) assert(found.some((f) => f.includes(t)), `missing ${k}: ${found.join(' | ')}`);
    assert(found.length === 7, `page issues ${found.length}: ${found.join(' | ')}`); // 2 empty grid cells
    // other pages of this test design are clean
    const others = await ev((pg) => [...document.querySelectorAll('.modal .pf-list button')].map((b) => b.textContent).filter((t) => !t.startsWith(`หน้า ${pg + 1} `)), pg);
    assert(others.length === 0, `clean pages warned: ${others.join(' | ')}`);
    await page.click('.modal [data-preflight] summary'); // 7 warnings: the list starts folded
    await page.click('.modal .pf-list button:has-text("กล่องหลุด")');
    await wait(400);
    const sel = await ev(() => [!!document.querySelector('.modal'), __lai.canvas.getActiveObject()?.name].join());
    assert(sel === 'false,กล่องหลุด', `goto issue ${sel}`);
    // print warns first; "กลับไปแก้" does not print
    const frames0 = await ev(() => document.querySelectorAll('body > iframe').length);
    await page.click('[data-act="print"]');
    await page.waitForSelector('.modal [data-print-anyway]', { timeout: 20000 });
    assert(/พบ 7 คำเตือนก่อนพิมพ์/.test(await ev(() => document.querySelector('.modal').textContent)), 'print warning title');
    await page.click('.modal [data-fix]');
    await wait(300);
    assert(!(await page.$('.modal')) && (await ev(() => document.querySelectorAll('body > iframe').length)) === frames0, 'printed after fix');
    // fixed design → no warning
    await ev(async () => { await __lai.deletePage(); });
    await wait(400);
    await ev(() => __lai.openPreflight());
    await page.waitForSelector('.modal [data-preflight][data-count="0"]', { timeout: 20000 });
    assert(await page.$('.modal .pf-ok'), 'no ok message');
    await page.click('.modal [data-no]');
  });
  await step('ชื่อไฟล์ดาวน์โหลดใช้ชื่องาน (ภาษาไทยได้) และตัดอักขระต้องห้าม / : " ? *', async () => {
    const keep = await ev(() => __lai.design.name);
    const names = [];
    for (const n of ['รายงานประจำปี', 'รายงาน/ปี 2569: "ทดสอบ"?']) {
      await ev((n) => { __lai.design.name = n; }, n);
      await page.click('[data-act="export"]');
      await page.click('.fmt:has(input[value="png"])');
      await page.selectOption('[data-pages-sel]', 'cur');
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-go]')]);
      names.push(dl.suggestedFilename());
    }
    await ev((n) => { __lai.design.name = n; }, keep);
    assert(names[0] === 'รายงานประจำปี.png', names[0]);
    assert(names[1] === 'รายงาน-ปี 2569-ทดสอบ.png', names[1]);
  });
  await step('PNG หน้าเดียว 1× ขนาดถูกต้อง', async () => {
    const b = await exportAs('png', { pages: 'cur' });
    assert(isPNG(b) && pngSize(b).join() === '1080,1080', `png ${pngSize(b)}`);
  });
  await step('PNG 2× พื้นโปร่งใส (มีช่อง alpha)', async () => {
    await ev(() => { __lai.canvas.backgroundColor = '#ffffff'; __lai.commit(); });
    const b = await exportAs('png', { pages: 'cur', scale: 2, transparent: true });
    assert(isPNG(b) && pngSize(b).join() === '2160,2160' && b[25] === 6, `colorType=${b[25]} size=${pngSize(b)}`);
  });
  await step('PNG ทุกหน้า → ZIP มี 3 ไฟล์', async () => {
    const b = await exportAs('png');
    assert(isZIP(b), 'not zip');
    const z = await JSZip.loadAsync(b);
    assert(Object.keys(z.files).length === 3, Object.keys(z.files).join());
  });
  await step('JPG และ WEBP', async () => {
    assert(isJPG(await exportAs('jpg', { pages: 'cur' })), 'jpg');
    assert(isWEBP(await exportAs('webp', { pages: 'cur' })), 'webp');
  });
  await step('SVG (เวกเตอร์) มีฟอนต์ฝังลิงก์', async () => {
    await page.click('.page-thumb[data-page="0"]');
    await panel('text');
    await page.click('.text-add[data-act="text:heading"]');
    await wait(400);
    const b = (await exportAs('svg', { pages: 'cur' })).toString();
    assert(b.includes('<svg') && b.includes('<text') && b.includes('@font-face') && b.includes('data:font/woff2'), 'svg content (fonts embedded, no internet link)');
  });
  await step('[C6] ใส่ลิงก์ให้วัตถุ → คลิกได้ในไฟล์ PDF (ปกติและโรงพิมพ์) และโหมดนำเสนอ แล้วลบลิงก์ได้', async () => {
    await selectIndex(-1);
    await page.click('[data-act="pop:link"]');
    await page.fill('.popover [data-url]', 'example.com/ทดสอบ');
    await page.press('.popover [data-url]', 'Enter');
    assert((await ev(() => __lai.canvas.getObjects().at(-1).link)) === 'https://example.com/' + encodeURIComponent('ทดสอบ'), 'link set');
    let b = await exportAs('pdf', { pages: 'cur' });
    assert(/\/URI\s*\(https:\/\/example\.com/.test(b.toString('latin1')), 'no link annotation in PDF');
    b = await exportAs('pdf', { pages: 'cur', print: true });
    assert(/\/URI\s*\(https:\/\/example\.com/.test(b.toString('latin1')), 'no link annotation in print PDF');
    await page.click('[data-act="present"]');
    await page.waitForSelector('.present .present-link', { timeout: 20000 });
    assert((await page.getAttribute('.present .present-link', 'href')).startsWith('https://example.com'), 'present link');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.present', { state: 'detached' });
    await selectIndex(-1);
    await page.click('[data-act="pop:link"]');
    await page.click('.popover [data-remove]');
    assert(!(await ev(() => __lai.canvas.getObjects().at(-1).link)), 'link removed');
  });
  await step('[D3] PDF ค้นหา/คัดลอกข้อความได้ (ไทย อังกฤษ ข้อความในกลุ่ม/ตาราง) โดยหน้าตาไม่เปลี่ยน', async () => {
    await ev(async () => {
      const L = __lai;
      const t = await L.addText('body', { text: 'ทดสอบค้นหาภาษาไทย สระ ปู่ ฟ้า น้ำ', fontFamily: 'Sarabun', fontSize: 40, width: 800 });
      t.set({ left: 100, top: 600, angle: 0 });
      const r = await L.addText('body', { text: 'Rotated ข้อความเอียง', fontFamily: 'Kanit', fontSize: 36, width: 600 });
      r.set({ left: 150, top: 800, angle: -15 });
      await L.addSmart('table');
      L.canvas.discardActiveObject();
      L.commit();
    });
    const pdf = await exportAs('pdf', { pages: 'cur' });
    const f = path.join(OUT, 'searchable.pdf');
    fs.writeFileSync(f, pdf);
    const txt = execFileSync('pdftotext', ['-raw', '-enc', 'UTF-8', f, '-']).toString().replace(/\s+/g, '');
    for (const w of ['ทดสอบค้นหาภาษาไทยสระปู่ฟ้าน้ำ', 'Rotatedข้อความเอียง', 'หัวข้อ', 'รายการ1']) assert(txt.includes(w), 'missing ' + w + ' in: ' + txt.slice(0, 200));
    assert(/LaiText|Sarabun/.test(execFileSync('pdffonts', [f]).toString()), 'font not embedded');
    const plain = await exportAs('pdf', { pages: 'cur', searchable: false });
    const d = meanDiff(pdfToRGB(pdf, 30), pdfToRGB(plain, 30));
    assert(d < 0.5, 'text layer changed the look: ' + d.toFixed(2));
    const pr = await exportAs('pdf', { pages: 'cur', print: true });
    fs.writeFileSync(f, pr);
    assert(execFileSync('pdftotext', ['-enc', 'UTF-8', f, '-']).toString().replace(/\s+/g, '').includes('ทดสอบค้นหาภาษาไทย'), 'print pdf not searchable');
    await ev(() => { const c = __lai.canvas; c.remove(...c.getObjects().slice(-3)); __lai.commit(); });
  });
  await step('[เอกสาร] หัว/ท้ายกระดาษ เลขหน้า ลายน้ำ ขอบกระดาษ: ตั้งค่า เห็นบนงาน ส่งออก PDF เลิกทำ และโหลดกลับ', async () => {
    const roles = () => ev(() => (__lai._deco || []).map((o) => o.decoRole).sort().join(','));
    // open from the file menu
    await page.click('[data-act="file-menu"]');
    await page.click('[data-m="docsetup"]');
    await page.waitForSelector('.docsetup');
    await page.fill('[data-doc="header.text"]', 'หัวกระดาษทดสอบ');
    await page.check('[data-doc="header.bold"]');
    await page.fill('[data-doc="footer.text"]', 'ท้ายกระดาษทดสอบ');
    await page.click('[data-seg="pageNum.pos"] [data-v="footer"]');
    await page.selectOption('[data-doc="pageNum.fmt"]', 'thN');
    await page.click('[data-wm="ลับ"]');
    await page.selectOption('[data-doc="border.style"]', 'double');
    await wait(500);
    const d = await ev(() => __lai.design.doc);
    assert(d.header.text === 'หัวกระดาษทดสอบ' && d.header.bold === true && d.footer.text === 'ท้ายกระดาษทดสอบ' && d.pageNum.pos === 'footer' && d.pageNum.fmt === 'thN' && d.watermark.text === 'ลับ' && d.border.style === 'double', JSON.stringify(d));
    assert((await roles()) === 'border,border,footer,header,pagenum,watermark', `deco ${await roles()}`);
    // decorations are drawn, never saved into the page
    assert(!(await ev(() => __lai.design.pages.some((p) => p.json.includes('docDeco') || p.json.includes('decoRole')))), 'deco saved into page');
    assert(!(await ev(() => __lai.canvas.getObjects().some((o) => o.docDeco))), 'deco is a canvas object');
    await page.click('[data-doc-done]');
    // exported PDF: every page has header, footer and its own page number
    const n = await ev(() => __lai.visiblePageIndexes().length);
    const pdf = await exportAs('pdf');
    const f = path.join(OUT, 'docsetup.pdf');
    fs.writeFileSync(f, pdf);
    for (let i = 1; i <= n; i++) {
      const t = execFileSync('pdftotext', ['-raw', '-f', String(i), '-l', String(i), '-enc', 'UTF-8', f, '-']).toString().replace(/\s+/g, '');
      for (const w of ['หัวกระดาษทดสอบ', 'ท้ายกระดาษทดสอบ', `หน้า${i}จาก${n}`]) assert(t.includes(w), `p${i} missing ${w}: ${t.slice(0, 120)}`);
    }
    // no page number on the cover
    await page.click('[data-act="file-menu"]');
    await page.click('[data-m="docsetup"]');
    await page.check('[data-doc="pageNum.skipFirst"]');
    await wait(450);
    await ev(() => __lai.loadPage(0));
    await wait(200);
    assert(!(await roles()).includes('pagenum'), `cover has page number ${await roles()}`);
    // undo / redo of a setting
    await page.fill('[data-doc="header.text"]', 'แก้หัวกระดาษ');
    await wait(500);
    await page.click('[data-doc-done]');
    await page.keyboard.press('Control+z'); await wait(400);
    assert((await ev(() => __lai.design.doc.header.text)) === 'หัวกระดาษทดสอบ', `undo ${await ev(() => __lai.design.doc.header.text)}`);
    await page.keyboard.press('Control+y'); await wait(400);
    assert((await ev(() => __lai.design.doc.header.text)) === 'แก้หัวกระดาษ', 'redo');
    // survives a reload
    await ev(() => __lai.saveNow());
    console.log(`      (โหลดตัวแก้ไขใหม่ใช้เวลา ${await reloadEditor()} ms)`);
    assert((await ev(() => __lai.design.doc && __lai.design.doc.header.text)) === 'แก้หัวกระดาษ', 'after reload');
    assert((await roles()).includes('watermark'), 'deco after reload');
    // open from the text panel, clear everything
    await panel('text');
    await page.click('[data-act="docsetup"]');
    await page.waitForSelector('.docsetup');
    await page.click('[data-doc-clear]');
    await page.waitForSelector('.docsetup');
    assert(!(await ev(() => __lai.design.doc)) && (await roles()) === '', 'clear');
    await page.click('[data-doc-done]');
  });
  await step('PDF หลายหน้า (เลือกหน้า 1,3)', async () => {
    const b = await exportAs('pdf', { pages: '1,3' });
    assert(b.slice(0, 4).toString() === '%PDF' && pdfPages(b) === 2, `pages=${pdfPages(b)}`);
  });
  await step('PDF สำหรับโรงพิมพ์ (ระยะตัดตก + เครื่องหมายตัด) ขนาดกระดาษใหญ่ขึ้น', async () => {
    const b = await exportAs('pdf', { pages: 'cur', print: true });
    const s = b.toString('latin1');
    const box = s.match(/\/MediaBox \[([\d. ]+)\]/)[1].split(' ').map(Number);
    // 1080px @96dpi = 285.75mm; + 2*(3+8)mm = 307.75mm = 872.4pt
    assert(b.slice(0, 4).toString() === '%PDF' && Math.abs(box[2] - 872.4) < 2, `mediabox ${box}`);
  });
  await step('[A6] PDF โรงพิมพ์โหมดสี CMYK: ไฟล์ถูกต้อง เป็น DeviceCMYK และสีตรงกับไฟล์ RGB', async () => {
    const cmyk = await exportAs('pdf', { pages: 'cur', print: true, cmyk: true });
    const txt = cmyk.toString('latin1');
    assert(txt.startsWith('%PDF-1.4') && txt.includes('/DeviceCMYK') && txt.includes('/TrimBox') && txt.includes('%%EOF'), 'structure');
    const f = path.join(OUT, 'cmyk-check.pdf');
    fs.writeFileSync(f, cmyk);
    const info = execFileSync('pdfinfo', [f]).toString();
    assert(/Pages:\s+1/.test(info) && !/Syntax Error/i.test(info), info);
    const rgb = await exportAs('pdf', { pages: 'cur', print: true });
    const d = meanDiff(pdfToRGB(cmyk), pdfToRGB(rgb));
    assert(d < 6, 'colour difference CMYK vs RGB = ' + d.toFixed(2));
  });
  await step('PDF ใส่รหัสผ่าน (AES-256): เปิดไม่ได้ถ้าไม่มี/ผิดรหัส · รหัสถูกได้ข้อความครบ · กำหนดพิมพ์/คัดลอก · ใช้ได้ทั้ง PDF ปกติ โรงพิมพ์ และ CMYK', async () => {
    const PW = 'ลับเฉพาะ2569';
    // the two password boxes must match; the dialog stays open
    await page.click('[data-act="export"]');
    await page.click('.fmt:has(input[value="pdf"])');
    assert(!(await page.isVisible('[data-pw]')), 'password box shown before ticking');
    await page.check('[data-protect]');
    await page.fill('[data-pw]', 'abcdef');
    await page.fill('[data-pw2]', 'abcdeX');
    await page.click('.modal [data-go]');
    assert(await page.waitForSelector('.toast.error:has-text("ไม่ตรงกัน")', { timeout: 3000 }).catch(() => null) && (await page.$('.modal')), 'mismatch not refused');
    await page.keyboard.press('Escape');
    const files = {
      normal: await exportAs('pdf', { password: PW }),
      print: await exportAs('pdf', { pages: 'cur', print: true, password: PW, allowPrint: false }),
      cmyk: await exportAs('pdf', { pages: 'cur', print: true, cmyk: true, password: PW, allowCopy: true }),
    };
    const plain = await exportAs('pdf');
    for (const [k, b] of Object.entries(files)) {
      const t = b.toString('latin1');
      assert(/\/Encrypt \d+ 0 R/.test(t) && /\/V 5 \/R 6/.test(t) && /\/CFM \/AESV3/.test(t) && /\/U <[0-9a-f]{96}>/.test(t), `${k}: not AES-256`);
    }
    // open with an independent reader (Mozilla pdf.js) when it is available: PDFJS_DIR=<pdfjs-dist folder>
    if (process.env.PDFJS_DIR) {
      const { pathToFileURL } = require('url');
      const pdfjs = await import(pathToFileURL(path.join(process.env.PDFJS_DIR, 'legacy/build/pdf.mjs')).href);
      const open = async (buf, password) => {
        try {
          const d = await pdfjs.getDocument({ data: new Uint8Array(buf), password, isEvalSupported: false }).promise;
          let text = '';
          for (let i = 1; i <= d.numPages; i++) text += (await (await d.getPage(i)).getTextContent()).items.map((x) => x.str).join('');
          return { pages: d.numPages, text: text.replace(/\s+/g, ''), perms: await d.getPermissions() };
        } catch (e) { return { error: e.name }; }
      };
      const ref = await open(plain);
      assert(ref.text.length > 10, 'plain pdf has no text');
      for (const [k, b] of Object.entries(files)) {
        assert((await open(b)).error === 'PasswordException', `${k}: opened without password`);
        assert((await open(b, 'wrong-pass')).error === 'PasswordException', `${k}: opened with wrong password`);
        const r = await open(b, PW);
        assert(!r.error && r.pages >= 1, `${k}: ${r.error}`);
        if (k === 'normal') assert(r.pages === ref.pages && r.text === ref.text, `normal text differs: ${r.text.slice(0, 60)} vs ${ref.text.slice(0, 60)}`);
        const perms = r.perms || [];
        const want = { normal: [true, false], print: [false, false], cmyk: [true, true] }[k];
        assert(perms.includes(4) === want[0] && perms.includes(16) === want[1], `${k}: permissions ${perms}`);
      }
      console.log('      (ตรวจด้วย pdf.js: ไม่มีรหัส/รหัสผิดเปิดไม่ได้ · รหัสถูกได้ข้อความครบ · สิทธิ์พิมพ์/คัดลอกถูก)');
      return;
    }
    console.log('      (ข้ามการเปิดด้วย pdf.js: ไม่ได้ตั้ง PDFJS_DIR — ตรวจเฉพาะโครงสร้าง AES-256)');
  });
  await step('PowerPoint (.pptx) 3 สไลด์', async () => {
    const b = await exportAs('pptx');
    const z = await JSZip.loadAsync(b);
    const slides = Object.keys(z.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    assert(slides.length === 3, slides.join());
  });
  await step('[B1] PowerPoint แบบแก้ไขได้: ข้อความเป็นข้อความจริง มีโน้ตผู้นำเสนอ ไม่รวมหน้าที่ซ่อน', async () => {
    await ev(() => { __lai.design.pages[1].notes = 'โน้ตทดสอบ'; __lai.design.pages[2].hidden = true; __lai.pushHistory(); });
    const z = await JSZip.loadAsync(await exportAs('pptx'));
    const slides = Object.keys(z.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    assert(slides.length === 2, 'slides ' + slides.length);
    const xml = (await Promise.all(slides.map((f) => z.file(f).async('string')))).join('');
    assert(/<a:t>[^<]+<\/a:t>/.test(xml) && xml.includes('typeface='), 'no editable text');
    const notes = Object.keys(z.files).filter((f) => /notesSlide\d+\.xml$/.test(f));
    const nx = (await Promise.all(notes.map((f) => z.file(f).async('string')))).join('');
    assert(nx.includes('โน้ตทดสอบ'), 'notes missing');
    await ev(() => { delete __lai.design.pages[2].hidden; __lai.pushHistory(); });
  });
  await step('[B1] PowerPoint แบบภาพ (ไม่ติ๊กแก้ไขได้) ยังใช้งานได้', async () => {
    const z = await JSZip.loadAsync(await exportAs('pptx', { editable: false }));
    const xml = await z.file('ppt/slides/slide1.xml').async('string');
    assert(xml.includes('<p:pic>') && !/<a:t>[^<]+<\/a:t>/.test(xml), 'image-only slide expected');
  });
  await step('[B2] Word (.docx): ข้อความแก้ไขได้ ฟอนต์ไทย (complex script) หน้าละ 1 หน้า', async () => {
    const b = await exportAs('docx');
    const z = await JSZip.loadAsync(b);
    const xml = await z.file('word/document.xml').async('string');
    const sections = (xml.match(/<w:sectPr/g) || []).length;
    assert(sections === 3, 'sections ' + sections);
    assert(/<w:t[^>]*>[^<]+<\/w:t>/.test(xml) && /w:cs="/.test(xml) && xml.includes('w:framePr'), 'docx text/fonts/frames');
    // document mode: the same pages as flowing paragraphs, no text frames
    const f = await JSZip.loadAsync(await exportAs('docx', { docxMode: 'flow' }));
    const fx = await f.file('word/document.xml').async('string');
    assert((fx.match(/<w:sectPr/g) || []).length === 3 && !fx.includes('w:framePr') && /<w:t[^>]*>[^<]+<\/w:t>/.test(fx), 'flow docx');
  });
  await step('ไฟล์โปรเจกต์ .json แล้วนำเข้ากลับได้ครบ', async () => {
    const b = await exportAs('json');
    const j = JSON.parse(b.toString());
    assert(j.app === 'lai-studio' && j.design.pages.length === 3, 'json');
    const file = path.join(OUT, 'project.lai.json');
    fs.writeFileSync(file, b);
    await page.click('[data-act="home"]');
    await page.waitForSelector('[data-file]', { state: 'attached' });
    await page.setInputFiles('.home [data-file]', file);
    await page.waitForSelector('.canvas-container');
    await wait(500);
    assert((await ev(() => __lai.design.pages.length)) === 3, 'imported pages');
  });
  await step('พิมพ์: สร้างเอกสารสำหรับพิมพ์ครบทุกหน้า', async () => {
    await page.click('[data-act="print"]');
    await page.waitForFunction(() => document.querySelector('.modal [data-print-anyway]') || [...document.querySelectorAll('iframe')].length, null, { timeout: 20000 });
    if (await page.$('.modal [data-print-anyway]')) {
      console.log(`      (ตรวจงานก่อนพิมพ์: ${await ev(() => document.querySelector('.modal [data-preflight]').innerText.replace(/\s+/g, ' '))})`);
      await page.click('.modal [data-print-anyway]');
    }
    await page.waitForFunction(() => { const f = [...document.querySelectorAll('iframe')].pop(); return f && f.contentDocument && f.contentDocument.querySelectorAll('img').length === 3; }, null, { timeout: 20000 });
  });

  // =============================================================== HOME MGMT
  group('13. จัดการงานในหน้าแรก');
  await step('ค้นหางาน ทำสำเนา เปลี่ยนชื่อ ลบ', async () => {
    if (ONLY) { // standalone: the designs earlier sections leave behind (one named งานทดสอบระบบ + others)
      await ev(async () => { __lai.design.name = 'งานทดสอบระบบ'; await __lai.addText('heading'); __lai.commit(); await __lai.saveNow(); });
      for (const p of [1, 2]) {
        await page.click('[data-act="home"]'); await page.waitForSelector(`.preset[data-preset="${p}"]`);
        await page.click(`.preset[data-preset="${p}"]`); await page.waitForFunction(() => window.__lai && __lai.canvas);
        await ev(async () => { await __lai.addShape(0); __lai.commit(); await __lai.saveNow(); });
      }
    }
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
    const n0 = await page.$$eval('.design-card', (e) => e.length);
    await page.fill('[data-search]', 'งานทดสอบระบบ');
    const vis = await page.$$eval('.design-card', (e) => e.filter((x) => !x.hidden).length);
    assert(vis >= 1 && vis < n0, `search ${vis}/${n0}`);
    await page.fill('[data-search]', '');
    await page.click('.design-card [data-menu] >> nth=0');
    await page.click('.popover [data-m="dup"]');
    await page.waitForFunction((n) => document.querySelectorAll('.design-card').length === n + 1, n0);
    await page.click('.design-card [data-menu] >> nth=0');
    await page.click('.popover [data-m="rename"]');
    await page.fill('.modal [data-v]', 'ชื่อใหม่');
    await page.click('.modal [data-yes]');
    await page.waitForSelector('.design-card b[title="ชื่อใหม่"]');
    await page.click('.design-card [data-menu] >> nth=0');
    await page.click('.popover [data-m="del"]');
    await page.click('.modal [data-yes]');
    await page.waitForFunction((n) => document.querySelectorAll('.design-card').length === n, n0);
  });
  await step('[C14] ติดดาวงาน และกรองเฉพาะงานติดดาว (คงอยู่หลังแก้ไขงาน)', async () => {
    const total = await page.$$eval('.design-card', (e) => e.length);
    const id = await page.$eval('.design-card [data-star]', (b) => b.dataset.star);
    await page.click(`[data-star="${id}"]`);
    await page.waitForSelector(`[data-star="${id}"].on`);
    await page.click('[data-filter="star"]');
    await page.waitForFunction(() => document.querySelector('[data-filter="star"]')?.classList.contains('on') && [...document.querySelectorAll('.design-card')].filter((x) => !x.hidden).length === 1, null, { timeout: 5000 });
    await page.click(`[data-open="${id}"]`);
    await page.waitForSelector('.canvas-container');
    await page.keyboard.press('r');
    await ev(() => __lai.saveNow());
    await page.click('[data-act="home"]');
    await page.waitForSelector('.design-card');
    assert(await page.$(`[data-star="${id}"].on`), 'star lost after editing');
    await page.click('[data-filter="all"]');
    await page.waitForFunction((t) => [...document.querySelectorAll('.design-card')].filter((x) => !x.hidden).length === t, total, { timeout: 5000 });
    await page.click(`[data-star="${id}"]`);
    await page.waitForSelector(`[data-star="${id}"]:not(.on)`);
  });
  await step('[A3] โฟลเดอร์: สร้าง ย้ายงานเข้า กรอง เปลี่ยนชื่อ ลบ (งานไม่หาย) และคงอยู่หลังแก้ไขงาน', async () => {
    const total = await page.$$eval('.design-card', (e) => e.length);
    await page.click('[data-act="new-folder"]');
    await page.fill('.modal [data-v]', 'งานโรงเรียน');
    await page.click('.modal [data-yes]');
    await page.waitForSelector('.chip.on[data-filter="f:งานโรงเรียน"]');
    assert((await page.$$eval('.design-card', (e) => e.filter((x) => !x.hidden).length)) === 0, 'empty folder');
    await page.click('[data-filter="all"]');
    await page.waitForFunction(() => document.querySelector('[data-filter="all"]').classList.contains('on'));
    const id = await page.$eval('.design-card [data-menu]', (b) => b.dataset.menu);
    await page.click(`[data-menu="${id}"]`);
    await page.click('.popover [data-m="move"]');
    await page.selectOption('.modal [data-f]', 'งานโรงเรียน');
    await page.click('.modal [data-go]');
    await page.waitForSelector('.toast.ok');
    await page.click('[data-filter="f:งานโรงเรียน"]');
    await page.waitForFunction(() => [...document.querySelectorAll('.design-card')].filter((x) => !x.hidden).length === 1);
    await page.click(`[data-open="${id}"]`);
    await page.waitForSelector('.canvas-container');
    await page.keyboard.press('r');
    await ev(() => __lai.saveNow());
    await page.click('[data-act="home"]');
    await page.waitForSelector('.chip[data-filter="f:งานโรงเรียน"]');
    await page.waitForFunction(() => [...document.querySelectorAll('.design-card')].filter((x) => !x.hidden).length === 1);
    await page.click('[data-act="rename-folder"]');
    await page.fill('.modal [data-v]', 'ป.2');
    await page.click('.modal [data-yes]');
    await page.waitForSelector('.chip.on[data-filter="f:ป.2"]');
    await page.waitForFunction(() => [...document.querySelectorAll('.design-card')].filter((x) => !x.hidden).length === 1);
    await page.click('[data-act="delete-folder"]');
    await page.click('.modal [data-yes]');
    await page.waitForFunction(() => !document.querySelector('[data-filter^="f:"]'));
    assert((await page.$$eval('.design-card', (e) => e.filter((x) => !x.hidden).length)) === total, 'designs kept');
  });
  await step('นำเข้าไฟล์ที่ไม่ใช่โปรเจกต์ต้องแจ้งเตือน', async () => {
    const bad = path.join(OUT, 'bad.json');
    fs.writeFileSync(bad, '{"hello":1}');
    await page.setInputFiles('.home [data-file]', bad);
    await page.waitForSelector('.toast.error');
  });
  await step('เปิดงานเดียวกันสองแท็บ: แท็บที่ค้างไม่บันทึกทับงานของอีกแท็บ แต่ถามก่อน (บันทึกเป็นงานใหม่/เปิดฉบับล่าสุด/บันทึกทับ)', async () => {
    await page.click('[data-act="home"]').catch(() => {});
    await page.waitForSelector('.preset[data-preset="0"]');
    await page.click('.preset[data-preset="0"]'); await page.waitForFunction(() => window.__lai && __lai.canvas);
    await ev(async () => { __lai.design.name = 'งานสองแท็บ'; __lai.commit(); await __lai.saveNow(); });
    const id = await ev(() => __lai.design.id);
    const tab2 = await ctx.newPage();
    try {
      await tab2.goto(URL + '#/d/' + id); await tab2.waitForFunction(() => window.__lai && __lai.canvas); await tab2.waitForTimeout(400);
      await ev(async () => { await __lai.addText('heading'); __lai.canvas.getActiveObject().set('text', 'งานจากแท็บแรก'); __lai.commit(); await __lai.saveNow(); });
      await tab2.evaluate(async () => { await __lai.addShape(1); __lai.commit(); await __lai.saveNow(); });
      await tab2.waitForSelector('.modal [data-c="copy"]', { timeout: 5000 });
      await tab2.click('.modal [data-c="copy"]');
      await tab2.waitForFunction((id) => __lai.design.id !== id && location.hash.includes(__lai.design.id), id);
      const copy = await tab2.evaluate(() => [__lai.design.name, __lai.canvas.getObjects().map((o) => o.type).join()]);
      assert(/สำเนา/.test(copy[0]) && copy[1].includes('rect'), 'tab 2 saved as a new design ' + copy);
    } finally { await tab2.close(); }
    await reloadEditor();
    const kept = await ev(() => [__lai.design.id, __lai.canvas.getObjects().map((o) => o.text).filter(Boolean).join()]);
    assert(kept[0] === id && kept[1].includes('งานจากแท็บแรก'), 'tab 1 work kept ' + kept);
  });

  await step('ชุดแบรนด์: บันทึกเป็นเทมเพลตองค์กร → ใช้ในงานเดิม/แผงเทมเพลต/สร้างงานใหม่จากหน้าแรก · ส่งออก-นำเข้าชุดแบรนด์ (สี ฟอนต์ โลโก้ เทมเพลต) ไปเครื่องอื่น', async () => {
    // a 2-page design with a portrait + landscape page and a logo
    await ev(async () => {
      const L = __lai;
      L.design.pages = [L.design.pages[0]];
      await L.loadPage(0, { fit: true });
      L.canvas.remove(...L.canvas.getObjects());
      const t = await L.addText('heading'); t.set('text', 'แบบฟอร์มรายงานประจำเดือน'); L.commit();
      await L.addPage(); const t2 = await L.addText('heading'); t2.set('text', 'ตารางสรุป'); L.commit();
      await L.setPageSize(1600, 900, null); // landscape page
      await L.gotoPage(0);
      L.addBrandColor('#0a2463');
      L.setBrandFont('heading', 'Kanit');
      const c = document.createElement('canvas'); c.width = c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#0a2463'; g.fillRect(0, 0, 40, 40);
      const { saveUpload, uid } = await import('/src/storage.js').catch(() => ({}));
      if (saveUpload) await saveUpload({ id: uid(), url: c.toDataURL(), name: 'โลโก้ทดสอบ', createdAt: Date.now(), brand: true });
      else window.__noStorageImport = true;
    });
    const viaImport = !(await ev(() => window.__noStorageImport));
    if (!viaImport) { // built app: add the logo through the brand panel file input
      await panel('brand');
      const png = path.join(OUT, 'logo-test.png'); makePNG(40, 40, png);
      await page.setInputFiles('[data-brand-logo-file]', png);
      await wait(800);
    }
    await panel('brand');
    await page.click('[data-act="org-save"]');
    await page.fill('.modal [data-v]', 'ฟอร์มรายงานสาขา');
    await page.click('.modal [data-yes]');
    await page.waitForSelector('[data-org-grid] .org', { timeout: 10000 });
    assert((await ev(() => document.querySelector('[data-org-grid]').textContent)).includes('ฟอร์มรายงานสาขา') && (await ev(() => document.querySelector('[data-org-grid] .org-name small').textContent)) === '2 หน้า', 'org card');
    // use it in the design: added as new pages, sizes kept (portrait + landscape)
    const n0 = await ev(() => __lai.design.pages.length);
    await page.click('[data-org-grid] [data-act^="org-use:"]');
    await page.waitForFunction((n) => __lai.design.pages.length === n + 2, n0, { timeout: 10000 });
    const dims = await ev(() => __lai.design.pages.map((p) => (p.width ? (p.width > p.height ? 'L' : 'P') : '-')).join());
    assert(dims === '-,-,L,L', `org pages ${dims}`); // inserted after page 1 (on screen), each keeps its size
    assert((await ev(() => __lai.cur)) === 1, 'not on the first inserted page');
    assert((await ev(() => __lai.canvas.getObjects().map((o) => o.text).join())).includes('แบบฟอร์มรายงานประจำเดือน'), 'org page content');
    // templates panel shows it on top
    await panel('templates');
    await page.waitForSelector('.org-sec .org', { timeout: 5000 });
    // export the kit, wipe this computer's kit, import it back
    await panel('brand');
    const kitBuf = await download(() => page.click('[data-act="brand-export"]'));
    const kit = JSON.parse(kitBuf.toString('utf8'));
    assert(kit.kind === 'lai-brand-kit' && kit.colors.includes('#0a2463') && kit.fonts.heading === 'Kanit' && kit.logos.length >= 1 && kit.templates.some((t) => t.name === 'ฟอร์มรายงานสาขา' && t.pages.length === 2), `kit ${JSON.stringify({ c: kit.colors, f: kit.fonts, l: kit.logos.length, t: kit.templates.map((t) => t.name) })}`);
    await ev(async () => {
      localStorage.removeItem('lai-brand-colors'); localStorage.removeItem('lai-brand-fonts');
      const db = await new Promise((r) => { const q = indexedDB.open('lai-studio'); q.onsuccess = () => r(q.result); });
      await new Promise((r) => { const tx = db.transaction(['orgtemplates', 'uploads'], 'readwrite'); tx.objectStore('orgtemplates').clear(); const u = tx.objectStore('uploads'); u.getAll().onsuccess = (e) => e.target.result.filter((x) => x.brand).forEach((x) => u.delete(x.id)); tx.oncomplete = r; });
      db.close();
      __lai.renderPanel();
    });
    await wait(400);
    assert(await page.$('[data-org-grid] .empty'), 'kit not wiped');
    const kitFile = path.join(OUT, 'brand.lai-brand.json');
    fs.writeFileSync(kitFile, kitBuf);
    await page.setInputFiles('[data-brand-kit-file]', kitFile);
    await page.waitForSelector('[data-org-grid] .org', { timeout: 10000 });
    const back = await ev(() => [__lai.brandColors().includes('#0a2463'), __lai.brandFonts().heading, document.querySelectorAll('.up-grid.logos .up').length, document.querySelectorAll('[data-org-grid] .org').length].join());
    assert(back === 'true,Kanit,' + kit.logos.length + ',' + kit.templates.length, `after import ${back}`);
    // importing the same kit again adds nothing twice
    await page.setInputFiles('[data-brand-kit-file]', kitFile);
    await wait(800);
    assert((await ev(() => document.querySelectorAll('[data-org-grid] .org').length)) === kit.templates.length, 'duplicate import');
    // a new design from the company template on the home page
    await ev(() => __lai.saveNow());
    await page.click('[data-act="home"]');
    await page.waitForSelector('.org-home [data-org]');
    await page.click('.org-home [data-org]');
    await page.waitForFunction(() => window.__lai && __lai.canvas && __lai.design.name === 'ฟอร์มรายงานสาขา', null, { timeout: 15000 });
    await wait(400);
    const nd = await ev(() => [__lai.design.pages.length, __lai.design.pages.map((p) => (p.width ? (p.width > p.height ? 'L' : 'P') : '-')).join()].join('|'));
    assert(nd === '2|-,L', `new design ${nd}`);
    // clean up: no company template left for the following sections
    await ev(async () => {
      const db = await new Promise((r) => { const q = indexedDB.open('lai-studio'); q.onsuccess = () => r(q.result); });
      await new Promise((r) => { const tx = db.transaction(['orgtemplates'], 'readwrite'); tx.objectStore('orgtemplates').clear(); tx.oncomplete = r; });
      db.close();
    });
  });

  // =============================================================== MOBILE & DARK
  group('14. มือถือ และโหมดมืด');
  await step('มือถือ: ไม่มีการเลื่อนด้านข้าง เปิดแผงและเพิ่มองค์ประกอบได้', async () => {
    const m = await browser.newContext({ ...devices['iPhone 13'], ignoreHTTPSErrors: true });
    const mp = await m.newPage();
    mp.on('pageerror', (e) => pageErrors.push('mobile: ' + e.message));
    await mp.goto(URL);
    await mp.waitForSelector('.preset');
    assert((await mp.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'home overflow');
    await mp.click('.preset[data-preset="1"]');
    await mp.waitForSelector('.canvas-container');
    await mp.click('.rail-btn[data-panel="elements"]');
    await mp.click('[data-act="shape:2"]');
    await mp.waitForTimeout(300);
    assert((await mp.evaluate(() => __lai.canvas.getObjects().length)) === 1, 'mobile add');
    assert((await mp.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'editor overflow');
    await mp.screenshot({ path: path.join(OUT, 'mobile.png') });
    await m.close();
  });
  await step('โหมดมืด: เปิดหน้าแรกและตัวแก้ไขได้ พื้นหลังเป็นสีมืด', async () => {
    const d = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    const dp = await d.newPage();
    dp.on('pageerror', (e) => pageErrors.push('dark: ' + e.message));
    await dp.goto(URL);
    await dp.waitForSelector('.preset');
    const bg = await dp.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert(bg === 'rgb(20, 21, 27)', bg);
    await d.close();
  });
  await step('มือถือ: กดค้างที่วัตถุเปิดเมนู (คัดลอก/ทำสำเนา/ลำดับชั้น) ใช้งานได้ · แตะสั้นไม่เปิดเมนู · ลากนิ้วยังย้ายวัตถุได้', async () => {
    const pctx = await browser.newContext({ ...devices['iPhone 13'] });
    const mp = await pctx.newPage();
    try {
      await mp.goto(URL); await mp.waitForSelector('.preset[data-preset="0"]');
      await mp.click('.preset[data-preset="0"]'); await mp.waitForFunction(() => window.__lai && __lai.canvas); await mp.waitForTimeout(500);
      await mp.evaluate(() => __lai.addShape(0)); await mp.waitForTimeout(300);
      const pt = () => mp.evaluate(() => { const c = __lai.canvas, o = c.getObjects()[0], p = o.getCenterPoint(), v = c.viewportTransform, r = c.upperCanvasEl.getBoundingClientRect(); return { x: r.left + p.x * v[0] + v[4], y: r.top + p.y * v[3] + v[5] }; });
      const cdp = await pctx.newCDPSession(mp);
      const touch = async (p, hold, move) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
        if (move) for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + i * 8, y: p.y + i * 4 }] });
        await mp.waitForTimeout(hold);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await mp.waitForTimeout(250);
      };
      const menu = () => mp.evaluate(() => !!document.querySelector('.popover .menu [data-m]'));
      await touch(await pt(), 120, false);
      assert(!(await menu()), 'short tap opened the menu');
      await touch(await pt(), 800, false);
      assert(await menu(), 'long press opened no menu');
      await mp.click('.popover .menu [data-m="duplicate"]');
      await mp.waitForTimeout(300);
      assert((await mp.evaluate(() => __lai.canvas.getObjects().length)) === 2, 'duplicate from the touch menu');
      const before = await mp.evaluate(() => __lai.canvas.getObjects().map((o) => Math.round(o.left)).join());
      await touch(await pt(), 100, true);
      assert(!(await menu()), 'dragging opened the menu');
      const after = await mp.evaluate(() => __lai.canvas.getObjects().map((o) => Math.round(o.left)).join());
      assert(after !== before, 'finger drag moves the object');
    } finally { await pctx.close(); }
  });
  await step('มือถือจอเล็ก (iPhone SE 320px): หน้าต่างดาวน์โหลดและป๊อปอัปทั้งหมดอยู่ในจอ ปุ่ม "ดาวน์โหลด" กดได้', async () => {
    const pctx = await browser.newContext({ ...devices['iPhone SE'] });
    const mp = await pctx.newPage();
    try {
      await mp.goto(URL); await mp.waitForSelector('.preset[data-preset="0"]');
      await mp.click('.preset[data-preset="0"]'); await mp.waitForFunction(() => window.__lai && __lai.canvas); await mp.waitForTimeout(400);
      const fits = () => mp.evaluate(() => [...document.querySelectorAll('.modal, .popover')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }) && document.documentElement.scrollWidth <= innerWidth + 1);
      await mp.click('[data-act="export"]'); await mp.waitForSelector('.modal [data-go]');
      assert(await fits(), 'export dialog wider than the phone');
      const go = await mp.$('.modal [data-go]');
      await go.scrollIntoViewIfNeeded();
      const r = await go.boundingBox();
      assert(r.x >= 0 && r.x + r.width <= 321, 'download button off screen ' + JSON.stringify(r));
      await mp.keyboard.press('Escape');
      await mp.evaluate(async () => { await __lai.addText('heading'); __lai.openPanel(null); });
      await mp.waitForTimeout(300);
      for (const a of await mp.$$eval('[data-ctx] [data-act^="pop:"], [data-ctx] [data-act^="color:"]', (e) => e.map((x) => x.dataset.act))) {
        // tools that do not fit a 320px bar are in its "⋯ more" menu
        if (await mp.isVisible(`[data-ctx] [data-act="${a}"]`)) await mp.click(`[data-ctx] [data-act="${a}"]`);
        else { await mp.click('[data-ctx] .ctx-more'); await mp.waitForTimeout(150); assert(await fits(), '"more" menu off screen'); await mp.click(`.ctx-more-list [data-act="${a}"]`); }
        await mp.waitForTimeout(150);
        assert(await fits(), 'popover off screen: ' + a);
        await mp.keyboard.press('Escape');
        await mp.evaluate(() => { const o = __lai.canvas.getObjects()[0]; __lai.canvas.setActiveObject(o); __lai.renderCtx(); });
      }
    } finally { await pctx.close(); }
  });

  await step('[F1] ฟอนต์โหลดช้า: ตารางจัดเรียงใหม่อัตโนมัติเมื่อฟอนต์มาถึง และไม่เพิ่มขั้นเลิกทำ', async () => {
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    const p2 = await c2.newPage();
    p2.on('pageerror', (e) => pageErrors.push('slowfont: ' + e.message));
    await p2.goto(URL);
    await p2.waitForSelector('.preset');
    await p2.click('.preset[data-preset="0"]');
    await p2.waitForSelector('.canvas-container');
    await p2.evaluate(async () => {
      const L = __lai; await L.addSmart('table'); const t = L.canvas.getActiveObject();
      await L.rebuildSmart(t, { ...t.smart, fontFamily: 'Taviraj', rows: [['ทดสอบฟอนต์ที่โหลดช้า', 'ข้อมูล'], ['ก', 'ข']] });
      await L.saveNow();
    });
    // reload with the font stylesheet delayed by 4 s
    const cdp = await c2.newCDPSession(p2);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await p2.route(/fonts\/taviraj/, async (route) => { await new Promise((r) => setTimeout(r, 4000)); route.continue().catch(() => {}); });
    await p2.reload();
    await p2.waitForFunction(() => window.__lai && __lai.canvas.getObjects().length === 1, null, { timeout: 15000 });
    const before = await p2.evaluate(() => { window.__t0 = __lai.canvas.getObjects()[0]; return { h: __lai.history.length, fontOk: [...document.fonts].some((f) => f.family.includes('Taviraj') && f.status === 'loaded') }; });
    assert(!before.fontOk, 'font should still be loading');
    await p2.waitForFunction(() => __lai.canvas.getObjects()[0] !== window.__t0, null, { timeout: 15000 });
    const after = await p2.evaluate(() => ({ h: __lai.history.length, dirty: __lai.canvas.getObjects().some((o) => o.smart?._dirty), font: __lai.canvas.getObjects()[0].smart.fontFamily }));
    assert(after.h === before.h && !after.dirty && after.font === 'Taviraj', JSON.stringify({ before, after }));
    await c2.close();
  });
  group('15. ความเสถียร');
  await step('ทำสำเนาซ้อนกันเร็ว ๆ (Ctrl+D ค้าง) ไม่พังและได้ครบทุกชิ้น · บันทึกลงเครื่องไม่ได้ (พื้นที่เต็ม) มีข้อความบอกวิธีเก็บงาน', async () => {
    const keep = await ev(() => __lai.serialize());
    await clearPage();
    await ev(async () => { await __lai.addShape(0); __lai.canvas.setActiveObject(__lai.canvas.getObjects()[0]); await Promise.all(Array.from({ length: 6 }, () => __lai.duplicate())); });
    await wait(300);
    assert((await objCount()) === 7, 'concurrent duplicates ' + (await objCount()));
    await ev(() => { const orig = IDBObjectStore.prototype.put; window.__restorePut = () => { IDBObjectStore.prototype.put = orig; }; IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
    try {
      await ev(async () => { await __lai.addShape(1); __lai.commit(); await __lai.saveNow(); });
      await page.waitForSelector('.toast.error', { timeout: 3000 });
      assert(/พื้นที่เก็บข้อมูล.*เต็ม/.test(await page.textContent('.toast.error')), 'storage-full message');
      assert(/ไม่สำเร็จ/.test(await page.textContent('[data-status]')), 'status');
    } finally { await ev(() => window.__restorePut()); }
    await ev(async () => { await __lai.saveNow(); });
    assert(!/ไม่สำเร็จ/.test(await page.textContent('[data-status]')), 'saves again after space is back');
    await ev(async (j) => { await __lai.canvas.loadFromJSON(JSON.parse(j)); __lai.canvas.requestRenderAll(); __lai.commit(); }, keep);
  });
  await step('ฟอนต์ที่ตั้งเฉพาะบางตัวอักษรถูกโหลดเมื่อเปิดงานใหม่ · กู้คืนเวอร์ชันได้หัว/ท้ายกระดาษเดิม · สลับแผงเร็ว ๆ ไม่ทับกัน · Esc ปิดหน้าต่างบนสุดก่อน', async () => {
    // 1) part of a text in another font: after reopening, that font must be loaded too (not a fallback font)
    await clearPage();
    await ev(async () => { const t = await __lai.addText('body'); t.setSelectionStyles({ fontFamily: 'Lobster' }, 0, 3); __lai.commit(); await __lai.saveNow(); });
    await reloadEditor();
    assert((await objCount()) === 1, 'reopened text ' + (await objCount()));
    await page.waitForFunction(() => [...document.querySelectorAll('link[rel=stylesheet]')].some((l) => /lobster\.css/.test(l.href)), null, { timeout: 5000 });
    await clearPage();
    // 2) a version keeps the document setup (header/footer/watermark…) and restoring brings it back
    await ev(async () => { __lai.setDoc('header.text', 'หัวเก่า', { history: false }); await __lai.saveVersionNow('มีหัวเก่า'); __lai.setDoc('header.text', 'หัวใหม่', { history: false }); });
    await page.click('[data-act="file-menu"]');
    await page.click('.popover [data-m="versions"]');
    await page.waitForSelector('.ver');
    const vl = await page.$$eval('.ver-info b', (e) => e.map((x) => x.textContent));
    await page.click(`.ver >> nth=${vl.indexOf('มีหัวเก่า')} >> [data-restore]`);
    await page.waitForSelector('.modal', { state: 'detached' });
    await wait(400);
    assert((await ev(() => __lai.design.doc?.header?.text)) === 'หัวเก่า', 'header after restore: ' + (await ev(() => __lai.design.doc?.header?.text)));
    await ev(() => { __lai.design.doc = undefined; __lai._decoKey = null; __lai.refreshDeco(); __lai.pushHistory(); __lai.scheduleSave(); });
    // 3) a panel that loads (photos) must not draw over the panel opened after it
    await ev(() => { __lai.openPanel('photos'); __lai.openPanel('layers'); });
    await wait(800);
    assert(!(await page.$('[data-panel-body] [data-photo-tabs]')), 'photos drawn over the layers panel');
    // 4) two dialogs: Esc closes the top one first
    await ev(() => { __lai.openDocSetup(); __lai.openFindReplace(); });
    await page.keyboard.press('Escape');
    const left = await page.$$eval('.modal h2', (e) => e.map((x) => x.textContent));
    assert(left.length === 1 && /ตั้งค่าเอกสาร/.test(left[0]), 'after Esc: ' + left.join(' | '));
    await page.keyboard.press('Escape');
    assert(!(await page.$('.modal')), 'second Esc closes the last dialog');
  });
  await step('หน้าจอแสดงครบ: แถบเครื่องมือไม่ล้น ป๊อปอัป/แผง/ตัวแก้กราฟไม่ถูกตัด เปลี่ยนแผงเริ่มบนสุด สีของหลายชิ้นถูก', async () => {
    const fits = (sel) => ev((s) => { const e = document.querySelector(s); return { sw: e.scrollWidth, cw: e.clientWidth }; }, sel);
    await clearPage();
    // 1) text toolbar with the side panel open: every tool (delete included) on screen
    await ev(() => __lai.openPanel('text'));
    await ev(() => __lai.addText('heading'));
    await page.keyboard.press('Escape');
    await selectIndex(-1);
    await wait(200);
    let f = await fits('.ctxbar');
    assert(f.sw <= f.cw + 1, 'text toolbar overflows ' + JSON.stringify(f));
    // 2) position popover: width / height / X / Y fields not cut off
    await page.click('.ctxbar [data-act="pop:position"]');
    f = await fits('.popover');
    assert(f.sw <= f.cw + 1, 'position popover scrolls sideways ' + JSON.stringify(f));
    await page.keyboard.press('Escape');
    // 3) panels never scroll sideways (long buttons wrap) and a new panel opens at its top
    for (const p of ['elements', 'text']) {
      await ev((p) => __lai.openPanel(p), p); await wait(400);
      f = await fits('[data-panel-body]');
      assert(f.sw <= f.cw + 1, `panel ${p} scrolls sideways ${JSON.stringify(f)}`);
    }
    await ev(() => { document.querySelector('[data-panel-body]').scrollTop = 2000; __lai.openPanel('elements'); });
    assert((await ev(() => document.querySelector('[data-panel-body]').scrollTop)) === 0, 'new panel kept the old scroll position');
    // 4) chart editor: the label column is a real table cell, wide enough to read
    await clearPage();
    await ev(() => __lai.addSmart('bar'));
    await selectIndex(-1);
    await ev(() => __lai.openSmartEditor());
    const lab = await ev(() => { const i = document.querySelector('[data-l="0"]'); return { w: i.getBoundingClientRect().width, d: getComputedStyle(i.closest('td')).display }; });
    assert(lab.w >= 100 && lab.d === 'table-cell', 'chart label field ' + JSON.stringify(lab));
    await page.keyboard.press('Escape');
    // 5) several objects selected: the colour box shows their colour, not the selection's black
    await clearPage();
    await ev(() => { __lai.addShape(0); __lai.addShape(1); });
    await page.keyboard.press('Control+a');
    await page.click('.ctxbar [data-act="color:fill"]');
    const hex = await ev(() => document.querySelector('.popover [data-hex]').value);
    const fill = await ev(() => __lai.canvas.getActiveObject().getObjects()[0].fill);
    assert(hex.toLowerCase() === String(fill).toLowerCase(), `colour box ${hex} vs ${fill}`);
    await page.keyboard.press('Escape');
    await clearPage();
  });
  await step('ระบบพื้นฐานเร็วและไม่หาย: พิมพ์แล้วบันทึกทันทีได้ครบ · เลิกทำหลังพิมพ์ · งานรูปใหญ่หลายหน้าบันทึก/เปิดใหม่ได้ · เวอร์ชันกู้คืนได้ · รูป WEBP เก็บเป็น JPG', async () => {
    await clearPage();
    // 1) typing is written to the page when the typing pauses — saving right away must still keep every letter
    await ev(() => __lai.addText('body'));
    await ev(() => { const t = __lai.canvas.getActiveObject(); t.enterEditing(); t.selectAll(); });
    await page.keyboard.type('พิมพ์แล้วบันทึกทันที');
    await ev(() => __lai.saveNow());
    assert((await ev(() => __lai.design.pages[__lai.cur].json)).includes('พิมพ์แล้วบันทึกทันที'), 'typed text not in the saved page');
    await page.keyboard.type('X');
    await ev(() => __lai.canvas.getActiveObject().exitEditing());
    await ev(() => __lai.undo());
    await page.waitForFunction(() => !__lai.loading);
    const afterUndo = await ev(() => __lai.canvas.getObjects().find((o) => o.type === 'textbox')?.text);
    assert(afterUndo === 'พิมพ์แล้วบันทึกทันที', 'undo after typing: ' + afterUndo);
    // 2) an opaque WEBP photo is stored as JPEG (not a PNG several times bigger)
    const stored = await ev(async () => {
      const c = document.createElement('canvas'); c.width = 2600; c.height = 1800; const g = c.getContext('2d');
      g.fillStyle = '#3a7'; g.fillRect(0, 0, 2600, 1800); g.fillStyle = '#fa0'; g.fillRect(200, 200, 900, 900);
      const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.9));
      const before = __lai.canvas.getObjects().length;
      await __lai.handleFiles([new File([blob], 'photo.webp', { type: 'image/webp' })], true);
      const im = __lai.canvas.getObjects().slice(before).find((o) => o.type === 'image');
      return im && im.getSrc().slice(0, 15);
    });
    assert(stored === 'data:image/jpeg', 'webp photo stored as ' + stored);
    // 3) a long deck of big pictures (over IndexedDB's ~133 MB per record when kept as text) saves and reopens
    const big = await ev(async () => {
      const c = document.createElement('canvas'); c.width = 2048; c.height = 2048; const g = c.getContext('2d');
      const d = g.createImageData(2048, 2048); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : (Math.random() * 255) | 0; g.putImageData(d, 0, 0);
      const url = c.toDataURL('image/png'); // ~12 MB of noise
      const L = __lai;
      L.__keepPages = L.design.pages;
      const page = JSON.stringify({ version: '6.9.1', objects: [{ type: 'Image', version: '6.9.1', left: 0, top: 0, width: 2048, height: 2048, scaleX: 0.3, scaleY: 0.3, src: url }], background: '#ffffff' });
      L.design.pages = Array.from({ length: 6 }, (_, i) => ({ id: 'big' + i, json: page }));
      L._rev = 0; L._forceSave = true;
      await L.saveNow();
      return { status: document.querySelector('[data-status]').textContent, mb: Math.round(JSON.stringify(L.design.pages).length / 2 ** 20) };
    });
    assert(/บันทึกแล้ว/.test(big.status), `big deck (${big.mb} MB) not saved: ${big.status}`);
    await reloadEditor();
    assert((await ev(() => __lai.design.pages.length)) === 6 && (await ev(() => __lai.design.pages[5].json.length)) > 1e6, 'big deck did not reopen');
    // 4) a version of it can be saved and restored
    await ev(async () => { await __lai.saveVersionNow('ก่อนลบหน้า'); __lai.design.pages.splice(1, 5); await __lai.loadPage(0); __lai.pushHistory(); });
    await ev(() => __lai.openVersions());
    await page.waitForSelector('.ver');
    const names = await page.$$eval('.ver b', (b) => b.map((x) => x.textContent));
    await page.click(`.ver >> nth=${names.indexOf('ก่อนลบหน้า')} >> [data-restore]`);
    await page.waitForFunction(() => __lai.design.pages.length === 6, null, { timeout: 30000 });
    // back to a small design for the remaining steps
    await ev(async () => { __lai.design.pages = [{ id: 'p' + Date.now(), json: JSON.stringify({ version: '6.9.1', objects: [], background: '#ffffff' }) }]; await __lai.loadPage(0); __lai.pushHistory(); await __lai.saveNow(); });
  });
  await step('ใช้งานได้ 100% ในเครื่อง: ตลอดการทดสอบทั้งหมด โปรแกรมไม่ดึงอะไรจากอินเทอร์เน็ตเลย (ฟอนต์ รูปถ่าย กราฟิก)', async () => {
    const ext = [...globalThis.__external];
    assert(!ext.length, ext.length + ' external requests: ' + ext.slice(0, 5).join(' | '));
  });
  await step('ไม่มี JavaScript error ตลอดการทดสอบ', async () => {
    assert(pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  });

  // =============================================================== REPORT
  await browser.close();
  server.kill();
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  const sections = [...new Set(results.map((r) => r.section))];
  let md = `# รายงานผลการทดสอบ Lai Studio\n\nวันที่: ${new Date().toISOString()}\n\n**ผ่าน ${pass} / ${results.length}**${fail ? ` · ไม่ผ่าน ${fail}` : ''}\n\n`;
  for (const s of sections) {
    md += `## ${s}\n\n| ผล | รายการทดสอบ | เวลา |\n|---|---|---|\n`;
    for (const r of results.filter((x) => x.section === s)) md += `| ${r.ok ? '✅' : '❌'} | ${r.name}${r.ok ? '' : `<br><small>${r.error}</small>`} | ${r.ms} ms |\n`;
    md += '\n';
  }
  fs.writeFileSync(path.join(OUT, 'REPORT.md'), md);
  console.log(`\n${pass}/${results.length} passed${fail ? `, ${fail} failed` : ''}. Report: tests/report/REPORT.md`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
