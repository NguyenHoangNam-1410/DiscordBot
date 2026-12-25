# Thành viên mới

`/admin web` → **Thành viên mới**, gồm hai phần độc lập, đều **mặc định tắt**. Dùng để thay Captcha.bot và phần Sticky roles của Carl-bot.

Cần Server Members Intent và `MODERATION_MEMBER_EVENTS=true`. Bot cần quyền Quản lý role (thêm Kick thành viên nếu dùng tự kick) và role của bot phải cao hơn các role cần gắn.

## Xác minh

1. Bot đăng một tin có nút ở kênh đã chọn. Người chưa có role phải xem được kênh này.
2. Người mới bấm nút, bot gửi ảnh mã chỉ mình họ thấy. Bấm **Nhập mã** và gõ 5 ký tự. Ảnh hết hạn sau 5 phút, **Đổi ảnh** để lấy ảnh khác.
3. Đúng mã thì nhận role. Sai đủ số lần đã đặt thì phải chờ; rời server rồi vào lại không xóa số lần sai.

- **Duyệt tay tài khoản dưới (ngày):** người dùng tài khoản Discord mới hơn mức này vẫn phải gõ đúng mã, sau đó chờ duyệt ở tab **Người chưa xác minh**. Trang Tổng quan báo số người đang chờ. Người bị từ chối vẫn ở trong server nhưng không tự xác minh được nữa.
- **Kick nếu chưa xác minh sau (giờ):** chỉ tính người vào server sau khi bật xác minh, và tính giờ lại từ đầu khi vừa bật mục này. Không kick người chờ duyệt, người đang bị mute, người có quyền quản trị. Tin xác minh bị xóa thì ngừng kick cho tới khi đăng lại.
- Tắt xác minh thì bot xóa tin có nút. Role đã gắn vẫn giữ.
- Tab **Lịch sử** giữ 90 ngày.

## Trả role khi quay lại

Bot nhớ role của người rời server (tối đa 1 năm) và gắn lại khi họ vào lại. Chỉ nhớ từ lúc bật và khi bot đang chạy.

Không bao giờ trả: role có quyền quản trị, role được cấp quyền trong bot, role mute, role riêng của Booster, role của bot/tích hợp, role cao hơn bot và các role trong danh sách loại trừ. Danh sách được xét lúc trả, nên đổi danh sách có tác dụng cả với người đã rời.

- Người bị ban không được phần này trả role. Lệnh ban/softban của bot có cơ chế trả role riêng khi gỡ ban, xem [moderation.md](moderation.md).
- Người đang bị hardmute: role được cất chung, trả khi hết hardmute.
- **Trả cả role xác minh:** bật thì người quay lại không phải làm mã lần nữa. Tắt thì mọi role chờ tới lúc xác minh xong mới trả.

## Chuyển từ Captcha.bot và Carl-bot

1. Thử trước: chọn một kênh riêng và một role thử, bật xác minh, vào bằng tài khoản phụ.
2. Chọn kênh và role thật, bật cả hai phần. Có thể để Captcha.bot chạy song song vài ngày; người đã có role từ bot kia được tính là đã xác minh.
3. Ổn định rồi mới kick bot cũ. Bot này tắt thì không ai xác minh được, vì vậy nên theo dõi Health check.
