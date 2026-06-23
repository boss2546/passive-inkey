'use strict';
/* ============================================================================
 * ui/widget.js — ตรรกะวิดเจ็ต (renderer)
 * ----------------------------------------------------------------------------
 * หน้าที่: คุมปุ่ม/สถานะ UI + อัดเสียง + ตัดชิ้นตาม intervalSec + รวมข้อความ
 * พึ่งพา global จากไฟล์ที่โหลดก่อนหน้า:
 *   audio-dsp.js → RollingBuffer, downsample, encodeWAV
 *   merge.js     → mergeText
 * คุยกับ main ผ่าน window.api.* (จาก preload.js)
 * ========================================================================== */

/* ----- ไอคอน SVG (สลับตามสถานะ) ----- */
const MIC_ON  = '<svg viewBox="0 0 24 24"><path fill="#fff" d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3z"/><path fill="#fff" d="M17 11a1 1 0 1 1 2 0 7 7 0 0 1-6 6.92V21a1 1 0 1 1-2 0v-3.08A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0z"/></svg>';
const MIC_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="#0a0a0b" stroke-width="2" stroke-linecap="round"><path d="M2 2l20 20"/><path d="M9 9v2a3 3 0 0 0 4.5 2.6M15 11V6a3 3 0 0 0-5.9-.7"/><path d="M17 11a5 5 0 0 1-.3 1.7M12 18.5V21M8 21h8M5 11a7 7 0 0 0 10 6.3"/></svg>';
const MON_ON  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
const MON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M3 3l18 18"/></svg>';

/* ----- ค่า/สถานะ ----- */
let CFG = { intervalSec: 30, overlapSec: 5 };   // ค่าเริ่ม (เผื่อ getConfig พลาด) — ค่าจริงมาจาก main
let TARGET_SR = 16000;                           // sample rate ปลายทางที่ส่งถอด (override จาก config ใน init)
let audioCtx, mediaStream, srcNode, procNode;
let recording = false, screenOn = false;
let ring = null, fireTimer = null, prevEndSample = 0, fullText = '';
let queue = Promise.resolve();   // คิวถอดเสียง: ชิ้นต่อชิ้นตามลำดับ (กัน API ช้าแล้วผลกลับสลับเวลา)

const two = n => String(n).padStart(2, '0');
const nowHM = () => { const d = new Date(); return two(d.getHours()) + ':' + two(d.getMinutes()); };
const $ = id => document.getElementById(id);
const micBtn = $('micBtn'), dot = $('dot'), pdot = $('pdot'), sub = $('sub'), textEl = $('text');

/* ===================== เริ่มต้น ===================== */
init();
async function init() {
  try { CFG = await window.api.getConfig(); } catch (e) {}
  TARGET_SR = CFG.audioSampleRate || 16000;       // ใช้ sample rate จาก config

  // ⚡ ปุ่ม + อีเวนต์ — ลงทะเบียน "ก่อนเสมอ" (ห้ามให้การโหลด voiceprint มาคั่น
  //    ไม่งั้นถ้าบอสแตะหน้าจอตอน VP ยังโหลด → คำสั่ง start-recording หาย → ไม่อัดเสียง · เจอจริง 23 มิ.ย.)
  micBtn.innerHTML = MIC_OFF; micBtn.onclick = toggleAudio;
  $('scrBtn').innerHTML = MON_OFF; $('scrBtn').onclick = toggleScreen;
  $('filesBtn').onclick = () => window.api.openRecordings();
  $('minBtn').onclick = () => setMode('pill');
  $('expBtn').onclick = () => setMode('expanded');
  setupQuit('quitBtn');   // ปุ่มปิดในโหมดขยาย (กดสองครั้งกันพลาด)
  setupQuit('quitBtn2');  // ปุ่มปิดในโหมด pill
  window.addEventListener('contextmenu', e => { e.preventDefault(); window.api.contextMenu(); });
  window.api.onStartRecording(() => { if (!recording) startAudio(); });
  window.api.onToggleRecord(() => toggleAudio());
  window.api.onScreenState(on => setScreenUI(on));

  // 🔊 voiceprint: โหลดโมเดล + ลายเสียงบอส แบบ "เบื้องหลัง" (ไม่บล็อกการลงทะเบียนข้างบน)
  //    ระหว่างยังโหลดไม่เสร็จ fireChunk เช็ค VP.isReady() เอง → ชิ้นแรกถอดแบบไม่ติดป้ายไปก่อน ไม่พังแอป
  if (CFG.labelSpeaker) {
    (async () => {
      try {
        const bv = await window.api.getBossPrint();
        await VP.init(bv);
        window.api.log('🔊 voiceprint พร้อม — จะติดป้ายผู้พูด (บอส/คนอื่น)');
      } catch (e) {
        CFG.labelSpeaker = false;
        window.api.log('⚠️ voiceprint ใช้ไม่ได้ → ถอดแบบไม่ติดป้าย: ' + (e && e.message ? e.message : e));
      }
    })();
  }
}

