# คู่มือสร้างใหม่ทั้งระบบ — Typhoon Voice Overlay

> เอกสารนี้คือ **พิมพ์เขียวเต็มรูปแบบ** สำหรับสร้างแอปนี้ขึ้นมาใหม่ให้ได้ผลลัพธ์เหมือนเดิมทุกประการ
> ครอบคลุม: สถาปัตยกรรม, ค่าคอนฟิกทุกตัว, สเปก UX/UI ละเอียด, สูตรอัลกอริทึม, การเรียก API, การติดตั้ง/รัน และข้อผิดพลาดที่เคยเจอ + วิธีแก้

อัปเดต: 3 มิถุนายน 2026 · Stack: **Electron 31 + Node 20 + Typhoon API (ASR + OCR)**

---

## 0. แอปนี้คืออะไร (เป้าหมาย)

แอป desktop หน้าต่างเดียว โปร่งใส ลอยมุมล่างขวาของจอ ทำงานเบื้องหลัง บันทึก 2 ช่องทางพร้อมกัน:

- **🎙️ เสียง** — อัดไมโครโฟนต่อเนื่อง → ถอดเป็นข้อความทุก 1 นาที (เผื่อ overlap 15 วิ) → รวมเป็นเรื่องเดียวตัดส่วนซ้ำ
- **🖥️ หน้าจอ** — จับภาพจอ → OCR เฉพาะตอนจอเปลี่ยน (ปรับความถี่อัตโนมัติ + คุม rate limit)

เก็บผลลงเครื่องเป็นไฟล์จริง (wav/jpg) + ข้อความถอด (.md) แยกตามวัน → ชั่วโมง

**ปรัชญาดีไซน์ (ห้ามหลุด):** ขาว-ดำล้วน · โปร่งใสทั้งหมด · มินิมอลแบบ Apple · ไม่มีอนิเมชั่น · ไม่บังงานอื่น · ปุ่มน้อย · ไม่มีหน้าตั้งค่า (ตั้งค่าในโค้ด) · เริ่มเองตอนเปิดเครื่อง

---

## 1. โครงสร้างไฟล์

```
typhoon-overlay/
├─ package.json      # ประกาศ electron, script start
├─ main.js           # Main process — หัวใจระบบ
├─ preload.js        # สะพาน IPC (contextBridge)
├─ widget.html       # UI วิดเจ็ต + อัดเสียง/chunk/merge
├─ prompt.html       # หน้าจอเต็มถามก่อนเริ่ม
├─ test-api.js       # สคริปต์ทดสอบ API จริง
└─ README.md
```

`package.json`:
```json
{
  "name": "typhoon-voice-overlay",
  "version": "1.0.0",
  "main": "main.js",
  "scripts": { "start": "electron ." },
  "devDependencies": { "electron": "^31.0.0" }
}
```

---

## 2. สถาปัตยกรรม (2 process — สำคัญมาก)

| Process | ไฟล์ | หน้าที่ |
|---|---|---|
| **Renderer** | widget.html, prompt.html | UI + อัดเสียงผ่าน Web Audio + chunk + merge |
| **Main (Node)** | main.js | สร้างหน้าต่าง, จับหน้าจอ (desktopCapturer), **เรียก Typhoon API**, เขียนไฟล์, autostart, จับ sleep/wake |
| **สะพาน** | preload.js | contextBridge เปิด `window.api.*` ให้ renderer เรียกข้าม process |

> **กฎเหล็ก:** การเรียก API ทั้ง ASR และ OCR **ต้องทำในฝั่ง Main (Node)** ไม่ใช่ใน renderer — เพราะ `fetch` ในเบราว์เซอร์เอนจินจะโดน **CORS บล็อก** แต่ Node ไม่มีปัญหานี้ นี่คือเหตุผลหลักที่ต้องแยก process

---

## 3. CONFIG ทั้งหมด (อยู่บนสุดของ main.js)

