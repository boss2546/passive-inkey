'use strict';
/* ============================================================================
 * lib/asr.js — ถอดเสียงโหมดสด (แกนล้วน)
 * ----------------------------------------------------------------------------
 * เครื่องยนต์หลัก  : OpenRouter → Gemini 3.1 Flash Lite (เทสชนะ: นิ่ง+ไม่พลิกความหมาย)
 * เครื่องยนต์สำรอง : Typhoon ASR API (สลับให้เองเมื่อหลักล้มเหลว)
 * (ทางเลือก: 'gemini' ตรง · เลือกผ่าน CONFIG.asrEngine)
 *
 * แกนล้วน — ไม่มี glossary/บริบทต่อเนื่อง/ระบุผู้พูด/ข้ามเสียงเงียบ/ร่าง Apple
 * เหลือแค่: ส่งเสียง → ถอด → กรองของหลอน → คืนข้อความ
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { CONFIG } = require('../config');
const { log } = require('./logger');
const { sanitizeTranscript, looksLikeHallucination } = require('./text-filters');

/* ----- ตัวนับเงินสะสม (เก็บลงไฟล์ usage-cost.json — อยู่รอดข้ามการเปิดปิดแอป) ----- */
const COST_FILE = path.join(__dirname, '..', 'usage-cost.json');
const USD_THB = 36;                               // อัตราแลกโดยประมาณ (บาท/ดอลลาร์)
function addCost(usd) {
  let s = { date: '', todayUSD: 0, totalUSD: 0, calls: 0 };
  try { s = JSON.parse(fs.readFileSync(COST_FILE, 'utf8')); } catch (e) {}
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD ตามเครื่อง
  if (s.date !== today) { s.date = today; s.todayUSD = 0; }   // ขึ้นวันใหม่ = รีเซ็ตยอดวันนี้
  s.todayUSD += usd; s.totalUSD += usd; s.calls = (s.calls || 0) + 1;
  try { fs.writeFileSync(COST_FILE, JSON.stringify(s)); } catch (e) {}
  return s;
}

/* ----- prompt ถอดเสียง (ใช้ร่วม OpenRouter + Gemini ตรง) ----- */
const STT_PROMPT = `ถอดเสียงพูดภาษาไทย (อาจมีอังกฤษปน) ในไฟล์เสียงนี้แบบคำต่อคำ
กติกา:
- ตอบเฉพาะถ้อยคำที่พูดเท่านั้น ห้ามใส่หัวข้อ คำอธิบาย เลขเวลา timestamp หรือรูปแบบซับไตเติล
- ห้ามทวนข้อความคำสั่งนี้กลับมาในคำตอบ
- พยายามถอดให้ครบที่สุด แม้เสียงไม่ชัดให้เลือกคำใกล้เคียงที่สุดที่ได้ยิน
- คำภาษาอังกฤษเขียนเป็นภาษาอังกฤษ
- ถ้าไม่มีเสียงพูดเลย (เงียบ/เพลง/เสียงแวดล้อม) ให้ตอบค่าว่างเปล่าเท่านั้น
- ห้ามแต่งประโยคขึ้นเองเด็ดขาด — ไม่ได้ยินชัดก็อย่าเดาเป็นเรื่องราว`;

