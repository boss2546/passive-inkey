'use strict';
/* ============================================================================
 * ui/merge.js — รวมข้อความถอดเสียง ตัดส่วนทับซ้อนตรงรอยต่อ (v2 — 10 มิ.ย. 2026)
 * ----------------------------------------------------------------------------
 * ทำไมต้องมี: แต่ละชิ้นเสียงอัดทับกัน (overlapSec) ปลายข้อความเก่ากับหัวข้อความใหม่
 * จึงเป็นคำพูดเดียวกัน mergeText() จับส่วนซ้ำแล้วต่อเฉพาะส่วนใหม่
 *
 * v2 แก้บั๊กสำคัญ: เปิด speakerDiarization แล้วชิ้นใหม่ขึ้นต้น "บอส: ..." แต่ท้าย
 * ชิ้นเก่าไม่มีป้าย → เทียบไม่แมตช์ → ข้อความซ้ำ 2 รอบ ตอนนี้เทียบแบบ "ถอดป้าย
 * ผู้พูดออกก่อน" พร้อม index map กลับตำแหน่งอักขระดิบแบบแม่นยำ
 *
 * ใช้จาก 2 ที่: widget.js (โหลดเป็น global) และ node (module.exports ท้ายไฟล์)
 * แก้ไฟล์นี้แล้วรัน  node tools/selftest.js  ก่อนเสมอ
 * ========================================================================== */

/* ป้ายผู้พูดที่ตัดออกตอนเทียบ: "บอส:", "พี่ปุ้ย:", "คนที่ 2:", "Boss:" (ต้นบรรทัดเท่านั้น)
 * หมายเหตุ: ตัดเฉพาะตอน "เทียบ" — ข้อความจริงที่แสดง/บันทึกยังมีป้ายครบ */
const LABEL_RE = /(^|\n)\s*(?:คนที่\s*\d{1,2}|[฀-๿]{1,12}|[A-Za-z][A-Za-z .]{0,11}):\s*/g;

/** สร้าง "ข้อความเทียบ" (ตัดป้ายผู้พูด/ช่องว่าง/วรรคตอน) พร้อม map ตำแหน่งอักขระดิบ
 *  @returns {{n: string, map: number[]}}  n[i] มาจาก s[map[i]] */
function normMap(s) {
  const skip = new Array(s.length).fill(false);
  LABEL_RE.lastIndex = 0;
  let m;
  while ((m = LABEL_RE.exec(s))) {
    for (let i = m.index + m[1].length; i < m.index + m[0].length; i++) skip[i] = true;
    if (m.index === LABEL_RE.lastIndex) LABEL_RE.lastIndex++;   // กัน regex ค้าง (match ว่าง)
  }
  const chars = [], map = [];
  for (let i = 0; i < s.length; i++) {
    if (skip[i] || /[\s​.,!?ฯๆ]/.test(s[i])) continue;
    chars.push(s[i]); map.push(i);
  }
  return { n: chars.join(''), map };
}

/**
 * รวมข้อความ acc + next โดยตัดส่วนทับซ้อน
 * ลำดับการลอง (เร็ว → ทน): ตรงตัวเป๊ะ → เทียบแบบถอดป้าย/วรรคตอน → ไม่เจอก็ต่อท้าย
 * @returns {string} ข้อความรวม (เรื่องเดียวต่อเนื่อง)
 */
function mergeText(acc, next) {
  next = (next || '').trim();
  if (!next) return acc;
  if (!acc) return next;

  // 1) เร็วสุด: ท้าย acc k ตัว == หัว next k ตัว แบบตรงเป๊ะ
  const maxK = Math.min(acc.length, next.length, 300);
  for (let k = maxK; k >= 4; k--) {
    if (acc.slice(acc.length - k) === next.slice(0, k)) return acc + next.slice(k);
  }

  // 2) ทนทาน: เทียบแบบถอดป้ายผู้พูด + ตัดช่องว่าง/วรรคตอน (จับเคส "บอส:" โผล่/หาย, ถอดเพี้ยนเล็กน้อยไม่ช่วย แต่ป้าย/วรรคตอนช่วยได้)
  const a = normMap(acc), b = normMap(next);
  const maxK2 = Math.min(a.n.length, b.n.length, 300);
  for (let k = maxK2; k >= 4; k--) {
    if (a.n.slice(a.n.length - k) === b.n.slice(0, k)) {
      // 2a) next ทั้งชิ้นเป็นของซ้ำ (โมเดลถอดได้แต่ช่วง overlap) → ไม่ต้องต่ออะไร
      if (k === b.n.length) return acc;
      // 2b) ตัด next ตรงตำแหน่งอักขระเทียบตัวที่ k (map กลับตำแหน่งดิบแม่นยำ)
      const rest = next.slice(b.map[k]).trim();
      return rest ? acc + (acc.endsWith(' ') ? '' : ' ') + rest : acc;
    }
  }

  // 3) ไม่เจอส่วนซ้ำ → ต่อท้ายโดยเว้นวรรค
  return acc + (acc.endsWith(' ') ? '' : ' ') + next;
}

/* ----- ป้ายผู้พูด (กันซ้ำตรงรอยต่อชิ้น) -----
 * ป้ายที่โมเดลใส่: ชื่อ token เดียว ("บอส:", "พี่ปุ้ย:") หรือรูป "คนที่ N:" เท่านั้น
 * จงใจไม่รับชื่อมีช่องว่างกลาง — กัน "นัดเจอ 10:30" / "เวลา 10:" โดนมองเป็นป้ายผิด */
const SPEAKER_RE = /(?:^|\s)((?:คนที่ \d+|[฀-๿a-zA-Z]{1,12}):)/g;

/** คืน "ป้ายผู้พูดล่าสุด" ในข้อความ (เช่น 'บอส:') — ไม่มีป้ายคืน null */
function lastSpeaker(text) {
  let m, last = null;
  SPEAKER_RE.lastIndex = 0;
  while ((m = SPEAKER_RE.exec(text)) !== null) last = m[1].trim();
  return last;
}

/** ถ้า text ขึ้นต้นด้วยป้าย label เดิม → ตัดป้ายนำออก (คนเดิมพูดต่อ ไม่ต้องซ้ำป้าย) */
function dropLeadingSpeaker(text, label) {
  if (!label) return text;
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp('^\\s*' + esc + '\\s*'), '');
}

/* ให้ node เรียกเทสได้ (ใน browser ตัวแปร module ไม่มี — ข้ามเฉย ๆ) */
if (typeof module !== 'undefined' && module.exports)
  module.exports = { mergeText, normMap, lastSpeaker, dropLeadingSpeaker };
