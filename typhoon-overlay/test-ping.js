'use strict';
/* ============================================================================
 * test-ping.js — เช็คเร็ว ๆ ว่า OpenRouter ยังยิงได้ไหม + เครดิต/โควต้าเหลือไหม
 * รัน:  node test-ping.js
 * ใช้ไฟล์เสียงเก่า 1 ชิ้นยิงจริง แล้วบอกว่าเข้าเส้นฟรี (AI Studio) หรือเครดิต (Vertex)
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./config');

(async () => {
  console.log('engine ปัจจุบัน:', CONFIG.asrEngine);
  console.log('OpenRouter key:', CONFIG.openrouterApiKey ? CONFIG.openrouterApiKey.slice(0, 18) + '…' : '(ไม่มี!)');

  // 1) เช็คยอดเครดิต/สถานะ key
  try {
    const r = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: 'Bearer ' + CONFIG.openrouterApiKey }
    });
    const d = await r.json().catch(() => ({}));
    console.log('\n— สถานะ key —', r.status);
    console.log(JSON.stringify(d, null, 2).slice(0, 600));
  } catch (e) { console.log('เช็ค key ไม่ได้:', e.message); }

  // 2) ยิงไฟล์เสียงจริง 1 ชิ้น
  const wavPath = path.join(__dirname, 'recordings/2026-06-07/audio/16/16-58-24.wav');
  if (!fs.existsSync(wavPath)) { console.log('\n⚠️ ไม่พบไฟล์เทส:', wavPath); return; }
  const wav = fs.readFileSync(wavPath);
  console.log('\n— ยิงเสียงจริง', (wav.length / 32000).toFixed(0) + 's —');
  try {
    const t0 = Date.now();
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CONFIG.openrouterApiKey },
      body: JSON.stringify({
        model: CONFIG.openrouterModel,
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'ถอดเสียงไทยในไฟล์นี้แบบสั้น ๆ ตอบเฉพาะข้อความ' },
          { type: 'input_audio', input_audio: { data: wav.toString('base64'), format: 'wav' } }
        ] }],
        max_tokens: 200,
        provider: { order: CONFIG.openrouterProviders, allow_fallbacks: true }
      })
    });
    console.log('HTTP', r.status, '·', Date.now() - t0, 'ms');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.log('❌ ตอบกลับ:', JSON.stringify(d).slice(0, 500)); return; }
    console.log('provider ที่ใช้:', d.provider || '(ไม่ระบุ)');
    console.log('ผลถอด:', JSON.stringify(d.choices?.[0]?.message?.content || '(ว่าง)'));
    console.log('tokens:', JSON.stringify(d.usage || {}));
  } catch (e) { console.log('❌ ยิงไม่ได้:', e.message); }
})();
