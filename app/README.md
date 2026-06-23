# PassiveINKEY — Passive Lifelog Intake 🎙️🖥️

> Capture layer ของโปรเจกต์ PassiveINKEY (เส้นทางสู่ digital twin · นำเข้า+เก็บเท่านั้น)
> แอป Electron หน้าต่างเดียว โปร่งใส ลอยมุมล่างขวา · **บันทึกชีวิตอัตโนมัติ: เสียง + หน้าจอ**
> → ถอดเป็นข้อความด้วย AI (Gemini/Typhoon/Apple) เก็บลงเครื่องแยกวัน/ชั่วโมง

เอกสารนี้เขียนให้ "คนที่มาทำต่อ" อ่านจบแล้วแก้โค้ดได้เลย — อ่านตามลำดับหัวข้อ

---

## 1. เริ่มรันใน 3 นาที

```bash
cd app
cp config.example.js config.js     # ครั้งแรกเท่านั้น แล้วใส่ API key ในไฟล์
nvm use 20                         # ต้อง Node 20 (ดูหมายเหตุท้ายไฟล์)
npm install
npm start
```
- ครั้งแรก macOS ขอสิทธิ์ **ไมโครโฟน** + **Screen Recording** → อนุญาตทั้งคู่ (Screen Recording ต้องปิดแอปเปิดใหม่)
- หรือดับเบิลคลิก `PassiveINKEY.app` (โฟลเดอร์บนสุด) = เปิด Terminal รัน `start-passiveinkey.command` ให้เอง
- ขอ Typhoon key ฟรี: playground.opentyphoon.ai/api-key

**ก่อน commit ทุกครั้ง:** `node tools/selftest.js` ต้องขึ้น ✅ ทั้งหมด

## 2. แอปทำงานยังไง (ภาพรวม 1 นาที)

```
 ┌─ Renderer (วิดเจ็ต) ──────────────┐      ┌─ Main (Node) ─────────────────────┐
 │ ไมค์ → ScriptProcessor            │ IPC  │                                   │
 │  → downsample 16kHz → RollingBuf  │────► │ transcribe: เก็บ .wav → asr.js     │
 │  → ตัดชิ้นทุก intervalSec (+overlap)│      │  engine หลัก → (พัง) → Typhoon     │
 │  → encodeWAV                      │ ◄────│  ← ข้อความที่กรองแล้ว               │
 │  → mergeText ตัดซ้ำ → โชว์+ส่ง delta│────► │ append ลง audio-HH.md             │
 └───────────────────────────────────┘      │                                   │
                                            │ screen-recorder: probe เล็กทุก 3s │
                                            │  จอเปลี่ยน → จับใหญ่ → ocr.js       │
                                            │  → append ลง screen-HH.md         │
                                            └───────────────────────────────────┘
```

หลักการ 3 ข้อที่ห้ามฝ่า:
1. **เรียก API จากฝั่ง Main เท่านั้น** (Node — ไม่ติด CORS, key ไม่หลุดเข้า renderer)
2. **Renderer ไม่เห็นความลับ** — `get-config` ส่งเฉพาะ field ที่วิดเจ็ตใช้ (ดู main.js)
3. **ตรรกะข้อความเป็นฟังก์ชันเพียว** อยู่ใน `lib/text-filters.js` + `ui/merge.js` — เทสได้ด้วย node ล้วน

## 3. โครงไฟล์ (ใครทำอะไร)

