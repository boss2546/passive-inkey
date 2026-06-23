'use strict';
/* ============================================================================
 * lib/screen-recorder.js — จับหน้าจอเป็นช่วง ๆ แล้ว OCR "เฉพาะตอนจอเปลี่ยน"
 * ----------------------------------------------------------------------------
 * แนวคิด (ปรับความถี่อัตโนมัติ + ไม่ชน rate limit):
 *   1) จับภาพทุก CONFIG.screenCaptureSec วิ (ในเครื่อง = ฟรี)
 *   2) ทำ "ลายเซ็น" 32x32 เทา แล้วเทียบกับภาพที่ OCR ล่าสุด
 *   3) ส่ง OCR เมื่อ: ต่างพอ (>= threshold) หรือ นิ่งครบ heartbeat หรือ ภาพแรก
 *   4) คุมเพดาน CONFIG.ocrMaxPerMin ครั้ง/นาที (sliding window)
 * → จอนิ่ง = แทบไม่ยิง · จอเปลี่ยนเยอะ = ยิงถี่ขึ้นเอง · ไม่เกินโควตา API
 * ========================================================================== */

const { screen, desktopCapturer, systemPreferences } = require('electron');
const { CONFIG } = require('../config');
const { log } = require('./logger');
const { saveScreenshot, appendScreenText } = require('./storage');
const { ocrImage } = require('./ocr');

let on = false;            // กำลังจับหน้าจออยู่ไหม
let timer = null;          // ตัวจับเวลา
let lastSig = null;        // ลายเซ็นของภาพที่ OCR ล่าสุด
let pendingSig = null;     // ลายเซ็น "จอที่เพิ่งเปลี่ยนแต่ยังไม่นิ่ง" (รอจังหวะหน้า — C)
let lastOcrAt = 0;         // เวลาที่ OCR ครั้งล่าสุด (ms)
let ocrTimes = [];         // เวลาที่ยิง OCR ใน 60 วิล่าสุด (สำหรับคุม rate)
let onStateChange = () => {}; // callback แจ้งสถานะกลับ (main ใช้ส่งให้วิดเจ็ต)

/* ----- API ของโมดูล ----- */
function setStateListener(cb) { onStateChange = cb || (() => {}); }
function isOn() { return on; }

/* ----- ภายใน ----- */

// จับภาพหน้าจอหลัก ย่อให้ด้านยาวสุด ≤ maxDim → คืน NativeImage
// เรียก 2 ขนาด: เล็ก (probe เช็คจอเปลี่ยน — ทุก 3 วิ ต้องถูก) · ใหญ่ (ส่ง OCR — นาน ๆ ครั้ง)
async function captureThumbnail(maxDim) {
  const disp = screen.getPrimaryDisplay();
  const sf = disp.scaleFactor || 1;
  let w = Math.round(disp.size.width * sf);
  let h = Math.round(disp.size.height * sf);
  const longest = Math.max(w, h);
  if (longest > maxDim) {
    const s = maxDim / longest;
    w = Math.round(w * s); h = Math.round(h * s);
  }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
  return sources.length ? sources[0].thumbnail : null;
}

// ลายเซ็นภาพเล็ก 32x32 (ค่าความสว่างเทา) ไว้เทียบความต่างแบบเบา ๆ
function signature(img) {
  const buf = img.resize({ width: 32, height: 32 }).toBitmap(); // RGBA
  const g = new Uint8Array(32 * 32);
  for (let i = 0, j = 0; i < buf.length; i += 4, j++) {
    g[j] = (buf[i] * 0.299 + buf[i + 1] * 0.587 + buf[i + 2] * 0.114) | 0;
  }
  return g;
}

