'use strict';
/* ============================================================================
 * main.js — จุดเริ่มแอป (Electron Main process)
 * ----------------------------------------------------------------------------
 * ไฟล์นี้ทำแค่ 2 อย่าง:
 *   1) วงจรชีวิตแอป (เปิดหน้าต่าง, autostart, ตื่นจากสลีป)
 *   2) ต่อสาย IPC ระหว่าง renderer (วิดเจ็ต/prompt) กับโมดูล lib/*
 * ตรรกะจริงทั้งหมดอยู่ในโมดูล:
 *   config.js            ค่าตั้ง
 *   lib/windows.js       หน้าต่าง
 *   lib/screen-recorder  จับหน้าจอ + OCR
 *   lib/asr.js           ถอดเสียง
 *   lib/storage.js       อ่าน/เขียนไฟล์
 * ========================================================================== */

const { app, ipcMain, Menu, shell, powerMonitor } = require('electron');
const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./config');
const { log } = require('./lib/logger');
const win = require('./lib/windows');
const screenRec = require('./lib/screen-recorder');
const { transcribeAudio, transcribeDiar, chatRefineText } = require('./lib/asr');
const storage = require('./lib/storage');
const retry = require('./lib/retry-queue');

// ส่งข้อความไปยังวิดเจ็ต (ถ้ายังมีหน้าต่างอยู่)
function sendToWidget(channel, ...args) {
  const w = win.widget();
  if (w && !w.isDestroyed()) w.webContents.send(channel, ...args);
}

// ป้ายเวอร์ชัน + "เวลาโค้ดล่าสุด" (newest mtime ของซอร์ส) — แก้โค้ดแล้ว restart ตัวเลขนี้จะเปลี่ยน
// ไว้ยืนยันด้วยตาว่ากำลังรันโค้ดเวอร์ชันไหน (กันงงว่า "อัปเดตติดหรือยัง")
function buildStamp() {
  let ver = '?';
  try { ver = require('./package.json').version; } catch (e) {}
  let newest = 0;
  try {
    const files = ['main.js', 'config.js', ...fs.readdirSync(path.join(__dirname, 'lib')).map(f => 'lib/' + f)];
    for (const f of files) {
      try { const m = fs.statSync(path.join(__dirname, f)).mtimeMs; if (m > newest) newest = m; } catch (e) {}
    }
  } catch (e) {}
  const z = n => String(n).padStart(2, '0');
  const d = newest ? new Date(newest) : null;
  const when = d ? `${z(d.getDate())}/${z(d.getMonth() + 1)} ${z(d.getHours())}:${z(d.getMinutes())}น.` : '?';
  return `v${ver} · โค้ดล่าสุด ${when}`;
}

