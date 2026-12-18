# spoken-vivn

Công cụ đồng bộ bản dịch tiếng Việt từ **Viet Craft** (`viVN-vietcraft/*.csv`) và tạo giọng đọc tiếng Việt qua **CIT Voice Studio** cho nền tảng **spoken.quest**.

> **Sổ tay lệnh nhanh (Windows PowerShell & macOS/Linux):** xem [`docs/QUICK-COMMANDS.md`](docs/QUICK-COMMANDS.md) để copy–paste nhanh các lệnh kết nối CIT ↔ Spoken, tạo lại audio khi đổi giọng và đồng bộ bản dịch.

## Kết nối nhanh CIT Voice Studio ↔ Spoken (hàng ngày)

**Thiết lập 1 lần duy nhất:** copy file [`.env.example`](.env.example) thành `.env` rồi điền `BRIDGE_API_KEY` và `SPOKEN_TOKEN` của bạn (`.env` đã nằm trong `.gitignore`, các script trong `scripts/` tự động đọc `.env`).

**Chạy hàng ngày** (mở ứng dụng **CIT Voice Studio** trước, `cd` vào thư mục `spoken-vivn`):

- **Cửa sổ 1 — Cầu nối (cả Windows PowerShell & macOS/Linux):**
  ```bash
  git pull
  node scripts/cit-voicestudio-bridge.mjs
  ```
- **Cửa sổ 2 — Cloudflare Tunnel (cả Windows & macOS/Linux):**
  ```bash
  cloudflared tunnel --url http://127.0.0.1:8010
  ```
- Copy link `https://....trycloudflare.com` dán vào **`https://spoken.quest/profile`** → mục **VoiceStudio** (**API Key** = `BRIDGE_API_KEY` trong `.env`, **Model** = `vieneu-v3-turbo`, **Concurrency** = `1`) → **Save**.

## Yêu cầu

