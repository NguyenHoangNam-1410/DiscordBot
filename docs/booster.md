# Booster

## Admin (`/admin web` → Booster)

- **Tổng quan**: số boost, level, còn dư bao nhiêu boost trước khi tụt level, cần thêm bao nhiêu để lên level kế, số người đang boost, thanh mốc Level 1/2/3 (2/7/14 boost).
- **Biểu đồ đường**: số boost theo ngày (tuần nếu khoảng dài), có đường mốc level. Số liệu thực tế bắt đầu từ khi bật tính năng; trước đó đường xám ước tính từ ngày bắt đầu boost của những người **đang** boost (thiếu người đã ngừng và lượt boost chồng).
- **Danh sách Booster**: ngày bắt đầu boost, số lượt boost ghi nhận được (từ tin hệ thống, kể từ khi bật), role riêng (màu, icon), icon chờ duyệt (Duyệt/Từ chối), nút Gỡ role. Người đã ngừng boost hiện kèm giờ bot sẽ gỡ role.
- **Thư cảm ơn**: kênh và/hoặc DM, mẫu nội dung với biến `{user}` (ping), `{name}`, `{server}`, `{count}`, `{level}`; nút gửi thử với tài khoản của admin. Mỗi người chỉ được cảm ơn 1 lần trong 10 phút (boost nhiều lượt cùng lúc không bị spam).
- **Báo mất boost**: khi số boost giảm (kèm cảnh báo tụt level) và khi một người ngừng boost.
- **Role riêng**: bật/tắt, role mốc (role riêng nằm ngay dưới; mặc định ngay dưới role cao nhất của bot), thời gian ân hạn sau khi ngừng boost, thời gian chờ giữa 2 lần sửa, duyệt icon ảnh trước khi áp dụng.

**Giới hạn của Discord**: không có API cho biết khi nào một boost hết hạn, cũng không cho biết mỗi người boost mấy lượt. Bot chỉ báo ngay khi boost giảm và đếm lượt boost từ tin hệ thống "X boosted the server" (cần bật tin boost ở kênh hệ thống của server).

## Người boost (`/booster`)

- `/booster thongtin` — số boost, level, trạng thái boost và role riêng của bạn.
- `/booster role ten <tên>` — đặt tên (tạo role nếu chưa có). Lọc theo từ cấm của automod, không trùng tên role khác, không chứa mention.
- `/booster role mau <kieu> [mau1] [mau2]` — màu đơn (`#FF66CC`), gradient (2 mã hex) hoặc holographic (bộ màu cố định của Discord, không đổi hex được). Gradient/holographic cần server có tính năng màu role nâng cao của Discord.
- `/booster role icon [file] [emoji] [xoa]` — ảnh PNG/JPG/WebP tối đa 256 KB (nên vuông, từ 64×64) hoặc 1 emoji Unicode; cần server Level 2 trở lên.
- `/booster role xem` · `/booster role xoa`.

Role riêng không có quyền gì, không hiện riêng trong danh sách thành viên, không mention được. Ngừng boost quá thời gian ân hạn thì bot xóa role; boost lại trong ân hạn thì giữ.

## Yêu cầu

- Quyền **Manage Roles**; role của bot phải nằm trên role mốc.
- Danh sách đầy đủ Booster và biết ai ngừng boost: bật **Server Members Intent** trong Developer Portal và đặt `MODERATION_MEMBER_EVENTS=true`. Không bật thì vẫn có thư cảm ơn (qua tin hệ thống), số boost, báo giảm boost và role riêng (bot vẫn tự kiểm tra từng chủ role riêng mỗi 30 phút).
- Sau khi cập nhật: `npm run register` để đăng ký `/booster`.

## Kỹ thuật

Mã: `src/booster/`, `src/commands/booster.js`, `src/webGames/public/admin/booster.js`. Bảng: `booster_snapshots`, `booster_events`, `booster_roles` (kèm icon chờ duyệt). Test: `scripts/test-booster.js`.
