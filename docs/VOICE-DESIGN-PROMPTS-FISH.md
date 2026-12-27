# 17 Bộ Prompt + Preview Text cho Spoken `Design new voice` → Clip mẫu Fish Audio S3 (15–20 giây)

Tài liệu này được thiết kế chuẩn theo khuyến nghị thực chiến của Spoken (`VOICE-DESIGN.md` dùng `eleven_ttv_v4`) và chuẩn độ dài clip mẫu của **Fish Audio** (`10–30 giây`, tối ưu nhất **15–20 giây**):

- **Prompt:** viết bằng tiếng Anh theo khung `[Tuổi/giới tính/vai trò] + Unmistakably masculine/feminine + [cao độ/âm sắc] + [nhịp nói/thái độ] + Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.` — **không** dùng các từ gây gắt âm `s` (*crisp, sharp, hissing, sibilant*) và **không** mô tả hiệu ứng vang (*echo, reverb*).
- **Preview text tiếng Việt:** mỗi câu dài **170–230 ký tự** (~15–18 giây khi đọc diễn cảm), luôn có đủ **câu hỏi (`?`), cảm thán (`!`), ngắt hơi (`...`, `—`)** để giọng mẫu sinh ra giàu sức sống, giúp **Fish Audio S3** bắt được ngữ điệu truyền cảm.

> **Mẹo tiết kiệm:** Chỉ cần tạo **17 giọng gốc** này, dùng chung 1 clip cho các flavor cùng chủng tộc–giới tính (ví dụ 3 slot Dwarf nam dùng chung clip `04. Dwarf Nam`), rồi chạy `node scripts/sync-race-tags.mjs push --yes` để mỗi flavor (`grim`, `guard`, `standard`) tự diễn ra 3 sắc thái khác hẳn nhau trên Fish Audio S3!

---

## 01. Narrator — Người dẫn chuyện (`narrator-male`)
- **Áp dụng cho:** `narrator-male` (và sách/địa danh/trùm)
- **Prompt:**
  ```text
  A seasoned 45-year-old male fantasy storyteller and chronicler. Unmistakably masculine, warm baritone voice with rich chest resonance and smooth vocal texture. Speaks at a measured, deliberate pace with quiet dramatic gravity, drawing listeners into ancient legends; engaging and evocative, never monotonous or robotic. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Đã bao thế kỷ trôi qua kể từ ngày ngọn lửa chiến tranh thiêu rụi vùng đất này... Ngươi có nghe thấy tiếng gió rít qua những bức tường đổ nát kia không? Cẩn thận đấy! Bí mật ngủ yên dưới lòng đất sắp thức tỉnh rồi.
  ```

---

## 02. Human Nam (`human-male-official`, `human-male-standard`, `human-male-warrior`)
- **Prompt:**
  ```text
  A 38-year-old male veteran knight and city commander. Unmistakably masculine, strong mid-low baritone with a steady, grounded timber and light weathered grain. Speaks with clear conviction, natural warmth, and resolute authority; heroic and earnest, not theatrical or stiff. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~215 ký tự):**
  ```text
  Ngươi tới đúng lúc lắm, nhà thám hiểm! Trinh sát vừa báo tin bọn cướp đã tụ tập ngay bên kia cánh rừng... Ta không thể bỏ mặc dân làng được. Ngươi có đủ can đảm cùng ta giữ vững tiền đồn này qua đêm nay không?
  ```

---

## 03. Human Nữ (`human-female-official`, `human-female-standard`, `human-female-warrior`)
- **Prompt:**
  ```text
  A 32-year-old female captain and scholar of a medieval kingdom. Unmistakably feminine, clear mezzo-soprano voice with warm fullness and poised strength. Speaks naturally with expressive cadence, bright determination, and heartfelt sincerity; confident and relatable, never shrill or flat. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~205 ký tự):**
  ```text
  Khoan đã, đừng vội rời đi! Bức thư này vừa được gửi khẩn từ Stormwind... Nếu những gì ghi trong này là sự thật, cả vùng đất sẽ lâm nguy mất! Ngươi có chắc mình đã chuẩn bị đủ hành trang cho chuyến đi chưa?
  ```

---

