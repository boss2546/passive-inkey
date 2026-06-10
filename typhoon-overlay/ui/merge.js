'use strict';
/* ============================================================================
 * ui/merge.js — รวมข้อความถอดเสียง ตัดส่วนทับซ้อนตรงรอยต่อ
 * ----------------------------------------------------------------------------
 * เพราะแต่ละชิ้นเสียงทับกัน ~15 วิ ปลายข้อความเดิมกับหัวข้อความใหม่จึงซ้ำกัน
 * mergeText() จับ "ท้าย acc = หัว next" แล้วต่อเฉพาะส่วนใหม่
 * ประกาศ global ให้ widget.js เรียก (โหลดก่อน widget.js)
 * ========================================================================== */

// ตัดช่องว่าง/วรรคตอน เพื่อเทียบแบบยืดหยุ่น
function norm(s) {
  return s.replace(/[\s​]+/g, '').replace(/[.,!?ฯๆ]/g, '');
}

/**
 * รวมข้อความ acc + next โดยตัด overlap
 * @returns {string} ข้อความรวม (เรื่องเดียวต่อเนื่อง)
 */
function mergeText(acc, next) {
  next = (next || '').trim();
  if (!next) return acc;
  if (!acc) return next;

  // 1) จับแบบตรงตัว: ท้าย acc k ตัว == หัว next k ตัว
  const maxK = Math.min(acc.length, next.length, 300);
  for (let k = maxK; k >= 4; k--) {
    if (acc.slice(acc.length - k) === next.slice(0, k)) return acc + next.slice(k);
  }

  // 2) สำรอง: เทียบแบบตัดช่องว่าง/วรรคตอน แล้วประมาณจำนวนอักขระดิบที่ต้องตัด
  const aN = norm(acc), bRaw = next, bN = norm(next), maxK2 = Math.min(aN.length, bN.length, 300);
  for (let k = maxK2; k >= 4; k--) {
    if (aN.slice(aN.length - k) === bN.slice(0, k)) {
      let consumed = 0, seen = 0;
      for (let i = 0; i < bRaw.length && seen < k; i++) { if (norm(bRaw[i]).length) seen++; consumed = i + 1; }
      const rest = bRaw.slice(consumed).trim();
      return rest ? acc + (acc.endsWith(' ') ? '' : ' ') + rest : acc;
    }
  }

  // 3) ไม่เจอ overlap → ต่อท้ายโดยเว้นวรรค
  return acc + (acc.endsWith(' ') ? '' : ' ') + next;
}
