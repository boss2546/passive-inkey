'use strict';
/* ============================================================================
 * lib/text-filters.js — ตัวกรองข้อความถอดเสียงทั้งหมด (ฟังก์ชันเพียว ๆ ไม่พึ่ง Electron)
 * ----------------------------------------------------------------------------
 * แยกออกมาจาก asr.js (10 มิ.ย. 2026) เพื่อให้:
 *   1) เทสได้ด้วย node ตรง ๆ → ดู tools/selftest.js
 *   2) asr.js เหลือแต่เรื่องการยิง API อ่านง่ายขึ้น
 *
 * ลำดับการกรอง (สำคัญ — เรียกผ่าน sanitizeTranscript เสมอ):
 *   stripTimestamps → collapseLoops → stripStatusPhrase
 * แล้วค่อยเช็ค looksLikeHallucination เพื่อตัดสินใจ "ทิ้งทั้งชิ้น"
 *
 * ทุกกฎมาจากเหตุการณ์จริง (วันที่ในคอมเมนต์) — ก่อนแก้กฎใดให้รัน selftest ก่อนเสมอ
 * ========================================================================== */

/* ----- 1) ตัด timestamp หลอน -----
 * เสียงเพลง/เสียงแวดล้อมทำให้โมเดลเข้า "โหมดซับไตเติล" (เจอจริง 8 มิ.ย. ช่วง 11:00) */
function stripTimestamps(text) {
  let t = text;
  // โมเดลทวนหัวข้อจาก prompt เก่า (ตัดก่อน — บางทีเลขเวลาติดกับหัวข้อ)
  t = t.replace(/ข้อความที่ถอดได้:?/g, ' ');
  // 🆕 chain timestamp ต่อกันด้วย : ไม่มีช่องว่าง เช่น "00:00:00:01:00:02:..."
  //    (หลุดรอด filter เดิม — เจอในไฟล์จริง audio-10.md 8 มิ.ย. · ต้อง ≥3 กลุ่มกันชนคำพูดจริงอย่าง "10:30")
  t = t.replace(/(?:\d{1,2}:){3,}\d{0,2}/g, ' ');
  // รูปแบบซับไตเติล "00:00:01.200 --> 00:00:02.400"
  t = t.replace(/\d{1,2}:\d{2}(:\d{2})?([.,]\d{1,3})?\s*-->\s*(\d{1,2}:\d{2}(:\d{2})?([.,]\d{1,3})?)?/g, ' ');
  // เลขเวลาลอย ๆ "00:35" (ล้อมด้วยช่องว่างเท่านั้น — ไม่แตะคำพูดจริง)
  t = t.replace(/(^|\s)\d{1,2}:\d{2}(:\d{2})?([.,]\d{1,3})?(?=\s|$)/gm, ' ');
  t = t.replace(/[ \t]{2,}/g, ' ');
  return t.split('\n').map(s => s.trim()).filter(Boolean).join('\n');
}

/* ----- 2) ยุบลูป -----
 * flash-lite เจอเสียงหัวเราะ/เพลง/คำอุทานลาก ๆ จะถอดวนซ้ำไม่หยุด (เจอจริง 8 มิ.ย.)
 * ตัด 4 แบบ: อักษรเดียวรัว · คำซ้ำติดกัน · วลียาวซ้ำติดกัน · บรรทัดซ้ำติดกัน */
function collapseLoops(text) {
  let t = text;
  t = t.replace(/(.)\1{5,}/g, '$1$1');                // อักษรเดียวซ้ำ >5 → เหลือ 2 (เช่น ฮ่าๆๆๆๆๆ)
  t = t.replace(/(\S{1,40})(?:\s+\1){3,}/g, '$1$1');   // คำ/วลีซ้ำติดกัน ≥4 → เหลือ 2 (เก็บการย้ำเน้นปกติ)
  t = t.replace(/(.{4,60}?)(?:\s*\1){3,}/g, '$1$1');   // วลีใด ๆ ซ้ำ ≥4 → เหลือ 2 (ไทยไม่เว้นวรรค คำยาวได้ 20+ ตัว)
  const out = [];
  for (const ln of t.split('\n')) {                   // บรรทัดเดิมซ้ำติดกัน → เหลือ 1
    if (out.length && out[out.length - 1].trim() === ln.trim()) continue;
    out.push(ln);
  }
  return out.join('\n').trim();
}

