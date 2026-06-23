'use strict';
/* ============================================================================
 * lib/storage.js — จัดการไฟล์ทั้งหมดบนดิสก์ (ที่เดียวที่เขียน/อ่านไฟล์)
 * ----------------------------------------------------------------------------
 * โครงสร้างที่เก็บ (แยกตามวัน → ชั่วโมง · แยกไฟล์จริง vs ข้อความถอด):
 *   recordings/<YYYY-MM-DD>/
 *     audio/<HH>/<HH-MM-SS>.wav    ← ไฟล์เสียงจริง
 *     screen/<HH>/<HH-MM-SS>.jpg   ← ภาพหน้าจอจริง
 *     audio-<HH>.md                ← ข้อความถอดเสียง (รายชั่วโมง)
 *     screen-<HH>.md               ← ข้อความ OCR หน้าจอ (รายชั่วโมง)
 * ========================================================================== */

const path = require('path');
const fs = require('fs');
const { log } = require('./logger');
const { tidyOcr } = require('./ocr-tidy');
const { tidyAudio } = require('./audio-tidy');

// โฟลเดอร์หลัก (อยู่ที่รากโปรเจกต์ — lib/ อยู่ลึก 1 ชั้นจึงถอย '..')
const REC_DIR = path.join(__dirname, '..', 'recordings');

const pad = n => String(n).padStart(2, '0');
const dayStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeStr = d => `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;

/** สร้าง (ถ้ายังไม่มี) แล้วคืน path โฟลเดอร์หลัก */
function recordingsDir() {
  fs.mkdirSync(REC_DIR, { recursive: true });
  return REC_DIR;
}

/** เก็บไฟล์เสียง 1 ชิ้น → recordings/<วัน>/audio/<HH>/<เวลา>.wav
 *  @returns {string|null} path เต็มของไฟล์ที่บันทึก (ใช้ส่งต่อให้ Apple hear) */
function saveAudio(bytes) {
  try {
    const d = new Date();
    const dir = path.join(REC_DIR, dayStr(d), 'audio', pad(d.getHours()));
    fs.mkdirSync(dir, { recursive: true });
    const name = `${timeStr(d)}.wav`;
    const full = path.join(dir, name);
    fs.writeFileSync(full, Buffer.from(bytes));
    log('💾 เก็บไฟล์เสียง', path.join(dayStr(d), 'audio', pad(d.getHours()), name), `(${(bytes.length / 1024 | 0)}KB)`);
    return full;
  } catch (e) { log('⚠️ เก็บไฟล์เสียงไม่ได้:', e.message); return null; }
}

/** เก็บภาพหน้าจอ 1 ชิ้น → recordings/<วัน>/screen/<HH>/<เวลา>.jpg */
function saveScreenshot(buf) {
  try {
    const d = new Date();
    const dir = path.join(REC_DIR, dayStr(d), 'screen', pad(d.getHours()));
    fs.mkdirSync(dir, { recursive: true });
    const name = `${timeStr(d)}.jpg`;
    fs.writeFileSync(path.join(dir, name), buf);
    log('💾 เก็บภาพจอ', path.join(dayStr(d), 'screen', pad(d.getHours()), name), `(${(buf.length / 1024 | 0)}KB)`);
  } catch (e) { log('⚠️ เก็บภาพจอไม่ได้:', e.message); }
}

/** คืน path ไฟล์ .md รายชั่วโมง (สร้างหัวไฟล์ให้ถ้ายังไม่มี)
 *  prefix = 'audio' | 'screen' */
function hourFile(prefix) {
  const d = new Date();
  const day = dayStr(d);
  fs.mkdirSync(path.join(REC_DIR, day), { recursive: true });
  const file = path.join(REC_DIR, day, `${prefix}-${pad(d.getHours())}.md`);
  if (!fs.existsSync(file)) {
    const title = prefix === 'audio' ? 'ถอดเสียง' : 'OCR หน้าจอ';
    fs.writeFileSync(file, `# ${title} — ${day} ช่วง ${pad(d.getHours())}:00–${pad(d.getHours())}:59\n\n`);
  }
  return file;
}

