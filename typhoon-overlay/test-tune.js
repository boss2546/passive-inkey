'use strict';
/* ============================================================================
 * test-tune.js — ลูปเทสไฟล์เสียงจริง + สรุปสถิติเพื่อจูน pipeline
 * ----------------------------------------------------------------------------
 * ใช้ pipeline จริงทั้งหมด: buildLivePrompt (บริบท) + sanitize + looksLikeHallucination
 * รัน:  node test-tune.js                       → 8 ไฟล์ · โมเดลตาม config (flash-lite)
 *       node test-tune.js 15                    → ระบุจำนวนไฟล์
 *       node test-tune.js 12 flash              → เทสด้วย Gemini 2.5 Flash (เทียบคุณภาพ)
 *       node test-tune.js 12 google/gemini-2.5-pro  → ระบุโมเดลเต็ม
 *       node test-tune.js a.wav ...             → ระบุไฟล์เอง
 * ทางลัดชื่อโมเดล: flash, flash-lite, pro → แปลงเป็น google/gemini-2.5-*
 * แต่ละไฟล์ตัดเป็นชิ้นแบบโหมดสด (intervalSec+overlapSec จาก config) ยิงจริง
 * พิมพ์ผลทุกชิ้น + สรุปสถิติ (drop rate, ชนิดการหลอน, การกระจาย token, ค่าใช้จ่าย)
 * ========================================================================== */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { CONFIG } = require('./config');
const A = require('./lib/asr')._internals;

// mergeText — ตัวเดียวกับ ui/merge.js ของแอป (ตัด overlap ตรงรอยต่อ) ให้ไทม์ไลน์ตรงกับที่ผู้ใช้เห็น
const norm = s => s.replace(/[\s​]+/g, '').replace(/[.,!?ฯๆ]/g, '');
function mergeText(acc, next) {
  next = (next || '').trim();
  if (!next) return acc;
  if (!acc) return next;
  const maxK = Math.min(acc.length, next.length, 300);
  for (let k = maxK; k >= 4; k--) if (acc.slice(acc.length - k) === next.slice(0, k)) return acc + next.slice(k);
  const aN = norm(acc), bRaw = next, bN = norm(next), maxK2 = Math.min(aN.length, bN.length, 300);
  for (let k = maxK2; k >= 4; k--) {
    if (aN.slice(aN.length - k) === bN.slice(0, k)) {
      let consumed = 0, seen = 0;
      for (let i = 0; i < bRaw.length && seen < k; i++) { if (norm(bRaw[i]).length) seen++; consumed = i + 1; }
      const rest = bRaw.slice(consumed).trim();
      return rest ? acc + (acc.endsWith(' ') ? '' : ' ') + rest : acc;
    }
  }
  return acc + (acc.endsWith(' ') ? '' : ' ') + next;
}

const KEY = CONFIG.openrouterApiKey;
const USD_THB = 36;
const INT = CONFIG.intervalSec, OV = CONFIG.overlapSec;

/* ── เลือกโมเดลจาก argument (ทางลัดชื่อสั้น) ── */
const SHORT = {
  'flash': 'google/gemini-2.5-flash',
  'flash-lite': 'google/gemini-2.5-flash-lite',
  'pro': 'google/gemini-2.5-pro',
  'gemini3': 'google/gemini-3-flash-preview',     // ใหม่สุด ใกล้ Pro
  'gpt-audio': 'openai/gpt-audio',
  'gpt-audio-mini': 'openai/gpt-audio-mini',
  'voxtral-small': 'mistralai/voxtral-small-24b-2507'
};
let MODEL = CONFIG.openrouterModel;
const modelArg = process.argv.slice(2).find(a => a in SHORT || (a.includes('/') && !a.endsWith('.wav')));
if (modelArg) MODEL = SHORT[modelArg] || modelArg;

/* หั่น WAV 16kHz 16-bit mono เป็นชิ้นแบบโหมดสด (ไม่ต้องใช้ ffmpeg) */
function sliceWav(buf, s, e) {
  const BPS = 32000, data = buf.subarray(44);
  const piece = data.subarray(s * BPS, Math.min(e * BPS, data.length));
  const h = Buffer.from(buf.subarray(0, 44));
  h.writeUInt32LE(36 + piece.length, 4); h.writeUInt32LE(piece.length, 40);
  return Buffer.concat([h, piece]);
}

/* list เฉพาะโฟลเดอร์/ไฟล์จริง — ข้าม .DS_Store และไฟล์ขยะ macOS */
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const subdirs = p => fs.readdirSync(p).filter(x => !x.startsWith('.') && isDir(path.join(p, x))).sort();