/* ===================== ปุ่มปิดโปรแกรม (กดยืนยัน 2 ครั้ง) ===================== */
function setupQuit(id) {
  const btn = $(id);
  if (!btn) return;
  let armed = false, timer = null;
  const reset = () => { armed = false; btn.classList.remove('confirm'); btn.textContent = ''; btn.innerHTML = X_SVG; };
  btn.onclick = () => {
    if (armed) { window.api.log('⏏️ ปิดโปรแกรมจากปุ่ม'); window.api.quit(); return; }
    armed = true;                                   // ครั้งแรก = ถามยืนยัน
    btn.classList.add('confirm'); btn.textContent = 'ปิดจริง?';
    clearTimeout(timer); timer = setTimeout(reset, 2500); // ไม่กดซ้ำใน 2.5 วิ → ยกเลิก
  };
}
const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/* ===================== โหมดขยาย/ย่อ ===================== */
function setMode(mode) {
  $('expanded').style.display = mode === 'pill' ? 'none' : 'block';
  $('pill').style.display     = mode === 'pill' ? 'flex' : 'none';
  window.api.setMode(mode);
}

/* ===================== ปุ่มจอ (OCR) ===================== */
function setScreenUI(on) {
  screenOn = on;
  const b = $('scrBtn');
  b.className = 'bscr ' + (on ? 'on' : 'off');
  b.innerHTML = on ? MON_ON : MON_OFF;
}
function toggleScreen() {
  const on = !screenOn;
  setScreenUI(on);
  window.api.setScreen(on);
  window.api.log(on ? '🖥️ เปิดบันทึกหน้าจอ' : '🖥️ ปิดบันทึกหน้าจอ');
}

/* ===================== UI เสียง ===================== */
function renderText() {
  textEl.textContent = fullText.slice(-220) || 'แตะไมค์เพื่อเริ่มฟัง';
  textEl.classList.toggle('empty', !fullText);
}
function setRecUI(on) {
  recording = on;
  dot.className = 'dot ' + (on ? 'rec' : 'idle');
  pdot.className = 'dot ' + (on ? 'rec' : 'idle');
  sub.textContent = on ? 'กำลังฟัง' : 'พร้อม';
  micBtn.className = 'bmic ' + (on ? 'on' : 'off');
  micBtn.innerHTML = on ? MIC_ON : MIC_OFF;
}

/* ===================== อัด/หยุด ===================== */
function toggleAudio() { recording ? stopAudio() : startAudio(); }

async function startAudio() {
  window.api.log('🎙️ ขอสิทธิ์ไมโครโฟน...');
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    sub.textContent = 'เปิดไมค์ไม่ได้';
    window.api.log('❌ เปิดไมค์ไม่ได้: ' + e.message);
    return;
  }
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  srcNode = audioCtx.createMediaStreamSource(mediaStream);
  procNode = audioCtx.createScriptProcessor(4096, 1, 1);
  ring = new RollingBuffer(); prevEndSample = 0; fullText = ''; renderText();
  procNode.onaudioprocess = e => ring.push(downsample(e.inputBuffer.getChannelData(0), audioCtx.sampleRate, TARGET_SR));
  srcNode.connect(procNode); procNode.connect(audioCtx.destination);
  setRecUI(true);
  window.api.log(`▶️ เริ่มอัดเสียง · ถอดทุก ${CFG.intervalSec}s, overlap ${CFG.overlapSec}s`);
  fireTimer = setInterval(fireChunk, CFG.intervalSec * 1000);
  const firstMs = (CFG.firstFireSec || 5) * 1000;           // ชิ้นแรกเร็วพิเศษ ให้รู้สึกเรียลไทม์
  setTimeout(() => { if (recording) fireChunk(); }, firstMs);
}

