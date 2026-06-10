'use strict';
/* ============================================================================
 * ui/audio-dsp.js — เครื่องมือประมวลผลเสียง (ฝั่ง renderer)
 * ----------------------------------------------------------------------------
 * ประกาศเป็น global ให้ widget.js เรียกใช้ (โหลดก่อน widget.js):
 *   - RollingBuffer : บัฟเฟอร์ PCM แบบวนเก็บตาม index สัมบูรณ์
 *   - downsample()  : ลด sample rate (เช่น 48k → 16k)
 *   - encodeWAV()   : แปลง Float32 → ไฟล์ WAV 16-bit mono (Blob)
 * ========================================================================== */

/** บัฟเฟอร์เก็บ PCM ต่อเนื่อง ดึงช่วงตาม index สัมบูรณ์ และทิ้งของเก่าได้ */
class RollingBuffer {
  constructor() { this.parts = []; this.base = 0; this.total = 0; }
  push(f) { this.parts.push(f); this.total += f.length; }
  get length() { return this.total; }

  // ดึงตัวอย่างช่วง [a, b) (index สัมบูรณ์)
  slice(a, b) {
    a = Math.max(a, this.base);
    b = Math.min(b, this.base + this.total);
    const out = new Float32Array(Math.max(0, b - a));
    if (!out.length) return out;
    let idx = this.base, o = 0;
    for (const p of this.parts) {
      const ps = idx, pe = idx + p.length;
      if (pe > a && ps < b) {
        const s = Math.max(a, ps) - ps, e = Math.min(b, pe) - ps;
        out.set(p.subarray(s, e), o); o += e - s;
      }
      idx = pe;
      if (idx >= b) break;
    }
    return out;
  }

  // ทิ้งตัวอย่างก่อน index a (คุมหน่วยความจำไม่ให้บวม)
  dropBefore(a) {
    while (this.parts.length && this.base + this.parts[0].length <= a) {
      this.base += this.parts[0].length;
      this.total -= this.parts[0].length;
      this.parts.shift();
    }
  }
}

/** ลด sample rate ด้วยการเฉลี่ยช่วง */
function downsample(buf, inSR, outSR) {
  if (outSR >= inSR) return buf.slice();
  const ratio = inSR / outSR, len = Math.floor(buf.length / ratio), out = new Float32Array(len);
  let o = 0, i = 0;
  while (o < len) {
    const next = Math.floor((o + 1) * ratio);
    let s = 0, c = 0;
    for (let j = i; j < next && j < buf.length; j++) { s += buf[j]; c++; }
    out[o] = c ? s / c : 0; o++; i = next;
  }
  return out;
}

/** ระดับเสียงพีคของชิ้น (0..1) — ใช้เป็น silence gate: ต่ำกว่าเกณฑ์ = เงียบจริง
 *  ไม่ต้องยิง API/เขียนไฟล์ (ประหยัดเงิน+ดิสก์ · เกณฑ์ดู config.silenceThreshold) */
function peakLevel(sm) {
  let p = 0;
  for (let i = 0; i < sm.length; i++) { const a = Math.abs(sm[i]); if (a > p) p = a; }
  return p;
}

/** แปลง Float32 samples → WAV 16-bit PCM mono (คืน Blob) */
function encodeWAV(sm, sr) {
  const buf = new ArrayBuffer(44 + sm.length * 2), v = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + sm.length * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, sm.length * 2, true);
  let off = 44;
  for (let i = 0; i < sm.length; i++) {
    let s = Math.max(-1, Math.min(1, sm[i]));
    v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    off += 2;
  }
  return new Blob([v], { type: 'audio/wav' });
}

/* ให้ node เรียกเทสได้ (ใน browser ตัวแปร module ไม่มี — ข้ามเฉย ๆ) */
if (typeof module !== 'undefined' && module.exports)
  module.exports = { RollingBuffer, downsample, encodeWAV, peakLevel };
