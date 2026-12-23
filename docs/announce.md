# Thông báo

`/admin web` → **Thông báo**: soạn, xem trước và đăng tin vào kênh chat hoặc kênh thông báo của server.

- **Kiểu**: tin thường (2000 ký tự, tính cả ping) hoặc khung embed (tiêu đề 256, nội dung 4096, màu viền).
- **Ping**: không, @here, @everyone hoặc tối đa 10 role. Chỉ mục này mới ping; role hay `@everyone` viết trong nội dung thì không.
- **Chèn vào nội dung**: role (`<@&ID>`), kênh (`<#ID>`), emoji server (bấm chọn hoặc gõ `:tên:`), markdown của Discord.
- **Banner**: một ảnh PNG, JPG, WebP hoặc GIF. Dạng khung thì nằm trong khung, tin thường thì là ảnh đính kèm; đăng chỉ có ảnh cũng được. Ảnh tĩnh được trình duyệt thu về tối đa 1600px và khoảng 700 KB; GIF giữ nguyên, tối đa 3 MB.
- **Người gửi** chỉ ghi ở Mod log (kèm kênh, ping, nội dung, link tin), không có trên tin. Mod log tắt thì trang cảnh báo và không ghi. Người có role bị bỏ qua vẫn được ghi.
- Ai vào được admin web đều đăng được, kể cả ping @everyone. Mỗi người chờ 5 giây giữa hai lần đăng.

Bot cần quyền Xem kênh, Gửi tin nhắn, Embed Links (dạng khung), Attach Files (khi có banner) và **Mention @everyone, @here, and All Roles** (khi ping @here/@everyone hoặc role không cho phép nhắc). Đăng được cả vào kênh nằm trong mục Kênh chặn bot.

Mã: `src/announce/service.js`, `src/webGames/public/admin/announce.js`. Test: `scripts/test-announce.js`.
