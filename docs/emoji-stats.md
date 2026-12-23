# Thống kê emoji & sticker

Bot đếm emoji/sticker người dùng trong server từ khi tính năng được bật (không quét lại lịch sử).

## Cách đếm

- **Trong tin nhắn**: mỗi emoji khác nhau trong một tin tính 1 lượt (gõ 😂😂😂 vẫn là 1). Emoji tùy chỉnh phân biệt **tĩnh** (`<:tên:id>`) và **động** (`<a:tên:id>`); emoji chuẩn là **Unicode**.
- **Reaction**: mỗi (tin, người, emoji) tính 1 lần. Gỡ reaction trừ lại đúng ngày đã cộng (trong 30 ngày); xóa hết reaction của tin cũng trừ.
- **Sticker**: mỗi sticker gửi tính 1 lượt; tĩnh (PNG) hoặc động (APNG, GIF, Lottie).
- Không tính: tin và reaction của bot/webhook, reaction trên tin của bot (menu chọn role, bình chọn…), tin nhắn riêng.
- Emoji của server khác (Nitro) vẫn được đếm, đánh dấu "ngoài server".
- Chỉ lưu số đếm theo ngày (giờ Việt Nam) và ID người dùng — không lưu nội dung tin.

## Xem thống kê

- `/thongke emoji [khoang] [kieu] [nguon] [sapxep] [nguoidung] [emoji]`
- `/thongke sticker [khoang] [kieu] [sapxep] [nguoidung] [sticker]`
- Khoảng: Hôm nay, 7/30/90 ngày, Toàn bộ. `sapxep: Ít nhất` gồm cả emoji/sticker của server chưa ai dùng.
- Kết quả là ảnh bảng xếp hạng 10 mục mỗi trang, giống `/diemchat top`: phần nền tô màu là lượt dùng so với mục cao nhất. Nút chuyển trang chỉ người mở bảng bấm được. Không vẽ được ảnh thì hiện danh sách chữ.
- Ai được dùng lệnh: trang quản trị → Phân quyền → Lệnh tự chọn (`/thongke`).
- Trang quản trị (`/admin web`) → **Thống kê → Emoji & sticker**: biểu đồ theo ngày/tuần/tháng tách Unicode/tĩnh/động, tỷ lệ theo kiểu và nguồn, xếp hạng có tìm kiếm, người dùng nhiều nhất, chọn khoảng ngày tùy ý; bấm một emoji hoặc một người để xem chi tiết.

## Kỹ thuật

- Intent mới (không đặc quyền): `GuildMessageReactions`, `GuildExpressions`; partial `Reaction`, `User`.
- Bảng: `emoji_usage` (đếm theo ngày/người/nguồn), `emoji_catalog` (tên, kiểu), `emoji_reaction_marks` (dấu reaction để trừ khi gỡ, tự xóa sau 30 ngày).
- Mã: `src/emojiStats/`, `src/commands/thongke.js`, khung vẽ chung `src/services/rankBoardImage.js`, `src/webGames/public/admin/stats.js`. Test: `scripts/test-emoji-stats.js`.
