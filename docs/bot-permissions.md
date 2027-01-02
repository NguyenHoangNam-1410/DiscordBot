# Kiểm tra quyền của bot

Nút **Bot đủ quyền / Bot thiếu quyền** ở góc trên admin web liệt kê quyền Discord mà trang đang mở cần:

- **Cần có**: thiếu thì tính năng không chạy được hoặc chạy thiếu.
- **Chỉ cần khi dùng**: quyền cho một phần của tính năng, không tính vào số thiếu.
- **Kênh đang thiếu quyền**: kênh đã chọn trong cấu hình mà bot bị tắt quyền riêng ở đó.
- **Role nằm ngang hoặc cao hơn role của bot**: bot không gắn hay gỡ được các role này.

Trang Tổng quan gộp mọi tính năng. Bot đọc quyền trực tiếp mỗi lần mở trang hoặc mở danh sách, và chỉ báo, không tự sửa quyền. Quyền loại kênh (gửi tin, nhúng liên kết…) chưa cấp cho cả server nhưng đã có ở mọi kênh đang dùng thì tính là đủ.

Thêm tính năng cần quyền: khai báo trong `MODULES` ở `src/services/botPermissionService.js` và thêm trang vào `PERMISSION_PAGES` ở `src/webGames/public/admin/app.js`. Test: `scripts/test-bot-permissions.js`.