```
app/
├─ config.js            ⚙️ ค่าตั้ง + key (gitignore — ห้าม commit) · แก้พฤติกรรมเริ่มที่นี่
├─ config.example.js       แม่แบบ (โครงตรงกับ config.js เสมอ — แก้ config ต้อง sync ไฟล์นี้)
├─ main.js              จุดเริ่ม: วงจรชีวิตแอป + ต่อสาย IPC เท่านั้น (ตรรกะจริงอยู่ lib/)
├─ preload.js           สะพาน IPC (contextBridge) → window.api.* — เปิดเท่าที่จำเป็น
│
├─ lib/                 ── ฝั่ง Main ──
│  ├─ logger.js            log กลาง [เวลา] ลง Terminal
│  ├─ storage.js           อ่าน/เขียนไฟล์ทั้งหมด (wav/jpg/.md) + ลบไฟล์เก่า (keepDays)
│  ├─ text-filters.js      🧪 ตัวกรองข้อความถอด (timestamp/ลูป/ของหลอน) — ฟังก์ชันเพียว
│  ├─ asr.js               ยิง API ถอดเสียง 4 เครื่องยนต์ + fallback + ตัวนับเงิน
│  ├─ ocr.js               ยิง API OCR ภาพ
│  ├─ screen-recorder.js   จับจอ 2 ขั้น (probe เล็ก→ใหญ่) + คุม rate limit
│  └─ windows.js           สร้าง/จัดการหน้าต่าง widget + prompt
│
├─ ui/                  ── ฝั่ง Renderer (โหลดเรียงตาม widget.html) ──
│  ├─ audio-dsp.js         🧪 RollingBuffer / downsample / encodeWAV
│  ├─ merge.js             🧪 mergeText ตัด overlap (รู้จักป้ายผู้พูด)
│  ├─ widget.js            ตรรกะวิดเจ็ต: UI + อัดเสียง + คิวถอดตามลำดับ
│  ├─ prompt.js            หน้าจอเต็ม "แตะเพื่อเริ่ม"
│  └─ *.css
│
├─ tools/selftest.js    🧪 เทสถาวรของไฟล์ที่มีเครื่องหมาย 🧪 — node tools/selftest.js
├─ widget.html · prompt.html
├─ start-passiveinkey.command  รันพร้อม log สด (PassiveINKEY.app เรียกไฟล์นี้)
└─ recordings/          ไฟล์ที่เก็บ (gitignore — ข้อมูลส่วนตัว ห้ามขึ้น git เด็ดขาด)
   └─ 2026-06-10/
      audio/14/14-05-32.wav   screen/14/14-05-30.jpg   ← ไฟล์ดิบ
      audio-14.md             screen-14.md             ← ข้อความถอด (รายชั่วโมง)
```

## 4. เส้นทางข้อมูลเสียง (ละเอียด — แก้บั๊กเสียงให้ไล่ตามนี้)

1. `widget.js startAudio()` — ขอไมค์ → AudioContext → ScriptProcessor 4096 samples
2. ทุก callback: `downsample()` ลง 16kHz → `ring.push()` (RollingBuffer ใช้ **index สัมบูรณ์** — `base` คือจำนวน sample ที่ถูกทิ้งไปแล้ว ดังนั้น slice ด้วยตำแหน่งเดิมได้เสมอ)
3. ทุก `intervalSec` วิ: `fireChunk()` ตัดช่วง `[prevEnd − overlapSec, ตอนนี้]`
   - ชิ้นสั้นกว่า 1 วิ → ข้าม (ไม่มี silence gate แล้ว — ลบใน D2 · ยิงทุกชิ้นที่ยาวพอ)
   - `encodeWAV` → **เข้าคิว** `queue = queue.then(...)` — คิวบังคับชิ้นเรียงตามเวลาเสมอ แม้ API ช้ากว่า interval (ไม่งั้นผลกลับสลับ ข้อความเรียงผิด)
4. ฝั่ง main `transcribe` handler: `storage.saveAudio()` เก็บ .wav → `asr.transcribeAudio()`
5. `asr.js` เลือกเครื่องยนต์ตาม `config.asrEngine`:
   - `openrouter` (ใช้อยู่) → Gemini ผ่าน OpenRouter · `temperature 0` (หลอนน้อยสุด) · เพดาน token ตามความยาวเสียง · **ไม่แนบบริบท/glossary** (แกนล้วน — ดู asr.js)
   - ทุกเครื่องยนต์: ผลผ่าน `sanitizeTranscript()` แล้วเช็ค `looksLikeHallucination()` — ของหลอนทิ้งทั้งชิ้น
   - เครื่องยนต์หลักล้มเหลว → **fallback Typhoon อัตโนมัติเสมอ** (log `↩️`)
