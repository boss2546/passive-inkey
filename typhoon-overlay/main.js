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
const { CONFIG } = require('./config');
const { log } = require('./lib/logger');
const win = require('./lib/windows');
const screenRec = require('./lib/screen-recorder');
const { transcribeAudio } = require('./lib/asr');
const storage = require('./lib/storage');

// ส่งข้อความไปยังวิดเจ็ต (ถ้ายังมีหน้าต่างอยู่)
function sendToWidget(channel, ...args) {
  const w = win.widget();
  if (w && !w.isDestroyed()) w.webContents.send(channel, ...args);
}

/* ===================== วงจรชีวิต ===================== */
app.whenReady().then(() => {
  if (CONFIG.autoStartOnBoot) {
    try { app.setLoginItemSettings({ openAtLogin: true }); } catch (e) {}
  }

  // ให้ screen-recorder แจ้งสถานะ (เปิด/ปิด) กลับมาอัปเดตปุ่มบนวิดเจ็ต
  screenRec.setStateListener(on => sendToWidget('screen-state', on));

  win.createWidget();
  win.createPrompt();
  storage.cleanupOldRecordings(CONFIG.keepDays);   // ลบบันทึกเก่าตามอายุ (ปิดอยู่ถ้า keepDays = 0)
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
  silenceSkip: CONFIG.silenceSkip,
  silenceThreshold: CONFIG.silenceThreshold,
  vadMinActiveRatio: CONFIG.vadMinActiveRatio
}));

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

// ถอดเสียง: เก็บไฟล์ WAV ก่อน → Apple hear (หลัก) / Typhoon API (fallback)
ipcMain.handle('transcribe', async (e, { bytes }) => {
  const wavPath = storage.saveAudio(bytes);   // ได้ path ไว้ส่งให้ Apple hear
  return await transcribeAudio(bytes, wavPath);
});
