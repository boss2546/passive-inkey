'use strict';
/* ============================================================================
 * preload.js — สะพานปลอดภัยระหว่าง renderer ↔ main (contextBridge)
 * ----------------------------------------------------------------------------
 * เปิดเฉพาะฟังก์ชันที่จำเป็นไว้ที่ window.api.* (renderer เรียกได้เท่านี้)
 *   invoke = ขอแล้วรอผลกลับ (มี return)
 *   send   = ส่งทางเดียว (ไม่รอผล)
 *   on...  = ฟังเหตุการณ์จาก main
 * ========================================================================== */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // ---- ขอข้อมูล / สั่งงานแล้วรอผล ----
  getConfig:   () => ipcRenderer.invoke('get-config'),
  getBossPrint:() => ipcRenderer.invoke('get-bossprint'),
  transcribe:  (bytes) => ipcRenderer.invoke('transcribe', { bytes }),
  transcribeDiar: (bytes) => ipcRenderer.invoke('transcribe-diar', { bytes }),  // v3: ถอด+แยกผู้พูด
  chatRefine:  (prompt) => ipcRenderer.invoke('chat-refine', { prompt }),       // v3: Pass 2 ตรวจบริบท
  setMode:     (mode) => ipcRenderer.invoke('set-mode', { mode }),

  // ---- สั่งทางเดียว ----
  promptStart:     () => ipcRenderer.send('prompt-start'),
  promptDismiss:   () => ipcRenderer.send('prompt-dismiss'),
  setScreen:       (on) => ipcRenderer.send('set-screen', { on }),
  contextMenu:     () => ipcRenderer.send('context-menu'),
  openRecordings:  () => ipcRenderer.send('open-recordings'),
  appendTranscript:(text) => ipcRenderer.send('append-transcript', { text }),
  log:             (msg) => ipcRenderer.send('log', msg),
  quit:            () => ipcRenderer.send('quit'),

  // ---- รับเหตุการณ์จาก main ----
  onStartRecording:(cb) => ipcRenderer.on('start-recording', () => cb()),
  onToggleRecord:  (cb) => ipcRenderer.on('toggle-record', () => cb()),
  onScreenState:   (cb) => ipcRenderer.on('screen-state', (e, on) => cb(on))
});