```js
const CONFIG = {
  apiKey: 'sk-...ใส่ Typhoon API key...',
  baseUrl: 'https://api.opentyphoon.ai/v1',
  model: 'typhoon-asr-realtime',  // ASR
  intervalSec: 60,                // ยิงเสียงทุกกี่วินาที
  overlapSec: 15,                 // เผื่อ overlap กี่วินาที

  // OCR หน้าจอ
  ocrModel: 'typhoon-ocr',        // v1.5
  screenCaptureSec: 3,            // เช็คจอทุกกี่วินาที (จับในเครื่อง ฟรี)
  screenChangeThreshold: 8,       // ความต่างที่ถือว่าจอเปลี่ยน (0-255 ยิ่งน้อยยิ่งไว)
  ocrMaxPerMin: 18,               // เพดาน OCR/นาที (API จริง 20 เผื่อ safety)
  ocrHeartbeatSec: 120,           // จอนิ่งครบเท่านี้ ถ่าย OCR สักครั้งกันพลาด
  ocrImageDim: 1800,              // ย่อด้านยาวสุดของภาพก่อนส่ง

  autoStartOnBoot: true,          // openAtLogin
  promptOnWake: true              // เด้งหน้าจอเต็มตอนตื่นจากสลีป
};
```

---

## 4. หน้าต่าง (Window) — สเปกเป๊ะ

### 4.1 วิดเจ็ต (widget.html)
- ขนาดโหมดขยาย: **272 × 218 px** · โหมดย่อ pill: **168 × 56 px** · ระยะขอบ margin **16 px**
- ตำแหน่ง: **มุมล่างขวาของจอหลัก** คำนวณจาก `screen.getPrimaryDisplay().workArea`
  ```
  x = wa.x + wa.width  - W - margin
  y = wa.y + wa.height - H - margin
  ```
- ออปชัน BrowserWindow:
  ```js
  { frame:false, transparent:true, resizable:false, hasShadow:false,
    alwaysOnTop:true, skipTaskbar:true, fullscreenable:false,
    backgroundColor:'#00000000',
    webPreferences:{ preload:'preload.js', contextIsolation:true, nodeIntegration:false } }
  ```
- `win.setAlwaysOnTop(true,'screen-saver')` + `win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true})`
- **ย่อ/ขยาย = resize หน้าต่าง โดยยึดมุมขวาล่าง**: `nx = b.x + (b.width - newW)`, `ny = b.y + (b.height - newH)`

### 4.2 หน้าจอเต็ม (prompt.html)
- ครอบ `screen.getPrimaryDisplay().bounds` (เต็มจอจริง) · ออปชันเดียวกับวิดเจ็ต (transparent, frameless, alwaysOnTop screen-saver)
- เด้งเมื่อ: เปิดแอป (=เปิดเครื่อง) และ `powerMonitor` เหตุการณ์ `resume` / `unlock-screen`

---

## 5. UX/UI ละเอียด (ทำตามนี้จะได้หน้าตาเดิม)

### 5.1 พาเลตต์สี (ขาว-ดำล้วน — ห้ามใส่สีอื่น)
| ชื่อ | ค่า | ใช้ที่ |
|---|---|---|
| ดำหลัก | `#0a0a0b` / `#1d1d1f` | ตัวอักษร, ปุ่ม on, จุด rec |
| เทา sub | `#4b4b50` / `#6e6e73` / `#86868b` | ข้อความรอง |
| ขาว | `#ffffff` | ปุ่ม off, พื้นปุ่มไมค์ปิด |
| กระจกวิดเจ็ต | `rgba(255,255,255,0.22→0.34)` + `backdrop-filter:blur(20–26px) saturate(140–150%)` | พื้นแผง |
| ขอบกระจก | `rgba(255,255,255,0.42)` | เส้นขอบแผง |
| พื้นหน้าจอเต็ม | `rgba(0,0,0,0.74)` + `blur(8–10px)` | overlay ดำโปร่งแสง |
| ฟอนต์ | `-apple-system, "SF Pro Text/Display", "Sarabun", "Noto Sans Thai"` | ทั้งแอป |