/* ===================== วงจรชีวิต ===================== */
app.whenReady().then(() => {
  log(`🏷️ PassiveINKEY ${buildStamp()}`);          // โชว์เวอร์ชัน+เวลาโค้ดล่าสุด ตั้งแต่บรรทัดแรก
  log(`💸 โหมดค่าใช้จ่าย: ${CONFIG.freeOnly ? 'ฟรีล้วน — ใช้เฉพาะ key ฟรี ไม่หักเครดิต (ชนลิมิต=เข้าคิวถอดซ้ำ)' : 'ปกติ — ฟรีก่อน เด้งเครดิตถ้าชนลิมิต'}`);
  log(`🧵 ส่งบริบทต่อเนื่อง: ${CONFIG.sendContext ? 'เปิด' : 'ปิด'} · 👤 ระบุผู้พูด: ${CONFIG.identifySpeakers ? `เปิด (รู้จัก ${(CONFIG.people || []).length} คน · best-effort)` : 'ปิด'}`);
  if (CONFIG.autoStartOnBoot) {
    try { app.setLoginItemSettings({ openAtLogin: true }); } catch (e) {}
  }

  // ให้ screen-recorder แจ้งสถานะ (เปิด/ปิด) กลับมาอัปเดตปุ่มบนวิดเจ็ต
  screenRec.setStateListener(on => sendToWidget('screen-state', on));

  win.createWidget();
  win.createPrompt();
  storage.cleanupOldRecordings(CONFIG.keepDays);   // ลบบันทึกเก่าตามอายุ (ปิดอยู่ถ้า keepDays = 0)

  // คิวถอดเสียงซ้ำเมื่อเน็ตกลับ (P1) — กู้ชิ้นที่ถอดไม่สำเร็จตอนเน็ตหลุด ไม่ให้เสียงหายถาวร
  if (CONFIG.retryEnabled) {
    const left = retry.load();                       // โหลดคิวค้างจากครั้งก่อน (เผื่อปิดแอปตอนเน็ตยังหลุด)
    if (left) log(`♻️ มีไฟล์เสียงค้างรอถอดซ้ำ ${left} ชิ้น`);
    retry.start({
      transcribe: transcribeAudio,
      onText: (wavPath, text) => storage.appendRecovered(wavPath, text),
      intervalSec: CONFIG.retryIntervalSec, batch: CONFIG.retryBatch, maxTries: CONFIG.retryMaxTries
    });
  }

  // 🧹 จัดเรียบ OCR อัตโนมัติ — เคลียร์ทุกชั่วโมงที่จบแล้ว (catch-up ตอนเปิด + วนเช็คเป็นระยะ)
  //    ใช้ lib/ocr-tidy (ฟังก์ชันเพียว ไม่ใช้ AI ไม่ยิง API) · อ่านดิบอย่างเดียว ไม่แตะ screen-HH.md
  if (CONFIG.ocrTidyEnabled !== false) {
    const runTidy = () => { try { const n = storage.tidyPending(); if (n) log(`🧹 จัดเรียบ OCR แล้ว ${n} ชั่วโมง`); } catch (e) { log('⚠️ จัดเรียบ OCR error:', e.message); } };
    runTidy();                                                    // catch-up ชั่วโมงเก่าที่ค้าง
    setInterval(runTidy, (CONFIG.ocrTidyIntervalSec || 300) * 1000);
  }
  log('🚀 แอปเริ่มทำงาน · วิดเจ็ตมุมล่างขวา · กำลังโชว์หน้าจอเริ่ม (แตะที่จอเพื่อเริ่ม)');

  if (CONFIG.promptOnWake) {
    powerMonitor.on('resume', win.showPrompt);
    powerMonitor.on('unlock-screen', win.showPrompt);
  }
  app.on('activate', win.ensureWidget);
});

// ไม่ปิดแอปเมื่อปิดหน้าต่าง — อยู่เป็น background ต่อ (ออกผ่านเมนูคลิกขวา)
app.on('window-all-closed', () => {});

/* ===================== IPC ===================== */

// renderer ขอค่าคอนฟิก — ส่งเฉพาะที่วิดเจ็ตใช้จริงเท่านั้น
// ห้ามส่ง CONFIG ทั้งก้อนเด็ดขาด: ในนั้นมี API key (least privilege — renderer ไม่ควรเห็นความลับ)
ipcMain.handle('get-config', () => ({
  intervalSec: CONFIG.intervalSec,
  overlapSec: CONFIG.overlapSec,
  firstFireSec: CONFIG.firstFireSec,
  audioSampleRate: CONFIG.audioSampleRate,
  labelSpeaker: CONFIG.labelSpeaker,
  speakerThreshold: CONFIG.speakerThreshold
}));

// ลายเสียงบอส (voiceprint) — อ่านไฟล์ส่งให้ renderer (renderer เอาไปเทียบในเครื่อง)
// คืน vector (array) หรือ null ถ้าไม่มีไฟล์ → renderer จะ fallback ถอดแบบไม่ติดป้าย
ipcMain.handle('get-bossprint', () => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'boss-voiceprint.json'), 'utf8'));
    return (j && Array.isArray(j.vector)) ? j.vector : null;
  } catch (e) { log('⚠️ อ่าน boss-voiceprint.json ไม่ได้:', e.message); return null; }
});

