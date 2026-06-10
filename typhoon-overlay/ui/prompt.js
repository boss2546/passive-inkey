'use strict';
/* ============================================================================
 * ui/prompt.js — ตรรกะหน้าจอเต็ม
 *   แตะที่ใดก็ได้ = เริ่ม (เสียง+จอ) · ปุ่ม "ไม่ใช้ตอนนี้" / Esc = ปิดเฉย ๆ
 * ========================================================================== */

// คลิกที่ใดก็ได้บนจอ = เริ่มทำงาน
document.body.addEventListener('click', () => window.api.promptStart());

// ปุ่ม "ไม่ใช้ตอนนี้" = ปิดเฉย ๆ (stopPropagation กันทะลุไป start)
document.getElementById('ghost').addEventListener('click', (e) => {
  e.stopPropagation();
  window.api.promptDismiss();
});

// กด Esc = ปิด
window.addEventListener('keydown', e => { if (e.key === 'Escape') window.api.promptDismiss(); });
