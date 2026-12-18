# Sổ tay lệnh nhanh: CIT Voice Studio ↔ Spoken (`viVN`)

Tài liệu gom gọn toàn bộ các lệnh dùng thường xuyên (hỗ trợ cả **Windows PowerShell** và **macOS / Linux**) để bạn copy–paste chạy ngay mỗi khi ngồi vào máy.

---

## 1. Quy trình 4 bước kết nối CIT ↔ Spoken (dùng hàng ngày)

> **Lưu ý quan trọng:** Luôn `cd` vào đúng thư mục repo `spoken-vivn` trước khi chạy lệnh (ví dụ Windows: `cd "C:\Users\ADMIN\Documents\spoken viVN\spoken-vivn"`, macOS: `cd ~/spoken-vivn`).

### Bước 1 — Cập nhật repo mới nhất & mở CIT Voice Studio
1. Mở ứng dụng **CIT Voice Studio** và để cửa sổ chạy nền (API mặc định ở `http://127.0.0.1:8001`).
2. Cập nhật file cấu hình mới nhất (`voice-map.json`, script cầu nối…):
```bash
git pull
```

### Bước 2 — Chạy cầu nối (`cit-voicestudio-bridge.mjs`) ở Cửa sổ 1
> **Mẹo:** Nên đặt cố định một chuỗi `BRIDGE_API_KEY` riêng của bạn (ví dụ một chuỗi ngẫu nhiên 32–48 ký tự) để lần sau bật lại không cần đổi API Key trên `spoken.quest/profile`.

**Windows (PowerShell):**
```powershell
# (Chỉ cần chạy 1 lần nếu muốn tạo key ngẫu nhiên mới)
# node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"

$env:BRIDGE_API_KEY = "DAN_KEY_CUA_BAN_VAO_DAY"
node scripts/cit-voicestudio-bridge.mjs
```

**macOS / Linux (Terminal):**
```bash
# (Chỉ cần chạy 1 lần nếu muốn tạo key ngẫu nhiên mới)
# openssl rand -hex 24

export BRIDGE_API_KEY="DAN_KEY_CUA_BAN_VAO_DAY"
node scripts/cit-voicestudio-bridge.mjs
```
Giữ nguyên Cửa sổ 1 đang chạy (sẽ hiện `listening on http://127.0.0.1:8010`).

### Bước 3 — Bật Cloudflare Tunnel ở Cửa sổ 2
Chạy lệnh giống nhau trên cả **Windows PowerShell** và **macOS / Linux**:
```bash
cloudflared tunnel --url http://127.0.0.1:8010
```
Chờ vài giây, terminal sẽ in ra link HTTPS dạng:
```text
https://xxxx-xxxx-xxxx.trycloudflare.com
```
Copy đường dẫn này (không có dấu `/` ở cuối) và giữ nguyên Cửa sổ 2 đang chạy.

> *(Nếu bạn đã tạo Named Tunnel cố định theo [`docs/CIT-VOICESTUDIO-SETUP.md`](CIT-VOICESTUDIO-SETUP.md), chạy `cloudflared tunnel run --url http://127.0.0.1:8010 spoken-vivn-tts` thì không bao giờ phải cập nhật lại URL.)*

### Bước 4 — Dán vào `https://spoken.quest/profile`
1. Mở **`https://spoken.quest/profile`** → mục **VoiceStudio**:
   - **Service URL:** dán link `https://xxxx.trycloudflare.com` ở Bước 3
   - **API Key:** dán đúng `BRIDGE_API_KEY` ở Bước 2
   - **Model:** `vieneu-v3-turbo` *(hoặc tên model bạn đang dùng; cầu nối chỉ cần chuỗi không rỗng)*
   - **Concurrency:** `1` *(bắt buộc để CIT xử lý tuần tự, không nghẽn)*
2. Bấm **Save** → không báo lỗi là đã kết nối thông 100%!
3. Vào **`https://spoken.quest/viVN`** (hoặc `/viVN/voices` kiểm tra đã chọn **VoiceStudio**) để bắt đầu tạo audio.

---

## 2. Lệnh kiểm tra nhanh khi nghi ngờ kết nối lỗi

