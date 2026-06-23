'use strict';
/* ============================================================================
 * tools/selftest.js — เทสถาวรของตรรกะเพียว (ไม่ต้องเปิดแอป ไม่ยิง API ไม่ใช้เน็ต)
 * ----------------------------------------------------------------------------
 * รัน:   node tools/selftest.js        (จากโฟลเดอร์ app)
 * ผ่าน = exit 0 · พังข้อไหน = พิมพ์ ❌ พร้อมค่าจริง/ค่าคาด แล้ว exit 1
 *
 * กติกาทีม: แก้ text-filters.js / merge.js / audio-dsp.js เมื่อไร → รันไฟล์นี้ก่อน
 * commit เสมอ (สคริปต์ deploy รันให้อัตโนมัติอยู่แล้ว แต่รันเองตอน dev จะไวกว่า)
 * ทุกเคสมาจากเหตุการณ์จริง — อย่าลบเคส ให้เพิ่มอย่างเดียว
 * ========================================================================== */

const path = require('path');
const F = require(path.join(__dirname, '..', 'lib', 'text-filters.js'));
const { mergeText } = require(path.join(__dirname, '..', 'ui', 'merge.js'));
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

// 🆕 ยุบเว้นวรรคทีละพยางค์ (เคสจริง 13 มิ.ย. รันสัมมนา — Gemini ซอยพยางค์)
eq('ThaiSp: ซอยพยางค์ → ยุบ', F.collapseThaiSpaces('นะ คะ แล้ว โอกาส ของ หนัง ไทย ก็ ก็ น่า สน ใจ'),
   'นะคะแล้วโอกาสของหนังไทยก็ก็น่าสนใจ');
// คงช่องว่างรอบอังกฤษ แม้ชิ้นนั้นจะถูกซอยพยางค์
eq('ThaiSp: คงช่องว่างรอบอังกฤษ', F.collapseThaiSpaces('นะ คะ ผม ทำ AI ก็ ได้ ดี'), 'นะคะผมทำ AI ก็ได้ดี');
// คงช่องว่างก่อนตัวเลข
eq('ThaiSp: คงช่องว่างก่อนเลข', F.collapseThaiSpaces('ไป ไป ซื้อ ไม่ น่า ได้ สัก 10 นาที'), 'ไปไปซื้อไม่น่าได้สัก 10 นาที');
// ข้อความไทยปกติ (วลีคั่นช่องว่าง คำยาว) ห้ามโดนยุบ
eq('ThaiSp: วลีปกติรอด', F.collapseThaiSpaces('ผมชอบกินข้าว เธอชอบกินก๋วยเตี๋ยว เขาชอบกินส้มตำ ทุกคนหิวมาก พวกเราไปกินกัน ตอนเย็นนี้'),
   'ผมชอบกินข้าว เธอชอบกินก๋วยเตี๋ยว เขาชอบกินส้มตำ ทุกคนหิวมาก พวกเราไปกินกัน ตอนเย็นนี้');

// 🆕 กันความลับหลุดลงไฟล์ (เคสจริง 13 มิ.ย.: OCR จับ API key ลง screen-12.md)
eq('Secret: ลบ OpenRouter key', F.redactSecrets('Your new key: sk-or-v1-40c39de6d9e8bef9d3bdecf6cad9bc702 copy'),
   'Your new key: sk-‹REDACTED› copy');
eq('Secret: ลบ Google key', F.redactSecrets('key AIzaSyA1234567890abcdefghij1234567 end'), 'key AIza‹REDACTED› end');
eq('Secret: ลบ Bearer token', F.redactSecrets('Authorization: Bearer abcdefghij1234567890XYZ'), 'Authorization: Bearer ‹REDACTED›');
eq('Secret: ข้อความปกติไม่โดนแตะ', F.redactSecrets('วันนี้คุยเรื่อง deploy กับ AWS'), 'วันนี้คุยเรื่อง deploy กับ AWS');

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