/* ----- เครื่องยนต์หลัก: OpenRouter → Gemini (OpenAI format) ----- */
async function transcribeWithOpenRouter(bytes) {
  log('🎧 กำลังถอดเสียง (OpenRouter/Gemini)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    // เพดาน token: พูดจริง 30s ~ median 37, p90 182 tok · ตั้ง ~seconds×16 (พื้น 80)
    // ทะลุเพดาน = ลูปหลอน → ตัวกรองทิ้งทั้งชิ้น
    const seconds = bytes.length / 32000;
    const cap = Math.min(700, Math.max(80, Math.round(seconds * 16)));
    const r = await fetch(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
      body: JSON.stringify({
        model: CONFIG.openrouterModel,
        messages: [{ role: 'user', content: [
          { type: 'text', text: STT_PROMPT },
          { type: 'input_audio', input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' } }
        ] }],
        temperature: 0,            // 0 = หลอนน้อยสุด
        max_tokens: cap,
        usage: { include: true },   // ขอ "ค่าใช้จ่ายจริง" กลับมาด้วย (USD ต่อรอบ)
        ...(CONFIG.openrouterReasoning ? { reasoning: CONFIG.openrouterReasoning } : {}), // ปิด thinking
        provider: { order: CONFIG.openrouterProviders, allow_fallbacks: true } // ฟรีก่อน → เครดิต
      })
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ OpenRouter STT', r.status, t.slice(0, 140));
      return null;
    }
    const d = await r.json();
    const rawText = (d.choices?.[0]?.message?.content || '').trim();
    const outTokens = d.usage?.completion_tokens || 0;
    const usd = d.usage?.cost || 0;               // ฟรี (BYOK) = 0 · เครดิต = ราคาจริง
    const hitCeiling = outTokens >= cap - 10;
    let text = sanitizeTranscript(rawText);

    // ทิ้งของหลอน (ลูปชนเพดาน / ทวน prompt / timestamp ล้วน / ยีลด์ต่ำ / แต่งเรื่องแน่นเกินจริง)
    if (looksLikeHallucination(text || rawText, hitCeiling, outTokens, seconds)) {
      log(`🚫 ทิ้งชิ้นนี้ — โมเดลหลอน${hitCeiling ? ' (ลูปชนเพดาน ' + outTokens + ' tok)' : ''} เสียง ${seconds.toFixed(0)}s`);
      text = '';
    }

    // บันทึก + รายงานเงินสะสม
    const c = addCost(usd);
    const free = usd === 0 ? ' (ฟรี)' : '';
    log(`💰 รอบนี้ ฿${(usd * USD_THB).toFixed(3)}${free} · วันนี้ ฿${(c.todayUSD * USD_THB).toFixed(2)} · สะสม ฿${(c.totalUSD * USD_THB).toFixed(2)} (${c.calls} ครั้ง)`);
    log(`✅ ถอดได้ (OpenRouter ${Date.now() - t0}ms · ${outTokens} tok):`);
    log(text ? `   "${text}"` : '   (ไม่มีข้อความ — เสียงเงียบ/ไม่ชัด)');
    return { text };
  } catch (e) {
    log('❌ OpenRouter STT ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

/* ----- ทางเลือก: Gemini ตรง (ใช้เมื่อ asrEngine='gemini') ----- */
async function transcribeWithGemini(bytes) {
  log('🎧 กำลังถอดเสียง (Gemini ตรง)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    const seconds = bytes.length / 32000;
    const r = await fetch(`${CONFIG.geminiBaseUrl}/${CONFIG.geminiSttModel}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CONFIG.geminiApiKey },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: STT_PROMPT },
          { inline_data: { mime_type: 'audio/wav', data: Buffer.from(bytes).toString('base64') } }
        ] }],
        generationConfig: { temperature: 0 }
      })
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ Gemini STT', r.status, t.slice(0, 140));
      return null;
    }
    const d = await r.json();
    let text = (d.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '').trim();
    const gTokens = d.usageMetadata?.candidatesTokenCount || 0;
    text = sanitizeTranscript(text);
    if (looksLikeHallucination(text, false, gTokens, seconds)) text = '';
    log(`✅ ถอดได้ (Gemini ${Date.now() - t0}ms):`, text ? `"${text}"` : '(ไม่มีข้อความ)');
    return { text };
  } catch (e) {
    log('❌ Gemini STT ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

/* ----- เครื่องยนต์สำรอง: Typhoon ASR API ----- */
async function transcribeWithTyphoon(bytes) {
  log('🎧 กำลังถอดเสียง (Typhoon API)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from(bytes)], { type: 'audio/wav' }), 'chunk.wav');
    fd.append('model', CONFIG.model);
    const r = await fetch(CONFIG.baseUrl.replace(/\/$/, '') + '/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + CONFIG.apiKey },
      body: fd
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ Typhoon ASR API', r.status, t.slice(0, 140));
      return { error: 'HTTP ' + r.status + ' ' + t.slice(0, 160) };
    }
    const d = await r.json();
    const text = (d.text || d.transcription || '').trim();
    log('✅ ถอดได้ (Typhoon):', text ? `"${text.slice(0, 70)}"` : '(ไม่มีข้อความ)');
    return { text };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    log('❌ Typhoon ASR ผิดพลาด:', msg);
    return { error: msg };
  }
}

/* ----- เลือกเครื่องยนต์ + fallback อัตโนมัติ ----- */
/**
 * ถอดเสียง 1 ชิ้น
 * @param {Uint8Array} bytes - ข้อมูล WAV
 * @returns {Promise<{text?:string, error?:string}>}
 */
async function transcribeAudio(bytes) {
  // ทางเลือก Gemini ตรง
  if (CONFIG.asrEngine === 'gemini') {
    const r = await transcribeWithGemini(bytes);
    if (r) return r;
    log('↩️ Gemini ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (สำรอง)');
    return transcribeWithTyphoon(bytes);
  }
  // ค่าเริ่ม: OpenRouter → Gemini 3.1 Flash Lite (สำรองด้วย Typhoon)
  if (CONFIG.asrEngine === 'openrouter') {
    const r = await transcribeWithOpenRouter(bytes);
    if (r) return r;
    log('↩️ OpenRouter ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (สำรอง)');
    return transcribeWithTyphoon(bytes);
  }
  // asrEngine='typhoon' หรืออื่น ๆ
  return transcribeWithTyphoon(bytes);
}

module.exports = { transcribeAudio };
