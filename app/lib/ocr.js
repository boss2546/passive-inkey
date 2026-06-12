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

/**
 * ส่งภาพ JPEG ไป OCR
 * @param {Buffer} jpegBuffer
 * @returns {Promise<string|null>} markdown หรือ null ถ้าไม่ได้ผล
 */
async function ocrImage(jpegBuffer) {
  try {
    const r = await fetch(CONFIG.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.apiKey },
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

    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ OCR API', r.status, t.slice(0, 140));
      return null;
    }
    const d = await r.json();
    const md = ((d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '').trim();
    log('✅ OCR ได้:', md ? `"${md.replace(/\s+/g, ' ').slice(0, 70)}"` : '(ไม่มีข้อความ)');
    return md || null;
  } catch (e) {
    log('❌ OCR ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

module.exports = { ocrImage };