/** ต่อท้ายข้อความถอดเสียง (เฉพาะส่วนใหม่) ลงไฟล์รายชั่วโมง */
function appendTranscript(text) {
  try { fs.appendFileSync(hourFile('audio'), text); }
  catch (e) { log('⚠️ เขียน audio .md ไม่ได้:', e.message); }
}

/** แยก day/hour จาก path ไฟล์เสียง (.../recordings/<วัน>/audio/<HH>/<เวลา>.wav)
 *  คืน { day, hour } หรือ null ถ้ารูปแบบไม่ตรง (ฟังก์ชันเพียว — เทสใน selftest) */
function parseAudioPath(wavPath) {
  const m = String(wavPath).replace(/\\/g, '/').match(/\/(\d{4}-\d{2}-\d{2})\/audio\/(\d{2})\//);
  return m ? { day: m[1], hour: m[2] } : null;
}

/** ต่อท้ายข้อความ "ที่กู้คืนภายหลัง" ลงไฟล์รายชั่วโมงให้ตรงเวลาเดิมของไฟล์เสียง (P1 · 13 มิ.ย.)
 *  ใส่ป้าย [กู้คืน] เพราะมาช้า (อาจไม่เรียงเป๊ะกับของสด) — แต่ดีกว่าปล่อยให้เสียงหายถาวรตอนเน็ตหลุด */
function appendRecovered(wavPath, text) {
  try {
    const p = parseAudioPath(wavPath);
    if (!p) { appendTranscript(' ' + text); return; }       // เผื่อ parse ไม่ได้ — ลงไฟล์ชั่วโมงปัจจุบัน
    fs.mkdirSync(path.join(REC_DIR, p.day), { recursive: true });
    const file = path.join(REC_DIR, p.day, `audio-${p.hour}.md`);
    if (!fs.existsSync(file))
      fs.writeFileSync(file, `# ถอดเสียง — ${p.day} ช่วง ${p.hour}:00–${p.hour}:59\n\n`);
    fs.appendFileSync(file, ` [กู้คืน] ${text}`);
  } catch (e) { log('⚠️ เขียน audio (กู้คืน) ไม่ได้:', e.message); }
}

/** ต่อท้าย OCR หน้าจอ (มี timestamp กำกับ) ลงไฟล์รายชั่วโมง */
function appendScreenText(md) {
  try {
    const d = new Date();
    const stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    fs.appendFileSync(hourFile('screen'), `\n## ${stamp}\n\n${md}\n`);
  } catch (e) { log('⚠️ เขียน screen .md ไม่ได้:', e.message); }
}

/** ลบโฟลเดอร์รายวันที่เก่ากว่า keepDays วัน (เรียกตอนแอปเปิด · keepDays = 0 คือปิด ไม่ลบอะไรเลย)
 *  กันดิสก์บวม: อัดจริงจังกิน ~115MB/ชม.เสียง — เปิดใช้โดยตั้ง config.keepDays > 0 */
function cleanupOldRecordings(keepDays) {
  if (!keepDays || keepDays <= 0) return;
  try {
    if (!fs.existsSync(REC_DIR)) return;
    const cutoff = new Date(Date.now() - keepDays * 86400000);
    const cutoffStr = dayStr(cutoff);                       // เทียบสตริง YYYY-MM-DD ได้ตรง ๆ
    for (const name of fs.readdirSync(REC_DIR)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue;      // แตะเฉพาะโฟลเดอร์รูปแบบวันที่เท่านั้น
      if (name < cutoffStr) {
        fs.rmSync(path.join(REC_DIR, name), { recursive: true, force: true });
        log(`🧹 ลบบันทึกเก่า ${name} (เกิน ${keepDays} วัน)`);
      }
    }
  } catch (e) { log('⚠️ ลบบันทึกเก่าไม่ได้:', e.message); }
}

/** จัดเรียบ OCR ของชั่วโมงเดียว: อ่าน screen-HH.md → เขียน "ทับไฟล์เดิม" เป็นฟอร์แมตจัดเรียบ (lib/ocr-tidy)
 *  ไฟล์เดียว ไม่มีไฟล์แยก · กันทำซ้ำด้วย marker frontmatter · ต้นฉบับภาพ .jpg ยังอยู่ครบ · คืน true ถ้าจัดใหม่ */
function tidyHour(dayDir, hour) {
  const src = path.join(dayDir, `screen-${hour}.md`);
  if (!fs.existsSync(src)) return false;
  let raw; try { raw = fs.readFileSync(src, 'utf8'); } catch (e) { return false; }
  if (/^---\s*\nประเภท: OCR หน้าจอ/.test(raw)) return false;          // จัดเรียบแล้ว → ข้าม
  try {
    const r = tidyOcr(raw, { date: path.basename(dayDir), hour, src: `screen-${hour}.md (ดิบเดิม)` });
    fs.writeFileSync(src, r.text);                                     // ⬅️ ทับไฟล์เดิม (ไฟล์เดียว)
    return true;
  } catch (e) { log('⚠️ จัดเรียบ OCR ไม่ได้', `${path.basename(dayDir)}/screen-${hour}:`, e.message); return false; }
}

/** จัดเรียบเสียงของชั่วโมงเดียว: อ่าน audio-HH.md → เขียน "ทับไฟล์เดิม" เป็นฟอร์แมตจัดเรียบ (lib/audio-tidy)
 *  มาตรฐานเดียวกับ OCR · ไฟล์เดียว ไม่มีไฟล์แยก · กันทำซ้ำด้วย marker · ต้นฉบับเสียง .wav ยังอยู่ครบ · คืน true ถ้าจัดใหม่ */
function tidyHourAudio(dayDir, hour) {
  const src = path.join(dayDir, `audio-${hour}.md`);
  if (!fs.existsSync(src)) return false;
  let raw; try { raw = fs.readFileSync(src, 'utf8'); } catch (e) { return false; }
  try {
    const r = tidyAudio(raw, { date: path.basename(dayDir), hour, src: `audio-${hour}.md (ดิบเดิม)` });
    if (r.text === raw) return false;                                  // เหมือนเดิมแล้ว → ไม่เขียนซ้ำ (กันทำซ้ำ/อัปเกรดฟอร์แมตได้)
    fs.writeFileSync(src, r.text);                                     // ⬅️ ทับไฟล์เดิม (ไฟล์เดียว)
    return true;
  } catch (e) { log('⚠️ จัดเรียบเสียงไม่ได้', `${path.basename(dayDir)}/audio-${hour}:`, e.message); return false; }
}

/** ไล่จัดเรียบทั้ง OCR + เสียง ทุกชั่วโมงที่ "จบแล้ว" และยังไม่ได้จัด (หรือดิบเปลี่ยนหลังจัด)
 *  ข้ามชั่วโมงปัจจุบันของวันนี้ (ยังเขียนดิบอยู่) · คืนจำนวนไฟล์ที่จัดใหม่ */
function tidyPending() {
  let n = 0;
  try {
    if (!fs.existsSync(REC_DIR)) return 0;
    const now = new Date(), today = dayStr(now), curHour = pad(now.getHours());
    for (const day of fs.readdirSync(REC_DIR)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const dayDir = path.join(REC_DIR, day);
      let files; try { files = fs.readdirSync(dayDir); } catch (e) { continue; }
      for (const f of files) {
        let m = f.match(/^screen-(\d{2})\.md$/);
        if (m) { if (!(day === today && m[1] === curHour)) { if (tidyHour(dayDir, m[1])) n++; } continue; }
        m = f.match(/^audio-(\d{2})\.md$/);
        if (m) { if (!(day === today && m[1] === curHour)) { if (tidyHourAudio(dayDir, m[1])) n++; } continue; }
      }
    }
  } catch (e) { log('⚠️ tidyPending error:', e.message); }
  return n;
}

module.exports = {
  REC_DIR, recordingsDir,
  saveAudio, saveScreenshot,
  appendTranscript, appendScreenText,
  parseAudioPath, appendRecovered,
  cleanupOldRecordings,
  tidyHour, tidyHourAudio, tidyPending
};
