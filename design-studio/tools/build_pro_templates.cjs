// Builds the "pro presentation" templates with the app's own tools (tools/pro_deck.js) and saves the
// resulting pages to src/protemplates.json, which the template panel loads.
//
//   npx vite --port 5199 &      (dev server)
//   node tools/build_pro_templates.cjs
const { chromium } = require('playwright');
// PW_CHANNEL=msedge (or chrome) uses an installed browser instead of Playwright's own Chromium
const fs = require('fs');
const path = require('path');

const URL = process.env.URL || 'http://localhost:5199/';
// [builder module, its function, argument, the templates it makes]
// A template is one card in the templates panel: a single slide, or a deck (several slides of one design,
// e.g. cover → objectives → timeline → thanks) that is used whole or page by page.
const DECKS = [
  ['/tools/pro_deck.js', 'buildProDeck', undefined, [['pro-finance', 'สรุปผลการเงินสำหรับผู้บริหาร', ['สรุปผลการเงิน']], ['pro-product', 'เปิดตัวผลิตภัณฑ์', ['เปิดตัวผลิตภัณฑ์']], ['pro-marketing', 'ผลแคมเปญการตลาด', ['ผลแคมเปญ']]]],
  ['/tools/theme_decks.js', 'buildThemeDecks', ['proposal'], [['proposal', 'ข้อเสนอโครงการ', ['หน้าปก', 'วัตถุประสงค์', 'แผนงานและระยะเวลา', 'ขอบคุณและติดต่อ']]]],
  ['/tools/theme_decks.js', 'buildThemeDecks', ['mindmap'], [['mindmap', 'Mind Map น่ารัก', ['ขั้นตอนการทำงาน', 'กระดาษโน้ตสรุป']]]],
  ['/tools/theme_decks.js', 'buildThemeDecks', ['retro'], [['retro', 'การ์ตูนย้อนยุค', ['หน้าปก', 'หัวข้อนำเสนอ', 'เนื้อหาในแฟ้ม', 'ขอบคุณ']]]],
  ['/tools/theme_decks.js', 'buildThemeDecks', ['company'], [['company', 'แนะนำบริษัท', ['หน้าปก', 'เกี่ยวกับเรา', 'เป้าหมาย', 'ปิดท้าย']]]],
];

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const page = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  const out = [];
  for (const [mod, fn, arg, tpls] of DECKS) {
    const total = tpls.reduce((n, t) => n + t[2].length, 0);
    await page.goto(URL);
    await page.click('.preset[data-preset="5"]'); // 16:9, 1920×1080
    await page.waitForFunction(() => window.__lai && __lai.canvas);
    await page.waitForTimeout(800);
    await page.evaluate(async ([mod, fn, arg]) => (await import(mod))[fn](__lai, arg), [mod, fn, arg]);
    await page.waitForTimeout(1500);
    const d = await page.evaluate(async () => { await __lai.saveNow?.(); return __lai.design; });
    if (errs.length) throw new Error(errs.join('\n'));
    if (d.width !== 1920 || d.height !== 1080 || d.pages.length !== total) throw new Error(`unexpected deck ${mod} ${arg}: ${d.width}x${d.height} / ${d.pages.length}`);
    // library photos: a path next to the app (works in the dev server, the build and the single-file page)
    let k = 0;
    for (const [id, name, pageNames] of tpls) {
      out.push({ id, name, w: 1920, h: 1080, pages: pageNames.map((pn) => ({ name: pn, page: JSON.parse(d.pages[k++].json.replace(/https?:\/\/[^/"]+\/(photos\/)/g, '$1')) })) });
    }
  }
  await b.close();
  const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
  const file = path.join(__dirname, '..', 'src', 'protemplates.json');
  fs.writeFileSync(file, JSON.stringify(out, round));
  // small index (always loaded): names and fonts; the pages themselves load when a template is first shown
  const fontsOf = (objs, set = new Set()) => { for (const o of objs || []) { if (o.fontFamily) set.add(o.fontFamily); fontsOf(o.objects, set); } return set; };
  const index = out.map(({ id, name, w, h, pages }) => ({ id, name, w, h, pages: pages.map((p) => p.name), fonts: [...pages.reduce((set, p) => fontsOf(p.page.objects, set), new Set())].filter((f) => f !== 'sans-serif') }));
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'protemplates-index.json'), JSON.stringify(index));
  console.log('saved', file, Math.round(fs.statSync(file).size / 1024) + ' KB', '+ index of', index.length);
})().catch((e) => { console.error(e); process.exit(1); });
