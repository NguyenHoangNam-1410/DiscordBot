#!/usr/bin/env bash
# Tự cập nhật bot từ origin/master trên VM chạy PM2. Hướng dẫn: docs/auto-deploy.md
#   auto-deploy.sh loop   kiểm tra mỗi phút (chạy bằng PM2)
#   auto-deploy.sh once   kiểm tra một lần
#   auto-deploy.sh now    như once, thử lại cả bản đã lỗi trước đó
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${DEPLOY_BRANCH:-master}"
WORK="$ROOT/.deploy" # chỉ script này dùng; nằm trong .gitignore
STAGE="$WORK/stage"
READY="$ROOT/logs/ready.json" # bot ghi khi đã sẵn sàng
READY_SECONDS="${DEPLOY_READY_SECONDS:-120}"
STABLE_SECONDS="${DEPLOY_STABLE_SECONDS:-15}"
export GIT_TERMINAL_PROMPT=0

log() { echo "$(date '+%F %T') $*"; }
notify() {
  log "$1"
  node scripts/deploy-notify.js "$1" || log "Không gửi được DM báo kết quả."
}

# In "<tên> <trạng thái>" của bot trong PM2. Không in gì khác: jlist chứa cả biến môi trường.
bot_app() {
  pm2 jlist 2>/dev/null | node -e '
    const [root, wanted] = process.argv.slice(1);
    const text = require("node:fs").readFileSync(0, "utf8");
    const line = text.split("\n").find((row) => row.startsWith("["));
    const apps = JSON.parse(line || "[]").filter((app) =>
      wanted
        ? app.name === wanted
        : app.pm2_env.pm_cwd === root &&
          !/auto-deploy\.sh$/.test(app.pm2_env.pm_exec_path));
    if (apps.length !== 1) process.exit(1);
    console.log(apps[0].name, apps[0].pm2_env.status);
  ' "$ROOT" "${DEPLOY_PM2_NAME:-}"
}

ready_pid() {
  node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).pid' "$READY" 2>/dev/null
}
start_bot() {
  rm -f "$READY"
  pm2 start "$APP" >/dev/null 9>&-
}
# Bot phải báo sẵn sàng rồi sống thêm một lúc với cùng tiến trình.
healthy() {
  local pid="" i
  for ((i = 0; i < READY_SECONDS; i++)); do
    pid="$(ready_pid)" && break
    sleep 1
  done
  [ -n "$pid" ] || return 1
  sleep "$STABLE_SECONDS"
  [ "$(ready_pid)" = "$pid" ] && kill -0 "$pid" 2>/dev/null
}

prepare() {
  rm -rf "$STAGE" && mkdir -p "$STAGE" || return 1
  git archive "$TARGET" | tar -x -C "$STAGE" || return 1
  if ! git diff --quiet HEAD "$TARGET" -- package-lock.json; then
    log "Thư viện thay đổi, đang cài ở thư mục tạm…"
    (cd "$STAGE" && nice -n 10 npm ci --omit=dev --no-audit --no-fund) || return 1
  fi
  # Không có node_modules riêng thì Node tự tìm lên node_modules của bot đang chạy.
  (cd "$STAGE" && DB_PATH=":memory:" nice -n 10 node scripts/deploy-check.js)
}

rollback() {
  local previous
  previous="$(cat "$WORK/in-progress")"
  pm2 stop "$APP" >/dev/null 9>&-
  git reset -q --keep "$previous" || return 1
  if [ -d "$WORK/node_modules.old" ]; then
    rm -rf "$STAGE"
    [ ! -d node_modules ] || mv node_modules "$STAGE" || return 1
    mv "$WORK/node_modules.old" node_modules || return 1
  fi
  start_bot || return 1
  rm -f "$WORK/in-progress"
}
fail() {
  echo "$TARGET" >"$WORK/failed"
  notify "❌ Chưa cập nhật bot lên $LABEL: $1 Bot vẫn chạy bản cũ. Xem pm2 logs auto-deploy; thử lại bằng: bash scripts/auto-deploy.sh now"
  return 1
}