## 04. Dwarf Nam (`dwarf-male-standard`, `dwarf-male-guard`, `dwarf-male-grim`)
- **Prompt:**
  ```text
  A 50-year-old sturdy male mountain blacksmith and seasoned guard. Unmistakably masculine, deep booming baritone with hearty gravel, warm throat rasp, and lively rumble. Speaks with boisterous energy, proud stubbornness, and bold camaraderie; rugged and full-bodied, never quiet or dainty. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Ha ha! Nhìn xem ai vừa bước vào lò rèn của ta này! Ngươi gọi thanh kiếm cùn kia là vũ khí sao? Đưa ngay đây cho ta! Chỉ cần thêm một ít quặng sắt tốt, ta thề sẽ rèn cho ngươi thứ chém đứt cả giáp rồng luôn đấy!
  ```

---

## 05. Dwarf Nữ (`dwarf-female-guard`, `dwarf-female-maternal`, `dwarf-female-young`, `tauren-female-standard`, `troll-female-standard`)
- **Prompt:**
  ```text
  A 42-year-old sturdy female mountain mountaineer and clan keeper. Unmistakably feminine, rich alto voice with earthy warmth, grounded strength, and a slight rugged edge. Speaks briskly with hearty humor, tough practicality, and genuine care; bold and lively, never timid or fragile. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Đứng thẳng lưng lên nào, người bạn trẻ! Gió tuyết trên đỉnh núi này mà đã làm ngươi run rẩy rồi sao? Uống cạn cốc rượu ấm này đi! Ăn no xong rồi hãy theo ta xuống hầm mỏ — lũ quái vật kia sẽ không tự bỏ chạy đâu!
  ```

---

## 06. Night Elf / Skybourne Elf Nam (`nightelf-male-*`, `skybourneelf-male-*`)
- **Prompt:**
  ```text
  An ageless male forest guardian sounding around 45 years old. Unmistakably masculine, smooth low baritone with solemn depth, noble calm, and quiet ancient weight. Speaks at an unhurried, stately pace with serene gravity and watchful restraint; dignified and contemplative, never rushed or casual. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~215 ký tự):**
  ```text
  Khu rừng cổ đại này đang rên xiết... Ngươi có cảm nhận được luồng tà khí đang lan rộng dưới tán cây kia không? Đừng coi thường chúng! Nếu chúng ta không hành động trước khi trăng lên, sự cân bằng sẽ mãi mãi tan vỡ.
  ```

---

## 07. Night Elf / Skybourne Elf Nữ (`nightelf-female-*`, `skybourneelf-female-*`, `bloodelf-female`, `dryad`, `spirithealer`)
- **Prompt:**
  ```text
  An ageless female moon priestess and forest sentinel sounding around 35 years old. Unmistakably feminine, lyrical mezzo-soprano with graceful poise, airy clarity, and quiet inner steel. Speaks smoothly with serene elegance, focused resolve, and gentle melodic flow; mystical yet grounded, never childish. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Ánh trăng Elune đã dẫn lối ngươi đến tận nơi này ư? Hãy lắng nghe thật kỹ... Bóng tối đang len lỏi vào tận thánh địa thiêng liêng của chúng ta. Hãy cầm lấy ngọn đuốc này và thanh tẩy nơi đây trước khi quá muộn!
  ```

---

## 08. Blood Elf Nam (`bloodelf-male`)
- **Prompt:**
  ```text
  A refined 35-year-old male arcane noble and diplomat. Unmistakably masculine, smooth mid-range tenor-baritone with velvet timbre, effortless charm, and subtle aristocratic disdain. Speaks with articulate elegance, wry amusement, and cool self-assurance; charismatic and slightly haughty, never gruff or rustic. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~220 ký tự):**
  ```text
  Không... ta thực sự không ngờ ngươi lại tìm ra mảnh vải này đấy. Thú vị thật! Ngươi có biết dòng năng lượng bí thuật bên trong nó mong manh đến nhường nào không? Cẩn thận một chút — làm hỏng nó là ta không tha thứ đâu!
  ```

---

