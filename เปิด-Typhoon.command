#!/bin/bash
# ============================================================
#  ดับเบิลคลิกไฟล์นี้เพื่อเปิดแอป Typhoon Voice Overlay
#  (วางไว้ที่ไหนก็ได้ — ใช้ path เต็มด้านล่าง)
# ============================================================

APP_DIR="$HOME/Desktop/tese2OCR/typhoon-overlay"

cd "$APP_DIR" || {
  echo "❌ ไม่พบโฟลเดอร์: $APP_DIR"
  echo "กด Enter เพื่อปิด..."; read _; exit 1
}

# โหลด nvm แล้วใช้ Node 20 (ถ้ามี) — สำคัญสำหรับ Electron
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
nvm use 20 >/dev/null 2>&1 || true

echo "🟢 Node: $(node -v 2>/dev/null)"

# ติดตั้ง dependency อัตโนมัติครั้งแรก
if [ ! -d node_modules ]; then
  echo "📦 ติดตั้งครั้งแรก (npm install)... รอสักครู่"
  npm install || { echo "❌ npm install ไม่สำเร็จ"; read _; exit 1; }
fi

echo "🚀 กำลังเปิดแอป... (หน้าต่างนี้เปิดค้างไว้ขณะแอปทำงาน · ปิดแอปแล้วค่อยปิดหน้าต่างนี้)"
npm start