/* ═══════════ 4) storage path-parse + retry-queue (P1) ═══════════ */
const fs = require('fs');
const storage = require(path.join(__dirname, '..', 'lib', 'storage.js'));
const rq = require(path.join(__dirname, '..', 'lib', 'retry-queue.js'));
const QF = path.join(__dirname, '..', 'retry-pending.json');

// แยก day/hour จาก path ไฟล์เสียง (ใช้เขียน "ข้อความกู้คืน" ลงไฟล์ชั่วโมงเดิม)
eq('Path: แยก day/hour', storage.parseAudioPath('/x/PassiveINKEY/app/recordings/2026-06-13/audio/16/16-48-47.wav'),
   { day: '2026-06-13', hour: '16' });
eq('Path: รูปแบบไม่ตรง → null', storage.parseAudioPath('/tmp/foo.wav'), null);

async function retryTests() {
  try { fs.unlinkSync(QF); } catch (e) {}        // เริ่มจากคิวว่าง (กันผลตกค้างจากรันก่อน)
  rq.load();
  const recovered = [];
  rq.enqueue('/r/2026-06-13/audio/16/16-48-47.wav');
  rq.enqueue('/r/2026-06-13/audio/16/16-49-17.wav');
  rq.enqueue('/r/2026-06-13/audio/16/16-48-47.wav');   // ซ้ำ — ต้องไม่เพิ่ม
  ok('Retry: enqueue กันซ้ำ', rq.size() === 2);
  // ออนไลน์: ถอดสำเร็จ → onText + เอาออกจากคิว (batch 1 ทำทีละชิ้น)
  await rq.tick({ readFile: () => Buffer.from([1, 2, 3]),
    transcribe: async () => ({ text: 'กู้คืนได้' }), onText: (p, t) => recovered.push(t), batch: 1 });
  ok('Retry: สำเร็จ → เรียก onText', recovered.length === 1 && recovered[0] === 'กู้คืนได้');
  ok('Retry: เอาชิ้นสำเร็จออกจากคิว', rq.size() === 1);
  // ยังเน็ตหลุด: ถอด error → คงอยู่ในคิว (นับครั้ง)
  await rq.tick({ readFile: () => Buffer.from([1]), transcribe: async () => ({ error: 'fetch failed' }), onText: () => {}, batch: 5 });
  ok('Retry: เน็ตหลุด → คงในคิว', rq.size() === 1);
  // ไฟล์หาย (ถูก cleanup) → เลิกตาม
  await rq.tick({ readFile: () => { throw new Error('ENOENT'); }, transcribe: async () => ({ text: '' }), onText: () => {}, batch: 5 });
  ok('Retry: ไฟล์หาย → เอาออกจากคิว', rq.size() === 0);
  rq.stop();
  try { fs.unlinkSync(QF); } catch (e) {}
}