### 5.2 หน้าจอเต็ม (prompt) — มินิมอล Apple
- พื้นดำโปร่งแสง 74% · ตัวอักษร **ขาวล้วน ไม่มีอีโมจิ ไม่มีอนิเมชั่น**
- มีวงแสงนุ่ม (glow) `radial-gradient(circle, rgba(255,255,255,.12), transparent 60%)` อยู่กลางจอ (static)
- ข้อความกลางจอ (จัดกลางแนวตั้ง+นอน):
  - หัวข้อ (≈25–34px, weight 500–600): **"ผู้ช่วยเสียง Typhoon"**
  - บรรทัดรอง (≈14px, เทาขาว): **"ระบบพร้อมบันทึกและถอดเสียงอัตโนมัติ"**
  - คำชวน (≈15–18px ขาว): **"แตะที่ใดก็ได้บนหน้าจอเพื่อเริ่ม"** (คำว่า "ที่ใดก็ได้" ขีดเส้นใต้บางๆ)
  - ปุ่ม ghost (เส้นขอบขาวบาง โปร่ง): **"ไม่ใช้ตอนนี้"**
- **อินเทอร์แอคชัน:** คลิกที่ใดก็ได้บน body = เริ่ม (ทั้งเสียง+จอ) · คลิกปุ่ม "ไม่ใช้ตอนนี้" หรือกด `Esc` = ปิดเฉยๆ (ปุ่มต้อง `stopPropagation` กันทะลุไป start)

### 5.3 วิดเจ็ตโหมดขยาย (แผงเดียว กระจกขาวโปร่ง)
เรียงบนลงล่าง:
1. **แถวบน:** จุดสถานะ + ชื่อ "ผู้ช่วย" + สเตตัสย่อ ("กำลังฟัง"/"พร้อม"/"อัปเดต HH:MM")
   - จุดสถานะ: **อัดอยู่ = วงทึบดำ `#0a0a0b`** · **หยุด = วงกลวง (เส้นขอบ `rgba(0,0,0,.45)`)** — ไม่มีอนิเมชั่น
2. **กล่องข้อความถอด:** โชว์ **5 บรรทัดล่าสุด** (`-webkit-line-clamp:5`, font 12px) — โชว์ `fullText.slice(-220)`
3. **แถวปุ่มล่าง** (ชิดขวา): `[ลากย้าย (grip)] · 📁 ไฟล์ · ⌄ ย่อ · 🖥️ จอ · 🎙️ ไมค์`
   - **ปุ่มไมค์** 42px: อัดอยู่ = วงกลม **ดำทึบ ไอคอนไมค์ขาว** · หยุด = วงกลม **ขาว ไอคอนไมค์มีขีดทับ (ดำ)**
   - **ปุ่มจอ** 36px (เล็กกว่าไมค์ให้แยกออก): เปิด = **ดำ ไอคอนจอขาว** · ปิด = **ขาว ไอคอนจอมีขีดทับ**
   - **ปุ่ม 📁** = `shell.openPath(recordings)` · **ปุ่ม ⌄** = ย่อเป็น pill
   - ลากย้าย: ส่วน grip/แถบบน เป็น `-webkit-app-region:drag` · ปุ่มทุกปุ่ม `no-drag`

### 5.4 วิดเจ็ตโหมดย่อ (pill — ลากไปไหนก็ได้)
- แคปซูลกระจก: `[จุดสถานะ] "ผู้ช่วย" [ลูกศรขึ้น ⌃]` · ทั้ง pill ลากได้ · ปุ่มลูกศร = กางกลับโหมดขยาย

### 5.5 ไอคอน (SVG) ที่ต้องมี
- ไมค์ปกติ / ไมค์ขีดทับ (mute) · จอ (monitor) / จอขีดทับ · ลูกศรลง (ย่อ) / ลูกศรขึ้น (ขยาย) · โฟลเดอร์ · กากบาท (เมนูออก)

### 5.6 เมนูคลิกขวา
คลิกขวาที่วิดเจ็ต → เมนู: "เริ่ม/หยุด อัด", "ออกจากแอป" (ใช้ `Menu.popup()` ฝั่ง main)

---

## 6. กระบวนการเสียง (ASR) — สูตรเป๊ะ

