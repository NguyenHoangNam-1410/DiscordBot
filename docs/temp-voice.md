# Phòng thoại tạm

`/admin web` → **Phòng thoại tạm**, **mặc định tắt**. Thành viên vào kênh tạo phòng, bot mở một kênh thoại riêng, chuyển họ sang và đăng bảng nút trong khung chat của phòng. Hết người 10 giây thì phòng tự xóa.

Bot cần quyền Quản lý kênh, Quản lý role, Di chuyển thành viên, Xem kênh, Kết nối, Nói, Gửi tin nhắn và Embed Links.

## Kênh tạo phòng

Thêm được tối đa 10 kênh, mỗi kênh có danh mục, tên phòng và giới hạn người riêng, ví dụ một kênh cho co-op 4 người và một kênh để tám chuyện.

Tên phòng dùng được `{user}` (tên hiển thị của người tạo) và `{number}` (số thứ tự). Mỗi kênh tạo phòng đếm số riêng, lấy số nhỏ nhất chưa phòng nào đang mở dùng. Tên có từ cấm trong Automod thì phòng tên là "Phòng" kèm số.

## Quyền

- **Ai tạo được phòng:** ai kết nối được vào kênh tạo phòng. Chỉnh bằng quyền của kênh đó trên Discord.
- **Ai vào được phòng:** theo quyền của danh mục chứa phòng. Bỏ trống danh mục thì dùng danh mục của kênh tạo phòng; kênh đó không thuộc danh mục nào thì theo quyền của chính nó.
- Bot chỉ chép được những quyền mà chính bot có.
- Chủ phòng không được cấp quyền Quản lý kênh thật, chỉ chỉnh qua nút.
- Role mute bị chặn kết nối, nói và chat trong phòng. Nếu danh mục đặt ✓ các quyền này cho một role khác thì ✓ thắng role mute, giống mọi kênh khác; nên bật các quyền đó ở role cấp server thay vì ở danh mục.

## Nút

| Nút            | Việc                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------- |
| Khóa / Mở khóa | Khóa thì chỉ người được cho phép và người kiểm duyệt vào được                                                         |
| Ẩn / Hiện      | Ẩn thì chỉ người được cho phép và người kiểm duyệt thấy                                                               |
| Giới hạn       | Số người tối đa, 0 là không giới hạn                                                                                  |
| Đổi tên        | Tối đa 2 lần mỗi 10 phút (giới hạn của Discord), không dùng từ cấm trong Automod                                      |
| Cho phép       | Cho người đã chọn vào, kể cả khi khóa hoặc ẩn; cũng dùng để bỏ chặn. Không nhận người chưa xác minh hoặc đang bị mute |
| Chặn           | Đưa ra khỏi phòng và không cho vào lại. Không chặn được người quản trị                                                |
| Nhận phòng     | Người trong phòng nhận quyền chủ khi chủ phòng đã rời                                                                 |
| Chuyển chủ     | Chuyển cho người đang ở trong phòng                                                                                   |

Các nút trừ **Nhận phòng** chỉ dành cho chủ phòng, nhóm admin bot và người có quyền Quản lý kênh.

## Khác

- Mỗi người một phòng: vào lại kênh tạo phòng thì được đưa về phòng cũ. Phòng cũ đã trống mà vào kênh tạo phòng khác thì phòng cũ bị xóa và có phòng mới theo kênh đó. Tối đa 3 phòng mới trong 5 phút.
- Không tạo được phòng (đang bị mute, danh mục đủ 50 kênh…) thì bot nhắn lý do trong khung chat của kênh tạo phòng, tự xóa sau 20 giây.
- Vẫn tính điểm voice như kênh thường. Muốn không tính thì loại trừ danh mục ở trang Điểm chat.
- Voice log ghi tên phòng; việc bot tạo, sửa, xóa phòng không vào Mod log.
- Bot khởi động lại thì phòng còn người vẫn dùng được, phòng trống được dọn. Tắt tính năng thì phòng đang mở vẫn dùng tới khi hết người.
