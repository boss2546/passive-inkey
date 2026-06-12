'use strict';
/* ============================================================================
 * lib/asr.js — ถอดเสียงโหมดสด (4 เครื่องยนต์ + fallback อัตโนมัติ)
 * ----------------------------------------------------------------------------
 * เครื่องยนต์หลัก  : OpenRouter → Gemini 3 Flash Preview (เทสชนะ 8/8 · 9 มิ.ย. 2026)
 *                   ฟรีก่อน (BYOK) → เครดิต · จับชื่อคนจากบริบทได้
 * ทางเลือกอื่น     : 'gemini' ตรง (รอปลดเครดิต Google) · 'apple' hear (ฟรีในเครื่อง)
 * เครื่องยนต์สำรอง : Typhoon ASR API (สลับให้เองเสมอเมื่อหลักล้มเหลว)
 * เลือกผ่าน CONFIG.asrEngine: 'openrouter' | 'gemini' | 'apple' | 'typhoon'
 *
 * หมายเหตุสิทธิ์: ครั้งแรกที่ hear ถูกเรียกจากแอป macOS จะขอสิทธิ์
 * "Speech Recognition" ให้กับแอป (Electron) — ต้องกดอนุญาต
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { CONFIG } = require('../config');
const { log } = require('./logger');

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

/* ----- เครื่องยนต์ 1: Apple hear (on-device) ----- */

function hearAvailable() {
  try { return fs.existsSync(CONFIG.hearPath); } catch (e) { return false; }
}

/**
 * ถอดด้วย Apple hear จากไฟล์ wav ที่บันทึกไว้แล้ว
 * @returns {Promise<{text:string}|null>} null = ล้มเหลว (ให้ fallback)
 */
function transcribeWithApple(wavPath) {
  return new Promise((resolve) => {
    const args = [];
    if (CONFIG.hearOnDevice) args.push('-d');
    args.push('-l', CONFIG.hearLocale, '-i', wavPath);
    const t0 = Date.now();
    const ms = (CONFIG.hearTimeoutSec || 12) * 1000;   // เพดานเวลา (กันค้าง — เดิม 180s นานเกิน)
    execFile(CONFIG.hearPath, args, { timeout: ms, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || err);
        // แยกเคส "ไม่มีเสียงพูด" (VAD ของ Apple) ออกจากความผิดพลาดทางเทคนิค
        if (/No speech detected|Code=1110/i.test(msg)) {
          log('🔇 Apple: ไม่พบเสียงพูดในชิ้นนี้ (น่าจะเงียบ)');
          return resolve({ noSpeech: true });
        }
        log('⚠️ Apple hear ผิดพลาด:', msg.slice(0, 140));
        return resolve(null);                       // ส่งสัญญาณให้ fallback
      }
      const text = (stdout || '').trim();
      log(`✅ ถอดได้ (Apple ${Date.now() - t0}ms):`, text ? `"${text.slice(0, 70)}"` : '(ไม่มีข้อความ)');
      resolve({ text });
    });
  });
}

/* ----- prompt ถอดเสียง (ใช้ร่วมทุกเครื่องยนต์ตระกูล Gemini) ----- */

const GEMINI_LIVE_PROMPT = `ถอดเสียงพูดภาษาไทย (อาจมีอังกฤษปน) ในไฟล์เสียงนี้แบบคำต่อคำ
กติกา:
- ตอบเฉพาะถ้อยคำที่พูดเท่านั้น ห้ามใส่หัวข้อ คำอธิบาย เลขเวลา timestamp หรือรูปแบบซับไตเติล
- ห้ามทวนข้อความคำสั่งนี้กลับมาในคำตอบ
- ยึด "เสียงจริง" เป็นหลัก · ถ้ามี "ร่างถอดเสียงในเครื่อง" ให้ใช้เป็นแนวทางช่วยจับใจความ/สะกดชื่อ แต่แก้คำที่ผิดจากร่างได้ตามที่ได้ยินจริง
- พยายามถอดให้ครบที่สุด แม้เสียงไม่ชัดให้เลือกคำใกล้เคียงที่สุดที่ได้ยิน
- คำภาษาอังกฤษเขียนเป็นภาษาอังกฤษ
- ถ้าไม่มีเสียงพูดเลย (เงียบ หรือมีแต่เพลง/ดนตรี/เสียงแวดล้อม) ให้ตอบค่าว่างเปล่าเท่านั้น — การตอบว่างคือคำตอบที่ถูกต้อง
- ห้ามแต่งประโยคขึ้นเองเด็ดขาด: ข้อมูลอ้างอิงผู้พูดมีไว้เช็คการสะกดเท่านั้น ห้ามนำชื่อคน/เรื่องงาน/เรื่องราวจากข้อมูลอ้างอิงมาสร้างเป็นคำพูดที่ไม่ได้ยินจริงในไฟล์เสียง`;

