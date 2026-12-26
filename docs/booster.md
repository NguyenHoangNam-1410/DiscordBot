# Booster

## Admin (`/admin web` → Booster)

- **Tổng quan**: số boost, boost dự phòng so với mốc Level, số boost cần để lên Level kế, số người đang boost, số role riêng.
- **Level**: thanh tiến trình qua mốc 2/7/14 boost và cảnh báo khi vừa đủ mốc hoặc đang thiếu. Khi mất boost, Discord vẫn giữ Level cũ thêm khoảng 72 giờ, nên có lúc Level đang có cao hơn số boost thực tế; khi đó trang ghi "Thiếu N boost để giữ Level X" kèm giờ dự kiến tụt (tính từ lúc bot ghi nhận số boost xuống dưới mốc). Cảnh báo cũng hiện ở trang Tổng quan của admin.
- **Biểu đồ đường** (7/30/90 ngày, 1 năm, toàn bộ): nét liền là số boost thật bot ghi được từ khi bật tính năng; vùng nền xám, nét đứt là ước tính theo ngày bắt đầu boost của những người **đang** boost (thiếu người đã ngừng và lượt boost chồng), có thể tắt.
- **Danh sách Booster**: avatar, ngày bắt đầu, số lượt ghi nhận được, role riêng; tìm theo tên/ID/tên role, sắp xếp, lọc theo có role hay chưa.
- **Role riêng**: mỗi role kèm chủ, trạng thái (đang boost, đã ngừng, đã rời server), thời gian ân hạn còn lại, icon chờ duyệt (Duyệt/Từ chối), nút Xóa role.
- **Nhật ký**: lọc theo boost, ngừng boost, thư cảm ơn, role riêng, icon; các lượt boost của một người cách nhau dưới 10 phút gộp thành một dòng kèm số lượt; hiện tên thành viên (di chuột để xem ID).
- **Cấu hình → Thông báo**: thư cảm ơn vào kênh và/hoặc DM, nút chèn biến `{user}` (ping), `{name}`, `{server}`, `{count}`, `{level}`, `{boosts}` (số lượt vừa boost) và emoji server, xem trước ngay khi gõ, gửi thử với tài khoản của admin. Bot chờ 10 giây sau lượt boost cuối (tối đa 1 phút) rồi gửi một thư cho cả loạt; boost từ 2 lượt mà mẫu không có `{boosts}` thì số lượt ghi ở chân thư. Mỗi người chỉ được cảm ơn 1 lần trong 10 phút. Kênh báo mất boost: báo khi số boost giảm, khi không đủ boost giữ Level, khi server tụt Level, khi một người ngừng boost.
- **Cấu hình → Role riêng**: bật/tắt, role mốc (role riêng nằm ngay dưới; mặc định ngay dưới role cao nhất của bot), thời gian ân hạn, thời gian chờ giữa 2 lần sửa, duyệt icon ảnh.
- **Phiên bản màu role**: giữ màu role (kể cả gradient, holographic) để áp lại khi server mất rồi có lại ưu đãi màu nâng cao (`ENHANCED_ROLE_COLORS`).
  - Bot tự lưu khi màu role đổi và đứng yên 10 phút, chỉ lúc server còn ưu đãi; có thể lưu tay kèm ghi chú. Giữ 40 bản, xóa bản tự lưu cũ trước.
  - Mất ưu đãi: bản gần nhất được ghim lại, bot báo vào kênh báo mất boost. Có lại ưu đãi: bot chờ 1 phút rồi áp lại màu cho role từng có màu nâng cao và nay chỉ còn màu đơn; role đã sửa tay trong lúc đó được giữ nguyên. Tắt ô **Tự áp lại màu** thì bot chỉ báo.
  - Áp lại bằng tay: bấm vào một bản để xem màu hiện tại → màu trong bản, chọn role rồi **Áp lại**. Màu hiện tại được lưu thành bản riêng trước khi đổi.
  - Bot chỉ sửa được role thấp hơn role của nó. Chỉ lưu màu, không lưu tên, icon hay quyền.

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

Mã: `src/booster/`, `src/roleColors/`, `src/commands/booster.js`, `src/webGames/public/admin/booster.js`. Bảng: `booster_snapshots`, `booster_events`, `booster_roles` (kèm icon chờ duyệt). Test: `scripts/test-booster.js`, `scripts/test-role-colors.js`.