### 6.1 จับเสียง (renderer)
- `getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true}})`
- `AudioContext` → `ScriptProcessorNode(4096,1,1)` → ทุก buffer **downsample เป็น 16000 Hz** (เฉลี่ยช่วง) เก็บลง **RollingBuffer**

### 6.2 RollingBuffer (เก็บ PCM ตาม index สัมบูรณ์)
- เก็บ Float32 เป็น parts[] + `base` (index ของ part แรก) + `total`
- `slice(a,b)` ดึงช่วง index สัมบูรณ์ · `dropBefore(i)` ทิ้งของเก่ากันหน่วยความจำบวม

### 6.3 การตัดหน้าต่าง (ทุก 60 วิ)
```
ov        = overlapSec * 16000
end       = base + total
start     = max(0, prevEnd ? prevEnd - ov : 0)
ถ้า (end - start) < 16000 (สั้นกว่า 1 วิ) → ข้าม
samples   = slice(start, end)
prevEnd   = end
dropBefore(end - ov - 16000)
```
→ แต่ละหน้าต่าง ~75 วิ ขยับทีละ 60 วิ → ทุกคู่ทับกัน 15 วิ

### 6.4 เข้ารหัส WAV
PCM 16-bit, mono, 16000 Hz, header RIFF/WAVE/fmt/data มาตรฐาน (44 ไบต์ + samples×2)

### 6.5 เรียก ASR API (ฝั่ง main ผ่าน IPC)
```
POST {baseUrl}/audio/transcriptions
Header: Authorization: Bearer {apiKey}
Body (multipart/form-data): file=<chunk.wav>, model=typhoon-asr-realtime
→ ผลลัพธ์: data.text  (สำรอง data.transcription)
```

### 6.6 รวมข้อความ ตัด overlap (merge — suffix/prefix matching)
```
mergeText(acc, next):
  1) หาค่า k มากสุด (4..300) ที่ "ท้าย acc k ตัว" == "หัว next k ตัว" → คืน acc + next.slice(k)
  2) ถ้าไม่เจอ: ลองแบบตัดช่องว่าง/วรรคตอน (normalize) แล้วประมาณจำนวนอักขระดิบที่ต้องตัด
  3) ถ้ายังไม่เจอ: ต่อท้ายโดยเว้นวรรค
```
- เก็บเฉพาะ **ข้อความใหม่ (delta = fullText หลัง - ก่อน)** ต่อท้ายไฟล์ `audio-HH.md`
- วิดเจ็ตโชว์ 5 บรรทัดล่าสุด

---

## 7. กระบวนการหน้าจอ (OCR แบบไดนามิก) — สูตรเป๊ะ (ทั้งหมดอยู่ฝั่ง main)

### 7.1 จับภาพ (ทุก 3 วิ)
```js
desktopCapturer.getSources({ types:['screen'],
  thumbnailSize:{ width, height } })   // = ขนาดจอ × scaleFactor ย่อให้ด้านยาวสุด ≤ 1800
→ sources[0].thumbnail   // NativeImage
```

### 7.2 ตรวจความเปลี่ยนแปลง (cheap, ในเครื่อง)
- ย่อภาพเป็น **32×32** → `toBitmap()` (RGBA) → แปลงเทา (0.299R+0.587G+0.114B) ได้ลายเซ็น 1024 ค่า
- `diffScore(a,b)` = ค่าเฉลี่ยผลต่างสัมบูรณ์ เทียบกับ **ลายเซ็นของภาพที่ OCR ล่าสุด**

### 7.3 ตัดสินใจส่ง OCR (ไดนามิก + คุมเพดาน)
```
ส่ง OCR เมื่อ: diffScore >= 8  หรือ  นิ่งครบ 120 วิ (heartbeat)  หรือ  ภาพแรก
และต้องผ่านตัวคุม: นับ timestamp OCR ใน 60 วิล่าสุด ต้อง < 18 ครั้ง
ถ้าเพดานเต็ม → ข้ามรอบนี้ (ไม่อัปเดต lastOcrSig จะได้ลองใหม่รอบหน้า)
```
> ผลคือ จอนิ่ง = แทบไม่ส่ง · จอเปลี่ยนเยอะ = ส่งถี่ขึ้นเอง · ไม่มีทางเกิน 20/นาทีของ API