## 09. Orc Nam (`orc-male-standard`, `orc-male-guard`, `orc-male-shady`, `elemental-fire`)
- **Prompt:**
  ```text
  A battle-hardened 45-year-old male orc warlord and veteran soldier. Unmistakably masculine, very deep, dark chest voice with heavy guttural gravel, forceful throat growl, and raw weathered grit. Speaks in punchy, forceful phrases with proud warrior intensity and simmering menace; intimidating and fierce, never calm or scholarly. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~205 ký tự):**
  ```text
  Ngươi dám đứng trước mặt ta mà nói chuyện rút lui sao?! Chiến binh chân chính không bao giờ quay lưng trước kẻ thù! Cầm rìu lên và xông thẳng vào trại địch — hôm nay, hoặc là vinh quang, hoặc là cái chết!
  ```

---

## 10. Orc Nữ (`orc-female-warrior`, `orc-female-standard`, `orc-female-shaman`, `tauren-female-official`)
- **Prompt:**
  ```text
  A 38-year-old fierce female orc warrior and clan leader. Unmistakably feminine, strong low contralto with smoky rasp, commanding power, and fearless grit. Speaks directly with fiery resolve, proud intensity, and bold rhythm; tough and warrior-like, never soft or delicate. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~205 ký tự):**
  ```text
  Đủ lời giải thích rồi! Ta không cần nghe thêm lý do nào nữa đâu... Lũ xâm lược đã vượt qua hẻm núi từ sáng sớm rồi! Nếu ngươi còn muốn chứng minh lòng trung thành với bộ tộc, hãy mang đầu tên chỉ huy về đây!
  ```

---

## 11. Tauren Nam (`tauren-male-elder`, `tauren-male-warrior`, `tauren-male-shaman`, `ancient`)
- **Prompt:**
  ```text
  A 58-year-old massive, wise male plains chieftain and elder. Unmistakably masculine, very deep resonant bass-baritone with warm earthy fullness and gentle power. Speaks slowly and thoughtfully with calm strength, ancestral reverence, and comforting gravitas; noble and patient, never hurried or harsh. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~215 ký tự):**
  ```text
  Chào mừng ngươi đến với thảo nguyên rộng lớn, người bạn đường xa... Đất Mẹ đang thì thầm về một cơn bão lớn sắp kéo tới. Ngươi hãy nghỉ chân một lát đi, rồi lắng nghe lời dặn dò của tổ tiên trước khi tiếp tục hành trình!
  ```

---

## 12. Troll Nam (`troll-male-shaman`, `troll-male-dark`, `troll-male-standard`)
- **Prompt:**
  ```text
  A 45-year-old wily male jungle witch doctor and shadow hunter. Unmistakably masculine, low-mid voice with raspy throat texture, playful sway, and eerie knowing slyness. Speaks with a loose, rhythmic, laid-back groove that shifts smoothly into ominous warning; cunning and charismatic, never stiff or formal. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Hê hê... đừng có bước vội vào sương mù kia chứ, bạn hiền! Ngươi tưởng linh hồn trong rừng rậm này dễ tính lắm sao? Đưa ta mấy chiếc răng nanh kia xem nào... Ồ, vận mệnh của ngươi sắp rẽ sang hướng thú vị rồi đấy!
  ```

---

## 13. Undead / Forsaken Nam (`scourge-male-warrior`, `scourge-male-dark`, `scourge-male-standard`, `nathrezim`, `satyr-male`)
- **Prompt:**
  ```text
  A gaunt 50-year-old male dark apothecary and undead soldier. Unmistakably masculine, low dry hollow baritone with papery rasp, chilling restraint, and weary bitterness. Speaks deliberately with sinister poise, sardonic wit, and cold intensity; haunting and menacing, never cheerful or warm. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~215 ký tự):**
  ```text
  Lại thêm một kẻ sống sót liều mạng mò xuống hầm mộ này ư... Thật đáng thương! Ngươi nghĩ thứ độc dược mới của ta chỉ dùng để dọa nạt thôi sao? Mang mẫu vật này về phòng thí nghiệm ngay — ta không có kiên nhẫn chờ đâu!
  ```

---

