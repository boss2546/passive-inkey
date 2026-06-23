'use strict';
/* ============================================================================
 * lib/retry-queue.js — คิวถอดเสียงซ้ำเมื่อเน็ตกลับมา (P1 · 13 มิ.ย. 2026)
 * ----------------------------------------------------------------------------
 * ปัญหาจริง: รันสัมมนา 6 ชม. เน็ตหลุด ~32 นาทีตอนท้าย → ทั้ง OpenRouter + Typhoon
 *   ขึ้น "fetch failed" → ไฟล์ .wav เก็บไว้ครบบนดิสก์ แต่ "ข้อความหายถาวร"
 *   เพราะไม่มีกลไกเอาชิ้นที่ถอดไม่สำเร็จกลับมาถอดใหม่ตอนเน็ตกลับ
 *
 * วิธีแก้: ชิ้นที่ fail ทั้ง 2 engine → จดเข้าคิว (เก็บลง retry-pending.json ให้อยู่รอด
 *   ข้ามการเปิด-ปิดแอป) แล้วตั้งเวลามาวนถอดซ้ำทีละน้อย จนสำเร็จ → เขียนลงไฟล์ตามเวลาเดิม
 *
 * ออกแบบให้ "ฉีด dependency" (transcribe/onText/readFile) เข้ามา — ไม่ผูก electron/asr
 * ตรง ๆ จะได้เทสตรรกะคิวด้วย node ล้วนได้ (ดู tools/selftest.js)
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { log } = require('./logger');

const QUEUE_FILE = path.join(__dirname, '..', 'retry-pending.json'); // gitignore แล้ว
let items = [];     // [{ path, tries }]
let timer = null;

function persist() { try { fs.writeFileSync(QUEUE_FILE, JSON.stringify(items)); } catch (e) {} }

/** โหลดคิวค้างจากครั้งก่อน (เช่น แอปถูกปิดตอนเน็ตยังไม่กลับ) — คืนจำนวนที่ค้าง */
function load() {
  try { const a = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8')); items = Array.isArray(a) ? a : []; }
  catch (e) { items = []; }
  return items.length;
}

function size() { return items.length; }

/** จดไฟล์เสียงเข้าคิว (กันซ้ำ) */
function enqueue(wavPath) {
  if (!wavPath || items.some(i => i.path === wavPath)) return;
  items.push({ path: wavPath, tries: 0 });
  persist();
}

function remove(p) {
  const n = items.length;
  items = items.filter(i => i.path !== p);
  if (items.length !== n) persist();
}

/** ประมวลผลคิว 1 รอบ (แยกออกมาเพื่อเทสได้ตรง ๆ ไม่ต้องรอ timer)
 *  deps: { transcribe(bytes)->{text?,error?}, onText(path,text), readFile(path)->Buffer, batch, maxTries } */
async function tick({ transcribe, onText, readFile = fs.readFileSync, batch = 4, maxTries = 6 }) {
  if (!items.length) return;
  for (const it of items.slice(0, batch)) {
    let bytes;
    try { bytes = readFile(it.path); }
    catch (e) { remove(it.path); continue; }                  // ไฟล์หาย (ถูก cleanup) → เลิกตาม
    let res;
    try { res = await transcribe(bytes); } catch (e) { res = { error: String(e) }; }
    if (res && res.error === undefined && res.text !== undefined) { // สำเร็จ (มีข้อความ/เงียบ ก็ถือว่าจบ)
      if (res.text && res.text.trim()) onText(it.path, res.text.trim());
      remove(it.path);
      log(`♻️ กู้คืนถอดเสียงสำเร็จ: ${path.basename(it.path)} (เหลือคิว ${items.length})`);
    } else {                                                   // ยังเน็ตหลุด/พลาด → นับครั้ง
      it.tries++;
      if (it.tries >= maxTries) { remove(it.path); log(`🗑️ เลิกถอดซ้ำ ${path.basename(it.path)} (ครบ ${maxTries} ครั้ง)`); }
      else persist();
    }
  }
}

/** เริ่มวนถอดซ้ำอัตโนมัติทุก intervalSec วินาที */
function start(opts) {
  if (timer) return;
  const intervalSec = opts.intervalSec || 60;
  timer = setInterval(() => { tick(opts).catch(() => {}); }, intervalSec * 1000);
  if (timer.unref) timer.unref();
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { load, enqueue, size, tick, start, stop };