### 7.4 เรียก OCR API
```
POST {baseUrl}/chat/completions
Header: Content-Type: application/json, Authorization: Bearer {apiKey}
Body: {
  model: "typhoon-ocr",
  messages: [{ role:"user", content:[
    { type:"text", text: OCR_PROMPT },
    { type:"image_url", image_url:{ url:"data:image/jpeg;base64,<JPEG q80>" } }
  ]}],
  max_tokens: 16384, temperature: 0.1, top_p: 0.6, repetition_penalty: 1.1
}
→ ผลลัพธ์ (v1.5): data.choices[0].message.content  = Markdown ตรงๆ (ไม่ต้อง parse JSON)
```

### 7.5 OCR_PROMPT (v1.5 — ตามซอร์สทางการ scb-10x/typhoon-ocr, figure ภาษาไทย)
```
Extract all text from the image.

Instructions:
- Only return the clean Markdown.
- Do not include any explanation or extra text.
- You must include all information on the page.

Formatting Rules:
- Tables: Render tables using <table>...</table> in clean HTML format.
- Equations: Render equations using LaTeX syntax with inline ($...$) and block ($$...$$).
- Images/Charts/Diagrams: Wrap any clearly defined visual areas (e.g. charts, diagrams, pictures) in:

<figure>
Describe the image's main elements (people, objects, text), note any contextual clues
(place, event, culture), mention visible text and its meaning, provide deeper analysis
when relevant (especially for financial charts, graphs, or documents), comment on style
or architecture if relevant, then give a concise overall summary. Describe in Thai.
</figure>

- Page Numbers: Wrap page numbers in <page_number>...</page_number> (e.g., <page_number>14</page_number>).
- Checkboxes: Use ☐ for unchecked and ☑ for checked boxes.
```

---

## 8. การเก็บข้อมูล (โครงเดียวกัน รายวัน → รายชั่วโมง)

```
recordings/
└─ 2026-06-03/
   ├─ audio/14/14-05-32.wav     # ไฟล์เสียงจริง (ย่อยตามชั่วโมง)
   ├─ screen/14/14-05-30.jpg    # ภาพหน้าจอจริง (ย่อยตามชั่วโมง)
   ├─ audio-14.md               # ถอดเสียง ชั่วโมง 14 (ต่อท้ายข้อความใหม่)
   ├─ screen-14.md              # OCR หน้าจอ ชั่วโมง 14 (## HH:MM:SS + markdown)
   └─ audio-15.md / screen-15.md ... (ข้ามชั่วโมง = ไฟล์ใหม่อัตโนมัติ)
```
- ตั้งชื่อไฟล์รายชั่วโมงด้วยฟังก์ชัน `hourFile(prefix)` → `recordings/<วัน>/<prefix>-<HH>.md`
- `audio-HH.md` ต่อท้าย delta เสียง · `screen-HH.md` ต่อท้าย OCR พร้อม timestamp heading

---

## 9. พฤติกรรม & IPC

**IPC ที่ preload เปิดให้ (`window.api.*`):**
`getConfig`, `transcribe(bytes)`, `setMode(mode)`, `setScreen(on)`, `promptStart`, `promptDismiss`, `contextMenu`, `openRecordings`, `log(msg)`, `appendTranscript(text)`, `quit`, `onStartRecording(cb)`, `onToggleRecord(cb)`, `onScreenState(cb)`

**ลำดับเริ่มงาน:**
1. แอปเปิด → สร้าง widget (มุมล่างขวา) + prompt (เต็มจอ) → ตั้ง `openAtLogin`
2. ผู้ใช้แตะหน้าจอเต็ม → `prompt-start`: ซ่อน prompt + ส่ง `start-recording` (เสียง) + `startScreen()` (จอ)
3. ตื่นจากสลีป (`resume`/`unlock-screen`) → โชว์ prompt อีกครั้ง

