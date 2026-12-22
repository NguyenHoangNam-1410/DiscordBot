"use strict";

// Báo cáo sử dụng chatbot cho trang Thống kê → Chatbot trên admin web.
// Nguồn: chatbot_requests (mỗi lần gọi API, do chatbotUsageService ghi; không có nội dung chat)
// và chatbot_usage (lượt hỏi trong ngày của từng người).
const DAY = 86_400_000;
const VN_OFFSET = 7 * 3_600_000;
const MAX_DAYS = 400;
const RANGES = Object.freeze({
  today: { label: "Hôm nay", days: 1 },
  "7d": { label: "7 ngày", days: 7 },
  "30d": { label: "30 ngày", days: 30 },
  "90d": { label: "90 ngày", days: 90 },
  all: { label: "Toàn bộ", days: null },
});
const vnDay = (at) => new Date(at + VN_OFFSET).toISOString().slice(0, 10);
const startOf = (day) => Date.parse(day + "T00:00:00+07:00");
const invalid = (message) =>
  Object.assign(new Error(message), { code: "INVALID" });

// Chi phí mỗi lần gọi: số API báo nếu có, không thì ước tính theo đơn giá admin đặt; NULL = chưa rõ.
const COST = "COALESCE(reported_cost_usd,estimated_cost_usd)";
const LOCAL = `(started_at+${VN_OFFSET})/1000`;
const SUMS = `COUNT(*) calls,COUNT(DISTINCT turn_id) turns,
  SUM(status='success') successful,SUM(status='failed') failed,
  SUM(is_fallback) fallbacks,
  COALESCE(SUM(input_tokens),0) input,COALESCE(SUM(output_tokens),0) output,
  COALESCE(SUM(total_tokens),0) tokens,
  SUM(${COST}) cost,SUM(status='success' AND ${COST} IS NULL) missingCost`;

function createChatbotReport({ db, dailyLimit, now = Date.now }) {
  function errorLabel(status) {
    if (status == null) return "Hết giờ hoặc mất kết nối";
    if (status === 429) return "Quá giới hạn (429)";
    if (status === 401 || status === 403) return `Sai khóa API (${status})`;
    if (status >= 500) return `Lỗi nhà cung cấp (${status})`;
    if (status >= 200 && status < 300) return "Trả lời không hợp lệ";
    return `Yêu cầu bị từ chối (${status})`;
  }
  function report(
    guildId,
    { range = "30d", model = null, userId = null } = {},
  ) {
    const preset = Object.hasOwn(RANGES, range) ? RANGES[range] : null;
    if (!preset) throw invalid("Khoảng thời gian không hợp lệ.");
    if (userId && !/^\d{17,20}$/.test(userId))
      throw invalid("Mã người dùng không hợp lệ.");
    const guild = String(guildId);
    const at = now();
    const today = vnDay(at);
    const first = db
      .prepare(
        "SELECT MIN(started_at) at FROM chatbot_requests WHERE guild_id=?",
      )
      .get(guild).at;
    const since = first == null ? null : vnDay(first);
    // Toàn bộ: từ ngày đầu có dữ liệu (tối thiểu 7 ngày để biểu đồ không trống).
    const days =
      preset.days ??
      Math.min(
        MAX_DAYS,
        Math.max(
          7,
          since ? Math.round((startOf(today) - startOf(since)) / DAY) + 1 : 7,
        ),
      );
    const start = startOf(today) - (days - 1) * DAY;
    const period = "guild_id=? AND started_at>=? AND started_at<=?";
    const periodArgs = [guild, start, at];
    const where =
      period + (model ? " AND model=?" : "") + (userId ? " AND user_id=?" : "");
    const args = [...periodArgs];
    if (model) args.push(String(model));
    if (userId) args.push(String(userId));

    const totals = db
      .prepare(
        `SELECT ${SUMS},COUNT(DISTINCT user_id) users,
        COALESCE(SUM(cached_tokens),0) cached,
        COALESCE(SUM(search_enabled),0) searchCalls,
        SUM(CASE WHEN reported_cost_usd IS NULL THEN estimated_cost_usd END) estimatedCost,
        AVG(CASE WHEN status='success' AND kind<>'moderation' THEN completed_at-started_at END) latencyMs
        FROM chatbot_requests WHERE ${where}`,
      )
      .get(...args);
    for (const key of ["successful", "failed", "fallbacks", "missingCost"])
      totals[key] = totals[key] || 0;

    const byDay = new Map(
      db
        .prepare(
          `SELECT date(${LOCAL},'unixepoch') day,${SUMS},COUNT(DISTINCT user_id) users
          FROM chatbot_requests WHERE ${where} GROUP BY day`,
        )
        .all(...args)
        .map((row) => [row.day, row]),
    );
    const series = Array.from({ length: days }, (_, index) => {
      const day = vnDay(start + index * DAY);
      const row = byDay.get(day) || {};
      return {
        day,
        turns: row.turns || 0,
        users: row.users || 0,
        failed: row.failed || 0,
        input: row.input || 0,
        output: row.output || 0,
        cost: row.cost ?? null,
      };
    });

    // Hàng 0 = thứ Hai. Một câu hỏi chỉ tính một lần dù gọi API nhiều lần.
    const week = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const row of db
      .prepare(
        `SELECT CAST(strftime('%w',${LOCAL},'unixepoch') AS INTEGER) weekday,
        CAST(strftime('%H',${LOCAL},'unixepoch') AS INTEGER) hour,COUNT(*) turns
        FROM (SELECT MIN(started_at) started_at FROM chatbot_requests WHERE ${where} GROUP BY turn_id)
        GROUP BY weekday,hour`,
      )
      .all(...args))
      week[(row.weekday + 6) % 7][row.hour] = row.turns;

    const models = db
      .prepare(
        `SELECT provider,model,kind,${SUMS} FROM chatbot_requests WHERE ${where}
        GROUP BY provider,model,kind ORDER BY calls DESC,model LIMIT 30`,
      )
      .all(...args);
    const users = db
      .prepare(
        `SELECT user_id userId,${SUMS} FROM chatbot_requests WHERE ${where}
        GROUP BY user_id ORDER BY turns DESC,tokens DESC,user_id LIMIT 10`,
      )
      .all(...args);
    const errors = new Map();
    for (const row of db
      .prepare(
        `SELECT http_status status,COUNT(*) count FROM chatbot_requests
        WHERE ${where} AND status='failed' GROUP BY http_status ORDER BY count DESC`,
      )
      .all(...args)) {
      const label = errorLabel(row.status);
      errors.set(label, (errors.get(label) || 0) + row.count);
    }

    // Lượt trong ngày: không phụ thuộc bộ lọc, để biết giới hạn hiện tại có đủ không.
    const limit = dailyLimit(guild);
    const quota = db
      .prepare(
        `SELECT COALESCE(SUM(used),0) used,COALESCE(SUM(used>=?),0) exhausted
        FROM chatbot_usage WHERE guild_id=? AND day_key=? AND used>0`,
      )
      .get(limit, guild, today);

    return {
      range: { key: range, label: preset.label, from: vnDay(start), to: today },
      since,
      model: model || null,
      userId: userId || null,
      totals,
      series,
      week,
      models,
      modelOptions: db
        .prepare(
          `SELECT DISTINCT model FROM chatbot_requests WHERE ${period} ORDER BY model LIMIT 100`,
        )
        .all(...periodArgs)
        .map((row) => row.model),
      users,
      errors: [...errors].map(([label, count]) => ({ label, count })),
      quota: { ...quota, limit },
    };
  }
  return { report };
}

module.exports = { createChatbotReport, RANGES };
