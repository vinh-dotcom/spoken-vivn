# Kết nối CIT Voice Studio (máy cá nhân) vào `spoken.quest`

Hướng dẫn này giúp bạn dùng **CIT Voice Studio** (chạy mô hình tiếng Việt **VieNeu-TTS v3 Turbo** offline miễn phí trên máy cá nhân) làm bộ tạo giọng đọc chính thức (`VoiceStudio`) cho team `viVN` trên `spoken.quest` — toàn bộ audio tạo trên máy bạn sẽ tự động lưu lên bucket **Cloudflare R2** và sẵn sàng bấm **Release** lên **Spoken Manager**.

---

## Kiến trúc hoạt động

```text
spoken.quest (queue)
   │  HTTPS + Bearer BRIDGE_API_KEY
   ▼
Cloudflare Tunnel (https://<tên-tunnel>.trycloudflare.com hoặc tên miền riêng)
   │  HTTP local (127.0.0.1:8010)
   ▼
scripts/cit-voicestudio-bridge.mjs  +  scripts/voice-map.json (90 slot WoW -> 25 giọng VieNeu)
   │  HTTP local (127.0.0.1:8001)
   ▼
CIT Voice Studio (VieNeu-TTS v3 Turbo, chạy trên máy bạn)
```

---

## Bước 1: Cài đặt và mở CIT Voice Studio

1. Tải bản cài đặt mới nhất tại https://github.com/Cuongyd196/cit-voice-studio/releases/latest:
   - **macOS (Apple Silicon M1/M2/M3…):** `CIT-Voice-Studio-v*-macos-arm64.dmg`
   - **macOS (Intel):** `CIT-Voice-Studio-v*-macos-x86_64.dmg`
   - **Windows 64-bit:** `CIT-Voice-Studio-v*-win-x86_64.exe`
   - **Linux (.deb):** `CIT-Voice-Studio-v*-amd64.deb`
2. Mở ứng dụng **CIT Voice Studio** và giữ ứng dụng đang mở (mặc định dùng mô hình **VieNeu-TTS v3 Turbo INT8**, có sẵn 25 giọng tiếng Việt 48 kHz; nếu máy Windows/Linux có card NVIDIA thì vào **Cài đặt → Mô hình AI** cài hỗ trợ GPU cho nhanh).
3. Kiểm tra API local của CIT đang chạy:
   ```bash
   curl http://127.0.0.1:8001/health
   ```
   Thấy `"status": "ok"` là đã sẵn sàng.
4. *(Khuyên cài phòng trường hợp CIT xuất WAV thay vì MP3)* Cài sẵn `ffmpeg`:
   - macOS: `brew install ffmpeg`
   - Ubuntu/Debian: `sudo apt install ffmpeg`
   - Windows: `winget install Gyan.FFmpeg`

---

## Bước 2: Chạy cầu nối (`cit-voicestudio-bridge.mjs`) và test tạo thử file MP3 tại máy

Mở Terminal / PowerShell **trong đúng thư mục repo `spoken-vivn`** *(xem thêm bản tóm tắt copy-paste nhanh tại [`docs/QUICK-COMMANDS.md`](QUICK-COMMANDS.md))*:

1. Đặt khoá bảo mật `BRIDGE_API_KEY` (dùng chung cho cầu nối và trang Profile của `spoken.quest`; nên lưu cố định để lần sau không phải đổi lại) và khởi động cầu nối tại `http://127.0.0.1:8010`:

   **macOS / Linux:**
   ```bash
   export BRIDGE_API_KEY="$(openssl rand -hex 24)"
   echo "Lưu lại khoá này để dán vào spoken.quest: $BRIDGE_API_KEY"
   node scripts/cit-voicestudio-bridge.mjs
   ```

   **Windows (PowerShell):**
   ```powershell
   $env:BRIDGE_API_KEY = (node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
   Write-Host "Lưu lại khoá này để dán vào spoken.quest: $env:BRIDGE_API_KEY"
   node scripts/cit-voicestudio-bridge.mjs
   ```