async function stopAudio() {
  setRecUI(false);
  clearInterval(fireTimer);
  window.api.log('⏹️ หยุดอัด · กำลังถอดชิ้นสุดท้าย');
  await fireChunk(true);
  try {
    procNode.disconnect(); srcNode.disconnect();
    mediaStream.getTracks().forEach(t => t.stop());
    await audioCtx.close();
  } catch (e) {}
}

// ตัดช่วงเสียง [ครั้งก่อน − overlap , ตอนนี้] แล้วเข้าคิวส่งถอด
// คิวสำคัญ: ถ้า API ช้ากว่า intervalSec ชิ้นถัดไปต้อง "รอ" ไม่ใช่แซง — ไม่งั้นข้อความเรียงผิดเวลา
function fireChunk(isFinal = false) {
  if (!ring || ring.length === 0) return queue;
  const ov = (CFG.labelSpeaker ? 0 : CFG.overlapSec) * TARGET_SR;  // โหมดติดป้าย: ไม่ overlap (VAD ตัดตามช่วงพูดเอง · กันซ้ำตรงรอยต่อ)
  const endSample = ring.base + ring.total;
  const startSample = Math.max(0, (prevEndSample ? prevEndSample - ov : 0));
  if (endSample - startSample < TARGET_SR) return queue; // สั้นกว่า 1 วิ ข้าม
  const samples = ring.slice(startSample, endSample);    // ตัด "ตอนนี้" (ก่อนเข้าคิว — เวลาตรง)
  prevEndSample = endSample;
  ring.dropBefore(endSample - ov - TARGET_SR);
  const dur = (samples.length / TARGET_SR).toFixed(1);

  window.api.log(`✂️ ตัดช่วงเสียง ${dur}s${isFinal ? ' (ชิ้นท้าย)' : ''} → เข้าคิวถอด`);
  if (CFG.labelSpeaker && VP.isReady()) {
    queue = queue.then(() => transcribeLabeled(samples)).catch(() => {});  // ติดป้ายผู้พูด (VAD ตัดตามคำพูด)
  } else {
    const wav = encodeWAV(samples, TARGET_SR);
    queue = queue.then(() => transcribe(wav)).catch(() => {});             // แกนล้วนเดิม
  }
  return queue;
}

// ส่ง WAV ให้ main ถอด → รวมข้อความ → โชว์ + เขียนไฟล์
async function transcribe(wav) {
  const bytes = new Uint8Array(await wav.arrayBuffer());
  const res = await window.api.transcribe(bytes);
  if (res.error) { sub.textContent = 'ผิดพลาด'; return; }
  if (res.text) {
    const before = fullText;
    const merged = mergeText(fullText, res.text);
    const delta = merged.slice(before.length);             // เฉพาะข้อความใหม่ (ตัด overlap แล้ว)
    if (delta.trim()) window.api.appendTranscript(delta);   // ต่อท้ายไฟล์รายชั่วโมง
    // จำกัดหน่วยความจำ: เก็บท้าย ๆ พอ (จอโชว์ 220 ตัว · merge เทียบ ≤300 ตัว)
    // เดิมโตไม่จำกัด — อัดทั้งวัน = สตริงหลายแสนตัวค้างใน RAM
    fullText = merged.length > 8000 ? merged.slice(-4000) : merged;
    renderText();
    sub.textContent = 'อัปเดต ' + nowHM();
  }
}

/* ===================== โหมดติดป้ายผู้พูด v3 (labelSpeaker) =====================
 * Pass 1: ถอดทั้งก้อน (Gemini แยก turn A/B/C + เวลา · ไม่ใส่ชื่อ) → voiceprint score ต่อ turn
 *         → เฉลี่ยต่อผู้พูด argmax = บอส → เกณฑ์ "ต่ำกว่า 10% = ไม่ใช่บอส" + override เสียงสุดขั้ว
 * Pass 2: ส่งบททั้งหมดให้ LLM ตรวจบริบท แก้คำสั้น/ก้ำกึ่งที่ขัดความต่อเนื่อง (ล็อกคำยาวคะแนนชัด)
 * (ตรงกับ prototype v3 ในเซนบล็อก — ดู reports/เบรกดาวน์-v3-*.html)
 * ========================================================================== */
