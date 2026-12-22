# Lấy điểm chat từ Tatsu

`scripts/tatsu-rankings.js` đọc bảng điểm toàn thời gian của server qua API của Tatsu. Script chỉ đọc: không sửa điểm ở Tatsu, chưa nhập gì vào bot.

1. Trong Discord: `t!apikey create`. Khóa là bí mật, không gửi vào chat hay commit.
2. Trên VM, thêm vào `.env`: `TATSU_API_KEY=<khóa>`.
3. Thử trang đầu, so top 10 với `t!top`: `node scripts/tatsu-rankings.js --first`
4. Lấy toàn bộ: `node scripts/tatsu-rankings.js`

Kết quả lưu ở `data/tatsu-<GUILD_ID>.json` (gồm ID người dùng và điểm, đã có trong `.gitignore`). Tatsu cho 60 lần gọi mỗi phút, script tự chờ. Dùng xong có thể thu hồi khóa bằng `t!apikey revoke`.

Nhập điểm vào bot: dùng tab **Nhập từ Tatsu** ở `/admin web` → Điểm chat, xem [chat-points.md](chat-points.md). Không cần chạy script này.
