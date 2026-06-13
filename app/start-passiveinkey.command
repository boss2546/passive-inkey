#!/bin/bash
# ============================================================
# start-passiveinkey.command — รัน PassiveINKEY พร้อมโชว์ log สดในหน้าต่างนี้
# (เวอร์ชันล่าสุดจากโฟลเดอร์เสมอ · ปิดด้วย Ctrl+C หรือปิดหน้าต่าง)
# ============================================================
DIR="$(cd "$(dirname "$0")" && pwd)"   # โฟลเดอร์ของไฟล์นี้ = app (หา path เอง ไม่ผูกชื่อ)
cd "$DIR" || { echo "❌ เข้าโฟลเดอร์ไม่ได้: $DIR"; read -r; exit 1; }

clear
echo "════════════════════════════════════════════"
echo "  PassiveINKEY — Passive Lifelog Intake   (log สด ด้านล่าง)"
echo "  โฟลเดอร์: $DIR"
echo "  ปิดโปรแกรม: กด Ctrl+C หรือปิดหน้าต่างนี้"
echo "════════════════════════════════════════════"

# หา Node 20 ตรง ๆ (Terminal บางเครื่อง PATH ไม่มี nvm)
NODE_BIN=$(ls -d "$HOME/.nvm/versions/node/"v20*/bin 2>/dev/null | sort -V | tail -1)
if [ -n "$NODE_BIN" ]; then
  export PATH="$NODE_BIN:$PATH"
else
  export NVM_DIR="$HOME/.nvm"
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" && nvm use --delete-prefix 20 --silent
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "❌ ไม่พบ npm/Node 20 — ติดตั้ง nvm + node 20 ก่อน (nvm install 20)"
  echo "กด Enter เพื่อปิด..."; read -r; exit 1
fi
echo "✅ ใช้ node $(node -v) ที่ $(command -v node)"
echo ""

# กันเปิดซ้อน: ปิดเฉพาะ "ตัว Electron" ที่รันจากโฟลเดอร์นี้
# (ห้ามใช้ pkill -f "$DIR" เฉย ๆ — pattern จะแมตช์ตัวสคริปต์นี้เองแล้วฆ่าตัวเองทิ้ง)
pkill -f "$DIR/node_modules/electron" >/dev/null 2>&1
sleep 1

# รัน — log จะไหลออกหน้าต่างนี้สด ๆ
npm start
echo ""
echo "── PassiveINKEY ปิดแล้ว · กด Enter เพื่อปิดหน้าต่าง ──"; read -r
