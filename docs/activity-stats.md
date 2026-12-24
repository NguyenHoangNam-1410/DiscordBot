# Thống kê hoạt động

Trang **Thống kê → Hoạt động** ở `/admin web` và lệnh `/thongke hoatdong [khoang] [kenh]` (ai được dùng: chỉnh ở Lệnh tự chọn).

## Bot ghi lại gì

| Dữ liệu | Nguồn | Ghi chú |
| --- | --- | --- |
| Số tin nhắn | `MessageCreate` | Bỏ bot, webhook, tin hệ thống, DM. Tin trong thread tính cho kênh cha. |
| Số reaction | `MessageReactionAdd` | Bỏ bot. Gỡ reaction không trừ lại. |
| Thời gian ở voice | `VoiceStateUpdate` | Tính theo từng giờ; bỏ kênh AFK và bot; tắt/bật mic không ảnh hưởng. Khi bot khởi động, người đang ở voice tính từ lúc đó. |

Không dùng Presence intent. Dữ liệu gom theo **giờ (giờ Việt Nam) × kênh × người dùng**, không lưu nội dung tin, giữ 180 ngày, ghi vào cơ sở dữ liệu mỗi 30 giây.

## Trên trang quản trị

- Bộ lọc: khoảng thời gian (7/30/90/180 ngày), một kênh hoặc tất cả, thước đo của bản đồ nhiệt (tin nhắn / reaction / phút voice).
- Số người hoạt động hôm nay, trung bình mỗi ngày, 7 ngày và 30 ngày qua (người khác nhau).
- Biểu đồ người hoạt động mỗi ngày (tooltip tách chat / react / voice).
- Bản đồ nhiệt **kênh × giờ** (15 kênh sôi động nhất) và **thứ × giờ** (cả server hoặc một kênh) kèm giờ cao điểm.
- Top 10 người chat, reaction, voice nhiều nhất.

## Giới hạn

- Chỉ có số liệu từ lúc bật tính năng. Riêng tổng tin nhắn mỗi ngày có thể lấy lại bằng nút **Lấy số tin cũ** (tối đa 180 ngày, khoảng một giây mỗi ngày): số gần đúng từ API tìm kiếm của Discord, cho cả server, không có người, kênh hay giờ. Bot cần quyền Đọc lịch sử tin nhắn và chỉ đếm được kênh bot xem được.
- Lúc bot offline sẽ lỡ tin và reaction; voice của người đang ở phòng được tính lại từ lúc bot khởi động.
- "Hoạt động" nghĩa là có chat, react hoặc ngồi voice; chưa tính người chỉ đọc tin.

## Bảng

`activity_past_messages` (guild_id, day, messages): tổng tin lấy từ Discord cho ngày trước khi bot ghi.

`activity_hourly` (guild_id, day, hour, channel_id, user_id, messages, reactions, voice_ms).
