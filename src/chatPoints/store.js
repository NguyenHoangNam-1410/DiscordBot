"use strict";

// Điểm chat: tổng điểm mỗi người và cấu hình của từng server.
// total gồm cả voice (điểm voice, lưu riêng để xem và gỡ được).
// imported = điểm lần nhập gần nhất từ Tatsu; earned = điểm bot tự cộng từ lần nhập đó.
const { UNICODE_EMOJI, CUSTOM_EMOJI } = require("../utils/emoji");

const SETTING_KEY = "chat_points_config";
// off: tắt · trial: chỉ tính điểm, thành viên chưa thấy · live: mở lệnh và phát role.
const MODES = ["off", "trial", "live"];
const LIMITS = Object.freeze({
  points: 1_000,
  cooldownSeconds: 3_600,
  name: 40,
  rewards: 30,
  channels: 100,
  roles: 25,
  total: 1_000_000_000,
  message: 1_000,
  voiceMinutes: 60,
  voiceDaily: 100_000,
});
const DEFAULT_MESSAGE = "{user} đã đặt chân đến {roleReward}";
const DEFAULTS = Object.freeze({
  mode: "off",
  min: 10,
  max: 20,
  cooldownSeconds: 120,
  name: "Điểm chat",
  emoji: "💬",
  noChannels: [],
  noRoles: [],
  stack: true,
  rewards: [],
  voice: Object.freeze({
    enabled: false,
    points: 5,
    minutes: 5,
    dailyMax: 300,
    countMuted: true,
  }),
  // channelId null = gửi ngay tại kênh thành viên đang chat.
  levelUp: Object.freeze({
    enabled: true,
    channelId: null,
    message: DEFAULT_MESSAGE,
  }),
});
const fail = (message) =>
  Object.assign(new Error(message), { code: "INVALID", httpStatus: 400 });

function normalizeConfig(input) {
  if (!input || typeof input !== "object" || !MODES.includes(input.mode))
    throw fail("Dữ liệu điểm chat không hợp lệ.");
  const integer = (value, min, max, label) => {
    const n = Number(value);
    if (value === "" || value == null || !Number.isInteger(n))
      throw fail(`${label} phải là số nguyên.`);
    if (n < min || n > max)
      throw fail(
        `${label} phải từ ${min.toLocaleString("vi-VN")} tới ${max.toLocaleString("vi-VN")}.`,
      );
    return n;
  };
  const ids = (value, max, label) => {
    const list = [...new Set((Array.isArray(value) ? value : []).map(String))];
    if (list.some((id) => !/^\d{17,20}$/.test(id)))
      throw fail(`${label} không hợp lệ.`);
    if (list.length > max) throw fail(`${label} tối đa ${max}.`);
    return list;
  };
  const min = integer(input.min, 1, LIMITS.points, "Điểm ít nhất");
  const max = integer(input.max, 1, LIMITS.points, "Điểm nhiều nhất");
  if (max < min) throw fail("Điểm nhiều nhất không được nhỏ hơn điểm ít nhất.");
  const name = String(input.name ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > LIMITS.name)
    throw fail(`Tên điểm phải từ 1 tới ${LIMITS.name} ký tự.`);
  const emoji = String(input.emoji ?? "").trim();
  if (emoji && !UNICODE_EMOJI.test(emoji) && !CUSTOM_EMOJI.test(emoji))
    throw fail("Biểu tượng phải là 1 emoji.");
  const rows = Array.isArray(input.rewards) ? input.rewards : [];
  if (rows.length > LIMITS.rewards)
    throw fail(`Tối đa ${LIMITS.rewards} mốc role.`);
  const rewards = rows
    .map((row) => {
      const roleId = String(row?.roleId || "");
      if (!/^\d{17,20}$/.test(roleId)) throw fail("Có mốc chưa chọn role.");
      return {
        roleId,
        points: integer(row.points, 1, LIMITS.total, "Mốc điểm"),
      };
    })
    .sort((a, b) => a.points - b.points);
  if (new Set(rewards.map((row) => row.roleId)).size < rewards.length)
    throw fail("Mỗi role chỉ dùng cho 1 mốc.");
  if (new Set(rewards.map((row) => row.points)).size < rewards.length)
    throw fail("Có 2 mốc trùng số điểm.");
  // Cấu hình lưu từ trước chưa có phần này thì dùng mặc định.
  const levelUp = { ...DEFAULTS.levelUp, ...input.levelUp };
  const message = String(levelUp.message ?? "").trim();
  if (message.length > LIMITS.message)
    throw fail(`Tin lên mốc tối đa ${LIMITS.message} ký tự (kể cả mã emoji).`);
  if (levelUp.enabled && !message) throw fail("Hãy nhập nội dung tin lên mốc.");
  const channelId = levelUp.channelId ? String(levelUp.channelId) : null;
  if (channelId && !/^\d{17,20}$/.test(channelId))
    throw fail("Kênh gửi tin lên mốc không hợp lệ.");
  const voice = { ...DEFAULTS.voice, ...input.voice };
  return {
    mode: input.mode,
    min,
    max,
    cooldownSeconds: integer(
      input.cooldownSeconds,
      0,
      LIMITS.cooldownSeconds,
      "Thời gian chờ",
    ),
    name,
    emoji,
    noChannels: ids(input.noChannels, LIMITS.channels, "Kênh không tính điểm"),
    noRoles: ids(input.noRoles, LIMITS.roles, "Role không tính điểm"),
    stack: input.stack !== false,
    rewards,
    voice: {
      enabled: Boolean(voice.enabled),
      points: integer(voice.points, 1, LIMITS.points, "Điểm voice"),
      minutes: integer(voice.minutes, 1, LIMITS.voiceMinutes, "Số phút voice"),
      dailyMax: integer(
        voice.dailyMax,
        1,
        LIMITS.voiceDaily,
        "Điểm voice tối đa mỗi ngày",
      ),
      countMuted: Boolean(voice.countMuted),
    },
    levelUp: {
      enabled: Boolean(levelUp.enabled),
      channelId,
      message: message || DEFAULT_MESSAGE,
    },
  };
}

function createChatPointsStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_points (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      total INTEGER NOT NULL DEFAULT 0,
      earned INTEGER NOT NULL DEFAULT 0,
      imported INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_chat_points_rank
      ON chat_points(guild_id, total DESC, user_id);
    CREATE TABLE IF NOT EXISTS chat_points_imports (
      guild_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      people INTEGER NOT NULL,
      total INTEGER NOT NULL
    );
  `);
  // Bảng tạo trước khi có điểm voice.
  const columns = new Set(
    db.pragma("table_info(chat_points)").map((column) => column.name),
  );
  for (const [name, type] of [
    ["voice", "INTEGER NOT NULL DEFAULT 0"],
    ["voice_day", "TEXT"],
    ["voice_today", "INTEGER NOT NULL DEFAULT 0"],
  ])
    if (!columns.has(name))
      db.exec(`ALTER TABLE chat_points ADD COLUMN ${name} ${type}`);
  const getSetting = db.prepare(
    "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
  );
  const putSetting = db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  );
  const earnRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,earned,updated_at) VALUES(@guildId,@userId,@points,@points,@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET
    total=total+excluded.total,earned=earned+excluded.earned,updated_at=excluded.updated_at
    RETURNING total`,
  );
  const adjustRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,updated_at) VALUES(@guildId,@userId,MAX(0,@delta),@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET
    total=MIN(${LIMITS.total},MAX(0,total+@delta)),updated_at=@at
    RETURNING total`,
  );
  const getRow = db.prepare(
    "SELECT total, earned, imported, voice FROM chat_points WHERE guild_id=? AND user_id=?",
  );
  const above = db.prepare(
    "SELECT COUNT(*) AS n FROM chat_points WHERE guild_id=? AND total>?",
  );
  const nextAbove = db.prepare(
    "SELECT MIN(total) AS total FROM chat_points WHERE guild_id=? AND total>?",
  );
  const pageRows = db.prepare(
    "SELECT user_id AS userId, total, voice FROM chat_points WHERE guild_id=? AND total>0 ORDER BY total DESC, user_id LIMIT ? OFFSET ?",
  );
  const summaryRow = db.prepare(
    "SELECT COUNT(*) AS people, COALESCE(SUM(total),0) AS total, COALESCE(SUM(earned),0) AS earned, COALESCE(SUM(voice),0) AS voice FROM chat_points WHERE guild_id=? AND total>0",
  );
  const lastImport = db.prepare(
    "SELECT at, people, total FROM chat_points_imports WHERE guild_id=?",
  );

  const voiceToday = db.prepare(
    "SELECT voice_today AS points FROM chat_points WHERE guild_id=? AND user_id=? AND voice_day=?",
  );
  const voiceRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,voice,voice_day,voice_today,updated_at)
    VALUES(@guildId,@userId,@points,@points,@day,@points,@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET total=total+@points,voice=voice+@points,
    voice_today=CASE WHEN voice_day=@day THEN voice_today ELSE 0 END+@points,
    voice_day=@day,updated_at=@at RETURNING total`,
  );
  // Cộng điểm voice, không vượt trần trong ngày (giờ Việt Nam).
  function earnVoice(guildId, userId, points, dailyMax) {
    const [guild, user] = [String(guildId), String(userId)];
    const day = new Date(now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const used = voiceToday.get(guild, user, day)?.points || 0;
    const gained = Math.min(points, dailyMax - used);
    if (gained <= 0) return { gained: 0, total: 0 };
    const { total } = voiceRow.get({
      guildId: guild,
      userId: user,
      points: gained,
      day,
      at: now(),
    });
    return { gained, total };
  }

  const cache = new Map();
  function config(guildId) {
    const key = String(guildId);
    if (cache.has(key)) return cache.get(key);
    let value = { ...DEFAULTS };
    try {
      const saved = getSetting.get(key, SETTING_KEY)?.setting_value;
      if (saved) value = normalizeConfig(JSON.parse(saved));
    } catch {}
    cache.set(key, value);
    return value;
  }
  function setConfig(guildId, input, adminId) {
    const value = normalizeConfig(input);
    putSetting.run(
      String(guildId),
      SETTING_KEY,
      JSON.stringify(value),
      String(adminId),
      now(),
    );
    cache.set(String(guildId), value);
    return value;
  }
  function get(guildId, userId) {
    const row = getRow.get(String(guildId), String(userId));
    if (!row?.total)
      return { total: 0, earned: 0, imported: 0, voice: 0, rank: null };
    return { ...row, rank: above.get(String(guildId), row.total).n + 1 };
  }
  // Người bằng điểm có cùng hạng, giống lúc xem hạng của riêng mình.
  function page(guildId, index, size) {
    const key = String(guildId);
    const rows = pageRows.all(key, size, index * size);
    let rank = 0;
    return rows.map((row, i) => {
      if (!i) rank = above.get(key, row.total).n + 1;
      else if (row.total < rows[i - 1].total) rank = index * size + i + 1;
      return { ...row, rank };
    });
  }
  // Thay toàn bộ bảng điểm bằng số liệu Tatsu, bắt đầu tính lại từ mốc này.
  const replaceAll = db.transaction((guildId, rows) => {
    const at = now();
    db.prepare("DELETE FROM chat_points WHERE guild_id=?").run(guildId);
    const insert = db.prepare(
      "INSERT INTO chat_points(guild_id,user_id,total,imported,updated_at) VALUES(?,?,?,?,?)",
    );
    let total = 0;
    for (const { userId, score } of rows) {
      insert.run(guildId, userId, score, score, at);
      total += score;
    }
    db.prepare(
      "INSERT OR REPLACE INTO chat_points_imports VALUES(?,?,?,?)",
    ).run(guildId, at, rows.length, total);
  });

  return {
    config,
    setConfig,
    get,
    // Điểm của người ngay trên, null = đang đứng đầu.
    nextAbove: (guildId, total) => nextAbove.get(String(guildId), total).total,
    page,
    earn: (guildId, userId, points) =>
      earnRow.get({
        guildId: String(guildId),
        userId: String(userId),
        points,
        at: now(),
      }).total,
    earnVoice,
    // Gỡ toàn bộ điểm voice khỏi tổng; giữ số đã cộng hôm nay để không cộng lại quá trần.
    clearVoice: (guildId) =>
      db
        .prepare(
          "UPDATE chat_points SET total=MAX(0,total-voice),voice=0 WHERE guild_id=? AND voice>0",
        )
        .run(String(guildId)).changes,
    adjust: (guildId, userId, delta) =>
      adjustRow.get({
        guildId: String(guildId),
        userId: String(userId),
        delta,
        at: now(),
      }).total,
    summary: (guildId) => ({
      ...summaryRow.get(String(guildId)),
      lastImport: lastImport.get(String(guildId)) || null,
    }),
    replaceAll: (guildId, rows) => replaceAll(String(guildId), rows),
    baseline: (guildId) =>
      db
        .prepare(
          "SELECT user_id AS userId, imported, earned FROM chat_points WHERE guild_id=?",
        )
        .all(String(guildId)),
  };
}

module.exports = {
  createChatPointsStore,
  normalizeConfig,
  LIMITS,
  MODES,
  fail,
};
