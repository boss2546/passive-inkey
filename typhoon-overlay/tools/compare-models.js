'use strict';
/* ============================================================================
 * tools/compare-models.js — เทียบ "ทุกโมเดลบน OpenRouter ที่รับเสียง" บนไฟล์จริง
 * ----------------------------------------------------------------------------
 * 1) ดึงรายชื่อ+ราคาสดจาก OpenRouter API → คัด "ทุกโมเดล" ที่รับ audio (ไม่จำกัดค่าย)
 * 2) ยิงไฟล์เดียวกันเข้าทุกโมเดล — ลอง chat ก่อน, ไม่ได้ลอง transcription endpoint
 * 3) สรุปที่เดียว: ราคา (list price) + ค่าใช้จ่าย 8 ชม./วัน + ความเร็ว + คุณภาพ
 *
 * รัน:  node tools/compare-models.js                 → ทุกโมเดลเสียง × 2 ไฟล์
 *       node tools/compare-models.js --files 3       → ระบุจำนวนไฟล์
 *       node tools/compare-models.js x.wav y.wav     → ระบุไฟล์เอง
 * ⚠️ เทสหลายสิบโมเดล × หลายไฟล์ = ใช้เวลาหลายนาที + จ่ายเครดิตเล็กน้อย (ไฟล์สั้น)
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { CONFIG } = require(path.join(__dirname, '..', 'config'));

const KEY = CONFIG.openrouterApiKey;
const BASE = CONFIG.openrouterBaseUrl.replace(/\/$/, '');
const USD_THB = 36;
const CHUNKS_PER_DAY = 8 * 3600 / 30;     // 960 ชิ้น/วัน (8 ชม. ÷ 30 วิ)
const CALL_TIMEOUT = 110000;              // อดทนต่อคำขอ ~1.8 นาที (โมเดลช้าจะได้ผลกลับ ไม่ตัดทิ้ง)
const MAX_TRIES = 3;                       // ว่าง/พลาดชั่วคราว → ลองซ้ำกี่ครั้ง (เอาผลให้ได้)

const PROMPT = `ถอดเสียงพูดภาษาไทย (อาจมีอังกฤษปน) ในไฟล์เสียงนี้แบบคำต่อคำ
กติกา:
- ตอบเฉพาะถ้อยคำที่พูดเท่านั้น ห้ามใส่หัวข้อ คำอธิบาย เลขเวลา timestamp
- คำภาษาอังกฤษเขียนเป็นภาษาอังกฤษ
- ถ้าไม่มีเสียงพูดเลย ให้ตอบค่าว่าง`;

async function fetchJSON(url, opt) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), CALL_TIMEOUT);
  try { return await fetch(url, { ...opt, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}

/* ตัวจริงที่ผ่านเข้ารอบ (โหมด --top) — ตัดพวกแตกพยางค์/ช้า/ใช้ไทยไม่ได้ออกแล้ว */
const TOP = [
  'google/gemini-3.1-flash-lite',
  'google/gemini-3-flash-preview',
  'google/gemini-2.5-flash-lite',
  'openai/gpt-audio-mini',
  'google/gemini-2.5-pro'
];

/* ดึง "ทุกโมเดล" ที่รับ audio จาก API จริง (onlyTop = คัดเฉพาะ TOP) */
async function getAudioModels(onlyTop) {
  const r = await fetch(BASE + '/models', { headers: { Authorization: 'Bearer ' + KEY } });
  const d = await r.json();
  const out = [];
  for (const m of d.data || []) {
    const id = m.id || '';
    if (id.startsWith('~')) continue;
    if (onlyTop) { if (!TOP.includes(id)) continue; }
    else { const mods = m.architecture?.input_modalities || []; if (!mods.includes('audio')) continue; }
    out.push({
      id,
      inUSD: parseFloat(m.pricing?.prompt || 0) * 1e6,
      outUSD: parseFloat(m.pricing?.completion || 0) * 1e6
    });
  }
  out.sort((a, b) => a.inUSD - b.inUSD || a.id.localeCompare(b.id));
  return out;
}