## 14. Undead / Forsaken Nữ (`scourge-female-standard`, `scourge-female-magic`, `scourge-female-warrior`, `harpy`, `troll-female-old`)
- **Prompt:**
  ```text
  A chilling 42-year-old female dark sorceress and undead ranger. Unmistakably feminine, cool low alto with dry breathy edge, haunting poise, and subtle venom. Speaks with slow, controlled precision, eerie calm, and bitter intelligence; icy and calculating, never warm or bubbly. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Suỵt... nói nhỏ thôi, kẻo đánh thức những thứ đang ngủ yên trong bóng tối kia. Ngươi thực sự muốn giúp ta sao? Tốt lắm! Hãy lấy lọ tinh chất này và hoàn thành nghi lễ trước nửa đêm — đừng để ta phải thất vọng đấy!
  ```

---

## 15. Gnome / Goblin Nam (`goblin-male-zany`, `goblin-male-gruff`, `goblin-male-guard`, `gnome-male-*`, `imp`, `orc-male-peon`)
- **Prompt:**
  ```text
  A 35-year-old eccentric male tinker inventor and fast-talking merchant. Unmistakably masculine, lively mid-high tenor with bright nasal energy and playful rasp. Speaks briskly with animated excitement, mischievous enthusiasm, and quirky humor; energetic and expressive, never dull or deep. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~215 ký tự):**
  ```text
  Khoan khoan, đừng chạm vào cái cần gạt màu đỏ đó! Trời đất ơi, suýt chút nữa là nổ tung cả xưởng chế tạo của ta rồi! Ngươi có mang đủ bánh răng và thuốc nổ về chưa? Nhanh lên nào — thời gian là vàng bạc đấy bạn ơi!
  ```

---

## 16. Gnome / Goblin Nữ (`goblin-female-zany`, `gnome-female-*`)
- **Prompt:**
  ```text
  A 28-year-old upbeat female engineer and quick-witted trader. Unmistakably feminine, bright high-mid voice with lively sparkle, quick energy, and cheeky charm. Speaks at a brisk, cheerful pace with animated curiosity and playful wit; fun and spirited, never sleepy or somber. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Ồ! Cuối cùng cũng có người chịu nhận đơn hàng này rồi sao? Tuyệt vời quá đi mất! Cỗ máy vừa mới hoàn thiện sáng nay thôi, chỉ thiếu đúng một viên lõi năng lượng nữa là chạy vèo vèo ngay — ngươi giúp ta nhé?
  ```

---

## 17. Monster / Beast (`ogre-male-standard`, `abomination`, `centaur-male`, `elemental-earth`, `furbolg-male`, `gnoll`, `quillboar`, `zombie`)
- **Prompt:**
  ```text
  A towering, monstrous male giant brute and wild beast-chief. Unmistakably masculine, extremely deep, heavy bass voice with thick guttural rumble, coarse gravelly texture, and raw primal heft. Speaks slowly in heavy, menacing, blunt bursts with terrifying physical weight; monstrous and hulking, never polite or smooth. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~205 ký tự):**
  ```text
  Grrr... Kẻ nhỏ bé nào dám bén mảng vào hang ổ của ta vậy?! Ngươi mang đồ ăn tới dâng nộp, hay muốn bị nghiền nát dưới nắm đấm này đây?! Nói mau đi — trước khi ta mất hết kiên nhẫn và xé xác ngươi ra!
  ```

---

## 18. Dragon Nam (`dragon-male`)
- **Prompt:**
  ```text
  An ancient, majestic male dragon lord sounding like a towering 55-year-old sovereign. Unmistakably masculine, very deep booming bass-baritone with grand chest resonance, dark noble richness, and effortless imperial weight. Speaks slowly with commanding poise, timeless wisdom, and intimidating pride; regal and awe-inspiring, never rushed or humble. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Kẻ phàm trần nhỏ bé... Ngươi dám bước vào hang ổ của Long Tộc cổ đại mà không hề run sợ sao? Tốt lắm! Thời đại của những lời thề cũ sắp quay trở lại rồi — hãy lắng nghe cho kỹ, vì ta không lặp lại lần thứ hai đâu!
  ```

---

