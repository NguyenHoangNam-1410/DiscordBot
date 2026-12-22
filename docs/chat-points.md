# Điểm chat

Thành viên chat được cộng điểm, xem hạng bằng `/diemchat xem` và `/diemchat top`, nhận role khi đủ mốc. Cấu hình ở `/admin web` → **Điểm chat**.

- **`/diemchat top`:** ảnh do bot vẽ (`src/chatPoints/boardImage.js`), khổ 4:3 vì Discord thu nhỏ ảnh cao trong embed. Phần nền tô màu của mỗi dòng là tiến độ tính từ mốc role trước tới mốc kế tiếp. Vẽ lỗi thì hiện danh sách chữ.
- **Trạng thái:** Tắt · Chạy thử (cộng điểm, chưa mở lệnh, chưa phát role) · Mở.
- **Cách cộng:** ngẫu nhiên trong khoảng đã đặt, mỗi người chờ đủ thời gian mới được cộng tiếp. Không tính bot, webhook, lệnh (`COMMAND_PREFIX`, `t!`), tin bị automod chặn, người đang bị mute.
- **Voice:** mặc định tắt. Mỗi phút bot xét người đang ngồi voice; đủ số phút thì cộng điểm vào tổng chung (cột `voice` lưu riêng, gỡ được trên trang). Chỉ tính khi kênh có từ 2 người thật không tắt loa, không phải kênh AFK, có trần mỗi ngày. Không ảnh hưởng **So với Tatsu**; nhập lại từ Tatsu sẽ xóa điểm voice.
- **Loại trừ:** cả category (kể cả kênh tạo sau này) hoặc từng kênh; thread theo kênh chứa nó. Có thể loại trừ theo role.
- **Role theo mốc:** gắn ở lần được cộng điểm kế tiếp hoặc khi admin cộng điểm. Không dùng được role có quyền quản trị, role được cấp quyền trong bot, role cao hơn bot. Bot không tự gỡ role của mốc chưa đạt.
- **Tin chúc mừng:** gửi khi tin chat vừa đưa người đó qua mốc và role đã gắn được; tại kênh đang chat hoặc kênh cố định. Biến: `{user}`, `{roleReward}`, `{points}`. Ping người lên mốc, không ping role. Người đã đủ điểm từ trước chỉ nhận role.

## Chuyển từ Tatsu

1. `t!apikey create`, thêm `TATSU_API_KEY=<khóa>` vào `.env`, khởi động lại bot.
2. Bấm **Nhập điểm**, chọn **Chạy thử**, lưu.
3. Sau khoảng 1 ngày bấm **So với Tatsu**, dùng mức điểm được gợi ý, bấm **Nhập lại** rồi so tiếp nếu muốn chắc hơn.
4. Khi khớp: **Nhập lại** lần cuối, chuyển sang **Mở**, tắt điểm của Tatsu.

Mỗi lần nhập thay toàn bộ điểm trong bot bằng điểm Tatsu, kể cả phần admin đã cộng/trừ. Đọc lỗi thì giữ nguyên điểm cũ.

Mã: `src/chatPoints/`, `src/commands/diemchat.js`, `src/webGames/public/admin/chatpoints.js`. Bảng: `chat_points`, `chat_points_imports`. Bot không lưu nội dung tin. Test: `scripts/test-chat-points.js`.
