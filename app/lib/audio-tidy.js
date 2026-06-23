'use strict';
/* ============================================================================
 * lib/audio-tidy.js — จัดฟอร์แมตเอาท์พุต "ถอดเสียง" ให้อ่านง่าย + AI ใช้ต่อง่าย
 *                     (ฟังก์ชันเพียว · ไม่ใช้ AI · ไม่ยิง API)
 * ----------------------------------------------------------------------------
 * รับเนื้อไฟล์ audio-HH.md (ดิบ หรือที่จัดแล้ว) → คืนข้อความจัดโครงสร้าง:
 *   - frontmatter มาตรฐานเดียวกับ OCR
 *   - บทสนทนาแบบ "รวมช่วงที่ผู้พูดคนเดิมพูดต่อกัน" ใส่ชื่อหัว **บอส:** / **คนอื่น:** ครั้งเดียว
 *     (ไม่ซ้ำป้ายทุกบรรทัด = คนอ่านง่าย · ยังมีหัวผู้พูดชัด = AI parse ได้)
 *   - คงคำพูดจริงครบทุกบรรทัด · ตัดเฉพาะหลอนวนลูป (มีโน้ตบอก) · ไม่สรุป ไม่แต่งเติม
 *
 * อ่าน input ได้ทั้ง 3 แบบ (ดิบ "[คนอื่น] x" / แบบจัดแล้ว "**คนอื่น:**\nx" / มี frontmatter)
 *   → จัดซ้ำได้ ผลเหมือนเดิม (idempotent) · ใช้คู่ storage.tidyHourAudio (เทียบ ถ้าเหมือนเดิมไม่เขียนซ้ำ)
 * เทสถาวรใน tools/selftest.js · ดิบต้นฉบับ (.wav) ไม่ถูกแตะ
 * ========================================================================== */

// ดึง "รายการคำพูด" ออกมาเป็น [ผู้พูด] ข้อความ (รองรับทั้งไฟล์ดิบและไฟล์ที่จัดแล้ว) · § = บรรทัดโน้ต ไม่ใช่คำพูด
function collectEntries(raw) {
  const body = String(raw || '').replace(/^---[\s\S]*?\n---\n?/, '');   // ตัด frontmatter ถ้ามี
  const entries = [];
  let speaker = 'คนอื่น';
  for (const ln of body.split('\n')) {
    const t = ln.trim();
    if (!t || t.startsWith('#')) continue;                              // หัวเรื่อง/หัวข้อ
    if (t.indexOf('ตัดหลอนวนลูป') >= 0) { entries.push('§' + t.replace(/^[_[]+|[_\]]+$/g, '')); continue; }
    let m = t.match(/^\*\*(.+?):\*\*$/);                                // หัวผู้พูดแบบจัดแล้ว
    if (m) { speaker = m[1]; continue; }
    m = t.match(/^\[([^\]]{1,16})\]\s*(.*)$/);                          // [ผู้พูด] ข้อความ (แบบดิบ)
    if (m) { speaker = m[1]; entries.push(`[${speaker}] ${m[2]}`); continue; }
    entries.push(`[${speaker}] ${t}`);                                  // บรรทัดใต้หัวผู้พูด
  }
  return entries;
}

// ยุบหลอนวนลูป: ช่วงที่ใช้บรรทัดต่างกัน ≤2 แบบ ติดกัน ≥6 บรรทัด = ขยะของโมเดล → เหลือบรรทัดละ 1 + โน้ต
function collapseLoops(entries) {
  const out = []; let loopsCut = 0, linesCut = 0, i = 0;
  while (i < entries.length) {
    if (entries[i].startsWith('§')) { out.push(entries[i]); i++; continue; }
    let j = i; const distinct = [];
    while (j < entries.length && !entries[j].startsWith('§')) {
      if (!distinct.includes(entries[j])) { if (distinct.length === 2) break; distinct.push(entries[j]); }
      j++;
    }
    const runLen = j - i;
    if (runLen >= 6 && distinct.length <= 2 && distinct.length < runLen) {
      for (const d of distinct) out.push(d);
      out.push(`§(ตัดหลอนวนลูป ${runLen} บรรทัด เหลือ ${distinct.length})`);
      loopsCut++; linesCut += runLen - distinct.length; i = j;
    } else { out.push(entries[i]); i++; }
  }
  return { out, loopsCut, linesCut };
}

/**
 * @param {string} raw - เนื้อไฟล์ audio-HH.md
 * @param {{date?:string, hour?:string, src?:string}} meta
 * @returns {{text:string, lines:number, loopsCut:number, linesCut:number, total:number}}
 */
function tidyAudio(raw, meta = {}) {
  const entries = collectEntries(raw);
  const { out, loopsCut, linesCut } = collapseLoops(entries);

  // render อ่านง่าย: รวมช่วงผู้พูดเดียวกัน ใส่หัวชื่อครั้งเดียว
  const body = []; let cur = null;
  for (const e of out) {
    if (e.startsWith('§')) { body.push('', `_${e.slice(1)}_`, ''); cur = null; continue; }
    const m = e.match(/^\[([^\]]{1,16})\]\s*(.*)$/);
    const spk = m ? m[1] : 'คนอื่น';
    const text = m ? m[2] : e;
    if (spk !== cur) { body.push('', `**${spk}:**`); cur = spk; }
    body.push(text);
  }

  const date = meta.date || '', hour = meta.hour || '??', src = meta.src || '';
  const head = [
    '---', 'ประเภท: ถอดเสียง (จัดโครงสร้าง)', `วันที่: ${date}`, `ช่วงเวลา: ${hour}:00-${hour}:59`,
    `ที่มา: ${src}`, 'ต้นฉบับ: เสียง audio/HH/*.wav (เก็บครบ ถอดใหม่ได้)',
    'รูปแบบ: รวมช่วงพูดของคนเดียวกัน · คงคำพูดจริงครบ · ตัดเฉพาะหลอนวนลูป · ไม่สรุป ไม่ใช้ AI', '---', '',
    `# ถอดเสียง — ${date} — ${hour}:00-${hour}:59`, '',
    '## บทสนทนา  ([บอส] = เจ้าของเครื่อง · [คนอื่น] = คนรอบตัว)',
  ];
  const text = head.concat(body).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
  return { text, lines: out.filter(e => !e.startsWith('§')).length, loopsCut, linesCut, total: entries.length };
}

module.exports = { tidyAudio, collectEntries };
