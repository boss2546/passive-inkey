'use strict';
/* ============================================================================
 * tools/selftest.js — เทสถาวรของตรรกะเพียว (ไม่ต้องเปิดแอป ไม่ยิง API ไม่ใช้เน็ต)
 * ----------------------------------------------------------------------------
 * รัน:   node tools/selftest.js        (จากโฟลเดอร์ typhoon-overlay)
 * ผ่าน = exit 0 · พังข้อไหน = พิมพ์ ❌ พร้อมค่าจริง/ค่าคาด แล้ว exit 1
 *
 * กติกาทีม: แก้ text-filters.js / merge.js / audio-dsp.js เมื่อไร → รันไฟล์นี้ก่อน
 * commit เสมอ (สคริปต์ deploy รันให้อัตโนมัติอยู่แล้ว แต่รันเองตอน dev จะไวกว่า)
 * ทุกเคสมาจากเหตุการณ์จริง — อย่าลบเคส ให้เพิ่มอย่างเดียว
 * ========================================================================== */

const path = require('path');
const F = require(path.join(__dirname, '..', 'lib', 'text-filters.js'));
const { mergeText, lastSpeaker, dropLeadingSpeaker } = require(path.join(__dirname, '..', 'ui', 'merge.js'));
const dsp = require(path.join(__dirname, '..', 'ui', 'audio-dsp.js'));

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; return; }
  fail++;
  console.log(`❌ ${name}\n   ได้:  ${JSON.stringify(got)}\n   คาด: ${JSON.stringify(want)}`);
}
function ok(name, cond) {
  if (cond) { pass++; return; }
  fail++;
  console.log(`❌ ${name}`);
}

/* ═══════════ 1) text-filters ═══════════ */

// timestamp ลอย ๆ (เคสดั้งเดิม)
eq('TS: เลขเวลาลอย', F.stripTimestamps('สวัสดี 00:35 ครับ'), 'สวัสดี ครับ');
// โหมดซับไตเติล
eq('TS: ลูกศรซับ', F.stripTimestamps('00:00:01.200 --> 00:00:02.400 ไปกินข้าว'), 'ไปกินข้าว');
// 🆕 chain ต่อกันด้วย : (หลุดรอด filter เดิม — เจอจริงใน audio-10.md 8 มิ.ย.)
eq('TS: chain ติดกัน', F.stripTimestamps('ไม่ 00:00:00:00:01:00:02:00:03: นั่งคุยกัน'), 'ไม่ นั่งคุยกัน');
// chain ห้ามกินคำพูดจริงที่มีโคลอนเดียว
ok('TS: ไม่กิน "10:30" เดี่ยวที่ติดข้อความ', F.stripTimestamps('นัด10:30น.').includes('10:30'));
// หัวข้อทวนจาก prompt
eq('TS: ทวนหัวข้อ', F.stripTimestamps('ข้อความที่ถอดได้: สวัสดี'), 'สวัสดี');

// ลูปอักษรเดียว
eq('Loop: อักษรรัว', F.collapseLoops('ฮ่าๆๆๆๆๆๆๆ'), 'ฮ่าๆๆ');
// ลูปคำซ้ำ
ok('Loop: คำซ้ำ ≥4 ยุบ', F.collapseLoops('อืม อืม อืม อืม อืม').length <= 8);
// วลียาวซ้ำ (ไทยไม่เว้นวรรค — เคสจริง 8 มิ.ย.)
ok('Loop: วลีฮาวนซ้ำ 60 รอบ', F.collapseLoops('แล้วก็มีคนมานั่งข้างๆ'.repeat(60)).length < 60);
// ข้อความปกติต้องไม่โดนแตะ
eq('Loop: ข้อความปกติรอด', F.collapseLoops('วันนี้ประชุมเรื่อง deploy กับพี่ปุ้ย'), 'วันนี้ประชุมเรื่อง deploy กับพี่ปุ้ย');

