'use strict';
/* ============================================================================
 * ui/voiceprint.js — ติดป้ายผู้พูดด้วย "ลายเสียง" (renderer · โหลดก่อน widget.js)
 * ----------------------------------------------------------------------------
 * ใช้ global ที่โหลดมาก่อน:
 *   - SpeakerVerification, ort  (จาก CDN ใน widget.html)
 *   - encodeWAV                 (จาก ui/audio-dsp.js)
 * เปิด global: window.VP = { init, detectSegments, score, isReady }
 *
 * ปลอดภัย: ถ้า lib/CDN โหลดไม่ได้ → init() throw → widget.js จับแล้ว fallback
 * (ถอดแบบไม่ติดป้าย) แอปไม่พังเพราะ voiceprint
 * ========================================================================== */

window.VP = (function () {
  let verifier = null, bossPrint = null, ready = false;

  // โหลดโมเดล + ลายเสียงบอส (เรียกครั้งเดียวตอนเริ่มอัด)
  async function init(bossVector) {
    if (ready) return;
    if (typeof ort === 'undefined' || typeof SpeakerVerification === 'undefined')
      throw new Error('voiceprint lib ไม่โหลด (CDN/เน็ต)');
    if (!bossVector || !bossVector.length) throw new Error('ไม่มีลายเสียงบอส (boss-voiceprint.json)');
    try { ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.16.3/dist/'; } catch (e) {}
    verifier = new SpeakerVerification();
    await verifier.initialize('standard-256');
    bossPrint = new Float32Array(bossVector);
    ready = true;
  }

  // energy VAD บน Float32 samples → คืนช่วงพูด [[startSample, endSample], ...]
  function detectSegments(pcm, sr) {
    const FRAME_MS = 30, MIN_SEG_MS = 800, MAX_GAP_MS = 350;  // MIN_SEG ยาวขึ้น (กันช่วงสั้น → Gemini เดาคำมั่ว/หลอน)
    const frameLen = Math.floor(sr * FRAME_MS / 1000);
    const n = Math.floor(pcm.length / frameLen);
    if (n < 1) return [];
    const rms = new Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0; for (let j = 0; j < frameLen; j++) { const v = pcm[i * frameLen + j]; s += v * v; }
      rms[i] = Math.sqrt(s / frameLen);
    }
    const sorted = [...rms].sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const thr = Math.max(0.02, floor * 2.8);                  // เกณฑ์ "มีเสียงพูด" (จูนเข้มขึ้น — กรองเสียงเบา/ทีวี/พื้นหลัง ลดของให้ Gemini เดา/หลอน)
    const voiced = rms.map(r => r > thr);
    const maxGap = Math.floor(MAX_GAP_MS / FRAME_MS), minLen = Math.floor(MIN_SEG_MS / FRAME_MS);
    const segs = [];
    let i = 0;
    while (i < n) {
      if (!voiced[i]) { i++; continue; }
      let j = i, gap = 0, last = i;
      while (j < n) { if (voiced[j]) { last = j; gap = 0; } else { gap++; if (gap > maxGap) break; } j++; }
      if (last - i + 1 >= minLen) segs.push([i * frameLen, (last + 1) * frameLen]);
      i = j;
    }
    return segs;
  }

  // คะแนนเทียบลายเสียงบอส (segFloat = Float32 ของช่วงพูด) → 0-1 (null ถ้ายังไม่พร้อม)
  async function score(segFloat, sr) {
    if (!ready) return null;
    const wav = encodeWAV(segFloat, sr);                     // Blob (global จาก audio-dsp.js)
    const em = await verifier.getEmbedding(wav);
    return verifier.compareEmbeddings(bossPrint, em.embedding);
  }

  return { init, detectSegments, score, isReady: () => ready };
})();