- Node.js 20+ (không cần cài thêm package ngoài).
- API token của `spoken.quest` cho ngôn ngữ `viVN` (tạo tại https://spoken.quest/profile).

## Cách sử dụng

1. Xuất biến môi trường chứa token (không lưu token vào Git):

```bash
export SPOKEN_TOKEN="spk_..."
```

2. Kiểm tra quyền của token (`layers.original` và `layers.override`):

```bash
node scripts/sync-spoken.mjs whoami
```

3. Tải dữ liệu hiện tại của `viVN` từ `spoken.quest` về bộ nhớ đệm cục bộ (`.spoken-cache/`):

```bash
node scripts/sync-spoken.mjs pull
```

4. Tạo kế hoạch đồng bộ và kiểm tra cảnh báo (không ghi lên server):

```bash
# Mặc định giữ phần tiếng Việt trong thẻ {slowo_klucz=EN;VI}
node scripts/sync-spoken.mjs plan --keyword vi
```

Các file báo cáo sẽ được tạo trong `sync-output/` (đã nằm trong `.gitignore`):
- `sync-output/plan.json`: toàn bộ danh sách dòng cần thêm/cập nhật.
- `sync-output/warnings.json`: các dòng có ký tự đặc biệt hoặc lỗi cần kiểm tra thủ công.
- `sync-output/diff-sample.json`: mẫu so sánh giữa bản trên Spoken và bản Viet Craft.

5. Xem trước và đẩy bản dịch lên `spoken.quest`:

```bash
# Xem trước (dry-run, chưa gửi PATCH)
node scripts/sync-spoken.mjs push --limit 10

# Đẩy thử 10 dòng đầu tiên (thêm --yes để ghi thật)
node scripts/sync-spoken.mjs push --limit 10 --yes

# Đẩy toàn bộ (tự động chia batch 500 dòng và lưu batchId vào sync-output/batches.jsonl)
node scripts/sync-spoken.mjs push --yes
```

Tuỳ chọn bổ sung cho `push`:
- `--layer auto|original|override`: chọn lớp ghi (`original` cần quyền Text Maintainer `text`; `override` ghi đè câu đọc cho team trên các dòng đã có bản `original`).
- `--only all|new|update`: chỉ đẩy dòng mới, dòng cập nhật, hoặc cả hai.
- `--source all|accept|progress|complete|gossip|followup|chatter`: lọc theo loại thoại.
- `--include-names`: cập nhật thêm tiêu đề nhiệm vụ (chỉ áp dụng cho lớp `original`).
- `--names-only`: đẩy riêng các tiêu đề nhiệm vụ mà nội dung thoại đã giống hệt trên Spoken (chỉ áp dụng cho lớp `original`).

6. Hoàn tác một batch nếu cần:

```bash
node scripts/sync-spoken.mjs rollback <batchId>
```

## Quy tắc chuẩn hoá tự động

Script [`scripts/sync-spoken.mjs`](scripts/sync-spoken.mjs) tự động xử lý:
- Giữ phần tiếng Việt trong `{slowo_klucz=Tiếng Anh;Tiếng Việt}`.
- Chuyển `<name>`, `<class>`, `<race>` (không phân biệt hoa thường) sang `$N`, `$C`, `$R`.
- Chuyển nhánh giới tính `<nam/nữ>` sang `$Gnam:nữ;` (tự tách bản Nam/Nữ trên Spoken hoặc chọn đúng nhánh nếu đã tách sẵn).
- Ghép các đoạn `line_nb` của cùng một nhiệm vụ/hội thoại bằng `\n\n`, giữ nguyên `<Lời dẫn chuyện>` và `<thẻ cảm xúc>`.
- Lọc mã màu `|c...|r`, `|cn...:|r`, `|5` sót và chạy kiểm tra `text-gate` giống Spoken trước khi đẩy.

---

## Đồng bộ Địa danh (`places`), Trùm (`bosses`) và Sách/Tài liệu (`readables`)

Dùng [`scripts/sync-addon.mjs`](scripts/sync-addon.mjs) cùng file `viVN-vietcraft/forever-addon-*.csv` để đồng bộ cả 3 phần mở rộng lên lớp `original`:

```bash
# Lập kế hoạch kiểm tra trước (không ghi lên server)
node scripts/sync-addon.mjs plan --section all --keyword vi

# Đẩy thử hoặc đẩy toàn bộ (section: all | places | bosses | readables)
node scripts/sync-addon.mjs push --section all --batch-size 500 --yes

# Hoàn tác một batch nếu cần
node scripts/sync-addon.mjs rollback <batchId>
```

---

## Tạo Voice Pack miễn phí trên máy tính với CIT Voice Studio

Repo đi kèm cầu nối OpenAI-compatible để cắm trực tiếp **CIT Voice Studio** (VieNeu-TTS v3 Turbo, 25 giọng tiếng Việt + nhân bản giọng) vào provider `VoiceStudio` của `spoken.quest`:

- [`scripts/cit-voicestudio-bridge.mjs`](scripts/cit-voicestudio-bridge.mjs): máy chủ cầu nối (hỗ trợ khoá `BRIDGE_API_KEY`, hàng đợi tuần tự, chuẩn hoá thẻ cảm xúc, tự nạp lại `voice-map.json`, khớp tên giọng không phân biệt hoa thường, tự chuyển WAV → MP3 qua `ffmpeg` nếu cần).
- [`scripts/voice-map.json`](scripts/voice-map.json): bảng ánh xạ đầy đủ **90 slot nhân vật WoW** của Spoken sang các giọng nhân bản trong CIT Voice Studio (kèm `speed`/`temperature` cho từng chủng tộc).
- [`scripts/regen-by-voice.mjs`](scripts/regen-by-voice.mjs): công cụ tự động tìm và xếp hàng tạo lại (`POST /api/v1/quests/generate`) **đúng các file thoại đã tạo trước đó** khi bạn đổi mẫu giọng trong CIT (hỗ trợ xem trước `dry-run` và lọc theo ngày `--before YYYY-MM-DD`).
- [`docs/CIT-VOICESTUDIO-SETUP.md`](docs/CIT-VOICESTUDIO-SETUP.md): hướng dẫn chi tiết từng bước cài đặt CIT Voice Studio, bật Cloudflare Tunnel, kết nối vào `https://spoken.quest/profile` và test tạo thử 5–10 câu đầu tiên.