'use strict';
/* ============================================================================
 * lib/ocr-tidy.js — จัดฟอร์แมต OCR หน้าจอให้เป็นระเบียบ (ฟังก์ชันเพียว · ไม่ใช้ AI · ไม่ยิง API)
 * ----------------------------------------------------------------------------
 * รับข้อความดิบของไฟล์ screen-HH.md → คืนข้อความ "จัดเรียบ" (OCR-HH-จัดเรียบ.md):
 *   - ลอกแท็ก HTML, decode entity, ยุบ JSON ให้อ่านง่าย
 *   - ลบ noise: log ของแอปเอง / path เครื่อง / แถบเมนู / แถวเลขปฏิทิน / ช็อต "%"
 *   - ตัดบรรทัด "ซ้ำข้ามช็อต" (exact + substring + near-duplicate) — เก็บบรรทัดใหม่ครบ
 *   - ติดป้ายแอป (เดาจากคีย์เวิร์ด) + เรียงตามเวลาจริง
 *
 * หลักการ (สำคัญ): คงคำ OCR จริง ไม่สรุป ไม่แต่งเติม · ตัดเฉพาะ "ซ้ำ/ขยะ" เท่านั้น
 *   ไม่ทิ้งบรรทัดที่มีเนื้อหาใหม่ → ไม่เสียข้อมูลสำคัญ · ไฟล์ดิบ screen-HH.md ไม่ถูกแตะ (อ่านอย่างเดียว)
 * เทสถาวรใน tools/selftest.js — แก้ไฟล์นี้แล้วรัน selftest ก่อน commit เสมอ
 * ========================================================================== */

// ป้ายแอป (เดาจากคีย์เวิร์ดที่เจอบนจอ · เรียงจากเฉพาะเจาะจง → ทั่วไป · ไม่เจอ = "หน้าจอ")
const APP_RULES = [
  ['JDSP (ระบบเหล่าทัพ)', ['JOINT DIGITAL', 'JDSP', 'JSYS', 'เป้าหมายร่วม', 'ยุทโธปกรณ์', 'C4I', 'COPv2', 'เหล่าทัพ']],
  ['Claude', ['แชทที่ทำระบบ', 'Artifacts', 'Dispatch Beta', 'Working folders', 'Thought process', 'New task', 'Pinned']],
  ['LINE', ['ค้นหาข้อความและห้องแชท', 'โอเพนแชท', 'LINE']],
  ['Discord', ['Discord']],
  ['Terminal', ['Last login', 'npm start', 'zsh:', 'CFBundleIdentifier', 'electron', 'passive-inkey@']],
  ['Finder', ['Finder']],
  ['Chrome/ngrok', ['ERR_NGROK', 'ngrok-free']],
  ['การตั้งค่าระบบ', ['การตั้งค่าระบบ', 'System Settings']],
  ['เอกสาร Home-tel', ['Home-tel', 'Home.tel', 'รีโนเวต', 'escrow', 'Sweeten', 'Qanvast', 'value chain', 'คู่แข่ง']],
  ['เอกสาร/คู่มือ', ['วิธีใช้', 'การจัดการไฟล์', 'การจัดการโฟลเดอร์']],
];

const norm = s => String(s || '').replace(/\s/g, '');

function unescapeHtml(s) {
  return s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

// ความเหมือนของสองสตริง (Sørensen–Dice บน bigram) → 0..1 (ใช้จับบรรทัด OCR เพี้ยนนิดเดียวที่เป็นอันเดิม)
function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const A = grams(a), B = grams(b);
  let inter = 0, total = 0;
  for (const [g, c] of A) { total += c; if (B.has(g)) inter += Math.min(c, B.get(g)); }
  for (const [, c] of B) total += c;
  return total ? (2 * inter) / total : 0;
}

