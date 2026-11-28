// Cleans downloaded Open Peeps / Open Doodles SVGs (Pablo Stanley, CC0) into tools/vendor/<set>/,
// which tools/build-graphics.mjs reads into the Elements library.
//
//   node tools/import-open-illustrations.mjs <download dir>      (<dir>/peeps/*.svg, <dir>/doodles/*.svg)
//
// Sources (official sites, per-image downloads): https://www.openpeeps.com  https://www.opendoodles.com
// Cleaning: drop the XML declaration, comments, <title>/<desc>, Sketch ids; round coordinates to whole units (drawings are 240–1024 units wide).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) { console.error('usage: node tools/import-open-illustrations.mjs <download dir>'); process.exit(1); }
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vendor');
const round = (s) => s.replace(/-?\d*\.\d+(e-?\d+)?/g, (n) => String(Math.round(parseFloat(n))));

export function clean(svg) {
  return svg
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/g, '')
    .replace(/\s(id|sketch:type|data-name)="[^"]*"/g, '')
    .replace(/\s(d|points|transform)="([^"]*)"/g, (m, a, v) => ` ${a}="${round(v).replace(/\s+/g, ' ').trim()}"`)
    .replace(/>\s+</g, '><')
    .trim();
}

let before = 0, after = 0, n = 0;
for (const [set, dir] of [['peeps', 'open-peeps'], ['doodles', 'open-doodles']]) {
  const from = path.join(src, set), to = path.join(OUT, dir);
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from).filter((x) => x.endsWith('.svg')).sort()) {
    const raw = fs.readFileSync(path.join(from, f), 'utf8');
    const out = clean(raw);
    if (!/^<svg[\s>]/.test(out) || !/viewBox="/.test(out)) throw new Error('not an svg with a viewBox: ' + f);
    fs.writeFileSync(path.join(to, f.toLowerCase()), out);
    before += raw.length; after += out.length; n++;
  }
}
console.log(`${n} files, ${(before / 1e6).toFixed(2)} MB → ${(after / 1e6).toFixed(2)} MB in ${OUT}`);