/* ----- 3) ยุบ "เว้นวรรคทีละพยางค์" ของ Gemini -----
 * Gemini 3.1 บางชิ้นคืนข้อความเว้นวรรคทุกพยางค์ เช่น "นะ คะ แล้ว โอกาส ของ หนัง ไทย"
 * (เจอบ่อยมากในรันจริง 13 มิ.ย. งานสัมมนา 6 ชม. ~20-30% ของชิ้น) ทำให้ไฟล์อ่านยาก
 * วิธีจับ: ดูเฉพาะ "บรรทัดที่ถูกซอยพยางค์" (โทเคนไทยสั้น ๆ หลายตัว) แล้วค่อยยุบ
 *   - ห้ามยุบช่องว่างวลีปกติ (ไทยใช้ space คั่นวลี/ประโยค) → เช็คความหนาแน่นก่อน
 *   - คงช่องว่างรอบอังกฤษ/ตัวเลข (ยุบเฉพาะ ไทย␣ไทย ด้วย lookahead ไม่กินตัวหลัง) */
const THAI = '\\u0E00-\\u0E7F';
function collapseThaiSpaces(text) {
  if (!text || text.indexOf(' ') < 0) return text;
  const onlyThai = new RegExp(`^[${THAI}]+$`);
  const gap = new RegExp(`([${THAI}]) +(?=[${THAI}])`, 'g');
  return text.split('\n').map(line => {
    const thai = line.split(/\s+/).filter(t => onlyThai.test(t)); // โทเคนไทยล้วน
    if (thai.length < 6) return line;                              // สั้นไป—ไม่ใช่ซอยพยางค์
    const avg = thai.reduce((s, t) => s + t.length, 0) / thai.length;
    if (avg > 4) return line;                                      // คำยาว = วลีปกติ ไม่แตะ
    return line.replace(gap, '$1');                                // ซอยพยางค์ชัด → ยุบ
  }).join('\n');
}

/* ----- 4) กันโมเดลตอบประโยคบอกสถานะแทนค่าว่าง ----- */
function stripStatusPhrase(text) {
  if (text.length < 40 && /ไม่มีเสียง|ไม่ได้ยิน|เงียบ|no speech/i.test(text)) return '';
  return text;
}

/* ----- กันความลับหลุดลงไฟล์ (โดยเฉพาะ OCR หน้าจอ) -----
 * เจอจริง 13 มิ.ย.: เปิดหน้า openrouter.ai → OCR จับ API key เขียนลง screen-12.md (13 บรรทัด)
 * ลบ pattern ที่เป็นคีย์/โทเคนก่อนบันทึก — กันความลับ leak ลงไฟล์ lifelog */
function redactSecrets(text) {
  if (!text) return text;
  return text
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, 'sk-‹REDACTED›')          // OpenAI/OpenRouter/Anthropic
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, 'AIza‹REDACTED›')         // Google API key
    .replace(/\bBearer\s+[A-Za-z0-9._-]{20,}/gi, 'Bearer ‹REDACTED›'); // auth header
}

/* ----- รวมทุกตัวกรอง (ใช้ตัวนี้เสมอ — ลำดับสำคัญ) ----- */
function sanitizeTranscript(text) {
  return stripStatusPhrase(collapseThaiSpaces(collapseLoops(stripTimestamps(text))));
}

/* ----- ตรวจ "ของหลอน" — คืน true = ทิ้งทั้งชิ้น -----
 * เคสที่เจอจริง: ลูปจนชนเพดาน token · ทวน prompt กลับมา · timestamp ล้วน ·
 * ยีลด์ต่ำ (token เยอะแต่เนื้อนิดเดียว เช่น 880 tok → ข้อความ 10 ตัว — 8 มิ.ย.) */
function looksLikeHallucination(text, hitCeiling, outTokens = 0, seconds = 0) {
  if (hitCeiling) return true;
  if (!text) return false;
  if (/ถอดเสียงพูด|ห้ามใส่หัวข้อ|ห้ามทวน|เลขเวลา|timestamp|^กติกา|ข้อมูลอ้างอิง|ถ้อยคำก่อนหน้า/.test(text)) return true;
  const digitRatio = (text.replace(/[^0-9]/g, '').length) / Math.max(1, text.length);
  if (digitRatio > 0.5) return true;
  if (outTokens >= 200 && text.length < 50) return true;
  // 🆕 ความหนาแน่นเกินจริง (เจอจริง 11 มิ.ย.): เสียง 4.9s แต่ถอดได้ ~550 ตัว = โมเดล "แต่งเรื่อง"
  // จาก sttContext (ชื่อคน/ศัพท์ครบทุกคำ) — พูดไทยเร็วสุด ~15 ตัว/วิ · เกณฑ์ 35 ตัว/วิ เผื่อ 2 เท่ากว่า
  // อันตรายเป็นพิเศษเพราะ rolling context จะป้อนเรื่องปลอมให้ชิ้นถัดไปแต่งต่อเนื่องทั้งเซสชัน
  if (seconds > 0 && text.length > Math.max(60, seconds * 35)) return true;
  return false;
}

module.exports = {
  stripTimestamps, collapseLoops, collapseThaiSpaces, stripStatusPhrase,
  redactSecrets, sanitizeTranscript, looksLikeHallucination
};
