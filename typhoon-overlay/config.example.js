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

  /* ----- เสียง (ASR) — เลือกเครื่องยนต์หลัก ----- */
  asrEngine: 'typhoon',           // 'openrouter' | 'gemini' | 'apple' | 'typhoon'
                                  // (typhoon = ง่ายสุด ใช้ key เดียว · openrouter/gemini คุณภาพดีกว่า ต้องมี key เพิ่ม)
  hearPath: '/usr/local/bin/hear',// CLI ของ Apple Speech (ใช้กับ engine 'apple' — ติดตั้ง: github.com/sveinbjornt/hear)
  hearLocale: 'th-TH',
  hearOnDevice: true,             // -d = ถอดบนเครื่องล้วน ไม่ส่งขึ้นคลาวด์
  model: 'typhoon-asr-realtime',  // โมเดล Typhoon (และเป็น fallback อัตโนมัติของทุก engine)
  intervalSec: 30,                // ตัดชิ้นเสียงส่งถอดทุกกี่วินาที
  overlapSec: 5,                  // ชิ้นทับกันกี่วินาที (กันคำขาดตรงรอยต่อ — merge ตัดซ้ำให้เอง)
  firstFireSec: 5,                // ชิ้นแรกถอดเร็วพิเศษ ให้เห็นผลทันทีหลังกดอัด
  silenceSkip: true,              // ชิ้นไม่มีเสียงพูดไม่ยิง API (ประหยัด + กันโมเดลแต่งเรื่องใส่ความเงียบ)
  silenceThreshold: 0.0025,       // ด่าน 1: เกณฑ์ peak — ต่ำกว่านี้คือเงียบสนิท
  vadMinActiveRatio: 0.015,       // ด่าน 2: สัดส่วนเฟรมที่มีจังหวะพูดขั้นต่ำ (เสียงห้อง/ฮัม = 0% ถูกข้าม)
  coverageFallback: true,         // (engine apple) ได้สั้นผิดปกติ → ยิง Typhoon เสริม เลือกผลที่ครบกว่า
  minCharsPerSec: 1.0,            // เกณฑ์ "สั้นผิดปกติ" (ตัวอักษร/วินาทีเสียง)

  /* ----- บริบทช่วยถอด (engine openrouter/gemini) ----- */
  sttContextEnabled: true,        // แนบ "ภาพรวมผู้พูด" ให้โมเดลทุกชิ้น (สะกดชื่อ/ศัพท์ถูก)
  sttRollingContext: true,        // แนบข้อความก่อนหน้าท้าย ๆ ให้ถอดต่อเนื่อง
  sttRollingChars: 220,
  appleDraftAssist: false,        // ใช้ Apple ถอดร่างในเครื่องก่อนส่งช่วยโมเดล (ช้าขึ้นเล็กน้อย)
  speakerDiarization: true,       // ใส่ป้ายผู้พูด "ชื่อ:" หน้าประโยค
  hearTimeoutSec: 12,
  // ── แก้ภาพรวมให้ตรงชีวิต/งานจริงของคุณ — ใช้เป็นพจนานุกรมสะกดเท่านั้น ──
  sttContext: [
    'บริบทผู้พูดหลัก: ชื่อเล่น "..." ทำงานด้าน ...',
    'คนที่พูดถึงบ่อย: ...',
    'ศัพท์เทคนิคที่เจอบ่อย (สะกดให้ถูก): deploy, hosting, requirement'
  ].join('\n'),

  /* ----- หน้าจอ (OCR) ----- */
  ocrModel: 'typhoon-ocr',
  screenCaptureSec: 3,            // เช็คจอทุกกี่วินาที (จับ probe เล็กในเครื่อง = ฟรี)
  screenChangeThreshold: 8,       // เกณฑ์ "จอเปลี่ยน" (0-255 ยิ่งน้อยยิ่งไว)
  ocrMaxPerMin: 18,               // เพดานเรียก OCR/นาที (API จริง 20 — เผื่อ safety)
  ocrHeartbeatSec: 120,           // จอนิ่งครบเท่านี้ ถ่ายเก็บสักครั้งกันพลาด
  ocrImageDim: 1800,              // ขนาดภาพใหญ่ที่ส่ง OCR (px ด้านยาว)
  screenProbeDim: 320,            // ขนาดภาพ probe เช็คจอเปลี่ยน (เล็ก = เบาเครื่อง)

  /* ----- พฤติกรรม ----- */
  autoStartOnBoot: true,          // เปิดแอปเองตอนล็อกอิน
  promptOnWake: true,             // เด้งหน้าจอเต็มตอนตื่นจากสลีป/ปลดล็อก
  keepDays: 0,                    // ลบ recordings เก่ากว่ากี่วันตอนเปิดแอป (0 = ปิด เก็บตลอด)

  /* ----- OpenRouter (ใช้เมื่อ asrEngine: 'openrouter') ----- */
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