// ประโยคบอกสถานะ
eq('Status: สั้น+เงียบ → ว่าง', F.stripStatusPhrase('ไม่มีเสียงพูดในไฟล์นี้'), '');
ok('Status: ประโยคยาวจริงรอด', F.stripStatusPhrase('เขาบอกว่าห้องนี้เงียบมากเลยทำงานสบายไม่มีใครกวนตลอดทั้งวันเลยนะ').length > 0);

// ตรวจของหลอน
ok('Halluc: ชนเพดาน → ทิ้ง', F.looksLikeHallucination('อะไรก็ได้', true) === true);
ok('Halluc: ทวน prompt → ทิ้ง', F.looksLikeHallucination('ถอดเสียงพูดภาษาไทยแบบคำต่อคำ', false) === true);
ok('Halluc: เลขเกินครึ่ง → ทิ้ง', F.looksLikeHallucination('0012345678900123456789 ค', false) === true);
ok('Halluc: ยีลด์ต่ำ → ทิ้ง', F.looksLikeHallucination('มันไม่น่าจะใช่', false, 880) === true);
ok('Halluc: ข้อความปกติรอด', F.looksLikeHallucination('วันนี้ไปทำงานมาเหนื่อยมาก', false, 50) === false);
// 🆕 ความหนาแน่นเกินจริง (เคสจริง 11 มิ.ย.: เสียง 4.9s → 550 ตัว = โมเดลแต่งเรื่องจาก sttContext)
ok('Halluc: 5s ได้ 400 ตัว → ทิ้ง (แต่งเรื่อง)', F.looksLikeHallucination('ก'.repeat(400), false, 100, 5) === true);
ok('Halluc: 30s ได้ 350 ตัว → รอด (พูดเร็วปกติ)', F.looksLikeHallucination('ก'.repeat(350), false, 100, 30) === false);
ok('Halluc: ไม่ส่ง seconds → กฎใหม่ไม่ทำงาน (เข้ากันได้เดิม)', F.looksLikeHallucination('ก'.repeat(400), false, 100) === false);

// sanitize รวม: ลำดับถูก (chain → loop → status)
eq('Sanitize: รวมทุกชั้น', F.sanitizeTranscript('ข้อความที่ถอดได้ 00:01 00:02 ไปต่อ ฮ่าๆๆๆๆๆๆ'), 'ไปต่อ ฮ่าๆๆ');

/* ═══════════ 2) mergeText ═══════════ */

// overlap ตรงตัว (เคสหลักดั้งเดิม)
eq('Merge: ตรงตัว', mergeText('วันนี้ไปประชุมกับพี่ปุ้ย', 'กับพี่ปุ้ย เรื่อง deploy'),
   'วันนี้ไปประชุมกับพี่ปุ้ย เรื่อง deploy');
// 🆕 ป้ายผู้พูดโผล่ที่หัวชิ้นใหม่ (บั๊กที่แก้ใน v2 — เดิมจะซ้ำสองรอบ)
eq('Merge: ป้ายผู้พูดหัวชิ้นใหม่', mergeText('บอส: วันนี้ไปประชุมกับพี่ปุ้ย', 'บอส: กับพี่ปุ้ย เรื่อง deploy'),
   'บอส: วันนี้ไปประชุมกับพี่ปุ้ย เรื่อง deploy');
// ป้ายคนละแบบ (ชิ้นเก่าไม่มีป้าย ชิ้นใหม่มี)
eq('Merge: ชิ้นเก่าไม่มีป้าย ชิ้นใหม่มี', mergeText('วันนี้ไปประชุมกับพี่ปุ้ย', 'บอส: กับพี่ปุ้ย เรื่อง deploy'),
   'วันนี้ไปประชุมกับพี่ปุ้ย เรื่อง deploy');
