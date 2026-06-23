'use strict';
/* ============================================================================
 * lib/ocr.js — OCR ภาพหน้าจอผ่าน Typhoon OCR API (v1.5)
 * ----------------------------------------------------------------------------
 * endpoint แบบ chat completions + แนบรูป base64
 *   POST {baseUrl}/chat/completions
 * v1.5 คืน Markdown ตรง ๆ (ไม่ต้อง parse JSON)
 * ========================================================================== */

const { CONFIG, OCR_PROMPT } = require('../config');
const { log } = require('./logger');
const { redactSecrets } = require('./text-filters');

// สถานะที่ "ลองใหม่แล้วน่าจะหาย" (โหลดเกิน/ไทม์เอาต์/ล่มชั่วคราว) — ไม่รวม 429 (โควต้าจริง อย่ายิงซ้ำ)
const RETRYABLE = new Set([408, 500, 502, 503, 504]);
// บางครั้ง Typhoon ตอบ 200 แต่เนื้อหาเป็นข้อความ error (เจอจริง 13 มิ.ย.: "Error processing image: 503 UNAVAILABLE")
const ERR_BODY = /^Error processing image|UNAVAILABLE|model is overloaded|overloaded/i;

/** ยิง OCR 1 ครั้ง → คืน { md } สำเร็จ · { retry:true } ถ้าควรลองใหม่ · { md:null } ถ้าจบ (ไม่ลองต่อ) */
async function ocrOnce(jpegBuffer) {
  const ac = new AbortController();                                 // timeout กันค้าง (D · 13 มิ.ย.)
  const timer = setTimeout(() => ac.abort(), (CONFIG.requestTimeoutSec || 45) * 1000);
  try {
    const r = await fetch(CONFIG.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.apiKey },
      signal: ac.signal,
      body: JSON.stringify({
        model: CONFIG.ocrModel,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: OCR_PROMPT },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + jpegBuffer.toString('base64') } }
          ]
        }],
        // พารามิเตอร์แนะนำของ OCR v1.5
        max_tokens: 16384, temperature: 0.1, top_p: 0.6, repetition_penalty: 1.1
      })
    });
    clearTimeout(timer);                                            // ได้ response แล้ว เลิกจับเวลา
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ OCR API', r.status, t.slice(0, 140));
      return RETRYABLE.has(r.status) ? { retry: true } : { md: null };
    }
    const d = await r.json();
    let md = ((d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '').trim();
    if (md && ERR_BODY.test(md)) { log('⚠️ OCR ตอบ error ในเนื้อหา:', md.slice(0, 80)); return { retry: true }; }
    md = redactSecrets(md);                                          // 🔒 กันความลับหลุดลงไฟล์ (P0)
    log('✅ OCR ได้:', md ? `"${md.replace(/\s+/g, ' ').slice(0, 70)}"` : '(ไม่มีข้อความ)');
    return { md: md || null };
  } catch (e) {
    clearTimeout(timer);
    log('❌ OCR ผิดพลาด:', e && e.message ? e.message : e);          // รวม abort เมื่อ timeout
    return { retry: true };                                         // network/fetch/timeout → ลองใหม่
  }
}

/**
 * ส่งภาพ JPEG ไป OCR (ลองซ้ำ 1 ครั้งเมื่อโหลดเกิน/ไทม์เอาต์/เน็ตสะดุด — P3)
 * @param {Buffer} jpegBuffer
 * @returns {Promise<string|null>} markdown หรือ null ถ้าไม่ได้ผล
 */
async function ocrImage(jpegBuffer) {
  let res = await ocrOnce(jpegBuffer);
  if (res.retry) {
    await new Promise(r => setTimeout(r, 1500));                    // หน่วงสั้น ๆ ให้ฝั่งเซิร์ฟเวอร์หายใจ
    log('🔁 OCR ลองใหม่อีกครั้ง');
    res = await ocrOnce(jpegBuffer);
  }
  return res.md || null;
}

module.exports = { ocrImage };
