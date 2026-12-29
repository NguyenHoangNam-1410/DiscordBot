# Automod

Cấu hình trong `/admin web` → **Automod**. Automod không miễn trừ nhóm admin của bot: ai cũng bị xét, kể cả admin và chủ bot. Chỉ role trong **Miễn trừ** được bỏ qua. Tin vi phạm luôn bị xóa; mute/kick/ban chỉ thất bại khi Discord chặn (chủ server, người có role cao hơn hoặc bằng role bot, timeout người có quyền Administrator); tin của bot và webhook bị bỏ qua. Automod chạy trước danh sách kênh chặn bot và trước rate limit, nên vẫn hoạt động ở kênh bị chặn.

## Quy tắc

| Quy tắc    | Kích hoạt                                                                                                                                                                                                                                                     | Mặc định                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Từ cấm     | Tin chứa một mục trong danh sách của một luật. Tối đa 20 luật, mỗi luật có tên, bật/tắt, danh sách và hành động riêng; tổng tối đa 1000 mục, mỗi mục ≤ 64 ký tự. Khớp nhiều luật thì áp dụng luật có hình phạt nặng nhất (ban > kick > mute > cảnh cáo > xóa) | Luật mới: xóa tin + cảnh cáo                        |
| Chống spam | Cùng người gửi cùng nội dung ở ≥ N kênh khác nhau trong S giây (N 2–10, S 5–600). Danh sách kênh để trống = mọi kênh; kênh gồm cả luồng                                                                                                                       | Xóa mọi bản + mute 1h                               |
| Kênh bẫy   | Bất kỳ tin nào của người thường trong kênh bẫy (gồm luồng)                                                                                                                                                                                                    | Xóa tin + ban (Discord xóa tin 7 ngày của người đó) |

Cú pháp từ cấm: `từ` khớp nguyên từ/cụm từ, `từ*` từ bắt đầu bằng, `*từ` kết thúc bằng, `*từ*` chứa ở bất kỳ đâu. Không phân biệt hoa/thường; dấu câu coi như khoảng trắng. Mục **không dấu** (`dit`) khớp cả chữ có dấu (`địt`, `đít`) để chặn lách; mục **có dấu** chỉ khớp đúng dấu, tránh bắt nhầm từ thường như `đi`.

Nội dung để so spam bỏ khác biệt hoa/thường và khoảng trắng; tin chỉ có file thì so theo tên file. Tin dưới 2 ký tự không tính.

## Hành động

`delete` chỉ xóa · `warn` xóa + gửi cảnh cáo tự xóa sau 8 giây (nội dung riêng cho từng quy tắc, tối đa 500 ký tự, `{user}` là người vi phạm; để trống = câu mặc định) · `mute` xóa + mute theo thời gian cấu hình (dùng role mute của mục Kiểm duyệt; chưa có thì dùng timeout của Discord, tối đa 28 ngày) · `kick` · `ban`.

Mute/kick/ban đi qua service kiểm duyệt với bot là người thực hiện, lý do `Automod: …`, nên vào mod log và tự gỡ mute như lệnh `!mute`. Một người vi phạm liên tục: mọi tin đều bị xóa, nhưng chỉ phạt một lần mỗi 10 giây cho mỗi quy tắc (mỗi luật từ cấm tính riêng). Lý do ghi kèm tên luật, ví dụ `Automod: từ cấm (Quảng cáo)`.

Cấu hình cũ một danh sách từ cấm tự chuyển thành luật đầu tiên tên "Từ cấm".

Mỗi lần xử lý ghi vào **Automod log** (mục Nhật ký server): quy tắc, người, kênh, từ khớp, số kênh, hành động, kết quả, nội dung.

## Quyền bot

Quản lý tin nhắn (xóa tin), Timeout thành viên, Kick, Ban, Quản lý role (mute). Trang Automod báo quyền còn thiếu. Role bot phải cao hơn người bị xử lý.

## Bộ nhớ

Bộ đếm spam nằm trong RAM: tối đa 20 tin gần nhất mỗi người, 10.000 người, dọn mỗi phút. Cấu hình lưu trong `game_settings` (`automod`). Kiểm tra bằng `node scripts/test-automod.js`.
