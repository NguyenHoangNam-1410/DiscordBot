# Đăng nhập trang quản trị bằng Discord

Ngoài link một lần từ `/admin web`, trang `/admin` có nút **Đăng nhập bằng Discord** (OAuth2, scope `identify guilds`).

## Bật tính năng
1. Developer Portal → ứng dụng của bot → OAuth2: lấy **Client Secret**.
2. Thêm redirect URI: `<WEB_PUBLIC_URL>/api/admin/oauth/callback` (khớp chính xác; chạy thật cần HTTPS).
3. Đặt `DISCORD_CLIENT_SECRET` trong `.env` (Client ID lấy từ `CLIENT_ID`, hoặc đặt `DISCORD_CLIENT_ID`). Khởi động lại bot.

Thiếu secret thì nút không hiện và chỉ dùng được link `/admin web`.

## Cách hoạt động
- Bot đổi mã lấy token, đọc ID và danh sách server của người dùng, rồi **thu hồi token ngay**; token không được lưu.
- Chỉ xét server có cả bot và người dùng. Quyền kiểm tra đúng như link `/admin web`: Admin web (chủ bot, Administrator hoặc role được cấp) vào được toàn bộ; quyền Giveaway chỉ vào mục Giveaway.
- Một server hợp lệ: vào thẳng. Nhiều server: chọn server (quyền được kiểm tra lại khi chọn).
- Phiên vẫn 30 phút; mỗi request tiếp tục kiểm tra lại quyền nên gỡ role là mất quyền ngay.
- Bảo vệ: `state` ngẫu nhiên dùng một lần gắn với cookie của trình duyệt, PKCE (S256), cookie phiên `HttpOnly; SameSite=Strict`.
