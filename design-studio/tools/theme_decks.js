// Theme template sets built with the editor's own tools (text, shapes, gradients, photo frames, the
// Elements library incl. our own decorations and pixel icons). Run inside the editor page (16:9):
//   await (await import('/tools/theme_decks.js')).buildThemeDecks(__lai, ['proposal', 'mindmap', 'retro', 'company'])
// Original layouts, studied from the styles of popular Thai presentation templates:
//   proposal – corporate blue, diagonal bands, fading label ribbons, numbered timeline
//   mindmap  – cute hand-written notes on grid paper, brush highlight, hand-drawn arrows, animal stickers
//   retro    – cartoon people, retro pixel icons, folder cards, outlined rounded headings
//   company  – airy light blue, big arcs, halftone dots, circle photo, numbered cards
import { loadGraphics, makeElement, recolorGraphic } from '/src/elements.js';

const SH = (blur, y, a = 0.16, color = '15,23,42') => ({ color: `rgba(${color},${a})`, blur, offsetX: 0, offsetY: y });

export async function buildThemeDecks(L, which = ['proposal', 'mindmap', 'retro', 'company']) {
  const gfxData = await loadGraphics();
  const at = (o, x, y) => { o.setPositionByOrigin({ x, y }, 'left', 'top'); o.setCoords(); return o; };
  const atC = (o, x, y) => { o.setPositionByOrigin({ x, y }, 'center', 'center'); o.setCoords(); return o; };
  const text = async (t, x, y, o = {}) => {
    const tb = await L.addText('none', { text: t, fontFamily: 'Sarabun', fontSize: 28, fill: '#0f172a', textAlign: 'left', width: 600, lineHeight: 1.25, ...o });
    if (o.shadow) tb.set('shadow', o.shadow);
    tb.initDimensions();
    return o.center ? atC(tb, x, y) : at(tb, x, y);
  };
  const grad = (o, a, b, dir = 'h') => {
    L.canvas.setActiveObject(o);
    L.setProp('fill', [a, b], { commit: false });
    if (o.fill && o.fill.coords) o.fill.coords = dir === 'h' ? { x1: 0, y1: 0, x2: 1, y2: 0 } : dir === 'v' ? { x1: 0, y1: 0, x2: 0, y2: 1 } : { x1: 0, y1: 0, x2: 1, y2: 1 };
    o.set('dirty', true);
  };
  const rect = (x, y, w, h, o = {}) => {
    const r = L.addShape(0);
    r.set({ width: w, height: h, scaleX: 1, scaleY: 1, rx: o.rx || 0, ry: o.rx || 0, fill: o.fill || '#ffffff', stroke: o.stroke || null, strokeWidth: o.sw || 0, strokeDashArray: o.dash || null, opacity: o.opacity ?? 1, angle: 0, name: o.name || 'กล่อง' });
    if (Array.isArray(o.fill)) grad(r, o.fill[0], o.fill[1], o.dir);
    if (o.shadow) r.set('shadow', o.shadow);
    at(r, x, y);
    if (o.angle) { r.rotate(o.angle); r.setCoords(); }
    return r;
  };
  const circle = (cx, cy, rad, o = {}) => {
    const c = L.addShape(2);
    c.set({ radius: rad, scaleX: 1, scaleY: 1, fill: o.fill || '#ffffff', stroke: o.stroke || null, strokeWidth: o.sw || 0, opacity: o.opacity ?? 1, name: 'วงกลม' });
    if (Array.isArray(o.fill)) grad(c, o.fill[0], o.fill[1], o.dir || 'd');
    if (o.shadow) c.set('shadow', o.shadow);
    return atC(c, cx, cy);
  };
  const line = (x1, y1, x2, y2, color, w, dash) => {
    const r = rect(Math.min(x1, x2), Math.min(y1, y2) - w / 2, Math.max(Math.abs(x2 - x1), w), Math.max(Math.abs(y2 - y1), w), { fill: color, rx: w / 2 });
    if (dash) r.set({ fill: 'transparent', stroke: color, strokeWidth: w, strokeDashArray: dash, height: 0.01 });
    return r;
  };
  const icon = async (name, cx, cy, size, color, weight = 2) => {
    await L.addSmart('icon-' + name);
    let o = L.canvas.getActiveObject();
    o = (await L.rebuildSmart(o, { ...o.smart, color, size, weight }, { silent: true })) || L.canvas.getActiveObject();
    const k = size / Math.max(o.width, o.height);
    o.set({ scaleX: k, scaleY: k });
    return atC(o, cx, cy);
  };
  /** An Elements-library graphic: id 'collection|name'; w (and h to stretch); color for single-colour ones. */
  const gfx = async (id, x, y, w, o = {}) => {
    const [c, n] = id.split('|');
    const g = await makeElement(gfxData, `g|${c}|${n}`, 400);
    if (!g) throw new Error('graphic not found: ' + id);
    if (o.color) recolorGraphic(g, o.color);
    const bw = g.width, bh = g.height;
    g.set({ scaleX: w / bw, scaleY: (o.h ? o.h : (w * bh) / bw) / bh, opacity: o.opacity ?? 1, flipX: !!o.flipX, flipY: !!o.flipY });
    L.addObject(g);
    if (o.center) atC(g, x, y); else at(g, x, y);
    if (o.angle) { g.rotate(o.angle); g.setCoords(); }
    return g;
  };
  /** A replaceable photo frame (drag another picture onto it to swap): photo id from the library, or an empty frame. */
  const photo = async (pid, x, y, w, h, mask = 'none', o = {}) => {
    const img = await L.addImage(`photos/${pid}.webp`, 'กรอบรูป');
    if (!img) throw new Error('photo ' + pid);
    L.coverCrop(img, w, h);
    img.frame = true;
    L.applyMask(img, mask);
    if (o.shadow) img.set('shadow', o.shadow);
    return at(img, x, y);
  };
  const newSlide = async (bg) => {
    if (pages.length) { L.commit(); await L.addPage(); }
    pages.push(L.cur);
    L.setBackground(bg);
  };
  const pages = [];

  // ================================================================ A. project proposal (corporate blue)
  if (which.includes('proposal')) {
    const navy = '#0a2463', blue = '#1e5eff', sky = '#8fb3ff', pale = '#eef3ff', gray = '#5b6478';
    const label = async (t, x, y, w = 520, center = false) => {
      rect(x, y, w, 64, { fill: center ? ['rgba(30,94,255,0)', blue] : [blue, 'rgba(30,94,255,0)'] });
      if (center) { const r = rect(x + w, y, w, 64, { fill: [blue, 'rgba(30,94,255,0)'] }); r.set('name', 'แถบป้าย'); }
      await text(t, center ? x + w : x + 36, center ? y + 32 : y + 13, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 30, fill: '#ffffff', charSpacing: 120, width: w, ...(center ? { center: true, textAlign: 'center' } : {}) });
    };
    const corner = async () => {
      await gfx('decor|corner-triangle', 1920 - 300, 0, 300, { color: blue });
      await gfx('decor|corner-triangle', 1920 - 170, 0, 170, { color: navy });
      await gfx('decor|halftone-corner', 1920 - 360, 1080 - 360, 360, { color: sky, opacity: 0.5, flipX: true });
    };

    // A1 cover
    await newSlide('#ffffff');
    await photo('bf2c4403ff', 860, 0, 1060, 1080);
    await gfx('decor|corner-triangle', 858, -2, 520, { h: 1084, color: '#ffffff' });
    await gfx('decor|chevron-band', 760, 760, 300, { color: blue });
    await gfx('decor|chevron-band', 900, 820, 220, { color: sky, opacity: 0.9 });
    await gfx('decor|corner-triangle', 0, 1080 - 260, 260, { color: navy, flipY: true });
    await gfx('decor|halftone-corner', 0, 0, 380, { color: sky, opacity: 0.45, flipY: true });
    circle(152, 130, 32, { fill: blue });
    await icon('chart', 152, 130, 34, '#ffffff', 2.4);
    await text('LAI CORP', 200, 112, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 32, fill: navy, charSpacing: 80, width: 300 });
    await text('PROJECT PROPOSAL 2026', 120, 260, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 28, fill: blue, charSpacing: 260, width: 700 });
    await text('ข้อเสนอโครงการ', 116, 310, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 118, fill: navy, width: 860, lineHeight: 1.05 });
    await text('เมืองอัจฉริยะ', 116, 450, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 118, fill: blue, width: 860, lineHeight: 1.05 });
    await text('ระบบจัดการพลังงานและการจราจรสำหรับเทศบาลขนาดกลาง', 120, 610, { fontSize: 32, fill: gray, width: 840 });
    // presenter ribbon: solid under the words, fading out only after them (white text must stay readable)
    rect(0, 740, 600, 150, { fill: blue, name: 'แถบผู้นำเสนอ' });
    rect(599, 740, 200, 150, { fill: [blue, 'rgba(30,94,255,0)'], name: 'แถบผู้นำเสนอ' });
    rect(120, 772, 6, 86, { fill: '#ffffff', rx: 3 });
    await text('ผู้นำเสนอ  ·  ผู้จัดการโครงการ', 148, 768, { fontSize: 26, fill: '#dbe6ff', width: 440 });
    await text('กานต์ธิดา ศรีสุข', 148, 808, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 40, fill: '#ffffff', width: 440 });

    // A2 objectives
    await newSlide('#f5f8ff');
    await corner();
    await text('วัตถุประสงค์ของโครงการ', 120, 96, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 76, fill: navy, width: 1300 });
    await label('OBJECTIVES', 0, 214, 620);
    const objs = [
      ['chart', 'ลดค่าไฟฟ้าสาธารณะ', 'ติดตั้งไฟถนนอัจฉริยะที่ปรับความสว่างตามการใช้งาน ลดค่าไฟลง 30% ภายใน 2 ปี'],
      ['target', 'แก้ปัญหารถติด', 'สัญญาณไฟจราจรที่ปรับรอบตามปริมาณรถจริง ลดเวลาเดินทางช่วงเร่งด่วน 20%'],
      ['users', 'บริการประชาชน', 'แจ้งปัญหาและติดตามสถานะผ่าน LINE OA ได้ตลอด 24 ชั่วโมง'],
    ];
    for (let i = 0; i < 3; i++) {
      const x = 120 + i * 580, y = 400;
      rect(x, y, 520, 500, { fill: '#ffffff', rx: 28, shadow: SH(40, 16, 0.1) });
      rect(x + 48, y + 440, 120, 8, { fill: i === 1 ? blue : '#c9d8ff', rx: 4 });
      circle(x + 110, y + 120, 66, { fill: pale });
      await icon(objs[i][0], x + 110, y + 120, 64, blue, 2.2);
      await text('0' + (i + 1), x + 400, y + 72, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 64, fill: '#dbe6ff', width: 100, textAlign: 'right' });
      await text(objs[i][1], x + 48, y + 228, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 40, fill: navy, width: 430 });
      await text(objs[i][2], x + 48, y + 296, { fontSize: 29, fill: gray, width: 430, lineHeight: 1.45 });
    }

    // A3 timeline
    await newSlide('#ffffff');
    await gfx('decor|corner-triangle', 0, 0, 240, { color: blue });
    await gfx('decor|corner-triangle', 0, 0, 130, { color: navy });
    await gfx('decor|halftone-fade', 0, 1080 - 150, 1920, { h: 150, color: sky, opacity: 0.35 });
    await text('แผนงานและระยะเวลา', 960, 150, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 76, fill: navy, width: 1200, textAlign: 'center', center: true });
    await label('TIMELINE', 360, 226, 600, true);
    line(170, 640, 1750, 640, '#c9d8ff', 8);
    const phases = [['สำรวจและออกแบบ', 'ม.ค. – มี.ค. 2026', 'ลงพื้นที่ เก็บข้อมูล\nออกแบบระบบ'], ['ติดตั้งระยะแรก', 'เม.ย. – ก.ค. 2026', 'ไฟถนน 1,200 จุด\nย่านใจกลางเมือง'], ['เชื่อมต่อระบบ', 'ส.ค. – ต.ค. 2026', 'ศูนย์ควบคุมกลาง\nและแอปประชาชน'], ['ประเมินและขยายผล', 'พ.ย. – ธ.ค. 2026', 'วัดผลการประหยัด\nวางแผนเฟส 2']];
    for (let i = 0; i < 4; i++) {
      const cx = 330 + i * 420;
      circle(cx, 480, 92, { fill: '#ffffff', stroke: i === 3 ? navy : blue, sw: 10, shadow: SH(30, 12, 0.12) });
      await text('0' + (i + 1), cx, 480, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 66, fill: i === 3 ? navy : blue, width: 160, textAlign: 'center', center: true });
      rect(cx - 4, 572, 8, 60, { fill: i === 3 ? navy : blue });
      circle(cx, 640, 16, { fill: i === 3 ? navy : blue, stroke: '#ffffff', sw: 6 });
      await text(phases[i][0], cx, 712, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 36, fill: navy, width: 380, textAlign: 'center', center: true });
      await text(phases[i][1], cx, 762, { fontSize: 26, fill: blue, width: 380, textAlign: 'center', center: true, fontWeight: 'bold' });
      await text(phases[i][2], cx, 838, { fontSize: 26, fill: gray, width: 380, textAlign: 'center', center: true, lineHeight: 1.4 });
    }

    // A4 contact
    await newSlide([navy, blue]);
    await gfx('decor|ring-quarter', 0, 1080 - 520, 520, { color: '#ffffff', opacity: 0.08, flipY: true });
    await gfx('decor|ring-quarter', 1920 - 420, 0, 420, { color: '#ffffff', opacity: 0.08, flipX: true });
    await gfx('decor|halftone-corner', 1920 - 420, 1080 - 420, 420, { color: sky, opacity: 0.35, flipX: true });
    await gfx('decor|chevron-band', 120, 120, 120, { color: sky, opacity: 0.6 });
    await text('ขอบคุณครับ/ค่ะ', 120, 300, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 120, fill: '#ffffff', width: 1000 });
    await text('พร้อมรับฟังคำถามและข้อเสนอแนะ', 124, 460, { fontSize: 38, fill: '#cfe0ff', width: 900 });
    const rows = [['phone', '02-123-4567'], ['mail', 'contact@laicorp.co.th'], ['globe', 'www.laicorp.co.th']];
    for (let i = 0; i < 3; i++) {
      circle(150, 610 + i * 96, 32, { fill: 'rgba(255,255,255,0.14)' });
      await icon(rows[i][0], 150, 610 + i * 96, 30, '#ffffff', 2.2);
      await text(rows[i][1], 206, 590 + i * 96, { fontFamily: 'Montserrat', fontSize: 32, fill: '#ffffff', width: 700 });
    }
    rect(1290, 300, 440, 500, { fill: '#ffffff', rx: 32, shadow: SH(50, 20, 0.3, '2,8,40') });
    await L.addSmart('qr');
    {
      let q = L.canvas.getActiveObject();
      q = (await L.rebuildSmart(q, { ...q.smart, text: 'https://www.laicorp.co.th', fg: navy }, { silent: true })) || L.canvas.getActiveObject();
      const k = 320 / Math.max(q.width, q.height); q.set({ scaleX: k, scaleY: k });
      atC(q, 1510, 520);
    }
    await text('สแกนเพื่อดาวน์โหลดเอกสาร', 1510, 730, { fontSize: 26, fill: navy, width: 400, textAlign: 'center', center: true, fontWeight: 'bold' });
  }

  // ================================================================ B. mind map (cute, grid paper)
  if (which.includes('mindmap')) {
    const ink = '#2b3a67', soft = '#5c6784';
    const hand = { fontFamily: 'Itim' };
    // B1 mind map
    await newSlide('#fdfcf8');
    await gfx('decor|grid-paper-wide', 0, 0, 1920, { h: 1080, color: '#dde6f3' });
    await gfx('decor|brush-stroke', 640, 548, 640, { h: 96, color: '#ffe58a' });
    await text('Mind Map', 960, 420, { ...hand, fontSize: 110, fill: ink, width: 800, textAlign: 'center', center: true });
    await text('ขั้นตอนทำโครงงาน', 960, 590, { ...hand, fontSize: 78, fill: ink, width: 900, textAlign: 'center', center: true });
    await gfx('decor|wavy-line', 700, 668, 520, { color: '#f28bb0' });
    const nodes = [
      [330, 120, '1. ตั้งเป้าหมาย', 'กำหนดคำถามและสิ่งที่\nอยากรู้ให้ชัดเจน', '#cfe3ff', 'animals|rabbit-face'],
      [1590, 120, '2. ค้นหาข้อมูล', 'หนังสือ เว็บไซต์ และ\nสัมภาษณ์ผู้รู้', '#d8f5dc', 'animals|frog'],
      [1620, 470, '3. วิเคราะห์', 'จัดกลุ่มข้อมูล หาความ\nเชื่อมโยงและข้อสรุป', '#ffe0ec', 'animals|owl'],
      [1590, 810, '4. ลงมือทำ', 'แบ่งหน้าที่ในทีม\nทำตามแผนที่วางไว้', '#fff1c2', 'animals|turtle'],
      [330, 810, '5. ประเมินผล', 'ตรวจผลลัพธ์เทียบกับ\nเป้าหมายที่ตั้งไว้', '#e7dcff', 'animals|baby-chick'],
      [300, 470, '6. สรุปและนำเสนอ', 'เล่าสิ่งที่ค้นพบให้\nเพื่อน ๆ ฟัง', '#d4f3f5', 'animals|panda'],
    ];
    for (const [cx, y, h, t, c] of nodes) {
      await gfx('decor|washi-tape', cx - 170, y - 8, 340, { h: 62, color: c });
      await text(h, cx, y + 23, { ...hand, fontSize: 42, fill: ink, width: 420, textAlign: 'center', center: true });
      await text(t, cx, y + 124, { ...hand, fontSize: 33, fill: soft, width: 440, textAlign: 'center', center: true, lineHeight: 1.3 });
    }
    await gfx('animals|rabbit-face', 60, 70, 110, { angle: -10 });
    await gfx('animals|frog', 1790, 220, 100, { angle: 8 });
    await gfx('animals|owl', 1800, 600, 96);
    await gfx('animals|turtle', 1760, 960, 110);
    await gfx('animals|baby-chick', 70, 950, 100, { angle: -6 });
    await gfx('animals|panda', 60, 380, 96);
    await gfx('decor|curvy-arrow', 640, 270, 230, { color: ink, angle: 200, center: true });
    await gfx('decor|curvy-arrow', 1280, 270, 230, { color: ink, flipX: true, angle: -20, center: true });
    await gfx('decor|swirl-arrow', 1360, 520, 200, { color: ink, center: true });
    await gfx('decor|curvy-arrow', 1290, 790, 220, { color: ink, angle: 30, center: true });
    await gfx('decor|curvy-arrow', 630, 790, 220, { color: ink, flipX: true, angle: -30, center: true });
    await gfx('decor|swirl-arrow', 560, 520, 200, { color: ink, flipX: true, center: true });
    await gfx('decor|sparkles', 1200, 360, 90, { color: '#f7c948' });
    await gfx('decor|sparkles', 640, 640, 70, { color: '#9bc4ff' });

    // B2 what we learned (sticky notes)
    await newSlide('#fdfcf8');
    await gfx('decor|grid-paper-wide', 0, 0, 1920, { h: 1080, color: '#dde6f3' });
    await gfx('decor|brush-stroke-2', 560, 150, 800, { h: 92, color: '#cfe3ff' });
    await text('สิ่งที่ได้เรียนรู้วันนี้', 960, 190, { ...hand, fontSize: 84, fill: ink, width: 1100, textAlign: 'center', center: true });
    const notes = [['#fff1a8', -3, 'ทำงานเป็นทีม', 'ฟังความเห็นของเพื่อน\nแบ่งงานตามความถนัด\nช่วยกันแก้ปัญหา'], ['#ffd6e5', 2, 'วางแผนก่อนลงมือ', 'เขียนขั้นตอนให้ชัด\nกำหนดเวลาแต่ละช่วง\nเช็กความคืบหน้าทุกวัน'], ['#d4ecff', -2, 'สรุปให้เข้าใจง่าย', 'ใช้ภาพและแผนผัง\nเล่าเป็นเรื่องราว\nยกตัวอย่างใกล้ตัว']];
    for (let i = 0; i < 3; i++) {
      const x = 170 + i * 560, y = 350;
      const n = rect(x, y, 460, 500, { fill: notes[i][0], rx: 8, shadow: SH(24, 14, 0.14, '60,50,20') });
      n.rotate(notes[i][1]); n.setCoords();
      await gfx('decor|washi-tape', x + 130, y - 30, 200, { h: 50, color: i === 1 ? '#9bc4ff' : '#f6a6c1', opacity: 0.85, angle: notes[i][1] });
      await text(notes[i][2], x + 230, y + 110, { ...hand, fontSize: 46, fill: ink, width: 400, textAlign: 'center', center: true, angle: notes[i][1] });
      await text(notes[i][3], x + 230, y + 290, { ...hand, fontSize: 34, fill: soft, width: 400, textAlign: 'center', center: true, lineHeight: 1.55, angle: notes[i][1] });
    }
    await gfx('3d|light-bulb', 1700, 120, 130, { angle: 12 });
    await gfx('animals|hatching-chick', 90, 880, 130);
    await gfx('3d|sparkles', 1730, 880, 110);
    await gfx('decor|loop-arrow', 230, 120, 260, { color: ink, angle: 10 });
  }

  // ================================================================ C. retro cartoon briefing
  if (which.includes('retro')) {
    const paper = '#efeee9', ink = '#1f2a5a', tan = '#d8bd8a', rose = '#c4918c', taupe = '#857565', blue = '#4a6fd6';
    const outlined = { fontFamily: 'Mali', fontWeight: 'bold', fill: '#ffffff', stroke: ink, paintFirst: 'stroke', strokeLineJoin: 'round' };
    const people = async (list) => { for (const [n, x, y, s, f] of list) await gfx('people|' + n, x, y, s, { flipX: !!f }); };

    // C1 cover
    await newSlide(paper);
    await gfx('decor|dot-grid', 0, 0, 1920, { h: 1080, color: '#d9d7cf' });
    await gfx('decor|folder', 430, 150, 1060, { color: tan });
    await text('หัวข้อ', 960, 470, { ...outlined, fontSize: 190, strokeWidth: 18, width: 900, textAlign: 'center', center: true });
    await text('การบรรยาย', 960, 690, { ...outlined, fontSize: 150, strokeWidth: 16, width: 1000, textAlign: 'center', center: true });
    await gfx('pixel|pixel-info', 560, 210, 150);
    await gfx('pixel|pixel-folder', 1180, 190, 170);
    await gfx('pixel|pixel-hand', 330, 430, 150, { angle: -15 });
    await gfx('pixel|pixel-cursor', 1420, 380, 120);
    await gfx('pixel|pixel-computer', 880, 900, 160);
    await people([['woman-technologist', 30, 640, 400], ['man-tipping-hand', 1520, 620, 400, true], ['woman-raising-hand', 40, 40, 300], ['man-office-worker', 1610, 40, 280]]);

    // C2 agenda
    await newSlide(paper);
    await gfx('decor|dot-grid', 0, 0, 1920, { h: 1080, color: '#d9d7cf' });
    await gfx('decor|speech-round', 560, 70, 800, { h: 260, color: taupe });
    await text('หัวข้อนำเสนอ', 960, 190, { ...outlined, fontSize: 104, strokeWidth: 12, width: 800, textAlign: 'center', center: true });
    await gfx('pixel|pixel-info', 420, 90, 140, { angle: -8 });
    await gfx('pixel|pixel-hand', 1400, 150, 150, { angle: 12, flipX: true });
    const items = [['เรื่องเบื้องต้น', rose, 'pixel|pixel-printer'], ['กระบวนการทำงาน', tan, 'pixel|pixel-window'], ['สรุปสาระสำคัญ', '#c9c9c4', 'pixel|pixel-cd']];
    for (let i = 0; i < 3; i++) {
      const y = 420 + i * 190, x = 600 + (i % 2) * 110;
      rect(x, y, 700, 130, { fill: items[i][1], rx: 65, shadow: SH(0, 8, 0.12) });
      await text(items[i][0], x + 350, y + 65, { ...outlined, fontSize: 70, strokeWidth: 9, width: 680, textAlign: 'center', center: true });
      await gfx(items[i][2], i % 2 ? x - 170 : x + 740, y - 5, 140);
    }
    await people([['woman-tipping-hand', 30, 580, 420], ['man-raising-hand', 1480, 580, 420, true]]);

    // C3 content in folders
    await newSlide(paper);
    await gfx('decor|dot-grid', 0, 0, 1920, { h: 1080, color: '#d9d7cf' });
    rect(120, 90, 640, 120, { fill: rose, rx: 60 });
    await text('กระบวนการทำงาน', 440, 150, { ...outlined, fontSize: 66, strokeWidth: 9, width: 620, textAlign: 'center', center: true });
    const folders = [[120, tan, ink, 'ขั้นที่ 1  เตรียมตัว', 'สำรวจสิ่งที่ผู้ฟังอยากรู้\nรวบรวมข้อมูลและตัวอย่าง\nจัดลำดับเนื้อหาให้เข้าใจง่าย'], [1000, rose, '#ffffff', 'ขั้นที่ 2  นำเสนอ', 'เปิดด้วยคำถามชวนคิด\nเล่าทีละประเด็นพร้อมภาพ\nปิดท้ายด้วยข้อสรุปสั้น ๆ']];
    for (const [x, c, tc, h, t] of folders) {
      await gfx('decor|folder', x, 290, 800, { h: 620, color: c });
      await text(h, x + 70, 420, { fontFamily: 'Mali', fontWeight: 'bold', fontSize: 56, fill: tc, width: 660 });
      await text(t, x + 70, 540, { fontFamily: 'Mali', fontWeight: '600', fontSize: 42, fill: tc, width: 660, lineHeight: 1.75 });
    }
    await gfx('pixel|pixel-cursor', 880, 250, 120, { angle: -20 });
    await gfx('pixel|pixel-floppy', 1700, 160, 140, { angle: 10 });
    await gfx('pixel|pixel-notepad', 760, 860, 140, { angle: -8 });
    await gfx('pixel|pixel-computer', 1600, 820, 170);

    // C4 thank you
    await newSlide(paper);
    await gfx('decor|dot-grid', 0, 0, 1920, { h: 1080, color: '#d9d7cf' });
    await gfx('decor|folder', 430, 150, 1060, { color: tan });
    await text('ขอบคุณ', 960, 480, { ...outlined, fontSize: 190, strokeWidth: 18, width: 900, textAlign: 'center', center: true });
    await text('ทุกท่าน', 960, 700, { ...outlined, fontSize: 170, strokeWidth: 17, width: 900, textAlign: 'center', center: true });
    await gfx('pixel|pixel-hand', 560, 220, 140);
    await gfx('pixel|pixel-printer', 870, 190, 150);
    await gfx('pixel|pixel-info', 1170, 200, 150);
    await gfx('pixel|pixel-folder', 840, 890, 150);
    await gfx('pixel|pixel-heart', 1500, 420, 110);
    await people([['woman-gesturing-ok', 20, 620, 420], ['man-raising-hand', 1500, 620, 420, true], ['woman-office-worker', 40, 40, 300], ['man-technologist', 1600, 40, 280, true]]);
  }

  // ================================================================ D. company introduction (light blue)
  if (which.includes('company')) {
    const ink = '#111827', blue = '#4f86f7', deep = '#1f3fa8', mist = '#e8f0ff', gray = '#4b5563';
    const head = { fontFamily: 'Prompt', fontWeight: 'bold' };
    const en = { fontFamily: 'Poppins', fontWeight: 'bold' };
    const arcs = async () => {
      await gfx('decor|circle-quarter', 1920 - 520, 0, 520, { color: blue, flipX: true, opacity: 0.9 });
      await gfx('decor|halftone-diagonal', 1920 - 700, 0, 700, { color: blue, opacity: 0.5, flipX: true, flipY: true });
      await gfx('decor|circle-quarter', 0, 1080 - 380, 380, { color: '#bcd2ff', flipY: true });
      await gfx('decor|halftone-corner', 0, 1080 - 520, 520, { color: blue, opacity: 0.45 });
    };

    // D1 cover
    await newSlide('#f7f9fe');
    await gfx('decor|skyline-windows', 760, 700, 1160, { h: 380, color: '#dbe6fb' });
    await gfx('decor|halftone-diagonal', 1920 - 760, 0, 760, { color: blue, opacity: 0.45, flipX: true, flipY: true });
    circle(1450, 520, 330, { fill: ['#ffffff', '#cfe0ff'] });
    await photo('bf2c4403ff', 1150, 220, 600, 600, 'circle', { shadow: SH(40, 18, 0.18, '31,63,168') });
    circle(120 + 40, 160, 40, { fill: blue });
    await icon('globe', 160, 160, 44, '#ffffff', 2);
    await text('แนะนำบริษัท', 120, 260, { ...head, fontSize: 104, fill: ink, width: 1000, lineHeight: 1.1 });
    await text('และทำความรู้จัก', 120, 390, { ...head, fontSize: 104, fill: ink, width: 1000, lineHeight: 1.1 });
    await text('Lai Studio Co., Ltd.', 120, 530, { ...en, fontSize: 76, fill: blue, width: 1000 });
    await text('สตูดิโอออกแบบสื่อการเรียนรู้และงานนำเสนอสำหรับองค์กรไทย', 124, 650, { fontFamily: 'Prompt', fontSize: 30, fill: gray, width: 900 });
    rect(120, 820, 470, 72, { fill: blue, rx: 8 });
    await text('www.laistudio.co.th', 355, 856, { ...en, fontSize: 30, fill: '#ffffff', width: 460, textAlign: 'center', center: true });

    // D2 about
    await newSlide('#f7f9fe');
    await gfx('decor|circle-quarter', 1920 - 560, 1080 - 560, 560, { color: blue, opacity: 0.9 });
    await gfx('decor|halftone-corner', 1920 - 640, 1080 - 640, 640, { color: blue, opacity: 0.4, flipX: true });
    await text('Lai Studio', 120, 140, { ...en, fontSize: 60, fill: blue, width: 900 });
    await text('เกี่ยวกับบริษัท', 120, 220, { ...head, fontSize: 86, fill: ink, width: 900 });
    await text('เราเริ่มจากทีมครูและนักออกแบบ 5 คนในปี 2019 ด้วยความเชื่อว่าการสื่อสารที่ดีเริ่มจากงานออกแบบที่เข้าใจง่าย วันนี้เราดูแลงานนำเสนอ สื่อการสอน และอินโฟกราฟิกให้ลูกค้ากว่า 300 องค์กรทั่วประเทศ', 124, 370, { fontFamily: 'Prompt', fontSize: 31, fill: gray, width: 900, lineHeight: 1.6 });
    const stats = [['300+', 'องค์กรที่ไว้วางใจ'], ['12,000', 'ชิ้นงานที่ส่งมอบ'], ['98%', 'ลูกค้ากลับมาใช้ซ้ำ']];
    for (let i = 0; i < 3; i++) {
      const x = 124 + i * 320;
      await text(stats[i][0], x, 700, { ...en, fontSize: 64, fill: deep, width: 300 });
      await text(stats[i][1], x, 790, { fontFamily: 'Prompt', fontSize: 26, fill: gray, width: 300 });
      if (i) rect(x - 30, 712, 3, 120, { fill: '#c7d6f5' });
    }
    rect(124, 900, 470, 64, { fill: blue, rx: 8 });
    await text('www.laistudio.co.th', 359, 932, { ...en, fontSize: 27, fill: '#ffffff', width: 460, textAlign: 'center', center: true });
    circle(1440, 470, 345, { fill: '#ffffff', shadow: SH(50, 20, 0.16, '31,63,168') });
    await photo('6022dbf4b2', 1110, 140, 660, 660, 'circle');

    // D3 goals
    await newSlide('#f7f9fe');
    await gfx('decor|halftone-diagonal', 1920 - 620, 0, 620, { color: blue, opacity: 0.4, flipX: true, flipY: true });
    await gfx('decor|circle-quarter', 0, 1080 - 300, 300, { color: '#bcd2ff', flipY: true });
    await gfx('decor|halftone-corner', 0, 1080 - 420, 420, { color: blue, opacity: 0.4 });
    await text('เป้าหมายของบริษัท', 120, 110, { ...head, fontSize: 80, fill: ink, width: 900 });
    await text('Lai Studio', 900, 128, { ...en, fontSize: 64, fill: blue, width: 600 });
    const goals = [['ออกแบบให้ทุกคนเข้าใจ', 'งานทุกชิ้นต้องอ่านง่ายใน 5 วินาที ใช้ภาษาไทยที่กระชับ และภาพที่เล่าเรื่องได้เอง'], ['ส่งงานไวแต่ไม่ลดคุณภาพ', 'ระบบเทมเพลตและคลังภาพของเราเอง ทำให้ส่งงานได้ภายใน 3 วันทำการ'], ['เติบโตไปกับลูกค้า', 'สอนทีมลูกค้าให้แก้ไขงานเองได้ พร้อมคู่มือแบรนด์ที่ใช้ต่อได้ทันที']];
    for (let i = 0; i < 3; i++) {
      const x = 160 + i * 560, y = 430;
      rect(x, y, 480, 440, { fill: '#ffffff', rx: 36, stroke: '#9dbcf8', sw: 3, shadow: SH(30, 14, 0.08, '31,63,168') });
      circle(x + 240, y, 62, { fill: blue, stroke: '#f7f9fe', sw: 10 });
      await text('0' + (i + 1), x + 240, y + 2, { ...en, fontSize: 56, fill: '#ffffff', width: 120, textAlign: 'center', center: true });
      await text(goals[i][0], x + 240, y + 130, { ...head, fontSize: 36, fill: ink, width: 420, textAlign: 'center', center: true });
      await text(goals[i][1], x + 240, y + 270, { fontFamily: 'Prompt', fontSize: 27, fill: gray, width: 400, textAlign: 'center', center: true, lineHeight: 1.6 });
    }

    // D4 closing
    await newSlide('#f7f9fe');
    await arcs();
    await text('จบการนำเสนอ', 960, 380, { ...head, fontSize: 104, fill: ink, width: 1200, textAlign: 'center', center: true });
    await text('ขอบคุณที่รับชม', 960, 510, { ...head, fontSize: 104, fill: ink, width: 1200, textAlign: 'center', center: true });
    await text('Lai Studio Co., Ltd.', 960, 660, { ...en, fontSize: 70, fill: blue, width: 1200, textAlign: 'center', center: true });
    rect(725, 760, 470, 72, { fill: blue, rx: 8 });
    await text('www.laistudio.co.th', 960, 796, { ...en, fontSize: 30, fill: '#ffffff', width: 460, textAlign: 'center', center: true });
  }

  // ================================================================ E. kids survey (cute chart page, watermark, cartoon kids)
  // inspired by Slidesgo "Back to School Infographics" (lavender, cartoon student, doodles) and
  // "Comic Style Infographics" (speech bubble, stars) — own layout, Thai content, app's own graphics
  if (which.includes('survey')) {
    const ink = '#3b2a8c', soft = '#6b5fa8', lav = '#efeaff';
    const chart = async (type, x, y, w, h, data) => {
      await L.addSmart(type);
      let o = L.canvas.getActiveObject();
      o = (await L.rebuildSmart(o, { ...o.smart, width: w, height: h, ...data }, { silent: true })) || L.canvas.getActiveObject();
      o.set({ scaleX: 1, scaleY: 1 });
      return at(o, x, y);
    };
    await newSlide(lav);
    await gfx('decor|blob-soft', -220, -200, 700, { color: '#ddd3ff' });
    await gfx('decor|blob-soft', 1480, -160, 620, { color: '#ffe0ee', flipX: true });
    await gfx('decor|wave-bottom', 0, 905, 1920, { h: 175, color: '#d8ceff' });
    rect(120, 72, 290, 54, { fill: '#ffcf4d', rx: 27 });
    await text('SURVEY 2569', 265, 99, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 26, fill: ink, charSpacing: 80, width: 280, textAlign: 'center', center: true });
    await text('กิจกรรมยามว่างที่เด็ก ๆ ชอบที่สุด', 116, 146, { fontFamily: 'Mali', fontWeight: 'bold', fontSize: 68, fill: ink, width: 1200 });
    await text('ผลสำรวจนักเรียน ป.4–6 จำนวน 240 คน · ภาคเรียนที่ 2/2569', 122, 262, { fontSize: 32, fill: soft, width: 1100 });
    // chart card held by two strips of washi tape
    rect(120, 340, 1060, 590, { fill: '#ffffff', rx: 36, shadow: SH(40, 16, 0.14, '59,42,140') });
    await gfx('decor|washi-tape', 150, 312, 190, { color: '#ff9ec7', angle: -7 });
    await gfx('decor|washi-tape', 960, 312, 190, { color: '#8fd3ff', angle: 6 });
    await text('จำนวนนักเรียน (คน)', 170, 384, { fontFamily: 'Kanit', fontSize: 30, fill: ink, width: 600 });
    const bars = await chart('bar', 160, 440, 980, 460, { title: '', labels: ['อ่านการ์ตูน', 'เล่นกีฬา', 'เล่นเกม', 'วาดรูป', 'เล่นดนตรี'], values: [62, 54, 48, 41, 35], colors: ['#7c5cff', '#ff8fb8', '#4cc3ff', '#ffc94d', '#5fd6a0'], color: soft, fontFamily: 'Mali', showValues: true });
    // a sticker on each bar (bars of this chart sit at these spots inside its 980-wide box)
    const tops = [62, 54, 48, 41, 35].map((v) => 855 - v * 5.06); // the chart's plot: 0 at y 855, 80 at y 450
    for (const [k, id] of ['school|open-book', 'sports|soccer-ball', 'sports|video-game', 'sports|artist-palette', 'sports|musical-notes'].entries()) {
      await gfx(id, 160 + 161 + k * 182 - 36, tops[k] + 18, 72);
    }
    // cartoon kids with a speech bubble pointing at the winner
    await gfx('decor|speech-round', 1250, 300, 560, { color: '#ffffff' });
    await text('อ่านการ์ตูน\nมาเป็นอันดับ 1 เลย!', 1530, 440, { fontFamily: 'Mali', fontWeight: 'bold', fontSize: 44, fill: ink, width: 460, textAlign: 'center', center: true, lineHeight: 1.2 });
    await gfx('people|woman-raising-hand', 1290, 590, 330);
    await gfx('people|man-tipping-hand', 1600, 650, 280, { flipX: true });
    await gfx('school|books', 1215, 790, 140);
    await gfx('3d|sparkles', 1780, 250, 100);
    await gfx('decor|sparkles', 1170, 230, 90, { color: '#ffb800' });
    await gfx('decor|curvy-arrow', 1185, 560, 130, { color: '#7c5cff', flipX: true });
    await text('ข้อมูลตัวอย่าง · ดับเบิลคลิกกราฟเพื่อแก้ตัวเลข', 124, 985, { fontSize: 24, fill: '#4b3aa8', width: 900 });
    // watermark: a big faint word over the whole page, on top like a real watermark (select it to edit or delete)
    const wm = await text('LAI SCHOOL', 960, 560, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 240, fill: '#5b3fd1', opacity: 0.07, charSpacing: 120, width: 1900, textAlign: 'center', center: true });
    wm.set('name', 'ลายน้ำ'); wm.rotate(-12); wm.setCoords();
  }

  // ================================================================ F. chalkboard classroom (plain page: rules list, chalk doodles)
  // inspired by Slidesgo "Doodle Chalkboard Style Lesson" (green board, white line doodles, dashed swirls)
  if (which.includes('chalk')) {
    const chalk = '#fffbea', dim = '#cfe8dc';
    const watermark = async (t, color, op) => {
      const wm = await text(t, 960, 560, { fontFamily: 'Sriracha', fontSize: 150, fill: color, opacity: op, width: 1900, textAlign: 'center', center: true });
      wm.set('name', 'ลายน้ำ'); wm.rotate(-10); wm.setCoords();
    };
    await newSlide('#2e5a4c');
    await gfx('decor|dot-grid', 0, 0, 1920, { h: 1080, color: '#ffffff', opacity: 0.05 });
    rect(14, 14, 1892, 1052, { fill: 'transparent', stroke: '#a8743f', sw: 28, rx: 6, name: 'กรอบไม้' });
    rect(64, 64, 1792, 952, { fill: 'transparent', stroke: '#ffffff', sw: 3, opacity: 0.4, rx: 10, name: 'เส้นชอล์ก' });
    // chalk doodles (line icons drawn in white)
    await gfx('tabler-1|pencil', 130, 110, 90, { color: chalk, opacity: 0.7, angle: -20 });
    await gfx('tabler-1|math', 1700, 110, 90, { color: chalk, opacity: 0.6 });
    await gfx('tabler-1|ruler', 1110, 905, 80, { color: chalk, opacity: 0.5, angle: 15 });
    await gfx('tabler-1|atom', 120, 900, 80, { color: chalk, opacity: 0.5 });
    await gfx('decor|sparkles', 1420, 95, 90, { color: '#ffd166' });
    await text('กติกาห้องเรียนของเรา', 960, 170, { fontFamily: 'Sriracha', fontSize: 96, fill: chalk, width: 1300, textAlign: 'center', center: true });
    await gfx('decor|wavy-line', 700, 240, 520, { color: '#ffd166' });
    await text('ชั้น ป.2/1 · ปีการศึกษา 2569', 960, 300, { fontFamily: 'Sriracha', fontSize: 34, fill: dim, width: 900, textAlign: 'center', center: true });
    const rules = [
      ['#ffd166', 'มาเรียนตรงเวลา', 'เข้าแถวก่อน 8 โมงทุกวัน', 'tabler-0|clock'],
      ['#ff9fb2', 'ยกมือก่อนพูด', 'ฟังเพื่อนพูดให้จบก่อนนะ', 'tabler-1|bulb'],
      ['#8fd3ff', 'รักษาความสะอาด', 'เก็บของเข้าที่ทุกครั้ง', 'tabler-1|backpack'],
      ['#a7e8bd', 'ช่วยเหลือเพื่อน', 'เพื่อนลำบาก เราช่วยกัน', 'tabler-0|users'],
    ];
    for (const [k, [c, t, d, ic]] of rules.entries()) {
      const x = 130 + (k % 2) * 640, y = 370 + Math.floor(k / 2) * 280;
      rect(x, y, 600, 230, { fill: 'rgba(255,255,255,0.04)', stroke: c, sw: 4, dash: [16, 12], rx: 26, name: 'กรอบชอล์ก' });
      circle(x + 90, y + 115, 56, { fill: 'transparent', stroke: c, sw: 5 });
      await text(String(k + 1), x + 90, y + 112, { fontFamily: 'Sriracha', fontSize: 66, fill: c, width: 100, textAlign: 'center', center: true });
      await text(t, x + 175, y + 50, { fontFamily: 'Sriracha', fontSize: 46, fill: chalk, width: 400 });
      await text(d, x + 177, y + 130, { fontFamily: 'Itim', fontSize: 30, fill: dim, width: 330 });
      await gfx(ic, x + 515, y + 140, 58, { color: c, opacity: 0.9 });
    }
    // the teacher and her owl, with a chalk arrow to the rules
    await gfx('people|woman-teacher', 1430, 430, 400);
    await gfx('animals|owl', 1700, 330, 130);
    await gfx('decor|loop-arrow', 1360, 360, 150, { color: chalk, opacity: 0.8, flipX: true });
    await text('ทำได้ทุกข้อ รับดาวเลย!', 1630, 880, { fontFamily: 'Sriracha', fontSize: 40, fill: '#ffd166', width: 440, textAlign: 'center', center: true });
    await gfx('party|glowing-star', 1820, 840, 70);
    await watermark('โรงเรียนลายสตูดิโอ', '#ffffff', 0.05);
  }

  // ================================================================ G. comic pop (chart page: donut, burst callout, hard shadows)
  // inspired by Slidesgo "Comic Style Infographics" (bold panels, speech cloud, burst, stars, halftone)
  if (which.includes('comic')) {
    const ink = '#1d1d3b';
    const hard = (o, d = 12) => { o.set('shadow', { color: ink, blur: 0, offsetX: d, offsetY: d }); return o; };
    const chart = async (type, x, y, w, h, data) => {
      await L.addSmart(type);
      let o = L.canvas.getActiveObject();
      o = (await L.rebuildSmart(o, { ...o.smart, width: w, height: h, ...data }, { silent: true })) || L.canvas.getActiveObject();
      o.set({ scaleX: 1, scaleY: 1 });
      return at(o, x, y);
    };
    await newSlide('#ffd23f');
    rect(-420, -300, 1500, 1800, { fill: '#5ec8f2', angle: 14, name: 'แถบเฉียง' });
    await gfx('decor|halftone-diagonal', 0, 0, 1000, { color: '#ffffff', opacity: 0.3 });
    await gfx('decor|halftone-corner', 1520, 680, 400, { color: '#f59e0b', opacity: 0.5, flipX: true });
    hard(await gfx('decor|cloud-puffy', 100, 40, 1000, { h: 290, color: '#ffffff' }), 10);
    await text('เด็ก ๆ มาโรงเรียนกันยังไง?', 600, 200, { fontFamily: 'Pattaya', fontSize: 78, fill: ink, width: 900, textAlign: 'center', center: true });
    // the chart in a comic panel
    hard(rect(110, 380, 980, 565, { fill: '#ffffff', stroke: ink, sw: 8, rx: 18, name: 'ช่องการ์ตูน' }), 14);
    await chart('donut', 150, 405, 900, 510, { title: '', labels: ['เดินมา', 'ปั่นจักรยาน', 'ผู้ปกครองมาส่ง', 'รถรับส่ง'], values: [28, 17, 40, 15], colors: ['#ff5d73', '#5ec8f2', '#ffb703', '#7bd389'], color: ink, fontFamily: 'Mali', showValues: true });
    // burst callout for the biggest slice
    hard(await gfx('decor|starburst', 1160, 230, 600, { color: '#ff5d73' }), 10);
    await text('40%', 1460, 500, { fontFamily: 'Pattaya', fontSize: 140, fill: '#ffffff', stroke: ink, strokeWidth: 10, paintFirst: 'stroke', width: 420, textAlign: 'center', center: true });
    await text('ผู้ปกครองมาส่ง', 1460, 610, { fontFamily: 'Mali', fontWeight: 'bold', fontSize: 40, fill: ink, width: 420, textAlign: 'center', center: true });
    await gfx('people|man-gesturing-ok', 1600, 690, 290);
    await gfx('travel|bicycle', 1170, 850, 150);
    await gfx('travel|bus', 1360, 870, 150);
    await gfx('party|star', 1790, 120, 90);
    await gfx('party|glowing-star', 1110, 90, 70);
    await text('ข้อมูลตัวอย่าง · ดับเบิลคลิกกราฟเพื่อแก้ตัวเลข', 120, 1005, { fontFamily: 'Mali', fontSize: 24, fill: ink, width: 900 });
    const wm = await text('LAI SCHOOL', 960, 560, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 240, fill: ink, opacity: 0.06, charSpacing: 120, width: 1900, textAlign: 'center', center: true });
    wm.set('name', 'ลายน้ำ'); wm.rotate(-12); wm.setCoords();
  }

  // ================================================================ H. bank, dark professional (chart page: KPI cards + loan chart)
  // inspired by Canva "Green and White Professional Corporate Banking Performance Report" (dark green,
  // lime accents, KPI tiles, geometric star mark) — own layout and Thai content, fictional bank "LAI BANK"
  const bankChart = async (type, x, y, w, h, data) => {
    await L.addSmart(type);
    let o = L.canvas.getActiveObject();
    o = (await L.rebuildSmart(o, { ...o.smart, width: w, height: h, ...data }, { silent: true })) || L.canvas.getActiveObject();
    o.set({ scaleX: 1, scaleY: 1 });
    return at(o, x, y);
  };
  /** the geometric "star" mark: four bars crossing at (cx, cy) */
  const starMark = (cx, cy, len, thick, a, b) => {
    for (const ang of [0, 45, 90, 135]) {
      const r = rect(cx - thick / 2, cy - len / 2, thick, len, { fill: [a, b], dir: 'v', name: 'สัญลักษณ์ดาว' });
      r.rotate(ang); r.setPositionByOrigin({ x: cx, y: cy }, 'center', 'center'); r.setCoords();
    }
  };
  if (which.includes('bankpro')) {
    const bg = '#0d2620', lime = '#a3e635', mint = '#c9ddd3', card = '#1b4636';
    await newSlide(bg);
    await gfx('decor|grid-paper', 0, 0, 1920, { h: 1080, color: '#ffffff', opacity: 0.035 });
    await gfx('decor|halftone-corner', 1560, 720, 360, { color: lime, opacity: 0.22, flipX: true });
    await gfx('tabler-0|building-bank', 120, 70, 64, { color: lime });
    await text('LAI BANK', 200, 82, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 34, fill: '#ffffff', charSpacing: 200, width: 400 });
    await text('ผลประกอบการไตรมาส 3/2569', 116, 170, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 74, fill: lime, width: 1100 });
    await text('สรุปตัวเลขสำคัญ และการเติบโตของสินเชื่อ', 120, 275, { fontSize: 32, fill: mint, width: 1000 });
    const kpis = [['฿8.7B', 'รายได้รวม', '+9.4%'], ['฿2.1B', 'กำไรสุทธิ', '+12.1%'], ['฿4.9B', 'สินเชื่อใหม่', '+18.0%'], ['2.8%', 'หนี้เสีย (NPL)', '−0.3 pt']];
    for (const [k, [n, l, d]] of kpis.entries()) {
      const x = 120 + (k % 2) * 370, y = 370 + Math.floor(k / 2) * 300;
      rect(x, y, 340, 270, { fill: card, rx: 22, stroke: '#2c6a51', sw: 2 });
      starMark(x + 44, y + 44, 34, 8, lime, lime);
      await text(n, x + 30, y + 92, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 66, fill: lime, width: 300 });
      await text(l, x + 32, y + 185, { fontFamily: 'Kanit', fontSize: 30, fill: '#ffffff', width: 290 });
      rect(x + 222, y + 30, 92, 36, { fill: 'rgba(163,230,53,0.16)', rx: 18 });
      await text(d, x + 268, y + 48, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 20, fill: lime, width: 92, textAlign: 'center', center: true });
    }
    // loan chart card
    rect(880, 370, 920, 570, { fill: '#123329', rx: 26, stroke: '#2c6a51', sw: 2 });
    await text('สินเชื่อคงค้าง (พันล้านบาท)', 930, 405, { fontFamily: 'Kanit', fontSize: 32, fill: '#ffffff', width: 700 });
    await text('เติบโตต่อเนื่อง 5 ไตรมาส', 932, 455, { fontSize: 24, fill: mint, width: 700 });
    await bankChart('bar', 910, 505, 860, 410, { title: '', labels: ['Q3/68', 'Q4/68', 'Q1/69', 'Q2/69', 'Q3/69'], values: [41.2, 43.5, 45.1, 47.8, 52.6], colors: ['#3d7a5c', '#3d7a5c', '#3d7a5c', '#3d7a5c', lime], color: mint, fontFamily: 'Montserrat', showValues: true });
    // a friendly touch: the relationship manager pointing at the result
    await gfx('decor|speech-round', 1470, 110, 330, { color: '#ffffff' });
    await text('สินเชื่อโต\n+10% QoQ', 1635, 190, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 36, fill: bg, width: 280, textAlign: 'center', center: true, lineHeight: 1.1 });
    await gfx('people|woman-office-worker', 1240, 120, 230);
    await text('ข้อมูลตัวอย่าง · ดับเบิลคลิกกราฟเพื่อแก้ตัวเลข', 120, 1000, { fontSize: 22, fill: '#7fa394', width: 900 });
    const wm = await text('LAI BANK', 960, 560, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 260, fill: '#ffffff', opacity: 0.035, charSpacing: 150, width: 1900, textAlign: 'center', center: true });
    wm.set('name', 'ลายน้ำ'); wm.rotate(-12); wm.setCoords();
  }

  // ================================================================ I. bank, flat illustration (plain page: 4 steps)
  // inspired by Canva "Green and White Flat Illustration Banking Investment Group Project" (pale green column,
  // flat bank building, quarter circles) and "Green Illustrated Economy and Finance" (piggy bank, money bags, sparkles)
  if (which.includes('bankflat')) {
    const deep = '#14532d', green = '#22a55a', pale = '#e6f6e1', gray = '#4b5563';
    await newSlide('#ffffff');
    rect(0, 0, 700, 1080, { fill: pale, name: 'แถบสีพื้น' });
    await gfx('decor|circle-quarter', 0, 0, 220, { color: '#5cc27a' });
    await gfx('decor|circle-quarter', 1700, 860, 220, { color: '#5cc27a', flipX: true, flipY: true });
    await gfx('decor|dot-grid', 1500, 60, 340, { h: 200, color: '#b7e4c0' });
    // illustration: the bank, money props and the officer welcoming customers
    circle(350, 470, 235, { fill: '#c6ebcd' });
    // flat bank building drawn with shapes, in the page's greens
    const tri = (x, y, w, h, fill) => { const t = L.addShape(4); t.set({ width: w, height: h, scaleX: 1, scaleY: 1, fill, name: 'หลังคา' }); return at(t, x, y); };
    rect(345, 150, 6, 90, { fill: deep, name: 'เสาธง' });
    rect(351, 150, 74, 44, { fill: green, rx: 4, name: 'ธง' });
    tri(110, 230, 480, 160, '#5cc27a');
    tri(215, 285, 270, 90, '#e6f6e1');
    circle(350, 338, 30, { fill: '#ffd166' });
    await text('฿', 350, 336, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 40, fill: deep, width: 60, textAlign: 'center', center: true });
    rect(130, 388, 440, 38, { fill: '#2f9e5b', rx: 4, name: 'คาน' });
    rect(165, 426, 370, 214, { fill: '#3fae68', name: 'ผนัง' });
    for (let k = 0; k < 5; k++) rect(180 + k * 78, 426, 44, 214, { fill: '#ffffff', name: 'เสา' });
    rect(150, 640, 400, 30, { fill: '#5cc27a', rx: 4, name: 'บันได' });
    rect(120, 670, 460, 40, { fill: '#2f9e5b', rx: 6, name: 'ฐาน' });
    await gfx('school|money-bag', 70, 700, 160);
    await gfx('school|coin', 530, 250, 110);
    await gfx('school|credit-card', 540, 945, 105);
    await gfx('decor|sparkles', 110, 190, 100, { color: green });
    await gfx('people|man-office-worker', 220, 765, 250);
    await gfx('decor|speech-round', 440, 735, 240, { color: '#ffffff' });
    await text('ยินดี\nให้บริการครับ', 560, 795, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 28, fill: deep, width: 200, textAlign: 'center', center: true, lineHeight: 1.1 });
    // content
    rect(800, 90, 330, 52, { fill: pale, rx: 26 });
    await text('LAI BANK · สินเชื่อธุรกิจ', 965, 116, { fontFamily: 'Kanit', fontSize: 24, fill: deep, width: 320, textAlign: 'center', center: true });
    await text('ขอสินเชื่อ SME', 796, 160, { fontFamily: 'Kanit', fontWeight: 'bold', fontSize: 84, fill: deep, width: 1000 });
    await text('ง่าย ๆ ใน 4 ขั้นตอน', 800, 265, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 52, fill: green, width: 1000 });
    const steps = [
      ['ลงทะเบียนผ่านแอป', 'กรอกข้อมูลกิจการ ใช้เวลาไม่เกิน 5 นาที', 'tabler-0|phone'],
      ['แนบเอกสาร', 'บัตรประชาชน ทะเบียนการค้า และรายการเดินบัญชี 6 เดือน', 'tabler-1|file-chart'],
      ['รอผลพิจารณา', 'แจ้งผลทาง SMS และอีเมล ภายใน 3 วันทำการ', 'tabler-0|clock-check'],
      ['รับเงินเข้าบัญชี', 'วงเงินสูงสุด 5 ล้านบาท ดอกเบี้ยเริ่มต้น 3.99% ต่อปี*', 'tabler-2|cash-banknote'],
    ];
    rect(858, 420, 4, 480, { fill: 'transparent', stroke: '#9fd8ae', sw: 4, dash: [12, 10], name: 'เส้นเชื่อม' });
    for (const [k, [t, d, ic]] of steps.entries()) {
      const y = 400 + k * 155;
      circle(860, y + 40, 40, { fill: k === 3 ? green : '#ffffff', stroke: green, sw: 5 });
      await text(String(k + 1), 860, y + 38, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 36, fill: k === 3 ? '#ffffff' : green, width: 70, textAlign: 'center', center: true });
      await text(t, 935, y, { fontFamily: 'Kanit', fontWeight: '600', fontSize: 40, fill: deep, width: 700 });
      await text(d, 937, y + 58, { fontSize: 27, fill: gray, width: 760 });
      await gfx(ic, 1610, y + 8, 64, { color: green, opacity: 0.85 });
    }
    await text('*เงื่อนไขเป็นไปตามที่ธนาคารกำหนด · ข้อมูลตัวอย่าง', 800, 1010, { fontSize: 22, fill: '#6b7280', width: 900 });
    const wm = await text('LAI BANK', 1250, 600, { fontFamily: 'Montserrat', fontWeight: 'bold', fontSize: 230, fill: deep, opacity: 0.04, charSpacing: 150, width: 1500, textAlign: 'center', center: true });
    wm.set('name', 'ลายน้ำ'); wm.rotate(-12); wm.setCoords();
  }

  L.commit();
  L.canvas.discardActiveObject();
  return pages;
}