const VP_LOCK_HI = 0.6, VP_STRONG_HI = 0.6, VP_BOSS_MIN = 0.10, VP_MIN_LEN = 14;
const vclen = s => String(s || '').replace(/\s/g, '').length;
const vtsec = str => { const m = String(str || '').match(/(\d+):(\d+)/); return m ? (+m[1]) * 60 + (+m[2]) : null; };
function vExtractJson(s) {
  s = String(s || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const i = s.indexOf('{'), j = s.lastIndexOf('}'); if (i < 0 || j < 0) return null;
  const body = s.slice(i, j + 1);
  for (const tail of ['', '"}]}', ']}', '}']) { try { return JSON.parse(body + tail); } catch (e) {} }
  return null;
}

async function transcribeLabeled(samples) {
  const SR = TARGET_SR, thr = CFG.speakerThreshold || 0.35, totalSec = samples.length / SR;

  // Pass 1a: ถอด 10 นาที + แยกผู้พูด (main ยิง Gemini)
  const wav = encodeWAV(samples, SR);
  const bytes = new Uint8Array(await wav.arrayBuffer());
  let dia; try { dia = await window.api.transcribeDiar(bytes); } catch (_) { return; }
  const turns = (dia && dia.turns) || [];
  if (!turns.length) { window.api.log('🔇 ช่วงนี้ไม่มีบทพูด'); return; }

  // Pass 1b: voiceprint score ต่อ turn (ตัดช่วงเสียงตาม timestamp)
  const scores = [];
  for (let i = 0; i < turns.length; i++) {
    const s = vtsec(turns[i].start);
    const e = (i + 1 < turns.length ? (vtsec(turns[i + 1].start) ?? totalSec) : totalSec);
    let sc = null;
    if (s != null) {
      const a = Math.max(0, Math.floor(s * SR)), b = Math.min(samples.length, Math.floor(Math.max(s + 0.5, e) * SR));
      if (b - a >= SR * 0.4) { try { sc = await VP.score(samples.subarray(a, b), SR); } catch (_) {} }
    }
    scores.push(sc);
  }

  // ตัดสินบอส: เฉลี่ยต่อผู้พูด → argmax (ต้อง ≥ thr)
  const by = {}; turns.forEach((t, i) => { if (scores[i] != null) (by[t.spk] = by[t.spk] || []).push(scores[i]); });
  const avg = {}; for (const k in by) avg[k] = by[k].reduce((x, y) => x + y, 0) / by[k].length;
  let boss = null, best = -2; for (const k in avg) if (avg[k] > best) { best = avg[k]; boss = k; }
  if (best < thr) boss = null;
  // log คะแนนรายผู้พูด — ไว้ดูว่าทำไมบอส 0 (score ต่ำ? เกณฑ์สูงไป? วัดไม่ได้?)
  const spkLine = Object.keys(avg).sort().map(k => k + '=' + Math.round(avg[k] * 100) + '%').join(' · ');
  window.api.log(`🎚️ คะแนนผู้พูด: ${spkLine || '(วัดไม่ได้)'} → บอส=${boss || 'ไม่พบ'} (เกณฑ์ ${Math.round(thr * 100)}%)`);

  // baseTag: override เสียงสุดขั้ว (เฉพาะคำยาว) + เกณฑ์ "ต่ำกว่า 10% = ไม่ใช่บอส"
  const baseTag = turns.map((t, i) => {
    const sc = scores[i], long = vclen(t.text) >= VP_MIN_LEN;
    if (sc != null) {
      if (sc >= VP_STRONG_HI && long && t.spk !== boss) return 'บอส';
      if (sc < VP_BOSS_MIN) return 'คนอื่น';
    }
    return t.spk === boss ? 'บอส' : 'คนอื่น';
  });

  // Pass 2: ตรวจบริบท (เฉพาะเมื่อช่วงนี้มีป้ายบอสอย่างน้อย 1 — บอสไม่อยู่เลยก็ไม่ต้องเปลือง LLM)
  let fixes = {};
  if (baseTag.includes('บอส')) { try { fixes = await refineLabels(turns, scores, baseTag); } catch (_) {} }

  // ติดป้าย → เขียนไฟล์ + โชว์
  let out = '';
  turns.forEach((t, i) => { out += `[${fixes[i] || baseTag[i]}] ${(t.text || '').trim()}\n`; });
  window.api.appendTranscript(out);
  const bossN = baseTag.filter((_, i) => (fixes[i] || baseTag[i]) === 'บอส').length;
  window.api.log(`🔊 ติดป้าย ${turns.length} turns · บอส ${bossN} · Pass2 แก้ ${Object.keys(fixes).length}`);
  const nf = fullText + out;
  fullText = nf.length > 8000 ? nf.slice(-4000) : nf;
  renderText();
  sub.textContent = 'อัปเดต ' + nowHM();
}

// Pass 2 — ส่งบททั้งหมดให้ LLM ดูบริบท คืน { index: 'บอส'|'คนอื่น' } เฉพาะบรรทัดที่แก้
async function refineLabels(turns, scores, baseTag) {
  const lines = turns.map((t, i) => {
    const sc = scores[i], isShort = vclen(t.text) < VP_MIN_LEN;
    const locked = (sc != null && !isShort && (sc >= VP_LOCK_HI || sc < VP_BOSS_MIN));
    const conf = sc == null ? 'ไม่มีคะแนน'
      : isShort ? 'เสียงสั้น-เชื่อไม่ได้-ใช้บริบท'
      : (sc >= VP_LOCK_HI ? 'ชัด-บอส' : (sc < VP_BOSS_MIN ? 'ชัด-ไม่ใช่' : 'ก้ำกึ่ง' + Math.round(sc * 100) + '%'));
    return i + '|' + baseTag[i] + '|' + conf + (locked ? '[ล็อก]' : '') + '|' + (t.text || '');
  }).join('\n');
  const prompt = `บทสนทนาถอดจากเสียง ติดแท็ก [บอส/คนอื่น] จาก voiceprint แล้ว แต่บางบรรทัดเสียงไม่ชัด อาจติดผิด
"บอส" = เจ้าของเครื่อง คนที่เล่า/อธิบายเรื่องของตัวเอง (มักพูดแทนตัวว่า "น้อง")
รูปแบบแต่ละบรรทัด: ลำดับ|แท็กปัจจุบัน|ความมั่นใจ|ข้อความ

${lines}

งาน: ดูความต่อเนื่องของบทสนทนา แล้วแก้แท็กบรรทัดที่ความมั่นใจเป็น "ก้ำกึ่ง" หรือ "เสียงสั้น-เชื่อไม่ได้-ใช้บริบท" ให้ถูกตามบริบท
- บรรทัด "เสียงสั้น" → ตัดสินจากบริบทล้วน: ขนาบด้วยบอสทั้งสองข้าง=บอส, ถาม-ตอบสลับกับบอส=คนอื่น
- บรรทัด "ก้ำกึ่ง" → แก้ถ้าขัดความต่อเนื่องชัดเจน
ห้ามแก้บรรทัดที่มี [ล็อก] · ถ้าบริบทไม่ชัดให้คงเดิม อย่าเดามั่ว
ตอบ JSON เฉพาะบรรทัดที่แก้: {"fix":[{"i":12,"tag":"บอส"}]} (ถ้าไม่ต้องแก้เลยตอบ {"fix":[]})`;
  const r = await window.api.chatRefine(prompt);
  const jo = vExtractJson(r && r.text);
  const fixes = {};
  if (jo && Array.isArray(jo.fix)) for (const f of jo.fix) {
    const i = +f.i; if (!(i >= 0 && i < turns.length)) continue;
    const sc = scores[i], isShort = vclen(turns[i].text) < VP_MIN_LEN;
    const locked = (sc != null && !isShort && (sc >= VP_LOCK_HI || sc < VP_BOSS_MIN));
    if (!locked && (f.tag === 'บอส' || f.tag === 'คนอื่น')) fixes[i] = f.tag;
  }
  return fixes;
}