// แตะหน้าจอเต็ม = เริ่มทั้งเสียง (renderer) + จอ (main)
ipcMain.on('prompt-start', () => {
  log('👆 แตะหน้าจอ → เริ่มทั้งเสียง + จอ');
  const p = win.prompt();
  if (p && !p.isDestroyed()) p.hide();
  sendToWidget('start-recording');
  screenRec.start();
});

// กด "ไม่ใช้ตอนนี้" / Esc = ปิดหน้าจอเต็มเฉย ๆ
ipcMain.on('prompt-dismiss', () => {
  const p = win.prompt();
  if (p && !p.isDestroyed()) p.hide();
});

// ปุ่มจอบนวิดเจ็ต (เปิด/ปิดบันทึกหน้าจอ)
ipcMain.on('set-screen', (e, { on }) => { on ? screenRec.start() : screenRec.stop(); });

// ย่อ/ขยายวิดเจ็ต
ipcMain.handle('set-mode', (e, { mode }) => { win.setWidgetMode(mode); return true; });

// เมนูคลิกขวา (เริ่ม/หยุดอัด, ออกจากแอป)
ipcMain.on('context-menu', () => {
  Menu.buildFromTemplate([
    { label: 'เริ่ม/หยุด อัด', click: () => sendToWidget('toggle-record') },
    { type: 'separator' },
    { label: 'ออกจากแอป', click: () => app.quit() }
  ]).popup();
});
ipcMain.on('quit', () => app.quit());

// เปิดโฟลเดอร์ไฟล์ที่เก็บ
ipcMain.on('open-recordings', () => {
  const dir = storage.recordingsDir();
  log('📁 เปิดโฟลเดอร์:', dir);
  shell.openPath(dir);
});

// log จากฝั่งวิดเจ็ต
ipcMain.on('log', (e, msg) => log('•', msg));

// เขียนข้อความถอดเสียง (เฉพาะส่วนใหม่) ต่อท้ายไฟล์รายชั่วโมง
ipcMain.on('append-transcript', (e, { text }) => storage.appendTranscript(text));

// ถอดเสียง: เก็บไฟล์ WAV ลงเครื่อง → ถอดด้วย OpenRouter/Gemini (Typhoon สำรอง)
let liveContext = [];   // ข้อความ ~2 ชิ้นล่าสุด (ส่งเป็นบริบทให้ชิ้นถัดไป — คำ/ประโยคต่อเนื่องตรงรอยต่อ 30 วิ)
ipcMain.handle('transcribe', async (e, { bytes }) => {
  const wavPath = storage.saveAudio(bytes);          // เก็บไฟล์เสียงจริงไว้ (รายวัน/ชั่วโมง)
  const prev = CONFIG.sendContext ? liveContext.join(' ').slice(-400) : '';  // บริบทชิ้นก่อน (ตัดท้าย ~400 ตัว กันเปลือง)
  const res = await transcribeAudio(bytes, prev);
  if (CONFIG.sendContext && res && res.text && res.text.trim()) {            // เก็บผลล่าสุดไว้เป็นบริบทถัดไป (เฉพาะที่ถอดได้จริง)
    liveContext.push(res.text.trim());
    if (liveContext.length > 2) liveContext.shift();
  }
  // ถอดไม่สำเร็จ "ทั้ง 2 engine" (เน็ตหลุด) → เข้าคิวถอดซ้ำตอนเน็ตกลับ (ไฟล์ WAV อยู่บนดิสก์แล้ว · P1)
  if (CONFIG.retryEnabled && res && res.error && wavPath) retry.enqueue(wavPath);
  return res;
});

// v3: ถอด 10 นาที + แยกผู้พูด (renderer เอา turns ไป score voiceprint + ตัดสินบอสเอง)
ipcMain.handle('transcribe-diar', async (e, { bytes }) => {
  storage.saveAudio(bytes);                          // เก็บไฟล์เสียงจริงไว้เหมือนแกนหลัก
  return transcribeDiar(bytes);
});

// v3: Pass 2 ตรวจบริบท (รับ prompt ข้อความล้วน → คืนข้อความดิบให้ renderer parse)
ipcMain.handle('chat-refine', async (e, { prompt }) => chatRefineText(prompt));