// next ทั้งชิ้นเป็นของซ้ำ → ไม่งอกอะไร
eq('Merge: ชิ้นใหม่ซ้ำทั้งก้อน', mergeText('สวัสดีครับวันนี้อากาศดี', 'วันนี้อากาศดี'), 'สวัสดีครับวันนี้อากาศดี');
// วรรคตอนต่างกัน: exact match จับ "กันไหม" ได้ก่อน → คง "?" ของชิ้นใหม่ไว้ (พฤติกรรมเดิม)
eq('Merge: วรรคตอนต่าง', mergeText('ไปกินข้าวกันไหม', 'กันไหม? ไปสิ'), 'ไปกินข้าวกันไหม? ไปสิ');
// ไม่มี overlap → ต่อท้ายเว้นวรรค
eq('Merge: ไม่ทับ', mergeText('ประโยคแรก', 'ประโยคสอง'), 'ประโยคแรก ประโยคสอง');
// ค่าว่าง
eq('Merge: next ว่าง', mergeText('คงเดิม', ''), 'คงเดิม');
eq('Merge: acc ว่าง', mergeText('', 'เริ่มใหม่'), 'เริ่มใหม่');
// "เวลา 10:30" ต้องไม่ถูกมองเป็นป้ายผู้พูด (โคลอนในเวลา)
eq('Merge: เวลาไม่ใช่ป้าย', mergeText('นัดเจอเวลา 10:30 ที่ออฟฟิศ', 'ที่ออฟฟิศ แล้วไปกินข้าว'),
   'นัดเจอเวลา 10:30 ที่ออฟฟิศ แล้วไปกินข้าว');
// หลายบรรทัด + ป้ายกลางข้อความ
eq('Merge: หลายผู้พูด', mergeText('บอส: ไงพี่\nพี่ปุ้ย: ว่าไง', 'พี่ปุ้ย: ว่าไง มีอะไร'),
   'บอส: ไงพี่\nพี่ปุ้ย: ว่าไง มีอะไร');

/* ── ป้ายผู้พูด: lastSpeaker + dropLeadingSpeaker (กันซ้ำตรงรอยต่อ — แก้ 11 มิ.ย.) ── */
eq('lastSpeaker: ป้ายล่าสุด', lastSpeaker('บอส: ไงพี่ พี่ปุ้ย: ว่าไง บอส: กินข้าวยัง'), 'บอส:');
eq('lastSpeaker: ไม่มีป้าย', lastSpeaker('วันนี้อากาศดีจัง'), null);
eq('lastSpeaker: เวลาไม่ใช่ป้าย', lastSpeaker('นัดเจอ 10:30 นะ'), null);
eq('dropLeadingSpeaker: คนเดิมพูดต่อ → ตัดป้าย',
   dropLeadingSpeaker('บอส: เออ ฟรีไปก่อน', 'บอส:'), 'เออ ฟรีไปก่อน');
eq('dropLeadingSpeaker: คนละคน → คงป้าย',
   dropLeadingSpeaker('พี่ปุ้ย: ว่าไง', 'บอส:'), 'พี่ปุ้ย: ว่าไง');
// เคสรอยต่อจริง (บอสพูดค้าง → ชิ้นใหม่บอสพูดต่อ) — ต้องไม่ได้ "บอส: ... บอส: ..."
ok('รอยต่อ: ไม่มีป้ายซ้ำ', (() => {
  const full = 'บอส: กูบอกว่าฟรี ไม่ได้คิดตังค์';
  let chunk = 'บอส: เออ ฟรีไปก่อน';
  const ls = lastSpeaker(full);
  if (ls) chunk = dropLeadingSpeaker(chunk, ls);
  const merged = mergeText(full, chunk);
  return !/บอส:.*บอส:/s.test(merged) && merged.includes('เออ ฟรีไปก่อน');
})());

/* ═══════════ 3) audio-dsp ═══════════ */

