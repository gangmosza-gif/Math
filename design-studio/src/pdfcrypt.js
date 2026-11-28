// Password protection for the PDFs this app writes: AES-256, PDF 2.0 standard security handler (/V 5 /R 6).
// jsPDF only offers RC4 40-bit, which is broken in minutes — not acceptable for confidential bank documents.
// Everything runs in the browser with Web Crypto (no internet, no library). The finished file is rewritten:
// every string and stream is encrypted with one random 256-bit file key, which is stored wrapped by the
// passwords (/U /UE /O /OE). Works for the classic xref-table files jsPDF and cmyk.js produce.

const subtle = () => globalThis.crypto.subtle;
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let k = 0;
  for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
};
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return s; };
const toBytes = (str) => { const b = new Uint8Array(str.length); for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff; return b; };

async function aesCBC(keyBytes, iv, data, pad = true) {
  const key = await subtle().importKey('raw', keyBytes, 'AES-CBC', false, ['encrypt']);
  const out = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, key, data));
  // Web Crypto always pads; for "no padding" (data is a multiple of 16) the extra block is dropped
  return pad ? out : out.subarray(0, data.length);
}
const sha = async (alg, data) => new Uint8Array(await subtle().digest(alg, data));

/** Password → bytes (PDF 2.0: Unicode NFKC, UTF-8, at most 127 bytes). */
function pwBytes(pw) {
  return new TextEncoder().encode(String(pw || '').normalize('NFKC')).subarray(0, 127);
}

/** ISO 32000-2 algorithm 2.B (hash for revision 6). */
async function hash2B(pwd, salt, udata) {
  let k = await sha('SHA-256', cat(pwd, salt, udata));
  let e = new Uint8Array([0]);
  let i = 0;
  while (i < 64 || e[e.length - 1] > i - 32) {
    const one = cat(pwd, k, udata);
    const k1 = new Uint8Array(one.length * 64);
    for (let j = 0; j < 64; j++) k1.set(one, j * one.length);
    e = await aesCBC(k.subarray(0, 16), k.subarray(16, 32), k1, false);
    let sum = 0;
    for (let j = 0; j < 16; j++) sum += e[j];
    k = await sha(['SHA-256', 'SHA-384', 'SHA-512'][sum % 3], e);
    i++;
  }
  return k.subarray(0, 32);
}

/** Permission bits (ISO 32000 table 22). Reserved bits 7–8 and 13–32 must be 1. */
function permissionBits({ print = true, copy = false } = {}) {
  let p = 0xfffff0c0 | 512; // 512: text for accessibility (screen readers) is always allowed
  if (print) p |= 4 | 2048;
  if (copy) p |= 16;
  return p | 0;
}

/** AES-256 of one string or stream: random IV first, then the padded cipher text. */
async function encryptData(key, data) {
  const iv = rand(16);
  return cat(iv, await aesCBC(key, iv, data));
}

// ------------------------------------------------------------ PDF string handling
function decodeLiteral(s, i) {
  // s[i] === '(' → returns [bytes, indexAfter]
  const out = [];
  let depth = 1;
  i++;
  while (i < s.length) {
    let c = s[i];
    if (c === '\\') {
      const n = s[i + 1];
      const map = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
      if (n in map) { out.push(map[n]); i += 2; continue; }
      if (n >= '0' && n <= '7') {
        let j = i + 1, v = '';
        while (j < s.length && v.length < 3 && s[j] >= '0' && s[j] <= '7') v += s[j++];
        out.push(parseInt(v, 8) & 0xff);
        i = j;
        continue;
      }
      if (n === '\r') { i += s[i + 2] === '\n' ? 3 : 2; continue; } // line continuation
      if (n === '\n') { i += 2; continue; }
      i++; // unknown escape: the backslash is ignored
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return [new Uint8Array(out), i + 1]; }
    else if (c === '\r') { out.push(10); if (s[i + 1] === '\n') i++; i++; continue; }
    out.push(c.charCodeAt(0) & 0xff);
    i++;
  }
  throw new Error('PDF: unterminated string');
}

function decodeHex(s, i) {
  // s[i] === '<' (not '<<') → [bytes, indexAfter]
  const end = s.indexOf('>', i);
  let h = s.slice(i + 1, end).replace(/[^0-9a-fA-F]/g, '');
  if (h.length % 2) h += '0';
  const b = new Uint8Array(h.length / 2);
  for (let k = 0; k < b.length; k++) b[k] = parseInt(h.substr(k * 2, 2), 16);
  return [b, end + 1];
}