**Log:** main พิมพ์สดทุกขั้นใน Terminal (`▶️ เริ่มอัด`, `✂️ ตัดช่วง`, `🎧 กำลังถอด`, `✅ ถอดได้`, `🖥️ เริ่มจับจอ`, `🖼️ ส่ง OCR`, `✅ OCR ได้`, `⏳ ข้าม OCR (rate limit)`)

---

## 10. การติดตั้ง & รัน (พร้อมกับดักที่เคยเจอ)

```bash
cd typhoon-overlay
nvm use 20          # ⚠️ ใช้ Node 20 (ดูข้อ 10.1)
npm install
npm start
```

ครั้งแรก macOS ขอสิทธิ์ **ไมโครโฟน** + **Screen Recording** → อนุญาตทั้งคู่
> ถ้าเพิ่งอนุญาต Screen Recording ต้อง **ปิดแล้ว `npm start` ใหม่** ไม่งั้นภาพจอจะดำ

### 10.1 กับดักที่เจอจริง + วิธีแก้ (สำคัญมาก ถ้าทำใหม่จะเจออีก)
| อาการ | สาเหตุ | วิธีแก้ |
|---|---|---|
| `Electron failed to install correctly` | ติดตั้งด้วย **Node ใหม่เกินไป (เช่น v24)** ตัว installer แตกไฟล์ไม่ผ่าน | **ใช้ Node 20 LTS** (`nvm install 20 && nvm use 20`) แล้วลงใหม่ |
| install เสร็จใน <1 วิ ไม่โหลด binary | `ELECTRON_SKIP_BINARY_DOWNLOAD` ตั้งไว้ หรือ cache เสีย | `unset` ตัวแปร / ล้าง `~/Library/Caches/electron` / ใช้ `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` |
| `nvm use` แล้ว `&& npm start` ไม่ทำงาน | `~/.npmrc` มี `prefix` ชนกับ nvm | `nvm use --delete-prefix v20.x --silent` หรือ `npm config delete prefix` |
| ไมค์เปิดไม่ได้บนเว็บ (เวอร์ชัน prototype) | `file://` ไม่ใช่ secure context | เปิดผ่าน `localhost` (Electron ไม่มีปัญหานี้) |

---

## 11. การทดสอบ

- **Logic หลังบ้าน** (ไม่ต้องใช้จอ/ไมค์): เทส WAV encode, downsample, RollingBuffer, merge, diff, rate limiter, โครงไฟล์ → ควรผ่านครบ
- **API จริง:** ใช้ `test-api.js` (สร้างรูปมีข้อความ + WAV โทน) รัน `node test-api.js` → เช็ก ASR (status 200) และ OCR (อ่านข้อความในรูปได้)

---

## 12. การเรียก API สรุป (ตารางอ้างอิงเร็ว)

| งาน | Endpoint | Method | สำคัญ |
|---|---|---|---|
| ถอดเสียง | `/v1/audio/transcriptions` | POST multipart | `file`+`model=typhoon-asr-realtime`, Bearer key → `data.text` |
| OCR จอ | `/v1/chat/completions` | POST json | `model=typhoon-ocr`, messages[text+image_url(base64)], temp 0.1/top_p 0.6/rep 1.1 → `choices[0].message.content` |
| Rate limit ASR | — | — | 100 req/นาที |
| Rate limit OCR | — | — | 2 req/s, **20 req/นาที** (เราคุมไว้ 18) |

---

## 13. สิ่งที่ยังไม่มี (เผื่อต่อยอด — อ้างอิงจากการถอดเทคนิค Limitless)
- เก็บเสียงเป็น **Opus** แทน WAV (ประหยัด 4–10 เท่า)
- **Ask AI** ถามความทรงจำ (Typhoon LLM + tool calling ค้นไฟล์ .md)
- **Semantic search** (embeddings) · **สรุปรายวัน** · **แยกผู้พูด (diarization)**

---

*จบคู่มือ — ทำตามทุกข้อนี้จะได้แอปที่ทำงานและหน้าตาเหมือนเดิมทุกประการ*
