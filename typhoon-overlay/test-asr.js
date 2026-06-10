'use strict';
/* ============================================================================
 * test-asr.js — เทสโมเดล "transcription" เฉพาะทางบน OpenRouter
 * ----------------------------------------------------------------------------
 * format ที่ถูก (หาเจอ 9 มิ.ย.):  POST /api/v1/audio/transcriptions
 *   { "model": "...", "input_audio": { "data": "<base64>", "format": "wav" } }
 * ถอดทั้งไฟล์ทีเดียว (ไม่ตัดชิ้น) เทียบคุณภาพล้วน · ตัวไหน error ข้ามอัตโนมัติ
 *
 * รัน:  node test-asr.js                 → ทุกโมเดลไทย กับไฟล์เบนช์มาร์ก
 *       node test-asr.js whisper-v3      → เฉพาะตัวเดียว
 *       node test-asr.js all a.wav b.wav → ระบุไฟล์เอง
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./config');

const KEY = CONFIG.openrouterApiKey;
const URL = 'https://openrouter.ai/api/v1/audio/transcriptions';
const USD_THB = 36;

const MODELS = {
  'whisper-v3':       'openai/whisper-large-v3',
  'whisper-turbo':    'openai/whisper-large-v3-turbo',
  'chirp-3':          'google/chirp-3',
  'mai':              'microsoft/mai-transcribe-1.5',
  'gpt4o-transcribe': 'openai/gpt-4o-transcribe',
  'gpt4o-mini':       'openai/gpt-4o-mini-transcribe',
  'voxtral':          'mistralai/voxtral-mini-transcribe'
};
const DEFAULT_FILES = [
  'recordings/2026-06-03/audio/10/10-36-37.wav',   // ไกลไมค์โหด · ตัววัดศัพท์ 8 คำ
  'recordings/2026-06-03/audio/13/13-57-25.wav'    // บทสนทนาชัด
];
const TECH = [['onboard','ออนบอร'],['deploy','ดีพลอย'],['hosting','โฮสต'],['security'],['เทค','tech'],['outsource','เอาท','เอาต'],['audit','ออดิต'],['requirement','รีไคว']];

async function transcribe(modelId, b64) {
  const t0 = Date.now();
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ model: modelId, input_audio: { data: b64, format: 'wav' } })
  });
  const txt = await r.text();
  const ms = Date.now() - t0;
  if (!r.ok) return { err: `HTTP ${r.status}: ${txt.replace(/\s+/g, ' ').slice(0, 120)}`, ms };
  let text = '', cost = 0;
  try { const j = JSON.parse(txt); text = j.text ?? j.choices?.[0]?.message?.content ?? ''; cost = j.usage?.cost || 0; } catch (e) { text = txt; }
  return { text: (text || '').trim(), ms, cost };
}

(async () => {
  const args = process.argv.slice(2);
  const wantModels = (args[0] && MODELS[args[0]]) ? [args[0]] : Object.keys(MODELS);
  const files = args.filter(a => a.endsWith('.wav'));
  const testFiles = files.length ? files : DEFAULT_FILES.map(f => path.join(__dirname, f));

  console.log(`\n🎙️  เทส ${wantModels.length} โมเดล transcription · ${testFiles.length} ไฟล์เบนช์มาร์ก\n`);
  let totalCost = 0;

  for (const f of testFiles) {
    if (!fs.existsSync(f)) { console.log('⚠️ ไม่พบ', f); continue; }
    const wav = fs.readFileSync(f);
    const b64 = wav.toString('base64');
    const isHard = f.includes('10-36-37');
    console.log(`\n${'═'.repeat(56)}\n📁 ${path.basename(f)} (${(wav.length / 32000).toFixed(0)}s)${isHard ? ' · ไฟล์โหด (ศัพท์ 8 คำ)' : ''}\n${'═'.repeat(56)}`);
    for (const key of wantModels) {
      let res;
      try { res = await transcribe(MODELS[key], b64); } catch (e) { res = { err: 'ERR ' + e.message }; }
      if (res.err) { console.log(`\n❌ ${key.padEnd(16)} ${res.err}  → ข้าม`); continue; }
      totalCost += res.cost || 0;
      let score = '';
      if (isHard) {
        const low = res.text.toLowerCase();
        const n = TECH.filter(g => g.some(w => low.includes(w.toLowerCase()))).length;
        score = ` · ศัพท์ ${n}/8`;
      }
      const c = res.cost ? ` · ฿${(res.cost * USD_THB).toFixed(3)}` : ' · ฟรี';
      console.log(`\n✅ ${key} (${res.ms}ms${score}${c})`);
      console.log(`   "${(res.text || '(ว่าง)').replace(/\n/g, ' ').slice(0, 400)}"`);
    }
  }
  console.log(`\n${'═'.repeat(56)}`);
  console.log(`💰 ค่าเทสรวม ≈ ฿${(totalCost * USD_THB).toFixed(3)} (ถ้าโชว์ ฿0 = ดูจริงที่ openrouter.ai/activity)`);
  console.log('เทียบ: Flash-Lite+Apple ไฮบริด ได้ ~7-8/8 บนไฟล์โหด\n');
})();
