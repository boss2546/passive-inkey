'use strict';
/* ============================================================================
 * lib/windows.js — สร้าง/จัดการหน้าต่าง Electron ทั้ง 2 บาน
 * ----------------------------------------------------------------------------
 * - widget : วิดเจ็ตเล็ก โปร่งใส ลอยมุมล่างขวา (ขยาย/ย่อได้)
 * - prompt : หน้าจอเต็มดำโปร่งแสง ถามก่อนเริ่ม
 * ทั้งคู่: ไม่มีกรอบ, โปร่งใส, ลอยทุกหน้าต่าง (always-on-top)
 * ========================================================================== */

const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { WIDGET } = require('../config');

const PRELOAD = path.join(__dirname, '..', 'preload.js');

let widgetWin = null;
let promptWin = null;

// ออปชันร่วมของหน้าต่างโปร่งใส
function baseOptions(extra) {
  return {
    frame: false, transparent: true, resizable: false, hasShadow: false,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false },
    ...extra
  };
}

// ตำแหน่งมุมล่างขวาของจอหลัก (เว้น taskbar/dock ด้วย workArea)
function widgetBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: wa.x + wa.width - WIDGET.w - WIDGET.margin,
    y: wa.y + wa.height - WIDGET.h - WIDGET.margin,
    width: WIDGET.w, height: WIDGET.h
  };
}

function createWidget() {
  widgetWin = new BrowserWindow(baseOptions({ ...widgetBounds(), maximizable: false, minimizable: false }));
  widgetWin.setAlwaysOnTop(true, 'screen-saver');
  widgetWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  widgetWin.loadFile('widget.html');
  return widgetWin;
}

function createPrompt() {
  const b = screen.getPrimaryDisplay().bounds;       // เต็มจอจริง
  promptWin = new BrowserWindow(baseOptions({ x: b.x, y: b.y, width: b.width, height: b.height, enableLargerThanScreen: true }));
  promptWin.setAlwaysOnTop(true, 'screen-saver');
  promptWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  promptWin.loadFile('prompt.html');
  return promptWin;
}

// เด้งหน้าจอเต็มอีกครั้ง (เช่น ตอนตื่นจากสลีป)
function showPrompt() {
  if (!promptWin || promptWin.isDestroyed()) { createPrompt(); return; }
  promptWin.setBounds(screen.getPrimaryDisplay().bounds);
  promptWin.show();
  promptWin.focus();
}

// ย่อ/ขยายวิดเจ็ต โดยยึดมุมขวาล่างไว้ (ขยายขึ้นบน-ซ้าย)
function setWidgetMode(mode) {
  if (!widgetWin || widgetWin.isDestroyed()) return;
  const b = widgetWin.getBounds();
  const sz = mode === 'pill'
    ? { width: WIDGET.pillW, height: WIDGET.pillH }
    : { width: WIDGET.w, height: WIDGET.h };
  widgetWin.setBounds({ x: b.x + (b.width - sz.width), y: b.y + (b.height - sz.height), width: sz.width, height: sz.height });
}

function ensureWidget() { if (!widgetWin || widgetWin.isDestroyed()) createWidget(); }

module.exports = {
  createWidget, createPrompt, showPrompt, setWidgetMode, ensureWidget,
  widget: () => widgetWin,
  prompt: () => promptWin
};
