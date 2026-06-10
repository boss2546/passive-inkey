# KEY — Lifelog Capture 🎙️🖥️

> Capture layer ของโปรเจกต์ KEY (เส้นทางสู่ digital twin)

แอป desktop หน้าต่างเดียว โปร่งใส ลอยมุมล่างขวา · **บันทึกชีวิตอัตโนมัติ: เสียง + หน้าจอ** ต่อเนื่อง
→ ถอดเป็นข้อความด้วย **Typhoon ASR** (เสียง) และ **Typhoon OCR** (หน้าจอ) · เก็บลงเครื่องแยกตามวัน/ชั่วโมง

---

## ⚙️ ตั้งค่าก่อนรัน
ครั้งแรก (โคลนจาก git): คัดลอกแม่แบบก่อน เพราะ `config.js` ตัวจริงถูก gitignore (มี API key):
```bash
cp config.example.js config.js
```
แล้วแก้ไฟล์ **`config.js`** (ที่เดียวจบ — ไม่มีหน้าตั้งค่าใน UI):
```js
apiKey: 'ใส่ Typhoon API key',   // จำเป็น
intervalSec: 60, overlapSec: 15, // เสียง
screenCaptureSec: 3, ocrMaxPerMin: 18, // จอ
```
ขอ key ฟรี: playground.opentyphoon.ai/api-key

## ▶️ รัน (ต้องมี Node 20 — ห้ามใช้ Node ใหม่กว่านี้ ดูหมายเหตุ)
```bash
nvm use 20
npm install
npm start
```
ครั้งแรก macOS ขอสิทธิ์ **ไมโครโฟน** + **Screen Recording** → อนุญาตทั้งคู่
(ถ้าเพิ่งอนุญาต Screen Recording ต้องปิดแล้ว `npm start` ใหม่)

## 🧩 โครงสร้างโค้ด (แยกตามหน้าที่)
```
typhoon-overlay/
├─ config.js            # ⚙️ ค่าตั้งทั้งหมด (แก้ที่นี่) + OCR_PROMPT + ขนาดวิดเจ็ต
├─ main.js              # จุดเริ่ม — วงจรชีวิต + ต่อสาย IPC เท่านั้น
├─ preload.js           # สะพาน IPC (contextBridge) → window.api.*
│
├─ lib/                 # ── ฝั่ง Main (Node) แยกตามหน้าที่ ──
│  ├─ logger.js         #   log กลาง (พิมพ์ลง Terminal)
│  ├─ storage.js        #   อ่าน/เขียนไฟล์ทั้งหมด (wav/jpg/.md)
│  ├─ asr.js            #   ถอดเสียงผ่าน Typhoon ASR API
│  ├─ ocr.js            #   OCR ภาพผ่าน Typhoon OCR API
│  ├─ screen-recorder.js#   จับหน้าจอ + ตรวจการเปลี่ยน + คุม rate limit
│  └─ windows.js        #   สร้าง/จัดการหน้าต่าง widget + prompt
│
├─ widget.html          # ── ฝั่ง Renderer ── โครงวิดเจ็ต (โหลด ui/*)
├─ prompt.html          #   โครงหน้าจอเต็ม (โหลด ui/*)
├─ ui/
│  ├─ widget.css        #   สไตล์วิดเจ็ต
│  ├─ audio-dsp.js      #   RollingBuffer / downsample / encodeWAV
│  ├─ merge.js          #   mergeText (ตัด overlap)
│  ├─ widget.js         #   ตรรกะวิดเจ็ต (UI + อัดเสียง + chunk)
│  ├─ prompt.css        #   สไตล์หน้าจอเต็ม
│  └─ prompt.js         #   ตรรกะหน้าจอเต็ม
│
├─ test-api.js          # ทดสอบ API จริง (ASR + OCR)  →  node test-api.js
└─ recordings/          # ไฟล์ที่เก็บ (สร้างอัตโนมัติ)
```

## 🔄 หลักการแยกโค้ด
- **main.js บางมาก** — แค่วงจรชีวิต + IPC · ตรรกะจริงอยู่ในโมดูล `lib/*`
- **เรียก API ในฝั่ง Main เท่านั้น** (Node) → ไม่ติด CORS
- **renderer แยก CSS/JS ออกจาก HTML** · จัดกลุ่มตามหน้าที่ (DSP / merge / UI)
- แก้พฤติกรรม → ดู `config.js` ก่อน · แก้การเก็บไฟล์ → `lib/storage.js` · แก้ UI → `ui/`

## 📂 โครงไฟล์ที่เก็บ (รายวัน → รายชั่วโมง · แยกไฟล์จริง vs ข้อความ)
```
recordings/2026-06-03/
  audio/14/14-05-32.wav     screen/14/14-05-30.jpg     ← ไฟล์จริง
  audio-14.md               screen-14.md               ← ข้อความถอด/OCR
```

## 🎙️ เครื่องยนต์ถอดเสียงสด (อัปเดต 8 มิ.ย. 2026)
- **หลัก: OpenRouter → Gemini 2.5 Flash-Lite** — เติมเงินตามใช้ ~฿2.2/ชม.อัด · โมเดลเดียวกับ Gemini ตรง
  มี "ตัวกันลูป" ในตัว (max_tokens 500 + ตัดอักษร/คำ/บรรทัดวนซ้ำ — flash-lite ชอบลูปตอนเจอเสียงหัวเราะ)
- **ทางเลือก**: `'gemini'` ตรง (ดีสุด — รอจ่าย ฿719 ปลดเครดิต Google ฿32,764 แล้วย้ายไป Vertex) ·
  `'apple'` hear on-device (ฟรี ไม่จำกัด แต่ตัดท่อนไม่ชัดทิ้ง · ขอสิทธิ์ Speech Recognition ครั้งแรก)
- **สำรองอัตโนมัติ: Typhoon ASR API** — สลับให้เองเสมอเมื่อเครื่องยนต์หลักล้มเหลว (ดู log `↩️`)
- สลับได้ที่ `config.js → asrEngine: 'openrouter' | 'gemini' | 'apple' | 'typhoon'`

## 🖥️ OCR หน้าจอ — ปรับความถี่อัตโนมัติ
จับภาพทุก 3 วิ (ในเครื่อง) → ส่ง OCR **เฉพาะตอนจอเปลี่ยน** · คุมเพดาน 18 ครั้ง/นาที (กัน rate limit API 20/นาที)

## การใช้งาน
- หน้าจอเต็มเด้งตอนเปิดเครื่อง/ตื่นจากสลีป → **แตะที่ไหนก็ได้** = เริ่มทั้งเสียง+จอ
- วิดเจ็ต: จุดสถานะ (ทึบ=อัด / กลวง=หยุด) · 🎙️ เสียง · 🖥️ จอ · 📁 ไฟล์ · ⌄ ย่อ · คลิกขวา = ออก

## ⚠️ หมายเหตุการติดตั้ง (เคยเจอจริง)
- **ต้องใช้ Node 20 LTS** — Node 24 ทำ installer ของ Electron แตกไฟล์ไม่ผ่าน (`Electron failed to install correctly`)
- ถ้าโหลด Electron ไม่ผ่าน: ล้าง `~/Library/Caches/electron` + ใช้ `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`
- `nvm use` เตือนเรื่อง prefix → `nvm use --delete-prefix v20.x --silent`
