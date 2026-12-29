# Nhật ký server

Bật trong `/admin web` → **Nhật ký server**. Mỗi loại log có công tắc riêng và kênh nhận riêng; nhiều loại có thể dùng chung một kênh.

| Loại       | Ghi lại                                                                                                                                                                                                                                                                                    | Nguồn                                     | Intent                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | --------------------------- |
| Chat log   | Sửa, xóa, xóa hàng loạt tin (kèm người xóa nếu audit log có, chờ tối đa 3 giây) của người (không phải bot) ở mọi kênh, trừ kênh bị bỏ qua và kênh nhận chat log                                                                                                                            | Sự kiện tin nhắn + bản sao trong SQLite   | Message Content             |
| Mod log    | Ban, gỡ ban, kick, timeout; lệnh `!ban`/`!mute`… của bot và tự gỡ mute khi hết giờ; thông báo đăng từ admin web (kèm người gửi); tạo/sửa/xóa kênh (tên, chủ đề, slowmode, NSFW, danh mục, bitrate, giới hạn người) và quyền riêng của role/người trong kênh. Kéo đổi thứ tự kênh không ghi | Audit log + lệnh của bot                  | Guild Moderation            |
| Role log   | Tạo/sửa/xóa role (tên, màu, quyền, hiện riêng, cho phép nhắc), thêm/gỡ role của thành viên                                                                                                                                                                                                 | Audit log                                 | Guild Moderation            |
| Voice log  | Vào, rời, chuyển kênh thoại (bỏ qua bot)                                                                                                                                                                                                                                                   | Voice state                               | Guild Voice States          |
| Member log | Đổi biệt danh; vào/rời server (kèm tuổi tài khoản)                                                                                                                                                                                                                                         | Audit log; vào/rời cần sự kiện thành viên | Vào/rời: **Server Members** |

Vào/rời server chỉ chạy khi `MODERATION_MEMBER_EVENTS=true` (đã bật Server Members Intent trong Developer Portal). Đổi biệt danh và mọi loại khác không cần intent đặc quyền.

## Bỏ qua (áp dụng cho mọi loại log)

- **Kênh bị bỏ qua**: kênh, luồng bên trong và mọi kênh thuộc danh mục bị bỏ qua. Không ghi chat log, voice log (khi mọi kênh thoại liên quan đều bị bỏ qua) và sự kiện sửa/xóa kênh, quyền riêng của kênh đó.
- **Role bị bỏ qua**: người có role này không bị ghi tin nhắn, kênh thoại, bị xử lý (ban, kick, timeout, mute), thêm/gỡ role, đổi biệt danh, rời server. Role được kiểm tra từ cache thành viên của bot (người vừa chat hoặc đang ở kênh thoại); người bot chưa thấy sẽ không bị lọc.
- Lưu trong `game_settings` (`server_log`) dạng `ignoredChannels` và `ignoredRoles`, tối đa 200 mục mỗi loại.

## Tiết kiệm RAM và rate limit

- Nội dung tin lưu vào bảng `server_log_messages` (tối đa 4000 ký tự, 10 tên file), tự xóa sau 7 ngày, không giữ trong RAM. Ảnh/file của tin bị xóa không được tải lại: bot lưu tên, link CDN của Discord và sticker (mã, tên, định dạng). Log tin bị xóa hiện ảnh đầu tiên (hoặc sticker) trong embed, file khác thành link. Link CDN của Discord hết hạn sau khoảng 24 giờ nên tin xóa muộn có thể không còn ảnh; sticker Lottie chỉ ghi tên.
- Tin gửi trước khi bật chat log hoặc đã quá 7 ngày: sửa thì chỉ cập nhật bản lưu, xóa thì bỏ qua (không biết nội dung).
- Log gom theo kênh nhận, gửi 2,5 giây một lần: tối đa 10 embed và dưới 6000 ký tự mỗi tin, tối đa 3 tin mỗi lần. Hàng chờ quá 100 sự kiện thì bỏ bớt và báo số sự kiện bị bỏ.
- Xóa hàng loạt gửi một embed tóm tắt kèm file `.txt`.
- Mod/role/biệt danh lấy từ sự kiện audit log Discord đẩy về, không gọi thêm API. Bot cần quyền **View Audit Log**.
- Ở kênh nhận log, bot cần Xem kênh, Gửi tin nhắn, **Embed Links** và **Attach Files**. Trang web không cho chọn kênh thiếu quyền và ghi rõ quyền thiếu; khi Discord trả `50013`, log máy chủ ghi kèm trường `missing`.
- Role chọn ở Onboarding hoặc Kênh & Vai trò được Discord ghi người thực hiện là chính thành viên, không phân biệt được với việc tự gắn tay.
- Lần bot cấp role xác minh có ghi ở Role log.
- Thao tác khác do chính bot làm (lệnh `!ban`, gắn role mute, role mốc điểm) không lấy từ audit log để tránh trùng; lệnh của bot được ghi kèm người ra lệnh thật.

Kiểm tra bằng `node scripts/test-server-log.js`.
