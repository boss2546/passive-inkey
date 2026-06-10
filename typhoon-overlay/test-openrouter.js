'use strict';
/* ============================================================================
 * test-openrouter.js — เทส OpenRouter (gemini-2.5-flash-lite) กับไฟล์เบนช์มาร์กจริง
 * ----------------------------------------------------------------------------
 * ไฟล์เทสมาตรฐาน (ตามรายงานผลการเทส-STT):
 *   1) 10-35-49.wav (12s)  — ไกลไมค์ โหมดยาก
 *   2) 10-36-37.wav (59s)  — ไกลไมค์ โหด · ตัววัด: ศัพท์เทคนิค 8 คำ
 *   3) 15-00-00.wav (60s)  — ใกล้ไมค์ เรื่องแฟน (เทียบ: สุวรรณรัก/สุราษฎร์/ราชมงคล)
 *   4) 15-01-00.wav (75s)  — ใกล้ไมค์ ต่อเนื่อง
 * รัน:  node test-openrouter.js            → 4 ไฟล์มาตรฐาน
 *       node test-openrouter.js a.wav ...  → ระบุไฟล์เอง
 * ========================================================================== */

const fs = require('fs');
const path = require('path');

const { CONFIG } = require('./config');   // key อ่านจาก config.js (gitignore แล้ว — ห้าม hardcode ในไฟล์นี้)
const KEY = CONFIG.openrouterApiKey;
const MODEL = 'google/gemini-2.5-flash-lite';

// prompt เดียวกับโหมดสดใน lib/asr.js
const PROMPT = `ถอดเสียงพูดภาษาไทย (อาจมีอังกฤษปน) ในไฟล์เสียงนี้แบบคำต่อคำ
- ตอบกลับเป็น "ข้อความที่ถอดได้" เท่านั้น ห้ามมีคำอธิบาย หัวข้อ หรือ timestamp
- พยายามถอดให้ครบที่สุด แม้เสียงไม่ชัดให้เลือกคำใกล้เคียงที่สุดที่ได้ยิน
- คำภาษาอังกฤษเขียนเป็นภาษาอังกฤษ
- ถ้าไม่มีเสียงพูดเลย ให้ตอบค่าว่าง`;

// โหมดเทสนี้: จำลอง "โหมดสดจริง" — หั่นไฟล์เป็นชิ้น 15s + overlap 5s เหมือนที่แอปทำ
const DEFAULT_FILES = [
  'recordings/2026-06-07/audio/15/15-00-00.wav',   // ใกล้ไมค์ (เช็คชื่อ สุวรรณรัก/สุราษฎร์)
  'recordings/2026-06-07/audio/15/15-01-00.wav'    // ไฟล์ที่เคยลูป "อืม" ตอนส่งทั้งก้อน
];
const INTERVAL_SEC = 15, OVERLAP_SEC = 5;          // ค่าเดียวกับ config.js

// ตัววัดไฟล์โหด (นับทั้งสะกดอังกฤษและไทย)
const TECH_TERMS = [
  ['onboard', 'ออนบอร์ด'], ['deploy', 'ดีพลอย'], ['hosting', 'โฮสติ้ง', 'โฮสต์'],
  ['security'], ['เทค', 'tech'], ['outsource', 'เอาท์ซอร์ส', 'เอาต์ซอร์ส'],
  ['audit', 'ออดิต'], ['requirement', 'รีไควเม้น']
];

/* หั่น WAV 16kHz 16-bit mono เป็นชิ้นแบบโหมดสด (ไม่ต้องใช้ ffmpeg) */
function sliceWav(buf, startSec, endSec) {
  const BPS = 32000;                                // ไบต์/วินาที
  const data = buf.subarray(44);                    // ข้าม header 44 ไบต์
  const piece = data.subarray(startSec * BPS, Math.min(endSec * BPS, data.length));
  const h = Buffer.from(buf.subarray(0, 44));       // ก๊อป header แล้วแก้ขนาด
  h.writeUInt32LE(36 + piece.length, 4);
  h.writeUInt32LE(piece.length, 40);
  return Buffer.concat([h, piece]);
}

async function transcribe(wav, label) {
  const t0 = Date.now();
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'user', content: [
        { type: 'text', text: PROMPT },
        { type: 'input_audio', input_audio: { data: wav.toString('base64'), format: 'wav' } }
      ] }],
      temperature: 0.2,
      max_tokens: 500              // ชิ้น 20s พูดเต็มที่ ~300 tokens — เกินนี้คือลูปแน่นอน
    })
  });
  const ms = Date.now() - t0;
  if (!r.ok) {
    console.log(`❌ ${label} → HTTP ${r.status}:`, (await r.text()).slice(0, 300));
    return null;
  }
  const d = await r.json();
  const text = (d.choices?.[0]?.message?.content || '').trim();
  const u = d.usage || {};
  const looped = u.completion_tokens >= 490 ? ' 🔴 ชนเพดาน (น่าจะลูป)' : '';
  console.log(`\n— ${label} (${ms}ms · out=${u.completion_tokens}${looped})`);
  console.log(`  "${text || '(ว่าง)'}"`);
  return u;
}

(async () => {
  const files = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_FILES.map(f => path.join(__dirname, f));
  let tin = 0, tout = 0, loops = 0, calls = 0;
  for (const f of files) {
    if (!fs.existsSync(f)) { console.log('⚠️ ไม่พบไฟล์:', f); continue; }
    const wav = fs.readFileSync(f);
    const totalSec = Math.floor((wav.length - 44) / 32000);
    console.log(`\n${'='.repeat(60)}\n🎧 ${path.basename(f)} (${totalSec}s) → หั่นแบบโหมดสด ${INTERVAL_SEC}s + overlap ${OVERLAP_SEC}s`);
    // ชิ้นแรก [0,15] · ถัดไป [10,30] [25,45] ... (เริ่มถอยหลัง overlap เหมือนแอป)
    let start = 0, end = INTERVAL_SEC, i = 1;
    while (start < totalSec) {
      const piece = sliceWav(wav, start, Math.min(end, totalSec));
      const u = await transcribe(piece, `ชิ้น ${i} [${start}-${Math.min(end, totalSec)}s]`);
      if (u) {
        tin += u.prompt_tokens || 0; tout += u.completion_tokens || 0; calls++;
        if ((u.completion_tokens || 0) >= 490) loops++;
      }
      start = end - OVERLAP_SEC; end = start + INTERVAL_SEC + OVERLAP_SEC; i++;
      if (end - INTERVAL_SEC - OVERLAP_SEC >= totalSec) break;
    }
  }
  const usd = (tin * 0.30 + tout * 0.40) / 1e6;
  console.log(`\n${'='.repeat(60)}`);
  console.log(`📊 ${calls} ชิ้น · ลูป/ชนเพดาน ${loops} ชิ้น`);
  console.log(`💰 รวม: in=${tin} out=${tout} ≈ $${usd.toFixed(5)} (~฿${(usd * 36).toFixed(3)})`);
})();
