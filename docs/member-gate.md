# Thành viên mới

`/admin web` → **Thành viên mới**, gồm hai phần độc lập, đều **mặc định tắt**. Dùng để thay Captcha.bot và phần Sticky roles của Carl-bot.

Cần Server Members Intent và `MODERATION_MEMBER_EVENTS=true`. Bot cần quyền Quản lý role (thêm Kick thành viên nếu dùng tự kick) và role của bot phải cao hơn các role cần gắn.

## Xác minh

1. Bot đăng một tin có nút ở kênh đã chọn. `@everyone` phải có **Xem kênh** và **Đọc lịch sử tin nhắn** ở kênh này, vì tin chỉ đăng một lần.
2. Người mới bấm nút, bot gửi ảnh mã chỉ mình họ thấy. Bấm **Nhập mã** và gõ 5 ký tự. Ảnh hết hạn sau 5 phút, **Đổi ảnh** để lấy ảnh khác.
3. Đúng mã thì nhận role. Sai đủ số lần đã đặt thì phải chờ; rời server rồi vào lại không xóa số lần sai.

- **Duyệt tay tài khoản dưới (ngày):** người dùng tài khoản Discord mới hơn mức này vẫn phải gõ đúng mã, sau đó chờ duyệt ở tab **Người chưa xác minh**. Trang Tổng quan báo số người đang chờ. Người bị từ chối vẫn ở trong server nhưng không tự xác minh được nữa.
- **Kick nếu chưa xác minh sau (giờ):** chỉ tính người vào server sau khi bật xác minh, và tính giờ lại từ đầu khi vừa bật mục này. Không kick người chờ duyệt, người đang bị mute, người có quyền quản trị. Tin xác minh bị xóa thì ngừng kick cho tới khi đăng lại.
- Tắt xác minh thì bot xóa tin có nút. Role đã gắn vẫn giữ.
- Tab **Lịch sử** giữ 90 ngày.

### DM cho người mới

Mặc định tắt. Khoảng 1 phút sau khi vào server, bot gửi DM có nút dẫn thẳng tới tin xác minh. Nội dung chèn được `{user}` và `{server}`; nút **Gửi thử cho tôi** gửi bản đang soạn.

- Không gửi cho người đã có role xác minh, đã bấm nút xác minh, đang bị mute hoặc đã rời. Mỗi người tối đa một DM trong 24 giờ.
- DM gửi cách nhau 3 giây. Hơn 15 người vào trong một phút, hoặc Discord từ chối vì lý do khác ngoài chặn DM, thì ngừng gửi 10 phút; người vào trong lúc đó không được gửi bù.
- Người tắt DM từ thành viên server không nhận được. **Lịch sử** ghi cả lần gửi được và không gửi được.
- Người mới phải làm xong Onboarding thì nút mới mở được kênh. Nên để kênh xác minh trên cùng và thêm vào kênh mặc định của Onboarding.
- Bot khởi động lại thì các DM đang chờ (vào trong 1 phút cuối) bị bỏ qua.

### Chặn người chưa xác minh khi server dùng Onboarding

Role chọn ở Onboarding được gắn trước khi xác minh, và Discord chỉ cần một role cho xem là thấy kênh. Cách đặt để họ chỉ xem được, không chat được:

- **Cài đặt máy chủ → Vai trò:** bật các quyền chat (gửi tin, gửi tin trong luồng, kết nối thoại…) cho role xác minh, tắt ở `@everyone` và mọi role thường khác.
- **Danh mục:** `@everyone` ✗ Xem kênh, role game ✓ Xem kênh, role mute ✗ các quyền chat.
- Không đặt ✓ chat cho role xác minh trong quyền của kênh: ✓ của một role thắng ✗ của role mute nên `!mute` mất tác dụng.

Tab **Kiểm tra quyền** liệt kê chỗ đang lọt: role hoặc kênh cho người chưa xác minh gửi tin, gửi tin trong luồng hoặc vào thoại; kênh mà `!mute` không chặn được; kênh xác minh thiếu quyền. Chỉ báo, không tự sửa. Không xét quyền đặt riêng cho từng người, role có quyền quản trị và role được cấp quyền trong bot.

## Trả role khi quay lại

Bot nhớ role của người rời server (tối đa 1 năm) và gắn lại khi họ vào lại. Chỉ nhớ từ lúc bật và khi bot đang chạy.

Không bao giờ trả: role có quyền quản trị, role được cấp quyền trong bot, role mute, role riêng của Booster, role của bot/tích hợp, role cao hơn bot và các role trong danh sách loại trừ. Danh sách được xét lúc trả, nên đổi danh sách có tác dụng cả với người đã rời.

- Người bị ban không được phần này trả role. Lệnh ban/softban của bot có cơ chế trả role riêng khi gỡ ban, xem [moderation.md](moderation.md).
- Người đang bị hardmute: role được cất chung, trả khi hết hardmute.
- **Trả cả role xác minh:** bật thì người quay lại không phải làm mã lần nữa. Tắt thì mọi role chờ tới lúc xác minh xong mới trả.

## Chuyển từ Captcha.bot và Carl-bot

1. Thử trước: chọn một kênh riêng và một role thử, bật xác minh, vào bằng tài khoản phụ.
2. Chọn kênh và role thật, bật cả hai phần. Có thể để Captcha.bot chạy song song vài ngày; người đã có role từ bot kia được tính là đã xác minh.
3. Ổn định rồi mới kick bot cũ. Bot này tắt thì không ai xác minh được, vì vậy nên theo dõi Health check.