// คะแนนความต่างเฉลี่ย (0 = เหมือนกันเป๊ะ)
function diffScore(a, b) {
  if (!a || !b || a.length !== b.length) return 999;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

// ยัง OCR ได้ไหม (ไม่เกินเพดานต่อนาที)
function canOcrNow() {
  const now = Date.now();
  ocrTimes = ocrTimes.filter(t => now - t < 60000);
  return ocrTimes.length < CONFIG.ocrMaxPerMin;
}

// ทำงาน 1 รอบ (ทุก screenCaptureSec วิ) — แบบ 2 ขั้นประหยัด CPU/RAM:
//   ขั้น 1: จับภาพเล็ก (probe ~320px) เช็คว่าจอเปลี่ยนไหม — ของถูก ทำได้ทุก 3 วิ
//   ขั้น 2: เปลี่ยนจริงค่อยจับภาพใหญ่ (1800px) เพื่อเก็บ+OCR — ของแพง ทำเฉพาะจำเป็น
// (เดิมจับ 1800px ทุกรอบ = decode ภาพใหญ่ฟรี ๆ ทั้งวันแม้จอนิ่งสนิท)
async function tick() {
  try {
    const probe = await captureThumbnail(CONFIG.screenProbeDim || 320);
    if (!probe) return;
    const sig = signature(probe);
    const score = lastSig ? diffScore(sig, lastSig) : 999;
    const idleTooLong = (Date.now() - lastOcrAt) > CONFIG.ocrHeartbeatSec * 1000;
    const changed = score >= CONFIG.screenChangeThreshold;

    // ตัดสินใจว่าจะ OCR ไหม — "รอจอนิ่ง" (C · 13 มิ.ย.): จอเปลี่ยนแล้ว "รอให้นิ่ง 1 จังหวะ"
    // ก่อนค่อยจับ กันจับเฟรมระหว่างสลับหน้าต่าง/เลื่อนจอ (เบลอ/ซ้ำ) ที่ทำ OCR ชน 408/429/503
    let go = false;
    if (lastSig === null || idleTooLong) {
      go = true;                                                 // ภาพแรก / heartbeat จอนิ่งนาน → จับเลย
    } else if (changed) {
      if (!CONFIG.ocrStableWait) go = true;                      // ปิดโหมดรอนิ่ง = พฤติกรรมเดิม
      else if (pendingSig && diffScore(sig, pendingSig) < CONFIG.screenChangeThreshold) go = true; // นิ่งแล้ว
      else { pendingSig = sig; return; }                         // เพิ่งเปลี่ยน/ยังขยับ → รอจังหวะหน้า
    } else {
      return;                                                    // จอไม่เปลี่ยน + ยังไม่ถึง heartbeat → ข้าม
    }

    if (!canOcrNow()) { log(`⏳ ข้าม OCR (กัน rate limit ${CONFIG.ocrMaxPerMin}/นาที)`); return; }
    lastSig = sig; pendingSig = null;
    const full = await captureThumbnail(CONFIG.ocrImageDim);     // ภาพใหญ่เฉพาะตอนนี้
    if (!full) return;
    const jpg = full.toJPEG(80);
    saveScreenshot(jpg);
    ocrTimes.push(Date.now()); lastOcrAt = Date.now();
    log('🖼️ ส่ง OCR หน้าจอ', `${(jpg.length / 1024 | 0)}KB ...`);
    const md = await ocrImage(jpg);
    if (md) appendScreenText(md);
  } catch (e) {
    log('⚠️ จับภาพจอ error:', e && e.message ? e.message : e);
  }
}

/** เริ่มจับหน้าจอ */
function start() {
  if (on) return;
  on = true; lastSig = null; pendingSig = null; lastOcrAt = 0; ocrTimes = [];
  log(`🖥️ เริ่มจับหน้าจอ · เช็คทุก ${CONFIG.screenCaptureSec}s · OCR เมื่อจอเปลี่ยน (สูงสุด ${CONFIG.ocrMaxPerMin}/นาที)`);
  try {
    if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted')
      log('⚠️ ยังไม่ได้สิทธิ์ Screen Recording → System Settings > Privacy & Security > Screen Recording แล้วรันใหม่');
  } catch (e) {}
  timer = setInterval(tick, CONFIG.screenCaptureSec * 1000);
  onStateChange(true);
}

/** หยุดจับหน้าจอ */
function stop() {
  if (!on) return;
  on = false; clearInterval(timer); timer = null;
  log('🖥️ หยุดจับหน้าจอ');
  onStateChange(false);
}

module.exports = { start, stop, isOn, setStateListener };
