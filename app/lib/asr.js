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

/* ----- ยิง fetch แบบมี timeout (กันค้าง — เจอจริง 50s บล็อกคิวถอดทั้งสาย 13 มิ.ย.) -----
 * ครบเวลา → abort → throw → caller จับ → สลับ engine/เข้าคิวถอดซ้ำ (P1) แทนการค้างทั้งคิว
 * เขียนแบบ .finally (ไม่ใช้ await fetch) เพื่อไม่ให้ตัวมันเองโดน wrap ซ้ำ */
function fetchT(url, opts) {
  const ms = (CONFIG.requestTimeoutSec || 45) * 1000;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  return fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(timer));
}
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

// ประกอบ prompt: ฐาน + (รายชื่อผู้พูดถ้าเปิด identifySpeakers) + (บริบทช่วงก่อนถ้ามี)
// กันหลอน: ย้ำว่าบริบทใช้ต่อเนื่องเท่านั้น ห้ามถอดซ้ำ/แต่งต่อ · ระบุผู้พูดเฉพาะที่พอเดาได้ ห้ามเดามั่ว
function promptWithContext(prevContext) {
  let p = STT_PROMPT;
  if (CONFIG.identifySpeakers && Array.isArray(CONFIG.people) && CONFIG.people.length) {
    const list = CONFIG.people.map(x => `  - ${x.name}: ${x.note || ''}`).join('\n');
    p += `\n\nผู้พูดที่อาจปรากฏ — ถ้า "พอเดาได้" จากน้ำเสียง/บทบาท ให้ใส่ชื่อนำหน้าประโยค เช่น "บอส: ..." (ไม่แน่ใจไม่ต้องใส่ ห้ามเดามั่ว):\n${list}\n  • เสียงที่ดัง/ชัดที่สุดมักเป็น "บอส" (เจ้าของเครื่องอัด)`;
  }
  if (prevContext) {
    p += `\n\nบริบท (ข้อความที่ "เพิ่งถอดไปก่อนหน้านี้" ใช้ต่อเนื่องเท่านั้น — ห้ามถอดซ้ำ ห้ามแต่งต่อ ถอดเฉพาะเสียงในไฟล์นี้):\n"${prevContext}"`;
  }
  return p;
}

/* ----- ทริค 2: โหมด "มีโครงสร้าง" — สั่งตอบเป็น JSON รายการช่วงพูด → กันโมเดลร่ายยาววนลูป ----- */
function structuredPrompt(prevContext) {
  const ppl = (CONFIG.identifySpeakers && Array.isArray(CONFIG.people) && CONFIG.people.length)
    ? 'ผู้พูดที่อาจปรากฏ (เดาจากเสียง/บทบาท): ' + CONFIG.people.map(p => `${p.name}(${p.note || ''})`).join(', ') + '\n'
    : '';
  const ctx = prevContext ? `บทสนทนาก่อนหน้า (อ้างอิงให้พูดต่อเนื่องเท่านั้น — ห้ามนำกลับมาตอบซ้ำเด็ดขาด): "${prevContext}"\n` : '';
  return `ถอดเสียงพูดภาษาไทย (อาจมีอังกฤษปน) ในไฟล์นี้แบบคำต่อคำ พร้อมแยกผู้พูด
${ppl}${ctx}ตอบกลับเป็น JSON อย่างเดียวเท่านั้น ห้ามมีข้อความอื่นนอก JSON ห้ามมี markdown fence
รูปแบบ: {"turns":[{"spk":"ชื่อผู้พูดถ้าเดาได้ ไม่งั้นใส่ ?","text":"ข้อความที่พูด"}]}
กติกา:
- ถอดเฉพาะเสียงพูด "ที่ได้ยินจริงในไฟล์นี้เท่านั้น" ห้ามแต่งเติม ห้ามพูดท่อนเดิมซ้ำวนไปมา
- ⚠️ ถ้าไฟล์นี้เงียบ/ไม่มีคนพูด/มีแต่เสียงแวดล้อม ให้ตอบ {"turns":[]} เท่านั้น "ห้ามเอาบทสนทนาก่อนหน้ามาตอบซ้ำเด็ดขาด"
- แบ่ง turn ใหม่ทุกครั้งที่เปลี่ยนคนพูด · คำอังกฤษเขียนเป็นอังกฤษ`;
}

