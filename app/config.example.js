'use strict';
/* ============================================================================
 * config.example.js — แม่แบบค่าตั้ง (โครงสร้างตรงกับ config.js จริงทุกช่อง)
 * ----------------------------------------------------------------------------
 * ใช้งานครั้งแรก:   cp config.example.js config.js   แล้วใส่ API key ของคุณ
 * config.js ตัวจริงถูก gitignore (มีความลับ) — ห้าม commit เด็ดขาด
 * คำอธิบายแต่ละค่าแบบเต็มดูใน README.md หัวข้อ "Config reference"
 * ========================================================================== */

const CONFIG = {
  /* ----- บัญชี / ปลายทาง API ----- */
  apiKey: 'ใส่ Typhoon API key (ฟรี: playground.opentyphoon.ai/api-key)',
  baseUrl: 'https://api.opentyphoon.ai/v1',

  /* ----- เสียง (ASR) — แกนล้วน ----- */
  asrEngine: 'openrouter',        // 'openrouter' = Gemini ผ่าน OpenRouter · 'gemini' = Gemini ตรง · 'typhoon' = Typhoon (fallback อัตโนมัติเสมอ)
  model: 'typhoon-asr-realtime',  // โมเดล Typhoon (เครื่องยนต์สำรอง)
  intervalSec: 30,                // ⏱️ ตัด+ถอดเสียงทุกกี่วินาที · 30 = เรียลไทม์ · 600 = 10 นาที (ปลอดภัยเพราะซอยส่งทีละ audioSubChunkSec)
  audioSubChunkSec: 60,           // 🪓 เสียงยาวเกินนี้ = ซอยเป็นชิ้นย่อยถอดทีละชิ้นแล้วต่อ (กันโมเดลวนลูป + ไฟล์ไม่เกินลิมิต) · 0 = ปิด
  structuredTranscript: true,     // 🧱 สั่งโมเดลตอบเป็นรายการ JSON (มีโครงสร้าง) → กันวนลูป + แยกผู้พูดในตัว · false = ถอดอิสระแบบเดิม
  sendContext: true,              // 🧵 ส่งข้อความ ~2 ชิ้นล่าสุดเป็นบริบทให้โมเดลต่อเนื่อง · false = แกนล้วนเดิม
  identifySpeakers: false,        // 👤 ให้โมเดลเดาว่าใครพูด ใส่ชื่อนำหน้า (best-effort) · ตั้ง true + ใส่ people ด้านล่าง
  people: [                       // ผู้พูดที่รู้จัก (เก็บในเครื่อง ไม่ commit) — ตัวอย่าง:
    // { name: 'ชื่อเล่น', note: 'เจ้าของเครื่อง · ชาย อายุ 23 · ตำแหน่ง' }
  ],
  overlapSec: 5,                  // เหลื่อมกี่วินาที (กันคำ/ประโยคขาดตรงรอยต่อ · merge ตัดซ้ำให้)
  audioSampleRate: 16000,         // 🔊 sample rate ส่งถอด (Hz) · 16000 = คุณภาพเต็ม (เหมาะ 30 วิ) · ลดได้ถ้าชิ้นยาว
  firstFireSec: 5,                // ชิ้นแรกถอดเร็วพิเศษ ให้เห็นผลทันทีหลังกดอัด
  requestTimeoutSec: 45,          // timeout ยิง API ทุกตัว (ASR+OCR) — กันค้างบล็อกคิว

  /* ----- หน้าจอ (OCR) ----- */
  ocrModel: 'typhoon-ocr',
  screenCaptureSec: 3,            // เช็คจอทุกกี่วินาที (จับ probe เล็กในเครื่อง = ฟรี)
  screenChangeThreshold: 8,       // เกณฑ์ "จอเปลี่ยน" (0-255 ยิ่งน้อยยิ่งไว)
  ocrMaxPerMin: 18,               // เพดานเรียก OCR/นาที (API จริง 20 — เผื่อ safety)
  ocrHeartbeatSec: 120,           // จอนิ่งครบเท่านี้ ถ่ายเก็บสักครั้งกันพลาด
  ocrImageDim: 1800,              // ขนาดภาพใหญ่ที่ส่ง OCR (px ด้านยาว)
  screenProbeDim: 320,            // ขนาดภาพ probe เช็คจอเปลี่ยน (เล็ก = เบาเครื่อง)
  ocrStableWait: true,            // จอเปลี่ยนแล้วรอให้นิ่ง 1 จังหวะก่อน OCR (กันจับเฟรมเบลอ/ซ้ำ)

  /* ----- พฤติกรรม ----- */
  autoStartOnBoot: true,          // เปิดแอปเองตอนล็อกอิน
  promptOnWake: true,             // เด้งหน้าจอเต็มตอนตื่นจากสลีป/ปลดล็อก
  keepDays: 0,                    // ลบ recordings เก่ากว่ากี่วันตอนเปิดแอป (0 = ปิด เก็บตลอด)
  ocrTidyEnabled: true,           // 🧹 จัดเรียบ OCR อัตโนมัติ: screen-HH.md → OCR-HH-จัดเรียบ.md (ฟังก์ชันเพียว ไม่ใช้ AI · ไม่แตะดิบ) · false = ปิด
  ocrTidyIntervalSec: 300,        // วนเช็ค/จัดเรียบ OCR ทุกกี่วินาที (จัดเฉพาะชั่วโมงที่จบแล้ว · ข้ามชั่วโมงปัจจุบัน)

  /* ----- คิวถอดเสียงซ้ำเมื่อเน็ตกลับ ----- */
  retryEnabled: true,             // ชิ้นที่ถอดไม่สำเร็จ (เน็ตหลุด) เก็บไว้ถอดใหม่ตอนเน็ตมา
  retryIntervalSec: 60,           // วนเช็คคิวทุกกี่วินาที
  retryBatch: 4,                  // ถอดซ้ำกี่ชิ้นต่อรอบ
  retryMaxTries: 1500,            // ลองสูงสุดกี่ครั้ง/ชิ้น (ตั้งสูงเผื่อ freeOnly: ชนโควต้ารายวันแล้วรอถึงเที่ยงคืน ~25 ชม.@60s)

  /* ----- OpenRouter (ใช้เมื่อ asrEngine: 'openrouter') ----- */
  freeOnly: true,                 // 🆓 ON = ใช้เฉพาะ key ฟรี ห้ามเด้งช่องจ่ายเงิน → ไม่เสียเงิน (ชนลิมิต=เข้าคิวถอดซ้ำ) · OFF=มี fallback เครดิต
  openrouterApiKey: 'ใส่ key จาก openrouter.ai/settings/keys',
  openrouterBaseUrl: 'https://openrouter.ai/api/v1',
  openrouterModel: 'google/gemini-3.1-flash-lite',
  // เพดาน token คำนวณอัตโนมัติใน lib/asr.js (≈ วินาที×16) — ไม่ต้องตั้งตายตัว
  openrouterReasoning: { enabled: false }, // ปิด thinking — ถอดเสียงไม่ต้องคิด (ตั้ง null ถ้า provider ไม่รับ)
  openrouterProviders: [          // ลำดับผู้ให้บริการ: ฟรีก่อน → ค่อยกินเครดิต
    'google-ai-studio',
    'google-vertex'
  ],

  /* ----- Gemini ตรง (ใช้เมื่อ asrEngine: 'gemini') ----- */
  geminiApiKey: 'ใส่ key จาก aistudio.google.com/apikey',
  geminiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
  geminiSttModel: 'gemini-2.5-flash-lite'
};