/* เลือกไฟล์กระจาย ๆ ทั่วทั้งคลัง */
function pickFiles(n) {
  const all = [];
  for (const day of subdirs('recordings')) {
    const ad = path.join('recordings', day, 'audio');
    if (!isDir(ad)) continue;
    for (const hr of subdirs(ad))
      for (const f of fs.readdirSync(path.join(ad, hr)).sort())
        if (f.endsWith('.wav')) all.push(path.join(ad, hr, f));
  }
  if (all.length <= n) return all;
  const step = all.length / n, out = [];
  for (let i = 0; i < n; i++) out.push(all[Math.floor(i * step)]);
  return out;
}

/* รัน Apple hear กับชิ้นเสียง (เขียน temp wav ก่อน) → คืน {text, noSpeech} */
function appleDraft(bytes) {
  if (!CONFIG.appleDraftAssist || !A.hearAvailable()) return Promise.resolve({});
  const tmp = path.join(os.tmpdir(), `tune-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
  fs.writeFileSync(tmp, Buffer.from(bytes));
  return A.transcribeWithApple(tmp).then(a => { try { fs.unlinkSync(tmp); } catch (e) {} return a || {}; })
    .catch(() => { try { fs.unlinkSync(tmp); } catch (e) {} return {}; });
}

/* ยิงจริง 1 ชิ้น — คืนผลดิบ + ผลหลัง pipeline + เหตุผลที่ทิ้ง */
async function callOne(bytes) {
  const seconds = bytes.length / 32000;
  const cap = Math.min(700, Math.max(400, Math.round(seconds * 16)));
  const a = await appleDraft(bytes);                  // 🆕 ร่าง Apple ในเครื่อง
  const draft = a.text || '', appleNoSpeech = !!a.noSpeech;
  const r = await fetch(CONFIG.openrouterBaseUrl.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'user', content: [
        { type: 'text', text: A.buildLivePrompt(draft) },
        { type: 'input_audio', input_audio: { data: Buffer.from(bytes).toString('base64'), format: 'wav' } }
      ] }],
      temperature: 0, max_tokens: cap, usage: { include: true },
      provider: { order: CONFIG.openrouterProviders, allow_fallbacks: true }
    })
  });
  if (!r.ok) return { err: r.status + ' ' + (await r.text().catch(() => '')).slice(0, 120) };
  const d = await r.json();
  const rawText = (d.choices?.[0]?.message?.content || '').trim();
  const outTokens = d.usage?.completion_tokens || 0;
  const usd = d.usage?.cost || 0;
  const hitCeiling = outTokens >= cap - 10;
  let text = A.sanitizeTranscript(rawText);
  let reason = '';
  if (A.looksLikeHallucination(text || rawText, hitCeiling, outTokens)) {
    reason = hitCeiling ? 'ลูปชนเพดาน' : /timestamp|เลขเวลา|กติกา|ถอดเสียงพูด/.test(text || rawText) ? 'ทวน prompt' : 'timestamp/เลขล้วน';
    text = '';
  } else if (appleNoSpeech && text.length < 25) {
    reason = 'หลอนจากความเงียบ (Apple ว่าเงียบ)';
    text = '';
  } else if (text) A.setLastGoodText(text);
  return { seconds, cap, outTokens, usd, rawText, text, reason, draft, appleNoSpeech, provider: d.provider || '' };
}

(async () => {
  let files;
  const args = process.argv.slice(2);
  const wavArgs = args.filter(a => a.endsWith('.wav'));
  const numArg = args.find(a => /^\d+$/.test(a));
  if (wavArgs.length) files = wavArgs;
  else files = pickFiles(numArg ? parseInt(numArg) : 8);

  const appleOn = CONFIG.appleDraftAssist && A.hearAvailable();
  console.log(`\n🔁 ลูปเทส ${files.length} ไฟล์ · โมเดล ${MODEL} · ตัดชิ้น ${INT}s+overlap ${OV}s · บริบท=${CONFIG.sttContextEnabled ? 'เปิด' : 'ปิด'} · ร่าง Apple=${appleOn ? 'เปิด 🆕' : 'ปิด (ไม่พบ hear)'}\n`);
  const stat = { chunks: 0, kept: 0, dropped: 0, byReason: {}, usd: 0, tokens: [], empties: 0 };
  const timeline = [];   // ผลสุดท้ายที่ผู้ใช้เห็น (รวม overlap แล้ว) ต่อไฟล์

  for (const f of files) {
    if (!fs.existsSync(f)) { console.log('⚠️ ไม่พบ', f); continue; }
    A.resetContext();                                  // เริ่มบริบทใหม่ต่อไฟล์
    const wav = fs.readFileSync(f);
    const total = Math.floor((wav.length - 44) / 32000);
    if (total < 2) continue;
    console.log(`\n━━ ${f}  (${total}s) ━━`);
    let start = 0, end = INT, i = 1, merged = '';
    while (start < total) {
      const piece = sliceWav(wav, start, Math.min(end, total));
      const res = await callOne(piece);
      stat.chunks++;
      if (res.err) { console.log(`  ชิ้น${i} ❌ ${res.err}`); }
      else {
        stat.usd += res.usd; stat.tokens.push(res.outTokens);
        if (res.reason) { stat.dropped++; stat.byReason[res.reason] = (stat.byReason[res.reason] || 0) + 1;
          console.log(`  ชิ้น${i} [${start}-${Math.min(end, total)}s] 🚫 ${res.reason} (${res.outTokens}/${res.cap} tok)`); }
        else if (!res.text) { stat.empties++;
          console.log(`  ชิ้น${i} [${start}-${Math.min(end, total)}s] ⬜ ว่าง (${res.outTokens} tok)`); }
        else { stat.kept++;
          merged = mergeText(merged, res.text);        // รวม overlap แบบเดียวกับแอป
          if (res.draft) console.log(`  ชิ้น${i} [${start}-${Math.min(end, total)}s]  📝 Apple: "${res.draft.replace(/\n/g, ' ')}"`);
          console.log(`  ชิ้น${i} [${start}-${Math.min(end, total)}s] ✅ ${res.outTokens} tok: "${res.text.replace(/\n/g, ' ')}"`); }
      }
      start = end - OV; end = start + INT + OV; i++;
      if (end - INT - OV >= total) break;
    }
    if (merged.trim()) timeline.push({ file: f, text: merged.trim() });
  }

  // ── สรุปสถิติเพื่อจูน ──
  const tk = stat.tokens.sort((a, b) => a - b);
  const med = tk.length ? tk[Math.floor(tk.length / 2)] : 0;
  const p90 = tk.length ? tk[Math.floor(tk.length * 0.9)] : 0;
  console.log(`\n${'═'.repeat(52)}`);
  console.log(`📊 สรุปจูน — ${stat.chunks} ชิ้นจาก ${files.length} ไฟล์`);
  console.log(`   ✅ เก็บได้ดี : ${stat.kept} (${(100 * stat.kept / stat.chunks).toFixed(0)}%)`);
  console.log(`   ⬜ ว่าง(เงียบ): ${stat.empties} (${(100 * stat.empties / stat.chunks).toFixed(0)}%)`);
  console.log(`   🚫 ทิ้ง(หลอน) : ${stat.dropped} (${(100 * stat.dropped / stat.chunks).toFixed(0)}%)`);
  for (const [k, v] of Object.entries(stat.byReason)) console.log(`        - ${k}: ${v}`);
  console.log(`   token เอาต์พุต: median ${med} · p90 ${p90} · สูงสุด ${tk[tk.length - 1] || 0}`);
  console.log(`   💰 ค่าใช้จ่ายเทสนี้: ฿${(stat.usd * USD_THB).toFixed(3)} (${stat.usd === 0 ? 'ฟรีหมด' : 'มีบางส่วนกินเครดิต'})`);
  console.log(`${'═'.repeat(52)}`);

  // ── ไทม์ไลน์ผลลัพธ์สุดท้าย (ที่ผู้ใช้เห็นจริง — รวม overlap แล้ว อ่านง่าย) ──
  console.log(`\n\n${'━'.repeat(52)}`);
  console.log(`📖 ผลลัพธ์สุดท้ายที่ผู้ใช้เห็น (เรียงตามเวลา · ตัดซ้ำแล้ว)`);
  console.log(`${'━'.repeat(52)}`);
  if (!timeline.length) {
    console.log('\n(ไม่มีข้อความ — ไฟล์ที่เทสเงียบทั้งหมด)\n');
  } else {
    for (const t of timeline) {
      const hhmm = (t.file.match(/(\d{2})-(\d{2})-\d{2}\.wav$/) || []);
      const when = hhmm.length ? `${hhmm[1]}:${hhmm[2]}` : path.basename(t.file);
      console.log(`\n🕘 ${when}`);
      console.log(`   ${t.text}`);
    }
    console.log('');
  }
})();
