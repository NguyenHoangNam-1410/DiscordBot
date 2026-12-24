# Lệnh kiểm duyệt

Lệnh chữ, luôn bật (không phụ thuộc `ENABLE_MESSAGE_COMMANDS`). Ai được dùng lệnh nào do tab **Phân quyền** trong `/admin web` quyết định. `<user>` là mention hoặc ID. `[lý do]` tối đa 255 ký tự, lưu vào nhật ký `moderation_actions` và audit log của Discord.

| Lệnh                                   | Quyền                                           | Tác dụng                                                                       |
| -------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `!ban <user> [lý do]`                  | `mod.ban`                                       | Ban, xóa tin 7 ngày gần nhất (tối đa Discord cho phép), giữ role để trả lại    |
| `!hardban <user> [lý do]`              | `mod.hardban`                                   | Ban, xóa tin 7 ngày, bỏ toàn bộ role                                           |
| `!softban <user> [lý do]`              | `mod.softban`                                   | Chỉ ban, giữ tin nhắn và role                                                  |
| `!unban <user> [lý do]`                | `mod.ban`                                       | Gỡ ban                                                                         |
| `!kick <user> [lý do]`                 | `mod.kick`                                      | Kick (vào lại được bằng link mời), giữ role để trả lại                         |
| `!mute <user> [thời gian] [lý do]`     | `mod.mute`                                      | Gắn role mute, hết giờ tự gỡ. Mặc định 2h                                      |
| `!hardmute <user> [thời gian] [lý do]` | `mod.hardmute`                                  | Cất toàn bộ role (trừ role do Discord quản lý), gắn role mute, hết giờ trả lại |
| `!unmute <user>`                       | `mod.mute` hoặc `mod.hardmute` (theo loại mute) | Gỡ ngay                                                                        |

**Thời gian** (`src/utils/duration.js`, dùng chung): `Y` năm, `M` tháng, `d` ngày, `h` giờ, `m` phút, `s` giây. Viết từ lớn tới nhỏ, mỗi đơn vị một lần, có hoặc không có khoảng trắng: `2h10m`, `2h 10m`, `3Y`. Từ chối `10m 2h`, `10m2h`.

**Role mute** chọn ở `/admin web` → Kiểm duyệt. Chỉ chủ bot và người có quyền Administrator mới sửa được. Role phải thấp hơn role của bot và không có quyền quản trị (Administrator, Manage Roles/Server/Channels/Messages/Webhooks, Ban/Kick/Timeout, Mention Everyone). Admin phải tự chặn Send Messages của role này ở các kênh.

**An toàn:** không xử lý chính mình, bot, chủ server và chủ bot. Role cao nhất của người dùng lệnh phải cao hơn mục tiêu; chủ bot và chủ server bỏ qua điều kiện này. Role của bot luôn phải cao hơn mục tiêu.

**Xóa tin hàng loạt** (`/xoatin soluong:<1–500>`, quyền `mod.purge`): bot chọn các tin mới nhất của kênh, hiện tin đầu và tin cuối cho riêng người gõ, bấm xác nhận trong 5 phút mới xóa. Chỉ xóa đúng những tin đã chọn, tin gửi sau đó không bị ảnh hưởng. Giữ lại tin ghim. Discord không cho xóa hàng loạt tin quá 14 ngày. Bot cần quyền Xem kênh, Đọc lịch sử tin nhắn và Quản lý tin nhắn. Nhật ký ghi người ra lệnh.

**Trả role và áp lại mute khi vào lại server** cần `MODERATION_MEMBER_EVENTS=true` và Server Members Intent bật trong Developer Portal. Không bật thì role vẫn được lưu, nhưng không tự trả. Mute hết hạn vẫn tự gỡ sau khi bot khởi động lại (lưu trong `moderation_mutes`).

Kiểm tra: `node scripts/test-moderation.js`, `node scripts/test-purge.js`.