once() {
  cd "$ROOT" && mkdir -p "$WORK" logs || return 1
  exec 9>"$WORK/lock"
  flock -n 9 || { log "Đang có lần cập nhật khác chạy."; return 0; }

  local app status
  app="$(bot_app)" || { log "Không xác định được bot trong PM2. Đặt DEPLOY_PM2_NAME=<tên trong pm2 list>."; return 1; }
  APP="${app% *}" status="${app##* }"

  # Lần trước bị ngắt giữa chừng (máy khởi động lại…): đưa về bản cũ rồi làm lại.
  if [ -f "$WORK/in-progress" ]; then
    log "Lần cập nhật trước bị ngắt, đang quay về bản cũ."
    rollback || { log "Không quay về được bản cũ, cần xử lý tay."; return 1; }
    status=online
  fi

  git fetch -q origin "$BRANCH" || { log "Không kéo được từ GitHub, sẽ thử lại."; return 1; }
  TARGET="$(git rev-parse FETCH_HEAD)"
  [ "$TARGET" != "$(git rev-parse HEAD)" ] || return 0
  [ "${1:-}" = now ] || [ "$(cat "$WORK/failed" 2>/dev/null)" != "$TARGET" ] || return 0
  # Admin chủ động dừng bot (ví dụ đang phục hồi database) thì không tự bật lại.
  [ "$status" = online ] || { log "Bot đang $status, chưa cập nhật."; return 0; }

  LABEL="${TARGET:0:7} ($(git log -1 --format=%s "$TARGET"))"
  log "Có bản mới: $LABEL"
  [ "$(git symbolic-ref --short -q HEAD)" = "$BRANCH" ] || { fail "thư mục bot không ở nhánh $BRANCH."; return 1; }
  git diff --quiet HEAD || { fail "thư mục bot có file bị sửa tay."; return 1; }
  git merge-base --is-ancestor HEAD "$TARGET" || { fail "lịch sử $BRANCH trên máy khác với GitHub."; return 1; }
  prepare || { fail "bản mới không qua được bước cài đặt/kiểm tra."; return 1; }
  node scripts/backup-database.js || { fail "không backup được database."; return 1; }

  # Từ đây bot dừng. Bot nạp một số file lúc chạy nên phải dừng trước khi đổi code.
  rm -rf "$WORK/node_modules.old"
  git rev-parse HEAD >"$WORK/in-progress"
  if pm2 stop "$APP" >/dev/null 9>&- &&
    git merge -q --ff-only "$TARGET" &&
    { [ ! -d "$STAGE/node_modules" ] ||
      { mv node_modules "$WORK/node_modules.old" && mv "$STAGE/node_modules" node_modules; }; } &&
    start_bot && healthy; then
    rm -rf "$WORK/in-progress" "$WORK/failed" "$WORK/node_modules.old" "$STAGE"
    local note=""
    node scripts/register-commands.js || note=" Chưa đăng ký được slash command, hãy chạy npm run register."
    notify "✅ Đã cập nhật bot lên $LABEL.$note"
    return 0
  fi
  if rollback; then
    fail "bot không khởi động được với bản mới, đã quay về bản cũ."
  else
    echo "$TARGET" >"$WORK/failed"
    notify "🚨 Cập nhật $LABEL lỗi và không quay về được bản cũ. Bot có thể đang dừng, cần vào máy xử lý."
  fi
  return 1
}

case "${1:-}" in
  loop)
    log "Theo dõi nhánh $BRANCH mỗi phút."
    while true; do
      # Tiến trình mới mỗi lần, để script cũng được cập nhật theo.
      bash "$ROOT/scripts/auto-deploy.sh" once
      sleep 60
    done
    ;;
  once | now)
    once "$1"
    exit
    ;;
  *)
    echo "Dùng: bash scripts/auto-deploy.sh loop|once|now"
    exit 2
    ;;
esac