2. Mở một cửa sổ Terminal thứ 2 và kiểm tra 3 lệnh test cục bộ *(trên Windows PowerShell thay `curl` bằng `curl.exe` và `$BRIDGE_API_KEY` bằng `$env:BRIDGE_API_KEY`)*:
   ```bash
   # 1) Kiểm tra kết nối giữa cầu nối và CIT Voice Studio
   curl http://127.0.0.1:8010/health

   # 2) Kiểm tra danh sách 90 slot <slot>@viVN mà spoken.quest sẽ nhìn thấy
   curl -H "Authorization: Bearer $BRIDGE_API_KEY" http://127.0.0.1:8010/v1/audio/voices

   # 3) Test tạo thử 1 câu thoại MP3 thật trên máy
   curl -X POST http://127.0.0.1:8010/v1/audio/speech \
     -H "Authorization: Bearer $BRIDGE_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"model":"vieneu-v3-turbo","voice":"human-male-standard@viVN","input":"Xin chào nhà thám hiểm! Chào mừng tới vùng đất Azeroth.","response_format":"mp3"}' \
     --output test-vivn.mp3
   ```
   Mở nghe thử file `test-vivn.mp3`! Nếu nghe rõ tiếng Việt là cầu nối đã hoạt động hoàn hảo.

---

## Bước 3: Bật Cloudflare Tunnel để `spoken.quest` gọi về máy bạn

`spoken.quest` yêu cầu địa chỉ HTTPS công khai (từ chối `localhost` và IP nội bộ). Dùng **Cloudflare Tunnel (`cloudflared`)** hoàn toàn miễn phí, không cần mở port router.

### Cài `cloudflared`
- **macOS:** `brew install cloudflared`
- **Windows:** `winget install Cloudflare.cloudflared`
- **Linux:** xem https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/

### Cách A: Quick Tunnel (nhanh nhất để test ngay — không cần tên miền)
Chạy ở Terminal thứ 2 (giữ cửa sổ mở trong suốt lúc tạo audio):
```bash
cloudflared tunnel --url http://127.0.0.1:8010
```
Terminal sẽ in ra một đường dẫn HTTPS dạng:
```text
https://random-words-here.trycloudflare.com
```
Copy địa chỉ này (không có dấu `/` ở cuối).
*(Lưu ý: Quick Tunnel sẽ đổi URL mới mỗi lần bạn tắt/mở lại `cloudflared`, nên cần cập nhật lại URL trên Profile khi mở lại. Muốn URL cố định để treo máy dài ngày, dùng Cách B bên dưới.)*

### Cách B: Named Tunnel (URL cố định lâu dài nếu bạn có tên miền trên Cloudflare)
1. Đăng nhập Cloudflare Zero Trust (miễn phí): `cloudflared tunnel login`
2. Tạo tunnel cố định: `cloudflared tunnel create spoken-vivn-tts`
3. Gắn subdomain (vd. `tts.tenmiencuaban.com`):
   `cloudflared tunnel route dns spoken-vivn-tts tts.tenmiencuaban.com`
4. Chạy tunnel trỏ về `http://127.0.0.1:8010`:
   `cloudflared tunnel run --url http://127.0.0.1:8010 spoken-vivn-tts`

---

## Bước 4: Kết nối vào `https://spoken.quest/profile` và kích hoạt trên `viVN`

1. Mở **`https://spoken.quest/profile`**, tìm mục **VoiceStudio** và điền:
   - **Service URL:** `https://random-words-here.trycloudflare.com` *(địa chỉ từ Bước 3)*
   - **API Key:** dán giá trị `$BRIDGE_API_KEY` ở Bước 2
   - **Model:** `vieneu-v3-turbo`
   - **Concurrency (số dòng chạy song song):** **`1`** *(CIT Voice Studio xử lý tuần tự từng câu, đặt `1` là ổn định nhất)*