// RollingBuffer: index สัมบูรณ์ + dropBefore
{
  const rb = new dsp.RollingBuffer();
  rb.push(new Float32Array([1, 2, 3]));
  rb.push(new Float32Array([4, 5, 6]));
  eq('RB: slice ข้ามก้อน', Array.from(rb.slice(1, 5)), [2, 3, 4, 5]);
  rb.dropBefore(3);
  eq('RB: base หลัง drop', rb.base, 3);
  eq('RB: slice หลัง drop ยังใช้ index เดิม', Array.from(rb.slice(3, 6)), [4, 5, 6]);
  eq('RB: ขอช่วงที่ถูกทิ้งแล้ว → ตัดให้อัตโนมัติ', Array.from(rb.slice(0, 4)), [4]);
}
// downsample: ความยาวถูกสัดส่วน
ok('DSP: downsample 48k→16k ยาว 1/3', Math.abs(dsp.downsample(new Float32Array(48000), 48000, 16000).length - 16000) <= 1);
// encodeWAV: header ถูกต้อง
{
  const blob = dsp.encodeWAV(new Float32Array([0, 0.5, -0.5]), 16000);
  ok('WAV: ขนาด = 44 + samples×2', blob.size === 44 + 3 * 2);
}
// 🆕 peakLevel (silence gate ด่าน 1)
ok('DSP: peakLevel เงียบ', dsp.peakLevel(new Float32Array(100)) === 0);
ok('DSP: peakLevel มีเสียง', Math.abs(dsp.peakLevel(new Float32Array([0.01, -0.4, 0.2])) - 0.4) < 1e-6);
// 🆕 activityRatio (silence gate ด่าน 2 — VAD · เคสจริง 11 มิ.ย.: เสียงห้องหลุดไปให้โมเดลแต่งเรื่อง)
{
  const SR = 16000;
  // เงียบสนิท 2 วิ → 0
  ok('VAD: เงียบสนิท = 0', dsp.activityRatio(new Float32Array(SR * 2), SR) === 0);
  // เสียงฮัมคงที่ (แอร์/พัดลม) ดังพอผ่านด่านพีค แต่ไม่มีจังหวะพูด → ต้องถูกมองว่าไม่พูด
  const hum = new Float32Array(SR * 2);
  for (let i = 0; i < hum.length; i++) hum[i] = 0.01 * Math.sin(i * 0.05);
  ok('VAD: เสียงฮัมคงที่ < 1.5%', dsp.activityRatio(hum, SR) < 0.015);
  // เสียงพูดจำลอง: เงียบสลับช่วงดังเป็นจังหวะ (30% ของเวลา) → ratio สูงชัดเจน
  const speech = new Float32Array(SR * 2);
  for (let i = 0; i < speech.length; i++) {
    const inBurst = (i % SR) < SR * 0.3;                       // พูด 0.3 วิ ทุก 1 วิ
    speech[i] = inBurst ? 0.15 * Math.sin(i * 0.3) : 0.001 * Math.sin(i * 0.05);
  }
  ok('VAD: เสียงพูดเป็นจังหวะ > 15%', dsp.activityRatio(speech, SR) > 0.15);
  // เสียงพูดเบามาก (ไกลไมค์) บนพื้นเงียบ → ยังต้องผ่าน (ห้ามตัดเสียงพูดจริงทิ้ง)
  const far = new Float32Array(SR * 2);
  for (let i = 0; i < far.length; i++) {
    const inBurst = (i % SR) < SR * 0.3;
    far[i] = inBurst ? 0.012 * Math.sin(i * 0.3) : 0.0005 * Math.sin(i * 0.05);
  }
  ok('VAD: พูดเบา/ไกลไมค์ ยังผ่าน', dsp.activityRatio(far, SR) >= 0.015);
}

/* ═══════════ สรุป ═══════════ */
console.log(`\n${fail === 0 ? '✅' : '❌'} selftest: ผ่าน ${pass} · พัง ${fail}`);
process.exit(fail === 0 ? 0 : 1);
