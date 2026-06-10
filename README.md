# โปรเจกต์ KEY — Lifelog Capture

บันทึกชีวิตอัตโนมัติ (เสียง + หน้าจอ) → ถอดเป็นข้อความด้วย AI · ก้าวแรกของ digital twin

| อยู่ที่ไหน | คืออะไร |
|---|---|
| **`typhoon-overlay/`** | 💻 ตัวแอปจริง (Electron) — **เริ่มอ่านที่ `typhoon-overlay/README.md`** มีคู่มือนักพัฒนาฉบับเต็ม |
| `KEY.app` | 🚀 ตัวเปิดแอปแบบดับเบิลคลิก (เรียก `typhoon-overlay/start-key.command` ผ่าน Terminal เพื่อเห็น log สด) |
| `docs/` | 📚 เอกสาร/รายงานการวิจัยระหว่างพัฒนา (เทียบโมเดล STT, แผน nightly pipeline, แผน Obsidian ฯลฯ) |

## เริ่มใช้เร็วสุด
ดับเบิลคลิก `KEY.app` — ครั้งแรกต้องตั้ง `config.js` ก่อน (ดู `typhoon-overlay/README.md` ข้อ 1)

## กติกาสำคัญของ repo นี้
- `typhoon-overlay/config.js` (API key) และ `typhoon-overlay/recordings/` (ข้อมูลชีวิตจริง) **ไม่ขึ้น git** — ตั้งใจ ห้ามแก้
- ก่อน commit: `cd typhoon-overlay && node tools/selftest.js` ต้องผ่านทั้งหมด
