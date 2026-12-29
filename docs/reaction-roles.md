# Reaction role

`/admin web` → **Reaction role**: tạo khung gồm tiêu đề, mô tả và danh sách emoji → role. Thành viên bấm emoji để nhận role, bấm lại để bỏ.

- **Nhiều role** hoặc **Chỉ 1 role**: ở chế độ 1 role, chọn role khác thì bot gỡ role cũ trong bảng và gỡ emoji cũ của người đó.
- **Lưu nháp**: bảng chưa đăng được phép còn thiếu tiêu đề, kênh, emoji hay role. Nháp nằm trong danh sách, không đụng tới Discord; bấm **Đăng bảng** mới kiểm tra đủ điều kiện và gửi tin. Bảng đang dùng thì không lưu nháp được.
- **Sửa**: đổi tiêu đề, mô tả, màu, chế độ, emoji và role ngay trên tin đã đăng. Muốn đổi kênh thì xóa bảng và tạo lại.
- **Banner**: một ảnh trong khung, giới hạn như ở Thông báo. Ảnh lưu trong database (`reaction_role_banners`) để sửa và đăng lại được.
- **Xóa**: xóa cả tin trên Discord. Role thành viên đã nhận vẫn giữ; đổi role của một emoji cũng không đụng tới người đã bấm trước đó.
- Tin bị xóa trên Discord: bảng vẫn còn trong danh sách, bấm **Đăng lại**.
- Giới hạn: 20 emoji mỗi bảng (giới hạn của Discord), 50 bảng mỗi server (tính cả nháp). Mỗi emoji và mỗi role chỉ dùng một lần trong một bảng.

**Role không chọn được**: role có quyền quản trị, role được cấp quyền trong bot (tab Phân quyền), role của bot/tích hợp, role cao hơn bot. Kiểm tra lại mỗi lần có người bấm, nên role được thêm quyền sau đó cũng ngừng cấp.

Người đang bị mute/hardmute bằng bot không nhận hay bỏ role qua bảng được. Emoji bấm hoặc bỏ trong lúc bot tắt không được xử lý; bấm lại là được.

Bot cần: Manage Roles (role bot nằm trên các role trong bảng), Xem kênh, Gửi tin nhắn, Embed Links, Attach Files (khi có banner), Add Reactions, Read Message History; **Manage Messages** để gỡ emoji của người dùng ở chế độ 1 role.

Mã: `src/reactionRoles/`, `src/webGames/public/admin/reactionrole.js`. Bảng: `reaction_role_panels`. Test: `scripts/test-reaction-roles.js`.
