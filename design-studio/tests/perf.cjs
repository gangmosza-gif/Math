/*
 * Lai Studio – timing of the everyday systems (typing, images, pages, orientation, presenting, saving).
 *
 *   npm run build && node tests/perf.cjs          (CPU=4 to simulate a slow office PC, default 1 = this machine)
 *
 * Starts `vite preview` of dist/, drives the real app, prints a table of timings and long tasks (>50 ms)
 * and writes tests/report-perf/PERF.md. A step is flagged ⚠ when it is slower than its budget.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'report-perf');
const PORT = 4185;
const URL = `http://localhost:${PORT}/`;
const CPU = +process.env.CPU || 1;
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
let page;
const ev = (f, a) => page.evaluate(f, a);
const wait = (ms) => page.waitForTimeout(ms);

/** Run fn, return ms; also collect long tasks that happened meanwhile. */
async function measure(name, budget, fn) {
  await ev(() => { window.__lt = []; });
  const t0 = Date.now();
  let err = '';
  try { await fn(); } catch (e) { err = String(e.message || e).split('\n')[0]; }
  const ms = Date.now() - t0;
  await wait(50);
  const lt = await ev(() => window.__lt.slice());
  const longest = lt.length ? Math.max(...lt) : 0;
  const slow = ms * 1 > budget * CPU;
  rows.push({ name, ms, budget: budget * CPU, longest: Math.round(longest), n: lt.length, err, slow });
  process.stdout.write(`${err ? '✗' : slow ? '⚠' : '✓'} ${name}: ${ms} ms (งบ ${budget * CPU}) longtask สูงสุด ${Math.round(longest)} ms ×${lt.length}${err ? ' ERR ' + err : ''}\n`);
  return ms;
}

/** A photo-like JPEG/PNG/WEBP of w×h made in the page (noise + gradient, so it does not compress to nothing). */
const makeFile = (w, h, type, name) => ev(async ({ w, h, type, name }) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#f80'); gr.addColorStop(1, '#08f');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  for (let i = 0; i < d.data.length; i += 4) { const n = (Math.random() * 60) | 0; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; }
  g.putImageData(d, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, type, 0.9));
  window.__file = new File([blob], name, { type });
  return blob.size;
}, { w, h, type, name });

const uploadFile = () => ev(async () => {
  const before = __lai.canvas.getObjects().length;
  const inp = document.querySelector('[data-file-upload]');
  const dt = new DataTransfer(); dt.items.add(window.__file);
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  const t0 = performance.now();
  while (__lai.canvas.getObjects().length === before && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 10));
});
const pasteFile = () => ev(async () => {
  const before = __lai.canvas.getObjects().length;
  const dt = new DataTransfer(); dt.items.add(window.__file);
  const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  const t0 = performance.now();
  while (__lai.canvas.getObjects().length === before && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 10));
});
const dropFile = () => ev(async () => {
  const before = __lai.canvas.getObjects().length;
  const ws = document.querySelector('[data-ws]');
  // drop near the page's top-left corner (dropping on a picture replaces that picture instead of adding one)
  const r = __lai.canvas.upperCanvasEl.getBoundingClientRect(); const v = __lai.canvas.viewportTransform;
  const dt = new DataTransfer(); dt.items.add(window.__file);
  const opt = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + v[4] + 15, clientY: r.top + v[5] + 15 };
  ws.dispatchEvent(new DragEvent('dragover', opt));
  ws.dispatchEvent(new DragEvent('drop', opt));
  const t0 = performance.now();
  while (__lai.canvas.getObjects().length === before && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 10));
});
const settle = () => ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const designSize = () => ev(() => Math.round(JSON.stringify(__lai.design).length / 1024));

