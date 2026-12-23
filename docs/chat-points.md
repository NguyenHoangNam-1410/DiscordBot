# Điểm chat

Thành viên chat được cộng điểm, xem hạng bằng `/diemchat xem` và `/diemchat top`, nhận role khi đủ mốc. Cấu hình ở `/admin web` → **Điểm chat**, gồm năm tab: Tổng quan, Cách tính, Role & thông báo, Thành viên, Nhập từ Tatsu.

- **`/diemchat top`:** ảnh do bot vẽ (`src/chatPoints/boardImage.js`), khổ 4:3 vì Discord thu nhỏ ảnh cao trong embed. Phần nền tô màu của mỗi dòng là tiến độ tính từ mốc role trước tới mốc kế tiếp. Vẽ lỗi thì hiện danh sách chữ.
- **Trạng thái:** Tắt · Chạy thử (cộng điểm, chưa mở lệnh, chưa phát role) · Mở.
- **Cách cộng:** ngẫu nhiên trong khoảng đã đặt, mỗi người chờ đủ thời gian mới được cộng tiếp. Không tính bot, webhook, lệnh (`COMMAND_PREFIX`, `t!`), tin bị automod chặn, người đang bị mute.
- **Voice:** mặc định tắt. Mỗi phút bot xét người đang ngồi voice; đủ số phút thì cộng điểm vào tổng chung (cột `voice` lưu riêng, gỡ được trên trang). Chỉ tính khi kênh có từ 2 người thật không tắt loa, không phải kênh AFK, có trần mỗi ngày. Không ảnh hưởng phần so mức điểm với Tatsu.
- **Loại trừ:** cả category (kể cả kênh tạo sau này) hoặc từng kênh; thread theo kênh chứa nó. Có thể loại trừ theo role.
- **Role theo mốc:** gắn ở lần được cộng điểm kế tiếp hoặc khi admin cộng điểm. Không dùng được role có quyền quản trị, role được cấp quyền trong bot, role cao hơn bot. Bot không tự gỡ role của mốc chưa đạt.
- **Tin chúc mừng:** gửi khi tin chat vừa đưa người đó qua mốc và role đã gắn được; tại kênh đang chat hoặc kênh cố định. Biến: `{user}`, `{roleReward}`, `{points}`. Ping người lên mốc, không ping role. Người đã đủ điểm từ trước chỉ nhận role.

- **Đồng bộ role:** gắn role cho mọi người đã đủ mốc mà chưa có. Kiểm tra trước rồi chạy nền, mỗi người cách nhau 0,5 giây, dừng được giữa chừng; chỉ chạy khi trạng thái là Mở. Bot khởi động lại thì tiến trình dừng, bấm chạy lại là tiếp tục phần còn thiếu. Không gửi tin chúc mừng.
- **Thành viên:** tìm theo tên (không cần dấu với người bot đã biết; người khác khớp phần đầu tên), ID hoặc mention. Chỉnh điểm bằng cộng, trừ hoặc đặt thành, kèm lý do.
- **Lịch sử:** mọi việc admin làm với điểm (điều chỉnh, nhập, hoàn tác, gỡ điểm voice, đồng bộ role) lưu ở `chat_points_log`.
- **Thống kê theo ngày:** điểm chat, điểm voice và số người được cộng, mỗi server một dòng mỗi ngày (giờ Việt Nam), chỉ có từ khi bản này chạy.

## Chuyển từ Tatsu

1. `t!apikey create`, thêm `TATSU_API_KEY=<khóa>` vào `.env`, khởi động lại bot.
2. Tab **Nhập từ Tatsu**: **Đọc bảng điểm Tatsu**, xem trước, **Nhập điểm**. Chọn trạng thái **Chạy thử**, lưu.
3. Sau khoảng 1 ngày đọc lại bảng điểm, dùng mức điểm được gợi ý, nhập lại rồi so tiếp nếu muốn chắc hơn.
4. Khi khớp: đọc và nhập lại lần cuối, chuyển sang **Mở**, tắt điểm của Tatsu.

Đọc chỉ lấy số liệu; bản đọc giữ trong RAM 15 phút và lần nhập dùng đúng bản đã xem trước. Mỗi lần nhập thay điểm chat trong bot bằng điểm Tatsu; điểm voice và phần admin cộng/trừ được giữ nếu bật tùy chọn (mặc định bật). Bảng điểm ngay trước lần nhập gần nhất được lưu để **Hoàn tác lần nhập**. Không nhập lại sau khi Tatsu đã tắt: ai có điểm mới ở bot sẽ mất phần đó, trang có cảnh báo số người bị giảm.

## Reset và khôi phục

Tab **Thành viên**, thẻ **Reset và khôi phục**. Reset đưa mọi điểm của server về 0 (chat, voice, Tatsu, phần admin cộng/trừ), bắt buộc nhập lý do. Bot không gỡ role đã nhận. Biểu đồ điểm mỗi ngày và lịch sử điều chỉnh vẫn giữ; người đã chạm trần voice hôm nay không được cộng lại từ đầu.

- Ngay trước khi reset, bot lưu cả bảng điểm vào `chat_points_snapshots` (nén gzip, không tự xóa) cùng thời gian, người làm và lý do. Reset và bản lưu nằm trong một transaction.
- Xem bản lưu: so 10 người đầu với điểm hiện tại, tải CSV đủ danh sách.
- Khôi phục cần lý do và cũng lưu bảng điểm hiện tại trước, nên đảo lại được. Với lần reset gần nhất chưa khôi phục, mặc định cộng thêm điểm có được sau khi reset; các trường hợp khác trả về đúng như bản lưu để không tính trùng.
- Bản lưu gồm cả lần nhập Tatsu và bản **Hoàn tác lần nhập**; reset gỡ cả hai, khôi phục trả lại. Không reset hay khôi phục được khi đang đồng bộ role.

Mã: `src/chatPoints/`, `src/commands/diemchat.js`, `src/webGames/public/admin/chatpoints*.js`. Bảng: `chat_points`, `chat_points_imports`, `chat_points_daily`, `chat_points_log`, `chat_points_backup`, `chat_points_snapshots`. Bot không lưu nội dung tin. Test: `scripts/test-chat-points.js`.