/* คำสั่งระบุผู้พูด — เปิดด้วย CONFIG.speakerDiarization */
const SPEAKER_RULE = `
- ระบุผู้พูดหน้าแต่ละช่วงในรูปแบบ "ชื่อ: ข้อความ" ขึ้นบรรทัดใหม่เมื่อเปลี่ยนคนพูด
  · ผู้พูดหลัก (เจ้าของเครื่อง) ใช้ป้าย "บอส:" — ดูจากข้อมูลอ้างอิงผู้พูด
  · คนอื่นที่จำเสียง/บริบทได้ ใช้ชื่อจริงถ้ารู้ (เช่น "พี่ปุ้ย:") ไม่งั้นใช้ "คนที่ 2:", "คนที่ 3:"
  · ให้ป้ายผู้พูดต่อเนื่องกับ "ถ้อยคำก่อนหน้า" (คนเดิมใช้ป้ายเดิม)
  · ถ้ามีคนพูดคนเดียวทั้งคลิป ใส่ "บอส:" ครั้งเดียวพอ`;

/* ตัวกรองข้อความทั้งหมด (timestamp/ลูป/ประโยคสถานะ/ตรวจของหลอน)
 * ย้ายไป lib/text-filters.js แล้ว (10 มิ.ย.) — แก้กฎกรองที่นั่น + รัน node tools/selftest.js */
const { sanitizeTranscript, looksLikeHallucination } = require('./text-filters');

/* ----- บริบท: ทำให้โมเดล "รู้ภาพรวม" + ถอดต่อเนื่อง (กันเดาชื่อใหม่ทุกชิ้น) ----- */
let lastGoodText = '';     // ข้อความดีรอบล่าสุด (ใช้เป็นบริบทต่อเนื่องของชิ้นถัดไป)

function buildLivePrompt(draftText) {
  let pre = '';
  if (CONFIG.sttContextEnabled && CONFIG.sttContext) {
    pre += '== ข้อมูลอ้างอิงผู้พูด (ใช้เพื่อสะกดชื่อ/ศัพท์ให้ถูกเท่านั้น ห้ามเติมคำที่ไม่ได้พูด) ==\n'
         + CONFIG.sttContext + '\n\n';
  }
  if (CONFIG.sttRollingContext && lastGoodText) {
    const tail = lastGoodText.replace(/\s+/g, ' ').slice(-(CONFIG.sttRollingChars || 180));
    pre += '== ถ้อยคำก่อนหน้า (พูดต่อเนื่องมา ใช้เป็นบริบทเท่านั้น ห้ามถอดซ้ำ) ==\n…' + tail + '\n\n';
  }
  if (draftText && draftText.trim()) {
    pre += '== ร่างถอดเสียงในเครื่อง (Apple · อาจมีคำผิด/ขาด ใช้เป็นแนวทาง ไม่ใช่คำตอบสุดท้าย) ==\n'
         + draftText.trim() + '\n\n';
  }
  return pre + GEMINI_LIVE_PROMPT + (CONFIG.speakerDiarization ? SPEAKER_RULE : '');
}

/* ----- เครื่องยนต์ 2a: OpenRouter → Gemini (OpenAI format — ตัวหลักปัจจุบัน) ----- */

/**
 * ถอดผ่าน OpenRouter (input_audio base64) + ตัวกันลูป
 * @returns {Promise<{text:string}|null>} null = ล้มเหลว (ให้ fallback)
 */
