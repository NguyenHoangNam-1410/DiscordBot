# Tự cập nhật sau khi merge

`scripts/auto-deploy.sh` chạy trên VM, mỗi phút xem `origin/master` có commit mới không rồi tự cập nhật bot đang chạy bằng PM2. VM tự kéo code nên không cần mở cổng hay đưa khóa SSH/GCP cho GitHub.

## Bật lần đầu

Đăng nhập VM bằng đúng user đang chạy PM2, vào thư mục bot:

```bash
git switch master && git status --short   # không được có file bị sửa
git pull --ff-only
npm ci --omit=dev
npm run register
pm2 list                                  # xem tên bot
pm2 restart <tên-bot>
pm2 start scripts/auto-deploy.sh --name auto-deploy --interpreter bash -- loop
pm2 save
pm2 logs auto-deploy
```

Script tự tìm bot là ứng dụng PM2 duy nhất chạy từ thư mục này. Nếu log báo không xác định được bot:

```bash
pm2 delete auto-deploy
DEPLOY_PM2_NAME=<tên-bot> pm2 start scripts/auto-deploy.sh --name auto-deploy --interpreter bash -- loop
pm2 save
```

Nên đặt `kill_timeout` của bot như README hướng dẫn để bot kịp lưu ván đang chơi khi dừng.

## Mỗi lần có bản mới

1. Giải nén bản mới vào `.deploy/`, cài thư viện ở đó nếu `package-lock.json` đổi, rồi nạp thử toàn bộ lệnh. Bot vẫn chạy bình thường.
2. Backup database.
3. Dừng bot, đổi code, bật lại và chờ bot báo sẵn sàng (tối đa 120 giây).
4. Đăng ký lại slash command và gửi DM kết quả cho chủ bot.

Lỗi ở bước 1–2 thì bot không bị dừng. Lỗi ở bước 3 thì quay về code và thư viện cũ. Commit bị lỗi không được thử lại tự động; commit mới hơn vẫn được cập nhật.

**Database không được quay lại** cùng code. Migration của bản lỗi (nếu đã chạy) vẫn còn; cần thì phục hồi từ bản backup ở bước 2 theo README.

Không cập nhật khi: bot đang dừng trong PM2 (ví dụ đang phục hồi database), thư mục bot có file bị sửa tay, hoặc không ở nhánh `master`.

## Lệnh hay dùng

```bash
bash scripts/auto-deploy.sh now   # cập nhật ngay, thử lại cả bản đã lỗi
pm2 stop auto-deploy              # tạm dừng tự cập nhật
pm2 start auto-deploy             # bật lại
```

DM gửi tới `DEPLOY_NOTIFY_USER_ID`, nếu không đặt thì tới người nhận backup. Đặt biến này trong `.env`; để rỗng là tắt.

Ai merge được vào `master` là chạy được code trên VM: nên bật bảo vệ nhánh và xác thực hai bước cho tài khoản GitHub.

Test: `scripts/test-auto-deploy.js`.
