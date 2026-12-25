# Lịch sử chỉnh sửa

Trang `/admin/history` ghi ai đã đổi gì, lúc nào, từ đâu (web hay lệnh Discord), kèm giá trị trước và sau.

- **Admin web:** mọi mục có nút lưu hoặc thao tác: kênh chặn, phân quyền, cấu hình lệnh, kiểm duyệt, automod, nhật ký, thông báo, thành viên mới, reaction role, giveaway, điểm chat, booster.
- **Lệnh Discord sửa cùng cấu hình:** `/game`, `/chatbot`, `/embed tudong`, `/giveaway`, bảng hệ số thắng trong `/quantri`, lệnh chữ đặt thưởng và giới hạn cược.
- Bấm lưu mà không đổi gì, hoặc lưu lỗi, thì không ghi.
- Chỉ người vào được đầy đủ admin web mới xem được. Không có đường sửa hay xóa từ web.
- Giữ 180 ngày trong bảng `admin_audit` (SQLite), tự dọn. Tên kênh/role lưu dạng chữ lúc sửa.

Không ghi: thao tác xem, nút gửi thử, dữ liệu người chơi (tặng xu, reset) và chỉnh sửa trực tiếp trong database.

Thêm cấu hình mới: viết các dòng `[khóa, nhãn, giá trị]` trong `src/adminAudit/describe.js`, rồi bọc hàm ghi trong `src/adminAudit/backend.js`; lệnh Discord dùng `trackGame`/`recordDiscord` của `src/adminAudit/discord.js`.

Kiểm tra: `node scripts/test-admin-audit.js`.
