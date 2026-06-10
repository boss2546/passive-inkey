#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test-voiceid.py — prototype "จำเสียงบอสคนเดียว" (speaker verification)
--------------------------------------------------------------------------
แนวคิด: ทำ "ลายเสียงบอส" (voice embedding) 1 ครั้ง → ทุกชิ้นเสียงเอามาเทียบ
        cosine similarity สูง = บอสพูด · ต่ำ = คนอื่น/ไม่ใช่บอส
ใช้ resemblyzer (โมเดล ~16MB ฝังในแพ็กเกจ) — จำข้ามเซสชันได้จริง

ติดตั้งครั้งเดียว:  pip3 install resemblyzer --break-system-packages
  (ดึง torch CPU มาด้วย ~200MB · ลบทีหลังได้: pip3 uninstall resemblyzer torch)

ใช้งาน:
  1) สร้างลายเสียงบอส (จากไฟล์ที่บอสพูดชัด ๆ คนเดียว):
       python3 test-voiceid.py enroll recordings/2026-06-07/audio/15/15-00-00.wav
  2) เช็คว่าชิ้นไหนบอสพูด (หั่นไฟล์เป็นช่วง ๆ):
       python3 test-voiceid.py check recordings/2026-06-03/audio/13/13-57-25.wav
"""
import sys, os, json, wave
import numpy as np

PRINT_FILE = os.path.join(os.path.dirname(__file__), 'boss-voiceprint.npy')
SEG_SEC = 6          # หั่นช่วงละกี่วินาทีตอนเช็ค (สั้นพอจะเห็นสลับคนพูด)
THRESHOLD = 0.72     # cosine >= นี้ = "น่าจะบอส" (ปรับได้หลังดูค่าจริง)

def load_encoder():
    try:
        from resemblyzer import VoiceEncoder
    except ImportError:
        print("❌ ยังไม่ได้ติดตั้ง resemblyzer")
        print("   รัน: pip3 install resemblyzer --break-system-packages")
        sys.exit(1)
    return VoiceEncoder(verbose=False)

def read_wav_float(path, start=None, end=None):
    """อ่าน WAV (16-bit) เป็น float32 [-1,1] · start/end = วินาที (ถ้าระบุ)"""
    with wave.open(path, 'rb') as w:
        sr = w.getframerate(); n = w.getnframes()
        s = int((start or 0) * sr); e = int(end * sr) if end else n
        s = max(0, min(s, n)); e = max(s, min(e, n))
        w.setpos(s)
        raw = w.readframes(e - s)
    a = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return a, sr

def embed(encoder, audio16k):
    from resemblyzer import preprocess_wav
    wav = preprocess_wav(audio16k, source_sr=16000)
    return encoder.embed_utterance(wav)

def cmd_enroll(paths):
    """รับได้หลายไฟล์ → เฉลี่ยลายเสียง (แม่นกว่าไฟล์เดียว)"""
    enc = load_encoder()
    embs, total = [], 0
    for path in paths:
        if not os.path.exists(path): print(f"⚠️ ข้าม (ไม่พบ): {path}"); continue
        audio, sr = read_wav_float(path)
        embs.append(embed(enc, audio)); total += len(audio) / sr
        print(f"   + {os.path.basename(path)} ({len(audio)/sr:.0f}s)")
    if not embs: print("❌ ไม่มีไฟล์ใช้ได้"); sys.exit(1)
    emb = np.mean(embs, axis=0)                 # เฉลี่ยลายเสียงจากทุกไฟล์
    emb = emb / (np.linalg.norm(emb) + 1e-9)    # normalize
    np.save(PRINT_FILE, emb)
    print(f"\n✅ สร้างลายเสียงบอสแล้ว จาก {len(embs)} ไฟล์ (รวม {total:.0f}s)")
    print(f"   เก็บที่ {PRINT_FILE}")
    if total < 20: print("   ⚠️ เสียงรวมสั้นไป (<20s) — แนะนำ 30s–2 นาที จะแม่นกว่า")

def cmd_check(path):
    if not os.path.exists(PRINT_FILE):
        print("❌ ยังไม่มีลายเสียงบอส — รัน enroll ก่อน"); sys.exit(1)
    boss = np.load(PRINT_FILE)
    enc = load_encoder()
    audio, sr = read_wav_float(path)
    total = len(audio) / sr
    print(f"\n🎧 {os.path.basename(path)} ({total:.0f}s) · เกณฑ์บอส cosine ≥ {THRESHOLD}\n")
    t = 0; boss_secs = 0
    while t < total:
        seg, _ = read_wav_float(path, t, min(t + SEG_SEC, total))
        if len(seg) < sr * 1.0:   # สั้นกว่า 1 วิ ข้าม
            break
        try:
            sim = float(np.dot(embed(enc, seg), boss) /
                        (np.linalg.norm(embed(enc, seg)) * np.linalg.norm(boss) + 1e-9))
        except Exception as ex:
            sim = -1
        is_boss = sim >= THRESHOLD
        bar = '█' * int(max(0, sim) * 20)
        print(f"  [{int(t):>3}-{int(min(t+SEG_SEC,total)):>3}s] cos {sim:+.2f} {bar:<20} {'🟢 บอส' if is_boss else '⚪️ ไม่ใช่/ไม่ชัด'}")
        if is_boss: boss_secs += min(SEG_SEC, total - t)
        t += SEG_SEC
    print(f"\n📊 ช่วงที่เป็นบอส ≈ {boss_secs:.0f}s จาก {total:.0f}s ({100*boss_secs/total:.0f}%)")
    print("   (ถ้าเกณฑ์คลาดเคลื่อน ปรับ THRESHOLD ในไฟล์ แล้วลองใหม่)")

if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in ('enroll', 'check'):
        print(__doc__); sys.exit(0)
    if sys.argv[1] == 'enroll':
        cmd_enroll(sys.argv[2:])      # หลายไฟล์ได้
    else:
        cmd_check(sys.argv[2])
