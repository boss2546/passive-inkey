'use strict';
/* ============================================================================
 * config.js — ค่าตั้งทั้งหมดของแอป (ที่เดียวจบ)
 * ----------------------------------------------------------------------------
 * แก้ค่าที่นี่เท่านั้น — แอปไม่มีหน้าตั้งค่าใน UI โดยตั้งใจ (ให้ UI สะอาด)
 * โมดูลอื่นจะ require ค่าจากไฟล์นี้
 * ========================================================================== */

const CONFIG = {
  /* ----- บัญชี / ปลายทาง API ----- */
  apiKey: 'ใส่ Typhoon API key ของคุณตรงนี้', // Typhoon API key
  baseUrl: 'https://api.opentyphoon.ai/v1',                       // ปลายทาง OpenAI-compatible

  /* ----- เสียง (ASR) ----- */
  model: 'typhoon-asr-realtime',  // โมเดลถอดเสียง
  intervalSec: 60,                // ยิงเสียงถอดทุกกี่วินาที
  overlapSec: 15,                 // เผื่อ overlap กี่วินาที (กันบริบทขาดตรงรอยต่อ)

  /* ----- หน้าจอ (OCR) ----- */
  ocrModel: 'typhoon-ocr',        // โมเดล OCR (v1.5)
  screenCaptureSec: 3,            // เช็คจอทุกกี่วินาที (จับภาพในเครื่อง = ฟรี)
  screenChangeThreshold: 8,       // เกณฑ์ "จอเปลี่ยน" (0-255 ยิ่งน้อยยิ่งไว)
  ocrMaxPerMin: 18,               // เพดานเรียก OCR ต่อนาที (API จริง 20 — เผื่อ safety)
  ocrHeartbeatSec: 120,           // จอนิ่งครบเท่านี้ ถ่าย OCR สักครั้งกันพลาด
  ocrImageDim: 1800,              // ย่อด้านยาวสุดของภาพก่อนส่ง (px)

  /* ----- พฤติกรรม ----- */
  autoStartOnBoot: true,          // เปิดแอปเองตอนล็อกอิน (openAtLogin)
  promptOnWake: true              // เด้งหน้าจอเต็มตอนตื่นจากสลีป/ปลดล็อก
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
