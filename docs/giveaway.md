# Giveaway

Lệnh `/giveaway` và tab **Giveaway** trên trang quản trị. Code: `src/giveaway/` (store + service), `src/commands/giveaway.js`, `src/webGames/public/admin/giveaway.js`.

## Quyền

- Quyền `giveaway` trong tab Phân quyền (nhóm admin luôn có). Người chỉ có quyền này đăng nhập web bằng link của `/giveaway tao` và chỉ thấy tab Giveaway.
- **Cấu hình chung** (role ping, lời nhắn) chỉ nhóm admin sửa được.

## Lệnh

- `/giveaway tao [kenh] [tieude] [noidung] [thoigian] [phanthuong] [soluong]`: tạo **nháp** với các giá trị đã nhập (kênh mặc định là kênh gõ lệnh), trả link một lần tới `/admin/giveaway/<id>`.
  - `thoigian`: thời lượng (`30m`, `2h`, `1d12h`) tính từ lúc bắt đầu, hoặc thời điểm `20/12/2026 20:00` (giờ Việt Nam). Từ 10 giây tới 60 ngày.
- `/giveaway ketthuc <id>`: kết thúc ngay giveaway đang chạy.
- `/giveaway reroll <id> [soluong]`: chọn thêm người thắng (mặc định bằng số giải), không chọn lại người đã thắng.
- `<id>`: số thứ tự trong server (`12` hoặc `#12`, có gợi ý tự động), ID tin nhắn hoặc link tin nhắn.

## Giới hạn

Tiêu đề 255 ký tự (hiện in hoa), nội dung 700, phần thưởng 50, 1–20 người thắng, mỗi danh sách role tối đa 10.

## Nâng cao

- **Role chỉ định**: chỉ người có ít nhất một role này được tham gia.
- **Role cấm**: có role này thì không được tham gia, kể cả có role chỉ định. Không được trùng role chỉ định.
- **Role đề cập**: tự động = role chỉ định, nếu không có thì role ping chung; tắt tự động để chọn tay.
- **Role thưởng**: người thắng được cấp role (bot cần Quản lý role, role bot cao hơn).
- **Tài trợ bởi**: một người dùng.
- **Emoji nút**: emoji thường hoặc emoji của server.

Ô nhập trên web nhận cú pháp Discord: `<#ID>` kênh, `<@&ID>` role, `<@ID>`/`@ID` người dùng, `:tên:`/`<:tên:ID>` emoji, hoặc ID thô.

## Hoạt động

- Bắt đầu: bot đăng lời nhắn chung (`{ping}`, `{title}`, `{prize}`) kèm hộp giveaway và nút tham gia. Chỉ ping role đề cập. Role phải bật "Cho phép mọi người @mention" hoặc bot có quyền Mention @everyone thì ping mới đổ chuông.
- Bấm nút: kiểm tra role, trả lời ẩn xác nhận kèm nút **Rời giveaway**. Số người trên nút cập nhật tối đa 5 giây một lần.
- Hết giờ (kiểm tra mỗi 5 giây, sống sót khi khởi động lại vì lưu SQLite): chọn ngẫu nhiên bằng `crypto.randomInt`, bỏ người đã rời server hoặc không còn đủ điều kiện, sửa hộp thành "Đã kết thúc", trả lời tin giveaway để công bố, cấp role thưởng.
- Sửa khi đang chạy: không đổi kênh; thời lượng tính lại từ lúc lưu; hộp giveaway cập nhật ngay.
- Hủy: nháp bị xóa, đang chạy chuyển "Đã hủy" (không ai thắng).

Dữ liệu: bảng `giveaways`, `giveaway_entries`; cấu hình chung ở `game_settings` (`giveaway_config`). Kiểm tra bằng `node scripts/test-giveaway.js`.
