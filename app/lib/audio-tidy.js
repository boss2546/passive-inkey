'use strict';
/* ============================================================================
 * lib/audio-tidy.js — จัดฟอร์แมตเอาท์พุต "ถอดเสียง" ให้เป็นมาตรฐานเดียวกับ OCR
 *                     (ฟังก์ชันเพียว · ไม่ใช้ AI · ไม่ยิง API)
 * ----------------------------------------------------------------------------
 * รับเนื้อไฟล์ audio-HH.md ดิบ → คืนข้อความ "จัดเรียบ" (เสียง-HH-จัดเรียบ.md):
 *   - เพิ่ม frontmatter (วันที่/ช่วงเวลา/ที่มา/สถานะดิบ/รูปแบบ) แบบเดียวกับ OCR-tidy
 *   - คงคำพูดจริง "ครบทุกบรรทัด" + ป้ายผู้พูด [บอส]/[คนอื่น] เหมือนเดิม
 *   - ตัดเฉพาะ "หลอนวนลูป" (โมเดลพ่นบรรทัดเดิมซ้ำ ๆ ตอนเสียงเงียบ) โดยมีโน้ตบอกชัด
 *
 * หลักการ (เหมือน ocr-tidy): ไม่สรุป ไม่แต่งเติม · เนื้อหาจริงครบ · ดิบ audio-HH.md ไม่ถูกแตะ
 *   "หลอนวนลูป" = ช่วงที่ใช้บรรทัดต่างกันไม่เกิน 2 แบบ ติดกัน ≥ 6 บรรทัด (เป็นขยะของโมเดล ไม่ใช่บทสนทนาจริง)
 *   → ยุบเหลือบรรทัดละ 1 + โน้ตจำนวนที่ตัด · บทสนทนาจริง (หลากหลาย) ไม่ถูกแตะ
 * เทสถาวรใน tools/selftest.js
 * ========================================================================== */

/**
 * @param {string} raw - เนื้อไฟล์ audio-HH.md
 * @param {{date?:string, hour?:string, src?:string}} meta
 * @returns {{text:string, lines:number, loopsCut:number, linesCut:number, total:number}}
 */
function tidyAudio(raw, meta = {}) {
  // เก็บเฉพาะบรรทัดคำพูด (ข้ามหัวไฟล์ # และบรรทัดว่าง) — คงข้อความเดิมทุกตัวอักษร
  const entries = [];
  for (const ln of String(raw || '').split('\n')) {
    const t = ln.replace(/\s+$/, '').trim();
    if (!t || t.startsWith('#')) continue;
    entries.push(t);
  }

  // ยุบหลอนวนลูป: หา "ช่วงติดกันที่ใช้บรรทัดต่างกัน ≤ 2 แบบ และยาว ≥ 6"
  const out = [];
  let i = 0, loopsCut = 0, linesCut = 0;
  while (i < entries.length) {
    let j = i;
    const distinct = [];
    while (j < entries.length) {
      if (!distinct.includes(entries[j])) {
        if (distinct.length === 2) break;   // จะเป็นแบบที่ 3 → จบช่วง
        distinct.push(entries[j]);
      }
      j++;
    }
    const runLen = j - i;
    if (runLen >= 6 && distinct.length <= 2 && distinct.length < runLen) {
      for (const d of distinct) out.push(d);                       // เก็บบรรทัดที่วน ไว้แบบละ 1
      out.push(`[ตัดหลอนวนลูป ${runLen} บรรทัด เหลือ ${distinct.length} — ดิบมีครบใน ${meta.src || 'audio'}]`);
      loopsCut++; linesCut += (runLen - distinct.length);
      i = j;
    } else {
      out.push(entries[i]); i++;
    }
  }

  const date = meta.date || '', hour = meta.hour || '??', src = meta.src || '';
  const head = [
    '---', 'ประเภท: ถอดเสียง (จัดโครงสร้าง)', `วันที่: ${date}`, `ช่วงเวลา: ${hour}:00-${hour}:59`,
    `ที่มา: ${src}`, 'ต้นฉบับ: เสียง audio/HH/*.wav (เก็บครบ ถอดใหม่ได้)',
    'รูปแบบ: เรียงตามลำดับการพูด · คงคำพูดจริงครบ · ตัดเฉพาะหลอนวนลูป · ไม่สรุป ไม่ใช้ AI', '---', '',
    `# ถอดเสียง — ${date} — ${hour}:00-${hour}:59`, '',
    '## บทสนทนา (ตามลำดับการพูด · [บอส]/[คนอื่น] = ใครพูด)', '',
  ];
  return { text: head.concat(out).join('\n'), lines: out.length, loopsCut, linesCut, total: entries.length };
}

module.exports = { tidyAudio };