function chatBody(id, b64, cap, disableReasoning) {
  return JSON.stringify({
    model: id,
    messages: [{ role: 'user', content: [
      { type: 'text', text: PROMPT },
      { type: 'input_audio', input_audio: { data: b64, format: 'wav' } }
    ] }],
    temperature: 0, max_tokens: cap, usage: { include: true },
    ...(disableReasoning && CONFIG.openrouterReasoning ? { reasoning: CONFIG.openrouterReasoning } : {})
  });
}

/* ถอด 1 โมเดล — ลอง chat ก่อน (retry กรณีบังคับ reasoning) → ไม่ได้ลอง transcription endpoint */
async function transcribe(id, b64, seconds) {
  const cap = Math.min(700, Math.max(80, Math.round(seconds * 16)));
  const hdr = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY };
  const t0 = Date.now();
  const parse = txt => { let d = {}; try { d = JSON.parse(txt); } catch (e) {} return d; };

  // 1) chat/completions
  try {
    let r = await fetchJSON(BASE + '/chat/completions', { method: 'POST', headers: hdr, body: chatBody(id, b64, cap, true) });
    let txt = await r.text();
    if (!r.ok && /Reasoning is mandatory/i.test(txt)) {       // รุ่นบังคับ reasoning → เปิดให้
      r = await fetchJSON(BASE + '/chat/completions', { method: 'POST', headers: hdr, body: chatBody(id, b64, cap, false) });
      txt = await r.text();
    }
    if (r.ok) {
      const d = parse(txt);
      return { text: (d.choices?.[0]?.message?.content || '').trim(), inTok: d.usage?.prompt_tokens || 0, outTok: d.usage?.completion_tokens || 0, usd: d.usage?.cost || 0, ms: Date.now() - t0, via: 'chat' };
    }
    var chatErr = `${r.status} ${txt.replace(/\s+/g, ' ').slice(0, 70)}`;
  } catch (e) { var chatErr = e.name === 'AbortError' ? 'timeout' : e.message; }

  // 2) audio/transcriptions (โมเดล ASR เฉพาะทาง)
  try {
    const r = await fetchJSON(BASE + '/audio/transcriptions', { method: 'POST', headers: hdr, body: JSON.stringify({ model: id, input_audio: { data: b64, format: 'wav' } }) });
    const txt = await r.text();
    if (r.ok) {
      const d = parse(txt);
      return { text: (d.text ?? d.choices?.[0]?.message?.content ?? '').trim(), inTok: d.usage?.prompt_tokens || 0, outTok: d.usage?.completion_tokens || 0, usd: d.usage?.cost || 0, ms: Date.now() - t0, via: 'asr' };
    }
    return { err: `chat:[${chatErr}] asr:[${r.status}]`, ms: Date.now() - t0 };
  } catch (e) { return { err: `chat:[${chatErr}] asr:[${e.name === 'AbortError' ? 'timeout' : e.message}]`, ms: Date.now() - t0 }; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ควรลองซ้ำไหม: error ชั่วคราว (timeout/429/5xx/เน็ตหลุด) หรือ "ตอบว่าง" (ไฟล์มีเสียงแต่ไม่ได้ข้อความ)
 * ไม่ลองซ้ำกับ error ถาวร (404 ไม่มี endpoint / 400 ที่ไม่ใช่ชั่วคราว) — ลองไปก็เท่านั้น */
function retryable(res) {
  if (res.err) return /timeout|terminated|429|50\d|fetch failed|socket|ECONN/i.test(res.err);
  return !res.text;
}

/* ถอดพร้อมลองซ้ำ — เอาผลกลับมาให้ได้ (เว้น error ถาวร) */
async function transcribeRetry(id, b64, seconds) {
  let res;
  for (let i = 0; i < MAX_TRIES; i++) {
    res = await transcribe(id, b64, seconds);
    if (!retryable(res)) return res;
    if (i < MAX_TRIES - 1) { console.log(`   ↻ ลองซ้ำ ${id} (ครั้งที่ ${i + 2})`); await sleep(1500); }
  }
  return res;
}

function pickDefault(n) {
  const all = [], rec = path.join(__dirname, '..', 'recordings');
  const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
  for (const day of fs.readdirSync(rec).filter(x => /^\d{4}-/.test(x)).sort()) {
    const ad = path.join(rec, day, 'audio'); if (!isDir(ad)) continue;
    for (const hr of fs.readdirSync(ad).filter(x => isDir(path.join(ad, x))).sort())
      for (const f of fs.readdirSync(path.join(ad, hr)).sort())
        if (f.endsWith('.wav')) all.push(path.join(ad, hr, f));
  }
  const big = all.filter(f => (fs.statSync(f).size - 44) / 32000 >= 20);
  if (big.length <= n) return big;
  const step = big.length / n, out = [];
  for (let i = 0; i < n; i++) out.push(big[Math.floor(i * step)]);
  return out;
}

(async () => {
  const argv = process.argv.slice(2);
  const onlyTop = argv.includes('--top');
  const wavArgs = argv.filter(a => a.endsWith('.wav'));
  const nFiles = (() => { const i = argv.indexOf('--files'); return i >= 0 ? parseInt(argv[i + 1]) : 2; })();
  const repeatN = (() => { const i = argv.indexOf('--repeat'); return i >= 0 ? parseInt(argv[i + 1]) : 0; })();
  const files = wavArgs.length ? wavArgs : pickDefault(nFiles);

  console.log(`\n🔎 ดึงรายชื่อ+ราคา ${onlyTop ? '"ตัวจริง 5 ตัว"' : '"ทุกโมเดลที่รับเสียง"'} จาก OpenRouter...`);
  let models;
  try { models = await getAudioModels(onlyTop); }
  catch (e) { console.log('❌ ดึงรายชื่อไม่ได้:', e.message); return; }

  /* ── โหมด --repeat N: เทสไฟล์เดียว N ครั้ง → จัดกลุ่มตามโมเดล (ดู variance/ความเหวี่ยง) ── */
  if (repeatN > 0) {
    const f = files[0];
    if (!fs.existsSync(f)) { console.log('⚠️ ไม่พบ', f); return; }
    const wav = fs.readFileSync(f);
    const seconds = (wav.length - 44) / 32000;
    const b64 = wav.toString('base64');
    console.log(`พบ ${models.length} โมเดล · เทส 📁 ${path.basename(f)} (${seconds.toFixed(0)}s) ซ้ำ ${repeatN} ครั้ง/โมเดล (ยิงพร้อมกันทั้งหมด)\n`);
    const tasks = [];
    for (const m of models) for (let i = 0; i < repeatN; i++) tasks.push({ id: m.id, i });
    const done = await Promise.all(tasks.map(t => transcribeRetry(t.id, b64, seconds).then(res => ({ ...t, res }))));
    for (const m of models) {
      const runs = done.filter(d => d.id === m.id).sort((a, b) => a.i - b.i);
      console.log(`${'═'.repeat(66)}\n● ${m.id}\n${'═'.repeat(66)}`);
      const texts = [];
      runs.forEach(r => {
        const t = r.res.err ? `❌ ${r.res.err}` : (r.res.text || '(ว่าง)').replace(/\n/g, ' ');
        if (!r.res.err) texts.push(t);
        console.log(`  รอบ ${r.i + 1}: "${t}"`);
      });
      const distinct = new Set(texts.map(t => t.replace(/\s+/g, ''))).size;   // นับผลที่ "ต่างกันจริง"
      console.log(`  → ผลต่างกัน ${distinct} แบบ จาก ${texts.length} รอบ ${distinct === 1 ? '✅ นิ่งมาก' : distinct <= 2 ? '⚠️ เหวี่ยงนิดหน่อย' : '🔴 เหวี่ยงเยอะ'}\n`);
    }
    console.log('→ "ผลต่างกัน 1 แบบ" = ถอดเหมือนกันทุกครั้ง (นิ่ง เชื่อถือได้) · ยิ่งหลายแบบ = ยิ่งสุ่ม/ไม่นิ่ง\n');
    return;
  }

  console.log(`พบ ${models.length} โมเดล · เทส ${files.length} ไฟล์${onlyTop ? ' (โหมด --top: โชว์ข้อความเต็ม)' : ' (ใช้เวลาสักพัก)'}\n`);

  const agg = {};
  models.forEach(m => agg[m.id] = { in: 0, out: 0, usd: 0, ms: 0, ok: 0 });

  for (const f of files) {
    if (!fs.existsSync(f)) { console.log('⚠️ ไม่พบ', f); continue; }
    const wav = fs.readFileSync(f);
    const seconds = (wav.length - 44) / 32000;
    const b64 = wav.toString('base64');
    console.log(`${'═'.repeat(66)}\n📁 ${path.relative(path.join(__dirname, '..'), f)} (${seconds.toFixed(0)}s) · ยิง ${models.length} โมเดลพร้อมกัน...\n${'═'.repeat(66)}`);
    // ⚡ ยิงทุกโมเดลพร้อมกัน (parallel) แล้วค่อยพิมพ์ตามลำดับ — เร็ว = ตัวช้าสุด ไม่ใช่ผลรวม
    const results = await Promise.all(models.map(m => transcribeRetry(m.id, b64, seconds).then(res => ({ m, res }))));
    for (const { m, res } of results) {
      const a = agg[m.id];
      if (res.err) { console.log(`\n❌ ${m.id}\n   ${res.err}`); continue; }
      a.in += res.inTok; a.out += res.outTok; a.usd += res.usd; a.ms += res.ms; a.ok++;
      console.log(`\n● ${m.id}  (${res.ms}ms·${res.via}·in ${res.inTok}/out ${res.outTok}·฿${(res.usd * USD_THB).toFixed(3)})`);
      const shown = onlyTop ? (res.text || '(ว่าง)') : (res.text || '(ว่าง)').replace(/\n/g, ' ').slice(0, 360);
      console.log(`  "${shown}"`);
    }
    console.log('');
  }

  // ── สรุปที่เดียว: ราคา list price + 8 ชม./วัน (token จริง × 960) ──
  console.log(`${'═'.repeat(66)}\n📊 สรุปเทียบทุกโมเดล — ราคา + ประมาณการ 8 ชม./วัน\n${'═'.repeat(66)}`);
  const rows = models.map(m => {
    const a = agg[m.id];
    if (!a.ok) return { id: m.id, dead: true };
    const avgIn = a.in / a.ok, avgOut = a.out / a.ok;
    // list price จาก token (ไม่คิดโควต้าฟรี) · ถ้าไม่มีราคา token ใช้ค่าจริงที่จ่าย
    let monTHB;
    if (m.inUSD || m.outUSD) monTHB = (avgIn * CHUNKS_PER_DAY * m.inUSD + avgOut * CHUNKS_PER_DAY * m.outUSD) / 1e6 * USD_THB * 30;
    else monTHB = (a.usd / a.ok) * CHUNKS_PER_DAY * USD_THB * 30;   // จากค่าจริง (per-second models)
    return { id: m.id, inUSD: m.inUSD, outUSD: m.outUSD, monTHB, avgMs: a.ms / a.ok };
  });
  const ok = rows.filter(r => !r.dead).sort((a, b) => a.monTHB - b.monTHB);
  console.log('โมเดล'.padEnd(46) + '$/M in/out'.padEnd(16) + '฿/เดือน(8ชม.)  เร็ว');
  ok.forEach(r => console.log(
    r.id.slice(0, 44).padEnd(46) +
    `$${r.inUSD.toFixed(2)}/$${r.outUSD.toFixed(2)}`.padEnd(16) +
    `฿${r.monTHB.toFixed(0)}`.padEnd(14) + `${Math.round(r.avgMs)}ms`));
  const dead = rows.filter(r => r.dead);
  if (dead.length) console.log(`\nใช้ไม่ได้/ไม่รองรับ (${dead.length}): ` + dead.map(r => r.id).join(', '));
  console.log('\n→ คุณภาพดูจากข้อความถอดด้านบน · ส่ง log ทั้งหมดให้ AI สรุปเป็นตารางเดียว\n');
})();