**Windows (PowerShell):**
```powershell
# 1) Kiểm tra CIT Voice Studio đang sống
curl.exe http://127.0.0.1:8001/health

# 2) Kiểm tra cầu nối <-> CIT
curl.exe http://127.0.0.1:8010/health

# 3) Kiểm tra danh sách 90 slot gửi lên Spoken
curl.exe -H "Authorization: Bearer $env:BRIDGE_API_KEY" http://127.0.0.1:8010/v1/audio/voices
```

**macOS / Linux:**
```bash
# 1) Kiểm tra CIT Voice Studio đang sống
curl http://127.0.0.1:8001/health

# 2) Kiểm tra cầu nối <-> CIT
curl http://127.0.0.1:8010/health

# 3) Kiểm tra danh sách 90 slot gửi lên Spoken
curl -H "Authorization: Bearer $BRIDGE_API_KEY" http://127.0.0.1:8010/v1/audio/voices
```

---

## 3. Tạo lại file audio cũ khi đổi mẫu giọng trong CIT

Đảm bảo **CIT + cầu nối + Cloudflare Tunnel** đang bật và đã `git pull` bản `voice-map.json` mới nhất.

**Windows (PowerShell):**
```powershell
$env:SPOKEN_TOKEN = "spk_..."

# 1) Xem trước (dry-run) số file cũ bị ảnh hưởng — chưa chạy thật
node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2"

# 2) Đẩy đúng các file cũ đó vào hàng đợi tạo lại trên Spoken
node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2" --yes

# (Tuỳ chọn) Chỉ tạo lại các file tạo trước một ngày cụ thể:
node scripts/regen-by-voice.mjs --voice "Wow Orc Nam 2" --before 2026-12-18 --yes
```

**macOS / Linux:**
```bash
export SPOKEN_TOKEN="spk_..."

# 1) Xem trước (dry-run)
node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2"

# 2) Xếp hàng tạo lại thật
node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2" --yes
```

---

## 4. Đồng bộ bản dịch mới từ Viet Craft lên Spoken

Khi có file CSV mới bỏ vào thư mục `viVN-vietcraft/`:

### Quests / Gossip / Bubble (`scripts/sync-spoken.mjs`)
```bash
# Đặt SPOKEN_TOKEN trước (PowerShell dùng: $env:SPOKEN_TOKEN = "spk_...")
export SPOKEN_TOKEN="spk_..."

node scripts/sync-spoken.mjs pull
node scripts/sync-spoken.mjs plan --keyword vi
node scripts/sync-spoken.mjs push --yes
```

### Địa danh / Trùm / Sách (`scripts/sync-addon.mjs`)
```bash
export SPOKEN_TOKEN="spk_..."

node scripts/sync-addon.mjs plan --section all --keyword vi
node scripts/sync-addon.mjs push --section all --batch-size 500 --yes
```

---

## 5. Lỗi hay gặp & cách xử lý nhanh

| Lỗi gặp phải | Nguyên nhân & Cách sửa |
| --- | --- |
| `export` hoặc `openssl` báo *not recognized* trên Windows | Bạn đang dùng **Windows PowerShell** — dùng `$env:BRIDGE_API_KEY = "..."` thay cho `export`. |
| `node : The term 'node' is not recognized` trên Windows | Chưa cài Node.js 20+ (hoặc vừa cài chưa mở lại PowerShell). Cài qua `winget install OpenJS.NodeJS.LTS` rồi **đóng và mở lại** cửa sổ PowerShell. |
| `Error: Cannot find module '.../scripts/cit-voicestudio-bridge.mjs'` | Đang đứng sai thư mục. Dùng `cd` vào đúng thư mục `spoken-vivn` trước khi chạy `node scripts/...`. |
| `spoken.quest` báo không kết nối được sau khi khởi động lại máy | Quick Tunnel (`trycloudflare.com`) đổi URL mới mỗi lần chạy lại `cloudflared` → copy URL mới dán vào `https://spoken.quest/profile` rồi bấm **Save**. |
| Sửa `scripts/voice-map.json` xong có cần tắt mở lại cầu nối không? | **Không cần** — cầu nối tự nạp lại `voice-map.json` ngay khi file được lưu (hoặc `git pull`). |