2. Bấm **Save**. Ngay khi bấm Save, `spoken.quest` sẽ gọi `GET /v1/audio/voices` qua Cloudflare Tunnel về máy bạn — nếu lưu thành công không báo lỗi nghĩa là kết nối đã thông 100%!
3. Mở **`https://spoken.quest/viVN/voices`**:
   - Chuyển sang tab **VoiceStudio** và chọn kích hoạt **VoiceStudio** làm bộ tạo giọng cho tiếng Việt (`viVN`).
   - Bạn sẽ thấy cả **90 slot giọng WoW** đều đã hiện trạng thái khớp sẵn từ [`scripts/voice-map.json`](../scripts/voice-map.json).

---

## Bước 5: Test tạo thử 5–10 câu đầu tiên

### Cách 1: Test trực tiếp trên giao diện web (trực quan nhất)
1. Mở **`https://spoken.quest/viVN/quests`** (lọc level `1–5` ở vùng khởi đầu như Elwynn Forest / Durotar).
2. Chọn 5–10 dòng thoại khác chủng tộc (vd. 1 Human, 1 Orc, 1 Dwarf, 1 Night Elf, 1 Narrator), bấm nút **Regenerate** trên từng dòng.
3. Quan sát cửa sổ Terminal chạy `cit-voicestudio-bridge.mjs` — bạn sẽ thấy log từng câu được sinh ra trên máy bạn, rồi tự động xuất hiện nút Play ngay trên web `spoken.quest` và được lưu vào bucket **Cloudflare R2** của bạn!

### Cách 2: Test bằng Spoken Generate API (kiểm tra `dryRun` trước)
```bash
export SPOKEN_TOKEN="spk_..."

# 1) Chạy thử dryRun cho các câu thoại nhận quest cấp 1 (chưa tạo file)
curl -X POST "https://spoken.quest/api/v1/quests/generate" \
  -H "Authorization: Bearer $SPOKEN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"filters":"state=missing&source=accept&minLevel=1&maxLevel=1","label":"test CIT lv1","dryRun":true}'

# 2) Tạo thử đúng 5 dòng cụ thể (thay ID tuỳ chọn)
curl -X POST "https://spoken.quest/api/v1/quests/generate" \
  -H "Authorization: Bearer $SPOKEN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"id":"q:7:accept"},{"id":"q:15:accept"},{"id":"q:18:accept"},{"id":"q:6:accept"},{"id":"q:21:accept"}],"label":"test CIT 5 lines"}'
```

---

## Bước 6: Tuỳ chỉnh giọng đọc & nâng cấp bằng giọng nhân bản (Voice Cloning)

- **Chỉnh nhanh tốc độ / giọng cho từng chủng tộc:** Mở [`scripts/voice-map.json`](../scripts/voice-map.json), sửa `voice_id`, `speed` (`0.75–1.5`) hoặc `temperature` (`0.1–1.5`) rồi lưu lại. Cầu nối **tự nạp lại `voice-map.json` ngay lập tức**, không cần khởi động lại!
- **Dùng giọng tự nhân bản (Clone) cho Orc / Undead / Dwarf…:**
  1. Trong ứng dụng **CIT Voice Studio**, mở tab **Nhân bản giọng**, thu micro hoặc nạp file mẫu 3–8 giây sạch rồi lưu lại.
  2. Có 2 cách gán vào Spoken:
     - **Cách nhanh nhất:** Đặt tên giọng nhân bản trong CIT Voice Studio đúng theo cú pháp `<slot>@viVN` (ví dụ `orc-male-guard@viVN`) — cầu nối sẽ **tự ưu tiên** giọng đó mà không cần sửa `voice-map.json`!
     - **Hoặc:** Đặt tên bất kỳ (ví dụ `Orc Trầm Khàn`) rồi điền tên đó vào `"voice_id": "Orc Trầm Khàn"` trong `scripts/voice-map.json`.
- **Sửa phát âm tên riêng Warcraft (`Stormwind`, `Azeroth`, `Orgrimmar`…):** Bạn có thể thêm vào **`https://spoken.quest/viVN/lexicon`** (Spoken tự áp dụng trước khi gửi sang máy bạn) hoặc thêm vào **Từ điển phát âm** của CIT Voice Studio.
