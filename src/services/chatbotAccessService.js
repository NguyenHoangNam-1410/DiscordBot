"use strict";

// Server nào được dùng khóa AI trong .env (khóa của chủ bot), và trần lượt hỏi của cả server.
//   home    server chính (GUILD_ID): luôn dùng được, tự chỉnh model, không có trần
//   shared  server chủ bot cho phép: có trần ngày/tháng, dùng model của server chính
//   off     còn lại, kể cả server vừa mời bot: chatbot tắt
const { db } = require("../db");

const LIMITS = Object.freeze({ daily: [1, 10_000], monthly: [1, 200_000] });
const DEFAULTS = Object.freeze({ daily: 50, monthly: 1000 });
// Các mục quyết định chi phí: server ngoài server chính không tự chỉnh.
const LOCKED_KEYS = new Set([
  "CHATBOT_PROVIDER",
  "OPENAI_MODEL",
  "CHATBOT_MAX_TOKENS",
  "CHATBOT_RETRY_DELAY_MS",
  "CHATBOT_GOOGLE_SEARCH",
]);
const LOCKED_TEXT =
  "Mục này do chủ bot quản lý vì server đang dùng chung khóa AI.";

db.exec(`
  CREATE TABLE IF NOT EXISTS chatbot_access (
    guild_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL,
    daily INTEGER NOT NULL,
    monthly INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chatbot_guild_usage (
    guild_id TEXT NOT NULL,
    day_key TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, day_key)
  );
`);
const sql = {
  get: db.prepare("SELECT * FROM chatbot_access WHERE guild_id=?"),
  set: db.prepare(
    `INSERT INTO chatbot_access VALUES(?,?,?,?,?,?)
    ON CONFLICT(guild_id) DO UPDATE SET enabled=excluded.enabled,daily=excluded.daily,
    monthly=excluded.monthly,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  ),
  used: db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN day_key=@day THEN used END),0) day, COALESCE(SUM(used),0) month
    FROM chatbot_guild_usage WHERE guild_id=@guildId AND day_key LIKE @month`,
  ),
  add: db.prepare(
    `INSERT INTO chatbot_guild_usage VALUES(?,?,1)
    ON CONFLICT(guild_id,day_key) DO UPDATE SET used=used+1`,
  ),
  back: db.prepare(
    "UPDATE chatbot_guild_usage SET used=MAX(0,used-1) WHERE guild_id=? AND day_key=?",
  ),
  prune: db.prepare("DELETE FROM chatbot_guild_usage WHERE day_key<?"),
};

// Ngày theo giờ Việt Nam, dạng 2026-12-22.
const dayKey = (now) =>
  new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
const homeId = () => String(process.env.GUILD_ID || "").trim();

function settings(guildId) {
  const row = sql.get.get(String(guildId));
  return {
    enabled: Boolean(row?.enabled),
    daily: row?.daily ?? DEFAULTS.daily,
    monthly: row?.monthly ?? DEFAULTS.monthly,
  };
}
function level(guildId) {
  if (!guildId) return "off";
  if (String(guildId) === homeId()) return "home";
  return settings(guildId).enabled ? "shared" : "off";
}
// Server có cấu hình model đang áp dụng cho guildId (chưa đặt GUILD_ID thì là mặc định của bot).
const configGuild = (guildId) =>
  level(guildId) === "shared" ? homeId() : guildId;
const isLocked = (guildId, key) =>
  LOCKED_KEYS.has(key) && level(guildId) !== "home";

function set(guildId, input, userId, now = Date.now()) {
  const fail = (message) =>
    Object.assign(new Error(message), { httpStatus: 400 });
  if (String(guildId) === homeId())
    throw fail("Server chính luôn được dùng chatbot.");
  const whole = (key, label) => {
    const value = Number(input?.[key]);
    const [min, max] = LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max)
      throw fail(
        `${label} phải từ ${min} đến ${max.toLocaleString("vi-VN")} lượt.`,
      );
    return value;
  };
  const daily = whole("daily", "Trần mỗi ngày");
  const monthly = whole("monthly", "Trần mỗi tháng");
  if (daily > monthly)
    throw fail("Trần mỗi ngày không được lớn hơn trần mỗi tháng.");
  sql.set.run(
    String(guildId),
    input.enabled === true ? 1 : 0,
    daily,
    monthly,
    String(userId),
    now,
  );
  return settings(guildId);
}
function usage(guildId, now = Date.now()) {
  const day = dayKey(now);
  return sql.used.get({
    guildId: String(guildId),
    day,
    month: day.slice(0, 8) + "%",
  });
}
// null = còn lượt; "day" hoặc "month" = đã chạm trần.
function exhausted(guildId, now = Date.now()) {
  if (level(guildId) !== "shared") return null;
  const { daily, monthly } = settings(guildId);
  const used = usage(guildId, now);
  if (used.month >= monthly) return "month";
  return used.day >= daily ? "day" : null;
}
let pruned = "";
function consume(guildId, now = Date.now()) {
  const day = dayKey(now);
  sql.add.run(String(guildId), day);
  // Chỉ cần tháng này; giữ khoảng 1 năm để tra lại.
  if (pruned !== day) {
    pruned = day;
    sql.prune.run(dayKey(now - 400 * 86_400_000));
  }
}
const refund = (guildId, now = Date.now()) =>
  sql.back.run(String(guildId), dayKey(now));

module.exports = {
  LIMITS,
  LOCKED_KEYS,
  LOCKED_TEXT,
  level,
  settings,
  set,
  configGuild,
  isLocked,
  usage,
  exhausted,
  consume,
  refund,
};
