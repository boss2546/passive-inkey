'use strict';
/* ============================================================================
 * ui/widget.js — ตรรกะวิดเจ็ต (renderer)
 * ----------------------------------------------------------------------------
 * หน้าที่: คุมปุ่ม/สถานะ UI + อัดเสียง + ตัดชิ้นตาม intervalSec + รวมข้อความ
 * พึ่งพา global จากไฟล์ที่โหลดก่อนหน้า:
 *   audio-dsp.js → RollingBuffer, downsample, encodeWAV, peakLevel, activityRatio
 *   merge.js     → mergeText, lastSpeaker, dropLeadingSpeaker
 * คุยกับ main ผ่าน window.api.* (จาก preload.js)
 * ========================================================================== */

/* ----- ไอคอน SVG (สลับตามสถานะ) ----- */
const MIC_ON  = '<svg viewBox="0 0 24 24"><path fill="#fff" d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3z"/><path fill="#fff" d="M17 11a1 1 0 1 1 2 0 7 7 0 0 1-6 6.92V21a1 1 0 1 1-2 0v-3.08A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0z"/></svg>';
const MIC_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="#0a0a0b" stroke-width="2" stroke-linecap="round"><path d="M2 2l20 20"/><path d="M9 9v2a3 3 0 0 0 4.5 2.6M15 11V6a3 3 0 0 0-5.9-.7"/><path d="M17 11a5 5 0 0 1-.3 1.7M12 18.5V21M8 21h8M5 11a7 7 0 0 0 10 6.3"/></svg>';
const MON_ON  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
const MON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M3 3l18 18"/></svg>';

/* ----- ค่า/สถานะ ----- */
let CFG = { intervalSec: 30, overlapSec: 5 };   // ค่าเริ่ม (เผื่อ getConfig พลาด) — ค่าจริงมาจาก main
const TARGET_SR = 16000;                        // sample rate ปลายทางที่ส่งถอด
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
  micBtn.innerHTML = MIC_OFF; micBtn.onclick = toggleAudio;
  $('scrBtn').innerHTML = MON_OFF; $('scrBtn').onclick = toggleScreen;
  $('filesBtn').onclick = () => window.api.openRecordings();
  $('minBtn').onclick = () => setMode('pill');
  $('expBtn').onclick = () => setMode('expanded');
  setupQuit('quitBtn');   // ปุ่มปิดในโหมดขยาย (กดสองครั้งกันพลาด)
  setupQuit('quitBtn2');  // ปุ่มปิดในโหมด pill
  window.addEventListener('contextmenu', e => { e.preventDefault(); window.api.contextMenu(); });

  // คำสั่งจาก main (แตะหน้าจอ / เมนู / สถานะจอ)
  window.api.onStartRecording(() => { if (!recording) startAudio(); });
  window.api.onToggleRecord(() => toggleAudio());
  window.api.onScreenState(on => setScreenUI(on));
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
  const ov = CFG.overlapSec * TARGET_SR;
  const endSample = ring.base + ring.total;
  const startSample = Math.max(0, (prevEndSample ? prevEndSample - ov : 0));
  if (endSample - startSample < TARGET_SR) return queue; // สั้นกว่า 1 วิ ข้าม
  const samples = ring.slice(startSample, endSample);    // ตัด "ตอนนี้" (ก่อนเข้าคิว — เวลาตรง)
  prevEndSample = endSample;
  ring.dropBefore(endSample - ov - TARGET_SR);
  const dur = (samples.length / TARGET_SR).toFixed(1);

  // silence gate 2 ด่าน: (1) พีค = เงียบสนิท (2) VAD = มีแต่เสียงห้อง/ฮัม ไม่มีจังหวะพูด
  // สำคัญมาก: ความเงียบที่หลุดไปถึงโมเดล = โมเดลแต่งบทพูดปลอมจาก sttContext (เจอจริง 11 มิ.ย.)
  if (CFG.silenceSkip) {
    const pk = peakLevel(samples);
    const ar = activityRatio(samples, TARGET_SR);
    if (pk < (CFG.silenceThreshold || 0.0025) || ar < (CFG.vadMinActiveRatio || 0.015)) {
      window.api.log(`🔇 ข้ามชิ้น ${dur}s — ไม่พบเสียงพูด (peak ${pk.toFixed(3)} · เฟรมพูด ${(ar * 100).toFixed(1)}% — ไม่ยิง API)`);
      return queue;
    }
  }

  window.api.log(`✂️ ตัดช่วงเสียง ${dur}s${isFinal ? ' (ชิ้นท้าย)' : ''} → เข้าคิวถอด`);
  const wav = encodeWAV(samples, TARGET_SR);
  queue = queue.then(() => transcribe(wav)).catch(() => {});  // ต่อคิวเสมอ แม้ชิ้นก่อน error
  return queue;
}

// ส่ง WAV ให้ main ถอด → รวมข้อความ → โชว์ + เขียนไฟล์
async function transcribe(wav) {
  const bytes = new Uint8Array(await wav.arrayBuffer());
  const res = await window.api.transcribe(bytes);
  if (res.error) { sub.textContent = 'ผิดพลาด'; return; }
  if (res.text) {
    const before = fullText;
    // กันป้ายผู้พูดซ้ำตรงรอยต่อ: ถ้าชิ้นใหม่ขึ้นต้นด้วยคนเดิมที่พูดค้างไว้ → ตัดป้ายนำออก
    // (เช่น "...บอส: A" + "บอส: B" → ไม่ให้เป็น "บอส: A บอส: B")
    let chunk = res.text;
    const ls = lastSpeaker(fullText);
    if (ls) chunk = dropLeadingSpeaker(chunk, ls);
    const merged = mergeText(fullText, chunk);
    const delta = merged.slice(before.length);             // เฉพาะข้อความใหม่ (ตัด overlap แล้ว)
    if (delta.trim()) window.api.appendTranscript(delta);   // ต่อท้ายไฟล์รายชั่วโมง
    // จำกัดหน่วยความจำ: เก็บท้าย ๆ พอ (จอโชว์ 220 ตัว · merge เทียบ ≤300 ตัว)
    // เดิมโตไม่จำกัด — อัดทั้งวัน = สตริงหลายแสนตัวค้างใน RAM
    fullText = merged.length > 8000 ? merged.slice(-4000) : merged;
    renderText();
    sub.textContent = 'อัปเดต ' + nowHM();
  }
}