/** Encrypt every string in an object's text (dictionaries, arrays, plain values). */
async function encryptStrings(text, key) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '(') {
      const [b, j] = decodeLiteral(text, i);
      out += '<' + hex(await encryptData(key, b)) + '>';
      i = j;
    } else if (c === '<' && text[i + 1] !== '<') {
      const [b, j] = decodeHex(text, i);
      out += '<' + hex(await encryptData(key, b)) + '>';
      i = j;
    } else if (c === '<' || c === '>') {
      out += text.slice(i, i + 2);
      i += 2;
    } else if (c === '%') {
      const e = text.slice(i).search(/[\r\n]/);
      i = e < 0 ? text.length : i + e; // comments are dropped
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// ------------------------------------------------------------ PDF structure
function parseObjects(s) {
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const num = +m[1], gen = +m[2];
    let i = re.lastIndex;
    const endobj = s.indexOf('endobj', i);
    const stream = s.indexOf('stream', i);
    if (stream >= 0 && (endobj < 0 || stream < endobj) && !/end$/.test(s.slice(stream - 3, stream))) {
      const dict = s.slice(i, stream);
      let d = stream + 6;
      if (s[d] === '\r') d++;
      if (s[d] === '\n') d++;
      let len;
      const direct = dict.match(/\/Length\s+(\d+)(\s+(\d+)\s+R)?/);
      if (direct && !direct[2]) len = +direct[1];
      else if (direct) {
        const ref = s.match(new RegExp(`(?:^|\\s)${direct[1]}\\s+${direct[3]}\\s+obj\\s*(\\d+)\\s*endobj`));
        if (ref) len = +ref[1];
      }
      if (len === undefined || s.slice(d + len).search(/^\s*endstream/) !== 0) {
        len = s.indexOf('endstream', d) - d; // fallback: up to the keyword (trailing EOL removed below)
        while (len > 0 && (s[d + len - 1] === '\n' || s[d + len - 1] === '\r')) len--;
      }
      const data = toBytes(s.slice(d, d + len));
      const after = s.indexOf('endobj', d + len);
      objs.set(num, { num, gen, dict, data });
      re.lastIndex = after + 6;
    } else {
      objs.set(num, { num, gen, body: s.slice(i, endobj) });
      re.lastIndex = endobj + 6;
    }
  }
  return objs;
}

/**
 * Encrypt a finished PDF. `bytes`: Uint8Array or Blob. Returns a Blob.
 * opts: { userPassword (needed to open), print: allow printing, copy: allow copying text }
 */
export async function encryptPDF(input, { userPassword, print = true, copy = false } = {}) {
  if (!userPassword) throw new Error('ต้องระบุรหัสผ่าน');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
  const s = latin1(bytes);
  const tStart = s.lastIndexOf('trailer');
  if (tStart < 0 || /\/Type\s*\/XRef/.test(s) || /\/Encrypt\b/.test(s.slice(tStart))) throw new Error('PDF นี้เข้ารหัสไม่ได้');
  const trailer = s.slice(tStart, s.indexOf('startxref', tStart));
  const root = trailer.match(/\/Root\s+(\d+\s+\d+\s+R)/)?.[1];
  const info = trailer.match(/\/Info\s+(\d+\s+\d+\s+R)/)?.[1];
  const oldId = trailer.match(/\/ID\s*\[\s*<([0-9a-fA-F]+)>/)?.[1];
  if (!root) throw new Error('PDF: no /Root');

  // keys and the encryption dictionary
  const K = rand(32);
  const up = pwBytes(userPassword);
  const op = pwBytes(hex(rand(24))); // random owner password: nobody can lift the print/copy limits by "owner" access
  const none = new Uint8Array(0), zeroIV = new Uint8Array(16);
  const uvs = rand(8), uks = rand(8), ovs = rand(8), oks = rand(8);
  const U = cat(await hash2B(up, uvs, none), uvs, uks);
  const UE = await aesCBC(await hash2B(up, uks, none), zeroIV, K, false);
  const O = cat(await hash2B(op, ovs, U), ovs, oks);
  const OE = await aesCBC(await hash2B(op, oks, U), zeroIV, K, false);
  const P = permissionBits({ print, copy });
  const permsBlock = cat(new Uint8Array([P & 0xff, (P >>> 8) & 0xff, (P >>> 16) & 0xff, (P >>> 24) & 0xff, 0xff, 0xff, 0xff, 0xff, 0x54, 0x61, 0x64, 0x62]), rand(4));
  const Perms = await aesCBC(K, zeroIV, permsBlock, false); // one block: CBC with a zero IV = ECB

  // rewrite every object with its strings and stream encrypted
  const objs = parseObjects(s);
  let maxNum = 0;
  const parts = ['%PDF-1.7\n%\xE2\xE3\xCF\xD3\n'];
  const offsets = new Map();
  let pos = parts[0].length;
  const push = (str) => { parts.push(str); pos += str.length; };
  for (const o of [...objs.values()].sort((a, b) => a.num - b.num)) {
    maxNum = Math.max(maxNum, o.num);
    offsets.set(o.num, pos);
    if (o.data) {
      const enc = await encryptData(K, o.data);
      const dict = (await encryptStrings(o.dict, K)).replace(/\/Length\s+\d+(\s+\d+\s+R)?/, `/Length ${enc.length}`);
      push(`${o.num} ${o.gen} obj${dict.trimEnd()}\nstream\n${latin1(enc)}\nendstream\nendobj\n`);
    } else {
      push(`${o.num} ${o.gen} obj${(await encryptStrings(o.body, K)).trimEnd()}\nendobj\n`);
    }
  }
  const encNum = maxNum + 1;
  offsets.set(encNum, pos);
  push(`${encNum} 0 obj\n<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /O <${hex(O)}> /U <${hex(U)}> /OE <${hex(OE)}> /UE <${hex(UE)}> /P ${P} /Perms <${hex(Perms)}> /EncryptMetadata true >>\nendobj\n`);

  const size = encNum + 1;
  const xref = pos;
  let table = `xref\n0 ${size}\n`;
  for (let n = 0; n < size; n++) {
    table += offsets.has(n) ? `${String(offsets.get(n)).padStart(10, '0')} 00000 n \n` : '0000000000 65535 f \n';
  }
  push(table);
  const id = oldId || hex(rand(16));
  push(`trailer\n<< /Size ${size} /Root ${root}${info ? ` /Info ${info}` : ''} /Encrypt ${encNum} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob([toBytes(parts.join(''))], { type: 'application/pdf' });
}
