# Thống kê thành viên

Trang **Thống kê → Thành viên** ở `/admin web` và lệnh `/thongke thanhvien` (ai được dùng: chỉnh ở Lệnh tự chọn).

## Bot ghi lại gì

| Dữ liệu | Nguồn | Cần |
| --- | --- | --- |
| Tổng thành viên mỗi ngày | `guild.memberCount`, chụp mỗi giờ và mỗi khi có người vào/rời | Có sẵn |
| Số bot / người | Tải danh sách thành viên ~20 giờ một lần | Server Members Intent |
| Vào / rời mỗi ngày | `GuildMemberAdd`, `GuildMemberRemove` | Server Members Intent + `MODERATION_MEMBER_EVENTS=true` |
| Tuổi tài khoản lúc vào | Mã tài khoản (snowflake) | Như trên |
| Đã ở lại bao lâu | `joinedTimestamp` lúc rời | Như trên |
| Bị ban / bị kick / tự rời | `GuildBanAdd`, nhật ký kiểm tra (`MemberKick`) | Như trên; thiếu quyền xem nhật ký thì tính là tự rời |

Không dùng Presence (online/offline). Không lưu mã người dùng: chỉ lưu thời điểm, tuổi tài khoản, thời gian ở lại và lý do rời.

## Giới hạn

- Chỉ có số liệu từ lúc bật tính năng; Discord không cho tra lịch sử.
- Lúc bot offline sẽ lỡ sự kiện vào/rời. Khi ảnh chụp hai ngày liền nhau lệch với tổng sự kiện, tooltip ghi "Chênh lệch chưa ghi nhận".
- Biến động ròng 7/30 ngày cần có ảnh chụp trước cửa sổ đó, nên sẽ hiện `—` trong những ngày đầu.
- "Rời trong 24 giờ" = số người (không tính bot) rời sau chưa đầy 24 giờ ở lại, chia cho số người vào trong khoảng đang xem.

## Bảng

`member_snapshots` (mỗi server một dòng mỗi ngày giờ Việt Nam) và `member_events` (mỗi lượt vào/rời một dòng).