6. กลับมา renderer: `mergeText(fullText, ใหม่)` ตัดส่วนทับซ้อน → `delta` (เฉพาะส่วนงอก) ส่งไป append ไฟล์ `audio-HH.md` → จอโชว์ท้ายข้อความ
   - `fullText` ถูก trim เหลือท้าย 4,000 ตัวเมื่อเกิน 8,000 (กัน RAM บวมตอนอัดทั้งวัน — ปลอดภัยเพราะ merge เทียบแค่ ≤300 ตัวท้าย)

## 5. เส้นทางข้อมูลหน้าจอ

ทุก `screenCaptureSec` (3s): จับภาพ **เล็ก** `screenProbeDim` (320px — เบาเครื่อง) → ลายเซ็น 32×32 เทา → เทียบ `diffScore` กับครั้งที่ OCR ล่าสุด
- เปลี่ยนพอ (≥ `screenChangeThreshold`) หรือนิ่งครบ `ocrHeartbeatSec` → จับภาพ **ใหญ่** `ocrImageDim` → เก็บ .jpg → ส่ง OCR → append `screen-HH.md`
- เพดาน `ocrMaxPerMin` ครั้ง/นาที (sliding window — API จริง 20/นาที)
- จับเฉพาะ **จอหลัก** (ข้อจำกัดปัจจุบัน — ดูหัวข้อ 9)

## 6. Config reference (ทุกค่าใน config.js)

| กลุ่ม | ค่า | ความหมาย / ค่าที่ใช้อยู่ |
|---|---|---|
| API | `apiKey` `baseUrl` | Typhoon key + ปลายทาง (ใช้ถอด fallback + OCR) |
| เสียง | `asrEngine` | `openrouter` (ใช้อยู่) · `gemini` ตรง · `typhoon` (และเป็น fallback อัตโนมัติเสมอ) |
| | `model` | โมเดล Typhoon (เครื่องยนต์สำรอง) = `typhoon-asr-realtime` |
| | `intervalSec` / `overlapSec` | 30 / 5 — ตัดชิ้น/ทับซ้อน (วินาที) |
| | `firstFireSec` | 5 — ชิ้นแรกเร็วพิเศษให้รู้สึกเรียลไทม์ |
| จอ | `ocrModel` `screenCaptureSec` `screenChangeThreshold` `screenProbeDim` | โมเดล/จังหวะ/เกณฑ์/ขนาด probe |
| | `ocrMaxPerMin` `ocrHeartbeatSec` `ocrImageDim` | เพดาน/กันพลาด/ขนาดภาพส่ง |
| พฤติกรรม | `autoStartOnBoot` `promptOnWake` | เปิดตอนล็อกอิน / เด้งถามตอนตื่น |
| | `keepDays` | 0 = เก็บตลอด · >0 = ลบโฟลเดอร์วันเก่ากว่านี้ตอนเปิดแอป |
| OpenRouter | `openrouterApiKey` `openrouterBaseUrl` | บัญชี/ปลายทาง OpenRouter |
| | `openrouterModel` | `google/gemini-3.1-flash-lite` (เทสชนะ: นิ่งสุด 4 รอบ + ไม่พลิกความหมาย + คุ้ม — 12 มิ.ย.) |
| | `openrouterReasoning` | `{enabled:false}` — ปิด thinking (ถอดเสียงไม่ต้องคิด เร็ว + กันความคิดรั่ว) |
| | `openrouterProviders` | `google-ai-studio` (BYOK ฟรี 1,000 ครั้ง/วัน) → `google-vertex` (เครดิต) |
| | (token cap) | ไม่มี field — คำนวณอัตโนมัติใน asr.js (≈ วินาที×16) |
| Gemini | `geminiApiKey` `geminiBaseUrl` `geminiSttModel` | สำรอง ยิง Google ตรง (บิล Google ปิดอยู่ เสี่ยง 403) |

## 7. การเทส

```bash
node tools/selftest.js     # ตรรกะเพียวทั้งหมด: filters / merge / dsp — ต้อง ✅ ก่อน commit เสมอ
npm start                  # เทสจริง: อัดพูด 1 นาที ดู log ใน Terminal + ไฟล์ใน recordings/
```
จุดสังเกตใน log ตอนเทสจริง: `✂️ ตัดช่วงเสียง ...s` → `💰 รอบนี้ ฿...` → `✅ ถอดได้` · เครื่องยนต์หลักพัง = `↩️ ... → สลับไป Typhoon API (สำรอง)`

