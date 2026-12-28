# Phiếu

`/admin web` → **Phiếu**, **mặc định tắt**. Thành viên bấm nút ở tin của bot, bot mở một kênh riêng chỉ người đó và role phụ trách thấy.

Bot cần quyền Quản lý kênh, Quản lý role, Xem kênh, Gửi tin nhắn, Gửi tin trong luồng, Đọc lịch sử tin nhắn và Embed Links ở **Cài đặt máy chủ → Vai trò**.

## Vòng đời

1. **Tạo:** kênh `phieu-0001`, `phieu-0002`… nằm trong danh mục phiếu. Số không bao giờ dùng lại, kể cả khi phiếu đã xóa. Ai đổi tên kênh thì bot đổi lại.
2. **Đóng** (`/phieu dong` hoặc nút trong phiếu): kênh chuyển sang danh mục phiếu đã đóng, người tạo chỉ còn xem. Người được thêm tay vào kênh giữ nguyên quyền.
3. **Mở lại** (`/phieu molai`): kênh về danh mục phiếu, người tạo chat lại được, hủy giờ tự xóa.
4. **Xóa** (`/phieu xoa`, có hỏi lại): xóa hẳn kênh. Phiếu đang mở cũng xóa được. Bot không lưu lại nội dung chat.

Lệnh và nút trong phiếu chỉ dành cho role phụ trách và nhóm admin bot.

## Cài đặt

- **Tự xóa sau khi đóng:** viết như Giveaway (`7d`, `12h`, `1d12h`), từ 10 phút đến 1 năm, để trống là không tự xóa. Giờ xóa được chốt lúc đóng, đổi cài đặt chỉ áp dụng cho phiếu đóng sau đó. Xóa không được thì bot thử lại sau 1 giờ.
- **Kênh ghi log** (không bắt buộc): bot ghi mỗi lần phiếu được tạo, đóng, mở lại, xóa tay, tự xóa, kèm người tạo và người thực hiện. Không ghi nội dung chat. Kênh phiếu bị xóa thẳng trên Discord cũng được ghi nhưng không rõ ai xóa. Nên chọn kênh chỉ quản trị xem được.
- **Role phụ trách** (tối đa 5): đổi role chỉ áp dụng cho phiếu tạo sau đó.
- **Số phiếu mỗi người mở cùng lúc:** 1–5, chỉ tính phiếu đang mở.
- Mỗi danh mục chứa tối đa 50 kênh, cả server tối đa 500 kênh (giới hạn của Discord). Danh mục phiếu đầy thì không tạo được phiếu mới, danh mục đóng đầy thì chưa đóng được.
- Tắt tính năng thì bot xóa tin có nút. Phiếu đang có vẫn dùng được lệnh và vẫn tự xóa đúng giờ.

Người đang bị `!mute` vẫn tạo phiếu và chat trong phiếu của mình, vì quyền cấp riêng cho từng người thắng role mute.