## 19. Dragon Nữ (`dragon-female`)
- **Prompt:**
  ```text
  An ancient, regal female dragon queen sounding around 45 years old. Unmistakably feminine, deep velvety contralto with grand resonance, luminous majesty, and fierce sovereign poise. Speaks at a stately, commanding pace with imperial warmth, ancient insight, and formidable pride; noble and captivating, never light, girlish, or frantic. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Hỡi người con của Azeroth... Ngươi đã vượt qua muôn vàn thử thách để đứng trước mặt ta ngày hôm nay sao? Can đảm lắm! Bóng tối đang trỗi dậy phía chân trời kia — hãy nhận lấy lời chúc phúc này và bảo vệ thế giới!
  ```

---

## 20. Broken Draenei Nam (`broken-male`)
- **Prompt:**
  ```text
  A weathered 55-year-old male outcast warrior burdened by ancient exile. Unmistakably masculine, low raspy baritone with worn gravel, tired breathy weight, and quiet stoic dignity. Speaks slowly with heavy sorrow, hardened endurance, and solemn sincerity; rough and tragic, never cheerful, boastful, or bright. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Ánh sáng đã bỏ rơi chúng ta từ rất lâu rồi, lữ khách ạ... Ngươi nhìn thấy vết sẹo trên gương mặt này không? Quê hương ta đã hóa thành tro bụi! Nhưng nếu ngươi sẵn lòng giúp đỡ, ta vẫn còn đủ sức cầm vũ khí chiến đấu!
  ```

---

## 21. Human Hải tặc Nam (`human-male-pirate`) *(tuỳ chọn — có thể tái sử dụng `04. Dwarf Nam`)*
- **Prompt:**
  ```text
  A 42-year-old swaggering male pirate captain and sea rogue. Unmistakably masculine, rough mid-low baritone with salty throat rasp, bold laugh, and brazen tavern grit. Speaks loudly with boisterous bravado, sly humor, and carefree cockiness; rowdy, fearless, and charismatic, never stiff, polite, or quiet. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Hà hà! Cầm chắc tay lái lên nào anh em! Ngươi nghĩ đám hải quân kia đủ sức đuổi kịp con tàu này sao? Mơ đi nhé! Mang thùng rượu rum lại đây — đêm nay chúng ta chia kho báu, kẻ nào chậm chân thì mất phần ráng chịu!
  ```

---

## 22. Robot / Người máy (`robot`)
- **Prompt:**
  ```text
  An artificial mechanical construct and automated archive sentinel. Neutral masculine-leaning mid-range voice with steady, dry precision, even flat pitch, and clean synthetic restraint. Speaks in measured, clipped, methodical bursts with calm detachment and zero emotional warmth; orderly and robotic, never casual, breathy, or dramatic. Native Vietnamese speaker. Soft, gentle s sounds, recorded close to the microphone, no room echo.
  ```
- **Preview text (~210 ký tự):**
  ```text
  Khởi động hệ thống hoàn tất. Phát hiện sinh vật sống trong phạm vi mười mét! Xác nhận mã định danh thất bại... Cảnh báo: vui lòng xuất trình thẻ thông hành hợp lệ ngay lập tức, hoặc rời khỏi khu vực thử nghiệm này!
  ```

---

## Quy trình làm nhanh trên `spoken.quest`

1. **Đẩy toàn bộ 109 `Direction` chuẩn lên Spoken bằng 1 lệnh:**
   ```bash
   git pull
   node scripts/sync-race-tags.mjs push --yes
   ```
2. **Tạo giọng mẫu trên `https://spoken.quest/viVN/voices/design` (hoặc Google AI Studio / ElevenLabs web):**
   - Chọn 1 slot đại diện cho mỗi nhóm (ví dụ `bloodelf-male`, `orc-male-guard`, `dragon-male`…).
   - Dán **Prompt** + **Preview text** tương ứng ở trên → chọn bản nghe tự nhiên, giàu cảm xúc nhất (ưu tiên bản có `Recommended` / `s-level` thấp).
   - Lưu clip mẫu 15–20 giây đó làm **fish.audio reference** cho nhóm slot tương ứng (kết hợp 109 `Direction` đã đẩy ở Bước 1).
3. **Bật `fish.audio` → chọn model `S3 Pro (free)` (`s3-pro-free`)** và test thử 5–10 câu ngay trên `https://spoken.quest/viVN` để nghe sự khác biệt!
