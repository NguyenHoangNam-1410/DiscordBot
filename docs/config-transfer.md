# Xuất / nhập cấu hình

`/admin web` → **Xuất / nhập cấu hình**: tải cấu hình các trang admin về một file JSON, nhập lại vào server này hoặc server khác.

**Có trong file**: Thành viên mới, Kiểm duyệt, Automod, Phiếu, Nhật ký server, cài đặt Giveaway, Điểm chat, Reaction role (không kèm banner), Booster, Phòng thoại tạm, tự đổi link, trò chơi/kinh tế/Gacha, Chatbot AI, Kênh chặn bot, Phân quyền.

**Không có**: khóa API và biến `.env`, điểm, xu, dữ liệu thành viên, lịch sử, giveaway đã tạo, tin bot đã đăng.

## Nhập

1. Chọn file: bot chỉ đọc và hiện thay đổi, chưa ghi gì.
2. **Ghép role và kênh**: cùng ID thì dùng luôn, khác server thì ghép theo tên (kênh trùng tên ưu tiên kênh cùng danh mục). Không thấy hoặc trùng tên thì bot không đoán, người nhập tự chọn hoặc bỏ trống.
3. Chọn mục rồi **Áp dụng**. Mỗi mục lưu qua đúng hàm của trang đó nên có đủ kiểm tra và Lịch sử cấu hình; một mục lỗi không ảnh hưởng mục khác. Cấu hình bị người khác đổi sau khi xem trước thì phải xem lại.

Mục bị bỏ qua: trong danh sách thì bỏ ra; mục đơn (kênh log, role mute…) thì giữ giá trị đang dùng. Quyền và kênh chơi game mất hết role/kênh thì giữ như cũ, không mở cho mọi người.

- **Phiếu, Xác minh**: nhập không tự bật, tắt hay chuyển kênh. Đang bật thì chỉ sửa tin đang có.
- **Reaction role**: thêm thành nháp, bỏ qua bảng giống bảng đang có.
- **Phân quyền** không chọn sẵn. Phân quyền và Kiểm duyệt cần quyền Administrator hoặc chủ bot.

## Bản sao lưu

Trước mỗi lần nhập, cấu hình cũ của các mục được chọn lưu vào `config_snapshots` (20 bản gần nhất mỗi server). Khôi phục cũng đi qua bước xem trước, cũng tạo bản sao lưu; nháp reaction role do lần nhập đó tạo ra sẽ bị xóa nếu vẫn còn là nháp.

Mã: `src/configTransfer/`, `src/webGames/public/admin/transfer.js`. Thêm mục cấu hình mới thì khai báo trong `sections.js`. Test: `scripts/test-config-transfer.js`.