## 8. ปัญหาที่เคยเจอจริง + วิธีแก้ (สะสมไว้ อย่าลบ)

| อาการ | สาเหตุ/ทางแก้ |
|---|---|
| `Electron failed to install correctly` | ใช้ Node 24 — ต้อง **Node 20** (`nvm use 20`) · ล้าง `~/Library/Caches/electron` · mirror: `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` |
| ถอดออกมาเป็น timestamp เต็มไฟล์ | โมเดลเข้า "โหมดซับไตเติล" ตอนเจอเพลง/เสียงแวดล้อม — text-filters.js ดักแล้ว (รวม chain `00:00:00:01:` ที่เคยหลุด) |
| ถอดวนซ้ำประโยคเดิมเป็นสิบรอบ | flash-lite เจอเสียงหัวเราะ/อุทาน — `collapseLoops` ยุบ + ชนเพดาน token = ทิ้งทั้งชิ้น |
| ข้อความซ้ำสองรอบตรงรอยต่อชิ้น | ป้ายผู้พูด ("บอส:") ทำ merge ไม่แมตช์ — แก้แล้วใน merge.js v2 (เทียบแบบถอดป้าย) |
| จอเต็มไม่เด้งตอนตื่น | ดู `promptOnWake` + powerMonitor ใน main.js |
| Screen Recording อนุญาตแล้วยังจับไม่ได้ | ต้องปิดแอปเปิดใหม่หลังให้สิทธิ์ครั้งแรก |
| `nvm use` เตือน prefix | `nvm use --delete-prefix v20.x --silent` |

## 9. หนี้ทางเทคนิค / งานต่อไป (เรียงตามคุ้ม)

1. **อัพเกรด Electron** (31 หมด security support แล้ว) + ย้าย Node 22 LTS — เทส installer ก่อน (เคยพังเพราะ Node 24)
2. **AudioWorklet แทน ScriptProcessor** (deprecated) — ย้าย DSP ออกจาก main thread ลื่นขึ้น
3. **หลายจอ** — screen-recorder จับเฉพาะจอหลัก (`getPrimaryDisplay`)
4. **Nightly pipeline** — ถอดละเอียดกลางคืนด้วยโมเดลใหญ่ (ดูเอกสารใน `../docs/`)
5. **Voice ID** — จำเสียงเจ้าของเครื่องด้วย resemblyzer (มีแนวทางในเอกสาร `../docs/`)
6. อัตราแลก USD→THB hardcode 36 ใน asr.js (ตัวเลขโชว์ใน log เท่านั้น ไม่กระทบเงินจริง)

## 10. กติกาเรื่องความลับ/ความเป็นส่วนตัว (สำคัญสุดในไฟล์นี้)

- `config.js` (มี API key + บริบทส่วนตัว) และ `recordings/` (เสียง/จอ/ข้อความชีวิตจริง) **gitignore แล้ว — ห้าม force add เด็ดขาด**
- ห้าม hardcode key ในไฟล์อื่นทุกกรณี — ต้อง `require('./config')` เสมอ (เคยพลาดมาแล้วใน test script เก่า)
- ไฟล์เสียงมีเสียงบุคคลอื่น — ระวังเรื่อง PDPA ถ้าจะแชร์/อัปโหลดที่ไหน
- เคยมี key + recordings หลุดขึ้น GitHub (มิ.ย. 2026) — ล้าง history แล้ว + key เก่าต้อง rotate ทิ้ง

---
*ยกเครื่องครั้งใหญ่ 10 มิ.ย. 2026: แยก text-filters, merge v2 (ป้ายผู้พูด), คิวถอดตามลำดับ, จับจอ 2 ขั้น, จำกัด RAM, whitelist config สู่ renderer, selftest ถาวร*
*ปรับ README ให้ตรงโค้ดจริง 13 มิ.ย. 2026: เอา silence gate/peakLevel + config fields ที่ลบใน D2 ออก, แก้ชื่อโมเดลเป็น gemini-3.1-flash-lite*