// ดึง JSON จากคำตอบ (เผื่อมี fence / ถูกตัดท้ายเพราะชนเพดาน → ซ่อมให้ parse ได้)
function extractJson(content) {
  if (!content) return null;
  const s = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i === -1 || j === -1 || j < i) return null;
  const body = s.slice(i, j + 1);
  try { return JSON.parse(body); } catch (e) {}
  for (const tail of [']}', '}', ']}}', '"}]}']) { try { return JSON.parse(body + tail); } catch (e) {} }
  return null;
}

// แปลงคำตอบ JSON → ข้อความ "ชื่อ: ข้อความ" ต่อบรรทัด (parse ไม่ได้ → คืนข้อความดิบ ไม่เสียเนื้อหา)
function formatStructured(content) {
  const jo = extractJson(content);
  if (!jo || !Array.isArray(jo.turns)) return content;
  return jo.turns
    .filter(t => t && (t.text || '').toString().trim())
    .map(t => (t.spk && String(t.spk).trim() && t.spk !== '?' ? String(t.spk).trim() + ': ' : '') + String(t.text).trim())
    .join('\n');
}

/* ----- เครื่องยนต์หลัก: OpenRouter → Gemini (OpenAI format) ----- */
async function transcribeWithOpenRouter(bytes, prevContext) {
  log('🎧 กำลังถอดเสียง (OpenRouter/Gemini)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    // เพดาน token: พูดจริง 30s ~ median 37, p90 182 tok · ตั้ง ~seconds×16 (พื้น 80)
    // ทะลุเพดาน = ลูปหลอน → ตัวกรองทิ้งทั้งชิ้น
    const seconds = (bytes.length - 44) / ((CONFIG.audioSampleRate || 16000) * 2); // หักเฮดเดอร์ WAV · ตาม sample rate จริง
    const sp = CONFIG.structuredTranscript;                     // ทริค 2 เปิดอยู่ไหม
    const cap = Math.min(sp ? 1500 : 1000, Math.max(80, Math.round(seconds * (sp ? 24 : 16)))); // เพดานกันลูป · โหมดโครงสร้างเผื่อ JSON overhead
    const r = await fetchT(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
      body: JSON.stringify({
        model: CONFIG.openrouterModel,
        messages: [{ role: 'user', content: [
          { type: 'text', text: sp ? structuredPrompt(prevContext) : promptWithContext(prevContext) },
          { type: 'input_audio', input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' } }
        ] }],
        temperature: 0,            // 0 = หลอนน้อยสุด
        max_tokens: cap,
        usage: { include: true },   // ขอ "ค่าใช้จ่ายจริง" กลับมาด้วย (USD ต่อรอบ)
        ...(CONFIG.openrouterReasoning ? { reasoning: CONFIG.openrouterReasoning } : {}), // ปิด thinking
        // 🆓 freeOnly:true = ใช้เฉพาะ key ฟรี ห้ามเด้งไปช่องจ่ายเงิน (ชนลิมิต→fail→Typhoon/คิวถอดซ้ำ ไม่เสียเงิน)
        provider: CONFIG.freeOnly
          ? { only: ['google-ai-studio'], allow_fallbacks: false }
          : { order: CONFIG.openrouterProviders, allow_fallbacks: true } // ปกติ: ฟรีก่อน → ค่อยกินเครดิต
      })
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ OpenRouter STT', r.status, t.slice(0, 140));
      return null;
    }
    const d = await r.json();
    const content = (d.choices?.[0]?.message?.content || '').trim();
    const rawText = sp ? formatStructured(content) : content;     // โหมดโครงสร้าง: JSON → "ชื่อ: ข้อความ"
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
async function transcribeWithGemini(bytes, prevContext) {
  log('🎧 กำลังถอดเสียง (Gemini ตรง)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    const seconds = (bytes.length - 44) / ((CONFIG.audioSampleRate || 16000) * 2); // หักเฮดเดอร์ WAV · ตาม sample rate จริง
    const r = await fetchT(`${CONFIG.geminiBaseUrl}/${CONFIG.geminiSttModel}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CONFIG.geminiApiKey },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: promptWithContext(prevContext) },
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
    const r = await fetchT(CONFIG.baseUrl.replace(/\/$/, '') + '/audio/transcriptions', {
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

/* ----- Chirp 3: ASR เฉพาะทาง (OpenRouter STT endpoint /audio/transcriptions · เสียเงิน · ถอดตรง ไม่หลอนแบบ LLM) ----- */
async function transcribeWithChirp(bytes) {
  log('🎧 กำลังถอดเสียง (Chirp 3 ASR)', `${(bytes.length / 1024 | 0)}KB ...`);
  try {
    const t0 = Date.now();
    const r = await fetchT(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/audio/transcriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
      body: JSON.stringify({
        model: CONFIG.chirpModel || 'google/chirp-3',
        input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' },
        language: 'th',          // ภาษาไทย (Chirp รองรับ multilingual · ระบุช่วยแม่นขึ้น)
        temperature: 0
      })
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      log('❌ Chirp STT', r.status, t.slice(0, 160));   // 402/403 = เครดิตไม่พอ/ยังไม่เปิดจ่าย
      return null;
    }
    const d = await r.json();
    const text = sanitizeTranscript((d.text || '').trim());
    const usd = d.usage?.cost || 0;
    const c = addCost(usd);
    log(`💰 รอบนี้ ฿${(usd * USD_THB).toFixed(3)} · วันนี้ ฿${(c.todayUSD * USD_THB).toFixed(2)} · สะสม ฿${(c.totalUSD * USD_THB).toFixed(2)} (${c.calls} ครั้ง)`);
    log(`✅ ถอดได้ (Chirp ${Date.now() - t0}ms):`, text ? `"${text.slice(0, 70)}"` : '(ไม่มีข้อความ)');
    return { text };
  } catch (e) {
    log('❌ Chirp STT ผิดพลาด:', e && e.message ? e.message : e);
    return null;
  }
}

/* ----- เลือกเครื่องยนต์ + fallback อัตโนมัติ ----- */
/**
 * ถอดเสียง 1 ชิ้น
 * @param {Uint8Array} bytes - ข้อมูล WAV
 * @returns {Promise<{text?:string, error?:string}>}
 */
async function transcribeAudio(bytes, prevContext) {
  const ctx = (CONFIG.sendContext && prevContext) ? prevContext : ''; // ส่งบริบทเฉพาะเมื่อเปิด config (retry-queue เรียกไม่ส่ง = ไม่ปนบริบทสด)
  const SR = CONFIG.audioSampleRate || 16000;
  const seconds = (bytes.length - 44) / (SR * 2);
  const subSec = CONFIG.audioSubChunkSec || 0;
  // 🪓 เสียงยาว + เปิดซอย → ตัดเป็นชิ้นย่อย ถอดทีละชิ้น (ขนาดที่ไม่ทำให้โมเดลวนลูป + ไม่ใหญ่เกินลิมิต) แล้วต่อข้อความ
  if (subSec > 0 && seconds > subSec * 1.5) {
    const pieces = splitWav(bytes, SR, subSec);
    log(`🪓 เสียงยาว ${seconds.toFixed(0)}s → ซอย ${pieces.length} ชิ้นย่อย (~${subSec}s) ถอดทีละชิ้นแล้วต่อ`);
    const out = []; let rolling = ctx;
    for (let i = 0; i < pieces.length; i++) {
      const r = await transcribeOne(pieces[i], rolling);
      const t = (r && r.text || '').trim();
      if (t) { out.push(t); rolling = out.slice(-2).join(' ').slice(-400); } // บริบทต่อเนื่องระหว่างชิ้นย่อย
    }
    return { text: out.join('\n') };
  }
  return transcribeOne(bytes, ctx);
}

// ถอด 1 ชิ้น: เลือก engine + fallback อัตโนมัติ (ctx = บริบทที่ผ่าน gate แล้ว)
async function transcribeOne(bytes, ctx) {
  if (CONFIG.asrEngine === 'chirp') {
    const r = await transcribeWithChirp(bytes);
    if (r) return r;
    log('↩️ Chirp ใช้ไม่ได้รอบนี้ (เครดิต/เน็ต?) → สลับไป Typhoon API (สำรอง)');
    return transcribeWithTyphoon(bytes);
  }
  if (CONFIG.asrEngine === 'gemini') {
    const r = await transcribeWithGemini(bytes, ctx);
    if (r) return r;
    log('↩️ Gemini ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (สำรอง)');
    return transcribeWithTyphoon(bytes);
  }
  if (CONFIG.asrEngine === 'openrouter') {
    const r = await transcribeWithOpenRouter(bytes, ctx);
    if (r) return r;
    log('↩️ OpenRouter ใช้ไม่ได้รอบนี้ → สลับไป Typhoon API (สำรอง)');
    return transcribeWithTyphoon(bytes);
  }
  return transcribeWithTyphoon(bytes); // ASR แบบ form ส่งบริบทไม่ได้
}

// ซอย WAV (mono 16-bit · header 44 ไบต์ แบบที่แอปอัด) เป็นชิ้นย่อยละ ~pieceSec วิ — แต่ละชิ้นเป็น WAV สมบูรณ์
function splitWav(buf, sr, pieceSec) {
  const pieceBytes = Math.floor(pieceSec * sr) * 2;            // ไบต์/ชิ้น (mono 16-bit · ลงตัว sample)
  const data = buf.subarray(44), out = [];
  for (let off = 0; off < data.length; off += pieceBytes) {
    const pcm = data.subarray(off, Math.min(off + pieceBytes, data.length));
    const h = Buffer.from(buf.subarray(0, 44));               // copy header เดิม
    h.writeUInt32LE(36 + pcm.length, 4);                       // RIFF chunk size
    h.writeUInt32LE(pcm.length, 40);                           // data chunk size
    out.push(Buffer.concat([h, pcm]));
  }
  return out;
}

/* ============================================================================
 * v3 — ถอด 10 นาที + แยกผู้พูด (diarization) + Pass 2 ตรวจบริบท
 * ----------------------------------------------------------------------------
 * ใช้คู่กับ ui/voiceprint.js (ฝั่ง renderer ทำ score/ตัดสินบอส) — ที่นี่ทำแค่ "ยิง LLM"
 * - transcribeDiar : ส่งเสียงทั้งก้อน → Gemini แบ่ง turn A/B/C + timestamp (ไม่ใส่ชื่อจริง = ไม่หลอน)
 * - chatRefineText : Pass 2 — ส่ง prompt ข้อความล้วนให้ LLM ตรวจบริบท คืนข้อความดิบ (renderer parse เอง)
 * ========================================================================== */
const DIA_PROMPT = `ถอดเสียงสนทนาภาษาไทย (อาจมีอังกฤษปน) ในไฟล์นี้ทั้งไฟล์ แบ่งตามผู้พูดและเรียงตามเวลา
ตอบ JSON อย่างเดียว ห้ามมีข้อความอื่น: {"turns":[{"start":"M:SS","spk":"A","text":"คำพูด"}]}
กติกา:
- start = เวลาโดยประมาณที่เริ่มพูด (นาที:วินาที นับจากต้นไฟล์)
- spk = ตัวอักษรแทนผู้พูดที่ต่างกัน (A, B, C...) คนเดิมใช้ตัวเดิม — ห้ามใส่ชื่อจริง
- แบ่ง turn ใหม่ทุกครั้งที่เปลี่ยนคนพูด · ถอดเฉพาะที่ได้ยินจริง ห้ามแต่งเติม ห้ามพูดซ้ำวนลูป
- ช่วงเงียบ/ไม่มีคนพูด ข้ามไป`;

// ตัด turn ซ้ำ/ต่อท้าย (โมเดลบางทีพ่นซ้ำหรือทวนคำเดิม)
function dedupTurns(turns) {
  const out = [];
  for (const t of turns) {
    const txt = (t.text || '').trim(); if (!txt) continue;
    const prev = out[out.length - 1];
    if (prev) {
      const p = (prev.text || '').trim();
      if (txt === p) continue;
      if (t.spk === prev.spk && txt.startsWith(p)) { out[out.length - 1] = { ...t }; continue; }
      if (t.spk === prev.spk && p.startsWith(txt)) continue;
    }
    out.push(t);
  }
  return out;
}

// 🚫 กันหลอนวนลูป: คลิปยาวจริงมีเสียงเงียบ/ไม่ชัด → Gemini แต่งวนซ้ำ (เช่น "นอนไป"×100)
// ข้อความเดียวที่โผล่ ≥4 ครั้งทั้งคลิป = น่าจะ loop → เก็บแค่ 2 ครั้งแรก ตัดที่เหลือทิ้ง
function stripLoops(turns) {
  const norm = s => String(s || '').replace(/\s/g, '');
  const total = {};
  for (const t of turns) { const k = norm(t.text); if (k) total[k] = (total[k] || 0) + 1; }
  const seen = {}, out = [];
  let cut = 0;
  for (const t of turns) {
    const k = norm(t.text);
    if (total[k] >= 4) { seen[k] = (seen[k] || 0) + 1; if (seen[k] > 2) { cut++; continue; } }
    out.push(t);
  }
  if (cut) log(`🚫 ตัดหลอนวนลูป ${cut} turns (Gemini พ่นซ้ำในคลิปยาว)`);
  return out;
}

// ยิง chat/completions (audio หรือ text) แบบใช้ provider/freeOnly เดียวกับแกนหลัก
async function orChat(messages, maxTok) {
  return fetchT(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
    body: JSON.stringify({
      model: CONFIG.openrouterModel,
      messages, temperature: 0, max_tokens: maxTok, usage: { include: true },
      ...(CONFIG.openrouterReasoning ? { reasoning: CONFIG.openrouterReasoning } : {}),
      provider: CONFIG.freeOnly
        ? { only: ['google-ai-studio'], allow_fallbacks: false }
        : { order: CONFIG.openrouterProviders, allow_fallbacks: true }
    })
  });
}

// ถอด 10 นาที + diarization → { turns:[{start,spk,text}], cost }
async function transcribeDiar(bytes) {
  const seconds = (bytes.length - 44) / ((CONFIG.audioSampleRate || 16000) * 2);
  log('🎧 ถอด+แยกผู้พูด (v3)', `${(bytes.length / 1024 | 0)}KB · ${seconds.toFixed(0)}s ...`);
  try {
    const t0 = Date.now();
    const r = await orChat([{ role: 'user', content: [
      { type: 'text', text: DIA_PROMPT },
      { type: 'input_audio', input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' } }
    ] }], 8000);
    if (!r.ok) { const t = await r.text().catch(() => ''); log('❌ diar', r.status, t.slice(0, 140)); return { turns: [], cost: 0, error: true }; }
    const d = await r.json();
    const usd = d.usage?.cost || 0; const c = addCost(usd);
    log(`💰 ถอด10น รอบนี้ ฿${(usd * USD_THB).toFixed(3)}${usd === 0 ? ' (ฟรี)' : ''} · สะสม ฿${(c.totalUSD * USD_THB).toFixed(2)} (${c.calls} ครั้ง)`);
    const jo = extractJson(d.choices?.[0]?.message?.content || '');
    if (!jo || !Array.isArray(jo.turns)) { log('⚠️ diar parse JSON ไม่ได้'); return { turns: [], cost: usd, error: true }; }
    const turns = stripLoops(dedupTurns(jo.turns.filter(t => t && (t.text || '').trim())));
    log(`✅ ถอดได้ ${turns.length} turns (${Date.now() - t0}ms)`);
    return { turns, cost: usd };
  } catch (e) { log('❌ diar ผิดพลาด:', e && e.message ? e.message : e); return { turns: [], cost: 0, error: true }; }
}

// Pass 2 — ส่ง prompt ข้อความล้วน คืนข้อความดิบ (renderer parse JSON เอง) → { text, cost }
async function chatRefineText(promptText) {
  try {
    const r = await orChat([{ role: 'user', content: promptText }], 1500);
    if (!r.ok) return { text: '', cost: 0 };
    const d = await r.json();
    const usd = d.usage?.cost || 0; const c = addCost(usd);
    log(`💰 Pass2 รอบนี้ ฿${(usd * USD_THB).toFixed(3)}${usd === 0 ? ' (ฟรี)' : ''} · สะสม ฿${(c.totalUSD * USD_THB).toFixed(2)}`);
    return { text: (d.choices?.[0]?.message?.content || ''), cost: usd };
  } catch (e) { log('❌ Pass2 ผิดพลาด:', e && e.message ? e.message : e); return { text: '', cost: 0 }; }
}

module.exports = { transcribeAudio, transcribeOne, splitWav, structuredPrompt, extractJson, formatStructured, transcribeDiar, chatRefineText };