/* ขนาด/ระยะของหน้าต่างวิดเจ็ต (px) */
const WIDGET = {
  w: 272, h: 218,        // โหมดขยาย
  pillW: 168, pillH: 56, // โหมดย่อ (pill)
  margin: 16             // ระยะห่างจากขอบจอ
};

/* prompt เฉพาะของ Typhoon OCR v1.5 (คัดลอกจากซอร์สทางการ scb-10x/typhoon-ocr)
 * ห้ามแก้ถ้าไม่จำเป็น — โมเดล finetune มาให้ตอบตาม prompt นี้ */
const OCR_PROMPT = `Extract all text from the image.

Instructions:
- Only return the clean Markdown.
- Do not include any explanation or extra text.
- You must include all information on the page.

Formatting Rules:
- Tables: Render tables using <table>...</table> in clean HTML format.
- Equations: Render equations using LaTeX syntax with inline ($...$) and block ($$...$$).
- Images/Charts/Diagrams: Wrap any clearly defined visual areas (e.g. charts, diagrams, pictures) in:

<figure>
Describe the image's main elements (people, objects, text), note any contextual clues (place, event, culture), mention visible text and its meaning, provide deeper analysis when relevant (especially for financial charts, graphs, or documents), comment on style or architecture if relevant, then give a concise overall summary. Describe in Thai.
</figure>

- Page Numbers: Wrap page numbers in <page_number>...</page_number> (e.g., <page_number>14</page_number>).
- Checkboxes: Use ☐ for unchecked and ☑ for checked boxes.`;

module.exports = { CONFIG, WIDGET, OCR_PROMPT };