(async () => {
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 1500));
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--lang=th-TH'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    window.__lt = [];
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ type: 'longtask', buffered: false }); } catch { /* ignore */ }
  });
  if (CPU > 1) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU }); }

  await page.goto(URL);
  await page.waitForSelector('.preset[data-preset="6"]');
  await measure('เปิดงานใหม่ A4 แนวตั้ง (คลิก → ตัวแก้ไขพร้อม)', 2500, async () => {
    await page.click('.preset[data-preset="6"]');
    await page.waitForFunction(() => window.__lai && window.__lai.canvas && !__lai.loading);
    await settle();
  });
  await wait(800);

  // ---------------- images
  let size = await makeFile(4000, 3000, 'image/jpeg', 'big.jpg');
  await measure(`อัปโหลดรูป JPG 4000×3000 (${Math.round(size / 1024)} KB)`, 2000, uploadFile);
  size = await makeFile(3000, 2000, 'image/webp', 'photo.webp');
  await measure(`อัปโหลดรูป WEBP 3000×2000 (${Math.round(size / 1024)} KB)`, 2000, uploadFile);
  size = await makeFile(2400, 1600, 'image/png', 'shot.png');
  await measure(`วางรูป PNG 2400×1600 จากคลิปบอร์ด (${Math.round(size / 1024)} KB)`, 2000, pasteFile);
  await makeFile(3000, 2000, 'image/jpeg', 'drag.jpg');
  await measure('ลากไฟล์รูป JPG มาวางบนงาน', 2000, dropFile);
  // a whole folder of photos: 100 × 2400×1600 JPG (made in the page), uploaded one by one with a progress bar
  if (!process.env.SKIP_FOLDER) await ev(async () => {
    const c = document.createElement('canvas'); c.width = 2400; c.height = 1600;
    const g = c.getContext('2d');
    window.__folder = [];
    for (let i = 0; i < 100; i++) {
      const gr = g.createLinearGradient(0, 0, 2400, 1600); gr.addColorStop(0, `hsl(${i * 3.6},80%,55%)`); gr.addColorStop(1, '#08f');
      g.fillStyle = gr; g.fillRect(0, 0, 2400, 1600);
      g.fillStyle = '#fff'; g.font = 'bold 300px sans-serif'; g.fillText(String(i + 1), 200, 900);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      window.__folder.push(new File([blob], `IMG_${String(i + 1).padStart(3, '0')}.jpg`, { type: 'image/jpeg' }));
    }
  });
  if (!process.env.SKIP_FOLDER) await page.click('.rail-btn[data-panel="uploads"]').catch(() => {});
  if (!process.env.SKIP_FOLDER) await measure('อัปโหลดทั้งโฟลเดอร์ 100 รูป (2400×1600 JPG) จนเสร็จ', 30000, async () => {
    await ev(() => { const inp = document.querySelector('[data-folder-upload]'); const dt = new DataTransfer(); window.__folder.forEach((f) => dt.items.add(f)); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForSelector('.up-progress');
    await page.waitForSelector('.up-progress', { state: 'detached', timeout: 600000 });
  });
  if (!process.env.SKIP_FOLDER) await measure('เปิดแผงอัปโหลด (มีรูป 100+ รูป)', 1500, async () => {
    await page.click('.rail-btn[data-panel="templates"]');
    await page.click('.rail-btn[data-panel="uploads"]');
    await page.waitForFunction(() => document.querySelectorAll('.up-grid .up').length >= 100);
  });
  await ev(() => { window.__folder = null; });
  await measure('เพิ่มรูปจากคลังรูปภาพ', 2000, async () => {
    await page.click('.rail-btn[data-panel="photos"]');
    await page.waitForSelector('[data-panel-body] [data-act^="photo:"]');
    const before = await ev(() => __lai.canvas.getObjects().length);
    await page.click('[data-panel-body] [data-act^="photo:"]');
    await page.waitForFunction((b) => __lai.canvas.getObjects().length > b, before);
  });
  const imgs = await ev(() => __lai.canvas.getObjects().filter((o) => o.type === 'image').map((o) => Math.round(o.getSrc().length / 1024) + 'KB ' + o.getSrc().slice(5, 15)));
  console.log('  ขนาดรูปที่เก็บในงาน:', imgs.join(' | '), '· ทั้งงาน', await designSize(), 'KB');

  // ---------------- typing on a page that holds those photos
  await page.keyboard.press('Escape');
  await ev(() => __lai.addText('body'));
  await wait(300);
  await ev(() => { const t = __lai.canvas.getActiveObject(); t.enterEditing(); t.selectAll(); });
  const text = 'สวัสดีครับ ทดสอบการพิมพ์ภาษาไทยต่อเนื่อง ';
  const typed = await measure(`พิมพ์ ${text.length} ตัวอักษร ในหน้าที่มีรูปใหญ่ 5 รูป`, text.length * 25, async () => {
    await page.keyboard.type(text, { delay: 0 });
    await settle();
  });
  console.log(`  เฉลี่ย ${(typed / text.length).toFixed(1)} ms/ตัวอักษร`);
  // time from a key press to the next frame that shows it (what the user feels as lag)
  await ev(() => {
    window.__lat = []; window.__k0 = 0;
    document.addEventListener('keydown', () => { window.__k0 = performance.now(); }, true);
    __lai.canvas.on('after:render', () => { if (window.__k0) { window.__lat.push(performance.now() - window.__k0); window.__k0 = 0; } });
  });
  for (const ch of 'ทดสอบความหน่วงต่อปุ่มกด') { await page.keyboard.type(ch); await wait(60); }
  const perKey = await ev(() => { const l = window.__lat.slice().sort((a, b) => a - b); return { n: l.length, median: l[l.length >> 1], p90: l[Math.floor(l.length * 0.9)], max: l.at(-1) }; });
  rows.push({ name: 'ความหน่วงต่อการกด 1 ตัวอักษร (median / p90 / max)', ms: Math.round(perKey.median), budget: 33 * CPU, longest: Math.round(perKey.max), n: 0, err: '', slow: perKey.p90 > 50 * CPU, extra: `p90 ${Math.round(perKey.p90)}` });
  console.log('  ต่อการกด:', JSON.stringify(perKey));
  await ev(() => __lai.canvas.getActiveObject()?.exitEditing());
  await wait(1200);
  await measure('บันทึกงาน (saveNow) งานที่มีรูปใหญ่', 800, () => ev(() => __lai.saveNow()));
  await measure('เลิกทำ (Ctrl+Z) 1 ครั้ง', 600, async () => { await ev(() => __lai.undo()); await wait(50); await page.waitForFunction(() => !__lai.loading); await settle(); });
  await measure('ทำซ้ำ (Ctrl+Y) 1 ครั้ง', 600, async () => { await ev(() => __lai.redo()); await wait(50); await page.waitForFunction(() => !__lai.loading); await settle(); });
  await measure('ย้ายรูป 1 รูปด้วยลูกศร 20 ครั้ง', 600, async () => {
    await ev(() => { const c = __lai.canvas; c.setActiveObject(c.getObjects().find((o) => o.type === 'image')); });
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
    await settle();
  });

  // ---------------- pages
  await measure('เพิ่มหน้าว่าง 1 หน้า', 500, async () => { await ev(() => __lai.addPage()); await settle(); });
  await measure('ทำสำเนาหน้าที่มีรูปใหญ่ 10 ครั้ง (ได้ 12 หน้า)', 6000, async () => {
    await ev(() => __lai.gotoPage(0));
    for (let i = 0; i < 10; i++) await ev(() => __lai.duplicatePage());
    await settle();
  });
  console.log('  ขนาดทั้งงาน', await designSize(), 'KB ·', await ev(() => __lai.design.pages.length), 'หน้า');
  const sw = [];
  for (let i = 0; i < 6; i++) sw.push(await measure(`สลับไปหน้า ${(i * 2) % 12 + 1}`, 700, async () => { await ev((p) => __lai.gotoPage(p), (i * 2) % 12); await settle(); }));
  await measure('บันทึกงาน 12 หน้า (saveNow)', 1500, () => ev(() => __lai.saveNow()));
  await measure('แก้ข้อความในงาน 12 หน้า แล้วรอบันทึกอัตโนมัติ', 2500, async () => {
    await ev(() => { const t = __lai.canvas.getObjects().find((o) => o.type === 'textbox'); t && t.set('text', 'แก้แล้ว'); __lai.commit(); });
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('บันทึกแล้ว'), null, { timeout: 15000 });
  });

  // ---------------- orientation: A4 portrait → landscape with all pages, and back
  await measure('เปลี่ยนเป็น A4 แนวนอน (12 หน้า ย่อ/ขยายเนื้อหา)', 4000, async () => {
    await ev(() => __lai.resizeDesign(3508, 2480, [297, 210], true));
    await page.waitForFunction(() => !__lai.loading); await settle();
  });
  const dims = await ev(() => [__lai.W, __lai.H, __lai.design.pages.length]);
  console.log('  ขนาดหลังเปลี่ยน', dims.join(' × '));
  await measure('กลับเป็น A4 แนวตั้ง', 4000, async () => {
    await ev(() => __lai.resizeDesign(2480, 3508, [210, 297], true));
    await page.waitForFunction(() => !__lai.loading); await settle();
  });

  // ---------------- printing (the browser's print dialog is replaced by a stub: we time getting the pages ready)
  await measure('พิมพ์ 12 หน้า A4 (เตรียมภาพจนเรียกหน้าต่างพิมพ์)', 8000, async () => {
    await ev(() => {
      window.__printed = null;
      new MutationObserver((ms, mo) => ms.forEach((m) => m.addedNodes.forEach((n) => {
        if (n.tagName === 'IFRAME') { mo.disconnect(); n.contentWindow.print = () => { window.__printed = [...n.contentDocument.images].map((i) => i.naturalWidth); }; }
      }))).observe(document.body, { childList: true });
    });
    await page.click('[data-act="print"]');
    // the design is checked before printing; warnings open a dialog → print anyway
    await page.waitForFunction(() => window.__printed || document.querySelector('.modal [data-print-anyway]'), null, { timeout: 120000 });
    if (await page.$('.modal [data-print-anyway]')) await page.click('.modal [data-print-anyway]');
    await page.waitForFunction(() => window.__printed, null, { timeout: 120000 });
  });
  const pr = await ev(() => window.__printed);
  console.log(`  พิมพ์ ${pr.length} หน้า · ภาพกว้าง ${pr[0]} px · ภาพที่ยังไม่โหลด ${pr.filter((w) => !w).length}`);
  if (pr.some((w) => !w)) rows.push({ name: 'พิมพ์: ทุกหน้ามีภาพพร้อมก่อนเรียกหน้าต่างพิมพ์', ms: 0, budget: 0, longest: 0, n: 0, err: 'มีหน้าว่าง', slow: true });

  // ---------------- presenting
  await ev(() => __lai.gotoPage(0)); await settle();
  await measure('เปิดโหมดนำเสนอ (12 หน้า)', 2000, async () => {
    await page.click('[data-act="present"]');
    await page.waitForFunction(() => document.querySelector('.present [data-img]')?.src && !document.querySelector('.present-loading'), null, { timeout: 20000 });
    await settle();
  });
  const slides = [];
  for (let i = 0; i < 5; i++) slides.push(await measure(`นำเสนอ เลื่อนไปสไลด์ถัดไป #${i + 1}`, 400, async () => {
    // the slide counter moves at once; wait until the new slide's picture is in place (img src set for it)
    const before = await ev(() => document.querySelector('.present [data-n]').textContent);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((b) => document.querySelector('.present [data-n]').textContent !== b, before, { timeout: 20000 });
    await ev(() => new Promise((r) => { const im = document.querySelector('.present [data-img]'); const t0 = performance.now(); const chk = () => (im.complete && im.src) || performance.now() - t0 > 5000 ? r() : setTimeout(chk, 5); chk(); }));
    await settle();
  }));
  await page.keyboard.press('Escape'); await wait(400);

  // ---------------- reopen
  await measure('เปิดงาน 12 หน้า ใหม่ (รีโหลดหน้าเว็บ)', 5000, async () => {
    await page.reload();
    await page.waitForFunction(() => window.__lai && window.__lai.canvas && !__lai.loading, null, { timeout: 30000 });
    await settle();
  });
  await measure('ภาพย่อทุกหน้าขึ้นครบ', 6000, async () => {
    await page.waitForFunction(() => document.querySelectorAll('.page-thumb img').length === __lai.design.pages.length, null, { timeout: 30000 });
  });
  // ---------------- scroll view (every page stacked, like Word)
  await measure('เปิดมุมมองเลื่อนดูทุกหน้า (12 หน้ามีรูป) จนภาพหน้าที่เห็นขึ้น', 3000, async () => {
    await page.click('[data-act="view-scroll"]');
    await page.waitForFunction(() => __lai.scrollMode && [...document.querySelectorAll('.sv-page img')].some((i) => i.src), null, { timeout: 30000 });
  });
  await measure('เลื่อนไปหน้า 6 แล้วแก้หน้านั้นได้', 2000, async () => {
    await ev(() => { const ws = document.querySelector('[data-ws]'); ws.scrollTop = document.querySelector('.sv-page[data-sv="5"]').offsetTop - 10; });
    await page.waitForFunction(() => __lai.cur === 5 && !__lai.loading, null, { timeout: 30000 });
  });
  await page.click('[data-act="view-scroll"]');

  await browser.close();
  server.kill();

  const md = [`# Perf (CPU ×${CPU}) ${new Date().toISOString()}`, '', '| | ขั้นตอน | ms | งบ | long task สูงสุด | จำนวน |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.err ? '✗' : r.slow ? '⚠' : '✓'} | ${r.name}${r.extra ? ' (' + r.extra + ')' : ''}${r.err ? ' — ' + r.err : ''} | ${r.ms} | ${r.budget} | ${r.longest} | ${r.n} |`),
    '', errors.length ? '## errors\n' + [...new Set(errors)].map((e) => '- ' + e).join('\n') : 'ไม่มี error'];
  fs.writeFileSync(path.join(OUT, `PERF-cpu${CPU}.md`), md.join('\n'));
  const bad = rows.filter((r) => r.err || r.slow);
  console.log(`\n${rows.length - bad.length}/${rows.length} อยู่ในงบ · errors ${errors.length}${errors.length ? '\n' + [...new Set(errors)].slice(0, 8).join('\n') : ''}`);
})().catch((e) => { console.error(e); process.exit(1); });