async function transcribeWithOpenRouter(bytes, draftText, appleNoSpeech) {
  log('🎧 กำลังถอดเสียง (OpenRouter/Gemini)', `${(bytes.length / 1024 | 0)}KB ...`
    + (draftText ? ` · มีร่าง Apple ${draftText.length} ตัว` : ''));
  try {
    const t0 = Date.now();
    // เพดาน token: วัดจริง 8 มิ.ย. — พูดจริง 30s ใช้ median 37, p90 182, สูงสุด ~182 tok
    // ตั้ง ~seconds×16 (30s≈480) = เผื่อพูดเร็ว 2.5 เท่า แต่ยังตัดลูป/เรื่องแต่งไว
    // (พื้น 80 ไม่ใช่ 400 — ชิ้นสั้น 5s เคยได้เพดาน 400 เปิดช่องให้โมเดลแต่งเรื่องยาว ๆ — เจอจริง 11 มิ.ย.)
    const seconds = bytes.length / 32000;
    const cap = Math.min(700, Math.max(80, Math.round(seconds * 16)));
    const r = await fetch(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
      body: JSON.stringify({
        model: CONFIG.openrouterModel,
        messages: [{ role: 'user', content: [
          { type: 'text', text: buildLivePrompt(draftText) },   // บริบท (ภาพรวม + ต่อเนื่อง + ร่าง Apple) + คำสั่ง
          { type: 'input_audio', input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' } }
        ] }],
        temperature: 0,            // 0 = หลอนน้อยสุด (เสียงไม่ชัดจะไม่มั่ว)
        max_tokens: cap,
        usage: { include: true },   // ขอ "ค่าใช้จ่ายจริง" กลับมาด้วย (USD ต่อรอบ)
        ...(CONFIG.openrouterReasoning ? { reasoning: CONFIG.openrouterReasoning } : {}), // ปิด thinking (กัน Gemini 3 พ่นความคิด)
        // เส้นทางผู้ให้บริการ: AI Studio (BYOK ฟรี) ก่อน → หมดโควต้าค่อยไป Vertex (เครดิต)
        provider: { order: CONFIG.openrouterProviders, allow_fallbacks: true }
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

    // ── ทิ้งของหลอน (ลูปชนเพดาน / ทวน prompt / timestamp ล้วน / ยีลด์ต่ำ / แต่งเรื่องหนาแน่นเกินจริง) ──
    if (looksLikeHallucination(text || rawText, hitCeiling, outTokens, seconds)) {
      log(`🚫 ทิ้งชิ้นนี้ — โมเดลหลอน${hitCeiling ? ' (ลูปชนเพดาน ' + outTokens + ' tok)' : ''} เสียง ${seconds.toFixed(0)}s`);
      lastGoodText = '';   // ล้างบริบทต่อเนื่อง — กันเรื่องปลอม/ขยะลามไปชิ้นถัดไป (เจอจริง 11 มิ.ย.)
      text = '';
    } else if (appleNoSpeech && text.length < 25) {
      // Apple ยืนยันว่าเงียบ + Google ได้คำสั้นทั่วไป (เช่น "สวัสดีครับ") = หลอนจากความเงียบ → ทิ้ง
      log(`🔇 ทิ้ง — Apple ว่าเงียบ แต่ Google เดาคำสั้น "${text}" (หลอนจากความเงียบ)`);
      text = '';
    } else if (text) {
      lastGoodText = text;        // เก็บเป็นบริบทต่อเนื่องให้ชิ้นถัดไป
    }

    // ── บันทึก + รายงานเงินสะสม ──
    const c = addCost(usd);
    const free = usd === 0 ? ' (ฟรี)' : '';
    log(`💰 รอบนี้ ฿${(usd * USD_THB).toFixed(3)}${free} · วันนี้ ฿${(c.todayUSD * USD_THB).toFixed(2)} · สะสม ฿${(c.totalUSD * USD_THB).toFixed(2)} (${c.calls} ครั้ง)`);
    log(`✅ ถอดได้ (OpenRouter ${Date.now() - t0}ms · ${outTokens} tok):`);
    log(text ? `   "${text}"` : '   (ไม่มีข้อความ — เสียงเงียบ/ไม่ชัด)');   // โชว์ข้อความเต็ม
    return { text };
  } catch (e) {
    log('❌ OpenRouter STT ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

/* ----- เครื่องยนต์ 2b: Gemini ตรง (สำรอง — บิล Google ปิดอยู่) ----- */

/**
 * ถอดด้วย Gemini (inline base64)
 * @returns {Promise<{text:string}|null>} null = ล้มเหลว (ให้ fallback)
 */
async function transcribeWithGemini(bytes) {
  log('🎧 กำลังถอดเสียง (Gemini)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    const seconds = bytes.length / 32000;
    const r = await fetch(`${CONFIG.geminiBaseUrl}/${CONFIG.geminiSttModel}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CONFIG.geminiApiKey },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: buildLivePrompt() },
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
    if (looksLikeHallucination(text, false, gTokens, seconds)) { text = ''; lastGoodText = ''; }
    else if (text) lastGoodText = text;
    log(`✅ ถอดได้ (Gemini ${Date.now() - t0}ms):`, text ? `"${text}"` : '(ไม่มีข้อความ)');
    return { text };
  } catch (e) {
    log('❌ Gemini STT ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

/* ----- เครื่องยนต์ 3: Typhoon ASR API (fallback) ----- */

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

/* ----- ตัวเลือกเครื่องยนต์ + fallback ----- */

/**
 * ถอดเสียง 1 ชิ้น
 * @param {Uint8Array} bytes   - ข้อมูล WAV (ใช้กับ Typhoon)
 * @param {string|null} wavPath - path ไฟล์ที่ storage บันทึกแล้ว (ใช้กับ Apple)
 * @returns {Promise<{text?:string, error?:string}>}
 */
async function transcribeAudio(bytes, wavPath) {
  const seconds = bytes.length / 32000;       // WAV 16kHz 16-bit mono = 32,000 ไบต์/วินาที

  /* ── โหมด OpenRouter: Gemini ผ่าน OpenRouter (ตัวหลักปัจจุบัน — เติมเงินตามใช้) ── */
  if (CONFIG.asrEngine === 'openrouter') {
    // 🆕 ขั้นแรก: Apple ถอดในเครื่อง (ฟรี) → ใช้เป็น "ร่าง" ส่งไปช่วย Flash-Lite
    let draft = '', appleNoSpeech = false;
    if (CONFIG.appleDraftAssist && wavPath && hearAvailable()) {
      const a = await transcribeWithApple(wavPath);
      if (a && a.text) { draft = a.text; log(`📝 ร่าง Apple: "${draft.slice(0, 60)}..."`); }
      else if (a && a.noSpeech) appleNoSpeech = true;   // Apple ยืนยันเงียบ
    }
    const r = await transcribeWithOpenRouter(bytes, draft, appleNoSpeech);
    if (r) return r;
    log('↩️ OpenRouter ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (fallback)');
    return transcribeWithTyphoon(bytes);
  }

  /* ── โหมด Gemini ตรง: คุณภาพดีสุด (ใช้ได้เมื่อบิล Google เปิด) ── */
  if (CONFIG.asrEngine === 'gemini') {
    const r = await transcribeWithGemini(bytes);
    if (r) return r;
    log('↩️ Gemini ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (fallback)');
    return transcribeWithTyphoon(bytes);
  }

  /* ── โหมด Apple: ฟรีในเครื่อง (สลับกลับได้ที่ config.asrEngine) ── */
  if (CONFIG.asrEngine === 'apple') {
    if (wavPath && hearAvailable()) {
      log('🎧 กำลังถอดเสียง (Apple on-device)...');
      const r = await transcribeWithApple(wavPath);
      if (r) {
        // ── coverage fallback: Apple ชอบ "ข้ามท่อนไม่ชัดเงียบ ๆ" ──
        // ถ้าได้ข้อความสั้นผิดปกติเทียบความยาวเสียง → ลอง Typhoon เสริม เลือกผลที่ครบกว่า
        const minChars = seconds * (CONFIG.minCharsPerSec || 1);
        const tooShort = (r.text || '').length < minChars;
        if (!tooShort || !CONFIG.coverageFallback) return r;

        log(`🪶 Apple ได้สั้นผิดปกติ (${(r.text || '').length} ตัวอักษรจากเสียง ${seconds.toFixed(0)}s) → ลอง Typhoon เสริม`);
        const t = await transcribeWithTyphoon(bytes);
        if (t.text && t.text.length > (r.text || '').length) {
          log('↪️ ใช้ผล Typhoon รอบนี้ (เก็บเนื้อหาได้ครบกว่า)');
          return t;
        }
        return r;
      }
      log('↩️ Apple ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (fallback)');
    } else {
      log(`↩️ ไม่พบ hear ที่ ${CONFIG.hearPath} → ใช้ Typhoon API แทน`);
    }
  }
  return transcribeWithTyphoon(bytes);
}

module.exports = { transcribeAudio };