/* ═══════════ 5) ocr-tidy (จัดฟอร์แมต OCR — ฟังก์ชันเพียว) ═══════════ */
const OT = require(path.join(__dirname, '..', 'lib', 'ocr-tidy.js'));
ok('OcrTidy: ลอกตาราง HTML → |', OT.cleanBody('<table><tr><td>คู่แข่ง</td><td>จุดอ่อนเยอะ</td></tr></table>').join(' ').indexOf('คู่แข่ง | จุดอ่อนเยอะ') >= 0);
eq('OcrTidy: ยุบ JSON role/content', OT.tidyJson('{\n"role": "A",\n"content": "B"\n}'), '- A -> B');
ok('OcrTidy: ตัดแถวเลขปฏิทิน (เหลือ 0 บรรทัด)', OT.cleanBody('21 22 23 24 25 26 27 28 29 30').length === 0);
ok('OcrTidy: decode &gt; entity', OT.cleanBody('โค้ด a &gt; b ตรงนี้').join('').indexOf('>') >= 0);
ok('OcrTidy: ป้ายแอป JDSP', OT.labelApp(['ระบบ JDSP เป้าหมายร่วม']) === 'JDSP (ระบบเหล่าทัพ)');
ok('OcrTidy: ป้ายแอป LINE', OT.labelApp(['ค้นหาข้อความและห้องแชท ทดสอบ']) === 'LINE');
ok('OcrTidy: ไม่รู้จัก → หน้าจอ', OT.labelApp(['ข้อความทั่วไปไม่มีคีย์เวิร์ด']) === 'หน้าจอ');
{
  const raw = '# OCR\n\n## 09:00:01\n\nประโยคทดสอบซ้ำข้ามช็อตยาวพอสมควร\n\n## 09:00:02\n\nประโยคทดสอบซ้ำข้ามช็อตยาวพอสมควร\nบรรทัดใหม่ที่ไม่เคยปรากฏมาก่อนเลย\n';
  const r = OT.tidyOcr(raw, { date: '2026-06-23', hour: '09', src: 'screen-09.md' });
  ok('OcrTidy: ตัดบรรทัดซ้ำข้ามช็อต เหลือครั้งเดียว', (r.text.match(/ประโยคทดสอบซ้ำข้ามช็อตยาวพอสมควร/g) || []).length === 1);
  ok('OcrTidy: เก็บบรรทัดใหม่ครบ ไม่เสียข้อมูล', r.text.indexOf('บรรทัดใหม่ที่ไม่เคยปรากฏมาก่อนเลย') >= 0);
  ok('OcrTidy: คงคำ OCR จริง (มีหัวเอกสาร)', r.text.indexOf('# OCR หน้าจอ —') >= 0);
}

/* ═══════════ 6) audio-tidy (จัดเอาท์พุตเสียง — ฟังก์ชันเพียว) ═══════════ */
const AT = require(path.join(__dirname, '..', 'lib', 'audio-tidy.js'));
{
  const raw = '# ถอดเสียง\n\n[บอส] สวัสดีครับวันนี้ทำงานอะไรกันบ้าง\n[คนอื่น] ทำเอกสารอยู่ครับผม\n[บอส] โอเคเดี๋ยวคุยกันนะ\n';
  const r = AT.tidyAudio(raw, { date: '2026-06-23', hour: '09', src: 'audio-09.md' });
  ok('AudioTidy: มี frontmatter มาตรฐานเดียวกับ OCR', r.text.indexOf('ประเภท: ถอดเสียง') >= 0);
  ok('AudioTidy: คงคำพูดครบ (ไม่มีลูป = 3 บรรทัด)', r.lines === 3);
  ok('AudioTidy: หัวผู้พูดแบบอ่านง่าย **บอส:**', r.text.indexOf('**บอส:**') >= 0 && r.text.indexOf('สวัสดีครับวันนี้ทำงานอะไรกันบ้าง') >= 0);
}
{
  let raw = '# ถอดเสียง\n\n[คนอื่น] เริ่มคุยงานกันจริงจังนะตอนนี้\n';
  for (let k = 0; k < 10; k++) raw += '[คนอื่น] นอนไป\n[คนอื่น] ใช่ไหม\n';
  const r = AT.tidyAudio(raw, { date: '2026-06-23', hour: '09', src: 'audio-09.md' });
  ok('AudioTidy: ตัดหลอนวนลูป (1 ช่วง)', r.loopsCut === 1 && r.lines < 8);
  ok('AudioTidy: มีโน้ตบอกตัดลูป', r.text.indexOf('ตัดหลอนวนลูป') >= 0);
  ok('AudioTidy: คงบรรทัดจริงก่อนลูป', r.text.indexOf('เริ่มคุยงานกันจริงจังนะตอนนี้') >= 0);
}

/* ═══════════ สรุป ═══════════ */
retryTests().then(() => {
  console.log(`\n${fail === 0 ? '✅' : '❌'} selftest: ผ่าน ${pass} · พัง ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}).catch(e => { console.log('❌ retryTests error:', e); process.exit(1); });