// ยุบ JSON (เช่น chat list ของ Claude) เป็นบรรทัดอ่านง่าย "key -> value" · ไม่ใช่ JSON ก็คืนเดิม
function tidyJson(s) {
  if (s.indexOf('"role"') < 0 && s.indexOf('"content"') < 0) return s;
  const rows = [];
  for (const ln of s.split('\n')) {
    let t = ln.trim().replace(/,$/, '');
    if (['{', '}', '[', ']', '},', '],', '},{', ''].indexOf(t) >= 0) continue;
    let m = t.match(/^"(.*?)":\s*"(.*)"$/);
    if (m) { rows.push([m[1], m[2]]); continue; }
    m = t.match(/^"(.*?)":\s*\[?\{?$/);
    if (m) { rows.push([m[1], null]); continue; }
    m = t.match(/^"(.*)"$/);
    if (m) { rows.push(['_', m[1]]); continue; }
    rows.push([null, t]);
  }
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const [k, v] = rows[i];
    if (k === 'role' && i + 1 < rows.length && rows[i + 1][0] === 'content') { out.push(`- ${v} -> ${rows[i + 1][1]}`); i++; continue; }
    if (k === null || k === '_') out.push(v);
    else if (v === null) out.push(`${k}:`);
    else out.push(`${k}: ${v}`);
  }
  return out.filter(x => x && x.trim()).join('\n');
}

// ทำความสะอาดเนื้อหา 1 ช็อต → คืน "อาเรย์บรรทัด" ที่สะอาดแล้ว (ยังไม่ตัดซ้ำข้ามช็อต)
function cleanBody(body) {
  let s = unescapeHtml(body);
  s = s.replace(/```json/g, ' ').replace(/```/g, ' ');
  s = s.replace(/\[\d{1,2}:\d{2}:\d{2}\]/g, ' ');                                   // log timestamp
  s = s.replace(/(เก็บภาพจอ|ส่ง OCR หน้าจอ|ฝัง OCR หน้าจอ|ชั่ง OCR หน้าจอ|OCR ได้|OJR ได้|OCR ผิดพลาด|เปิดโฟลเดอร์|เปิดไฟเลเดอร์)[^\n]*/g, ' ');
  s = s.replace(/screen\/\d+\/[\d-]+\.jpg\S*/g, ' ');
  s = s.replace(/\d{4}-\d\d-\d\d\/screen\/\S*/g, ' ');
  s = s.replace(/_?CFBundleIdentifier\S*/g, ' ');
  s = s.replace(/TM?P?DIR=\S*/g, ' ');
  s = s.replace(/\/var\/folders\/\S*/g, ' ');
  s = s.replace(/<page_number>(.*?)<\/page_number>/g, '[หน้า $1]');
  s = tidyJson(s);
  s = s.replace(/<\/td>\s*<td[^>]*>/g, ' | ');                                       // เซลล์ตาราง
  s = s.replace(/<tr[^>]*>/g, '\n').replace(/<\/tr>/g, '');
  s = s.replace(/<[^>]+>/g, ' ');                                                    // ลอกแท็กที่เหลือ
  const lines = [];
  for (let ln of s.split('\n')) {
    ln = ln.replace(/(ไฟล์|เซลล์|แก้ไข|มุมมอง)\s+(แก้ไข|มุมมอง|เซลล์)\s+[^|]*?(วิธีใช้|หน้าต่าง)/g, ' ');  // แถบเมนู
    ln = ln.replace(/ทั้งหมด เพื่อน กลุ่ม โอเพนแชท[^\n]*/g, ' ');                       // chrome ของ LINE
    ln = ln.replace(/(\s*\|\s*){2,}/g, ' | ').replace(/^\s*\|\s*|\s*\|\s*$/g, '').trim();
    ln = ln.replace(/[ \t]{2,}/g, ' ').trim();
    if (!ln) continue;
    const bare = ln.replace(/[\s\d.\-*|:/๐-๙]+/g, '');                      // เหลือเฉพาะตัวอักษรจริง
    if (bare.length < 3) continue;                                                   // แถวเลขปฏิทิน/เส้นคั่น/สัญลักษณ์ = ขยะ
    if (lines.length && lines[lines.length - 1] === ln) continue;                    // ซ้ำติดกันในช็อต
    lines.push(ln);
  }
  return lines;
}

function labelApp(lines) {
  const t = lines.join('\n');
  for (const [name, kws] of APP_RULES) if (kws.some(kw => t.indexOf(kw) >= 0)) return name;
  return 'หน้าจอ';
}

/**
 * จัดเรียบ OCR ทั้งไฟล์
 * @param {string} raw - เนื้อไฟล์ screen-HH.md ดิบ
 * @param {{date?:string, hour?:string, src?:string}} meta
 * @returns {{text:string, kept:number, junk:number, repeat:number, cutLines:number, totalShots:number}}
 */
function tidyOcr(raw, meta = {}) {
  const parts = String(raw || '').split(/\n##\s+(?=\d{1,2}:\d{2}:\d{2})/);
  const shots = [];
  for (let i = 1; i < parts.length; i++) {
    const nl = parts[i].indexOf('\n');
    shots.push([nl < 0 ? parts[i].trim() : parts[i].slice(0, nl).trim(), nl < 0 ? '' : parts[i].slice(nl + 1)]);
  }
  const seenKeys = new Set();
  const seenLines = [];
  const kept = [];
  let junk = 0, repeat = 0, cutLines = 0;
  for (const [ts, body] of shots) {
    const lines = cleanBody(body);
    const full = norm(lines.join('\n'));
    if (/^\d{1,3}%$/.test(full) || full.length < 8) { junk++; continue; }
    const app = labelApp(lines);
    const fresh = [];
    for (const ln of lines) {
      const k = norm(ln);
      if (k.length < 3) { fresh.push(ln); continue; }
      let dup = seenKeys.has(k);
      if (!dup && k.length >= 12) {                                                  // substring: สั้นที่ซ้อนในยาว
        for (const sk of seenKeys) { if (k.indexOf(sk) >= 0 || sk.indexOf(k) >= 0) { dup = true; break; } }
      }
      if (!dup && ln.length >= 20) {                                                 // near-duplicate (เทียบกับ ~300 บรรทัดล่าสุด)
        const from = Math.max(0, seenLines.length - 300);
        for (let j = seenLines.length - 1; j >= from; j--) {
          const sl = seenLines[j];
          if (Math.abs(sl.length - ln.length) <= ln.length * 0.25 && dice(ln, sl) >= 0.92) { dup = true; break; }
        }
      }
      if (dup) { cutLines++; continue; }
      seenKeys.add(k); seenLines.push(ln); fresh.push(ln);
    }
    if (fresh.length) kept.push([ts, app, fresh.join('\n')]);
    else { kept.push([ts, app, '(เลื่อน/ดูซ้ำ — เนื้อหาเดิมอยู่ด้านบน)']); repeat++; }
  }
  const date = meta.date || '', hour = meta.hour || '??', src = meta.src || '';
  const head = [
    '---', 'ประเภท: OCR หน้าจอ (จัดโครงสร้าง)', `วันที่: ${date}`, `ช่วงเวลา: ${hour}:00-${hour}:59`,
    `ที่มา: ${src}`, 'ต้นฉบับ: ภาพหน้าจอ screen/HH/*.jpg (เก็บครบ ถอดใหม่ได้)',
    'รูปแบบ: เรียงตามเวลาจริง · ตัดบรรทัดซ้ำ/ขยะ (เก็บบรรทัดใหม่ครบ ไม่เสียข้อมูล) · ไม่สรุป ไม่ใช้ AI',
    '---', '', `# OCR หน้าจอ — ${date} — ${hour}:00-${hour}:59`, '',
  ];
  for (const [ts, app, c] of kept) head.push(`## ${ts} — ${app}`, '', c, '');
  return { text: head.join('\n'), kept: kept.length, junk, repeat, cutLines, totalShots: shots.length };
}

module.exports = { tidyOcr, cleanBody, tidyJson, labelApp, dice };
