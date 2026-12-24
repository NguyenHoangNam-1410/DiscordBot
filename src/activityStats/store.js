"use strict";

// Thống kê hoạt động: số tin nhắn, reaction và thời gian ở voice, gom theo giờ (giờ Việt Nam),
// kênh và người dùng. Không lưu nội dung tin. Giữ RETENTION_DAYS ngày.
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const VN_OFFSET_MS = 7 * HOUR_MS;
const RETENTION_DAYS = 180;
const METRICS = Object.freeze(["chat", "react", "voice"]);

const vnDay = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
const vnHour = (ms) => new Date(ms + VN_OFFSET_MS).getUTCHours();
const addDays = (day, n) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
const weekdayOf = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Thứ Hai

const COLUMN = { chat: "messages", react: "reactions", voice: "voice_ms" };

function createActivityStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_hourly (
      guild_id TEXT NOT NULL,
      day TEXT NOT NULL,
      hour INTEGER NOT NULL,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      messages INTEGER NOT NULL DEFAULT 0,
      reactions INTEGER NOT NULL DEFAULT 0,
      voice_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, day, hour, channel_id, user_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS activity_past_messages (
      guild_id TEXT NOT NULL,
      day TEXT NOT NULL,
      messages INTEGER NOT NULL,
      PRIMARY KEY (guild_id, day)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_hourly(guild_id, user_id, day);
  `);
  const upsert = db.prepare(`
    INSERT INTO activity_hourly (guild_id, day, hour, channel_id, user_id, messages, reactions, voice_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, day, hour, channel_id, user_id) DO UPDATE SET
      messages=messages+excluded.messages,
      reactions=reactions+excluded.reactions,
      voice_ms=voice_ms+excluded.voice_ms`);

  // rows: [{guildId, day, hour, channelId, userId, messages, reactions, voiceMs}]
  const write = db.transaction((rows) => {
    for (const row of rows)
      upsert.run(
        String(row.guildId),
        row.day,
        row.hour,
        String(row.channelId),
        String(row.userId),
        row.messages || 0,
        row.reactions || 0,
        Math.round(row.voiceMs || 0),
      );
  });

  const scope = (channelId) => (channelId ? " AND channel_id=?" : "");
  const args = (guildId, from, to, channelId) =>
    channelId
      ? [String(guildId), from, to, String(channelId)]
      : [String(guildId), from, to];

  // Mỗi ngày: số người hoạt động (chung và theo loại) cùng tổng số lượng.
  function daily(guildId, from, to, channelId = null) {
    return db
      .prepare(
        `SELECT day,
          COUNT(DISTINCT user_id) AS users,
          COUNT(DISTINCT CASE WHEN messages>0 THEN user_id END) AS chatUsers,
          COUNT(DISTINCT CASE WHEN reactions>0 THEN user_id END) AS reactUsers,
          COUNT(DISTINCT CASE WHEN voice_ms>0 THEN user_id END) AS voiceUsers,
          SUM(messages) AS messages, SUM(reactions) AS reactions, SUM(voice_ms) AS voiceMs
        FROM activity_hourly WHERE guild_id=? AND day>=? AND day<=?${scope(channelId)}
        GROUP BY day ORDER BY day`,
      )
      .all(...args(guildId, from, to, channelId));
  }
  // Số người khác nhau trong cả khoảng (không cộng dồn theo ngày).
  function distinctUsers(guildId, from, to, channelId = null) {
    return (
      db
        .prepare(
          `SELECT COUNT(DISTINCT user_id) AS users,
            COUNT(DISTINCT CASE WHEN messages>0 THEN user_id END) AS chatUsers,
            COUNT(DISTINCT CASE WHEN reactions>0 THEN user_id END) AS reactUsers,
            COUNT(DISTINCT CASE WHEN voice_ms>0 THEN user_id END) AS voiceUsers
          FROM activity_hourly WHERE guild_id=? AND day>=? AND day<=?${scope(channelId)}`,
        )
        .get(...args(guildId, from, to, channelId)) || {}
    );
  }
  function totals(guildId, from, to, channelId = null) {
    return db
      .prepare(
        `SELECT COALESCE(SUM(messages),0) AS messages, COALESCE(SUM(reactions),0) AS reactions,
            COALESCE(SUM(voice_ms),0) AS voiceMs
          FROM activity_hourly WHERE guild_id=? AND day>=? AND day<=?${scope(channelId)}`,
      )
      .get(...args(guildId, from, to, channelId));
  }
  function topUsers(guildId, from, to, metric, limit = 10, channelId = null) {
    const column = COLUMN[metric];
    if (!column) return [];
    return db
      .prepare(
        `SELECT user_id AS userId, SUM(messages) AS messages, SUM(reactions) AS reactions,
          SUM(voice_ms) AS voiceMs, COUNT(DISTINCT day) AS activeDays
        FROM activity_hourly WHERE guild_id=? AND day>=? AND day<=?${scope(channelId)}
        GROUP BY user_id HAVING SUM(${column})>0 ORDER BY SUM(${column}) DESC, user_id LIMIT ?`,
      )
      .all(...args(guildId, from, to, channelId), limit);
  }
  // Ma trận kênh × giờ: các kênh nhiều nhất theo thước đo.
  function channelHours(guildId, from, to, metric, limit = 15) {
    const column = COLUMN[metric];
    if (!column) return [];
    const top = db
      .prepare(
        `SELECT channel_id AS channelId, SUM(${column}) AS total FROM activity_hourly
        WHERE guild_id=? AND day>=? AND day<=? GROUP BY channel_id HAVING SUM(${column})>0
        ORDER BY total DESC, channel_id LIMIT ?`,
      )
      .all(String(guildId), from, to, limit);
    if (!top.length) return [];
    const query = db.prepare(
      `SELECT hour, SUM(${column}) AS value FROM activity_hourly
      WHERE guild_id=? AND day>=? AND day<=? AND channel_id=? GROUP BY hour`,
    );
    return top.map((channel) => {
      const cells = Array(24).fill(0);
      for (const row of query.all(String(guildId), from, to, channel.channelId))
        cells[row.hour] = row.value;
      return {
        channelId: channel.channelId,
        total: channel.total,
        hours: cells,
      };
    });
  }
  // Ma trận thứ × giờ (Thứ Hai = 0), toàn server hoặc một kênh.
  function weekHours(guildId, from, to, metric, channelId = null) {
    const column = COLUMN[metric];
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    if (!column) return grid;
    const rows = db
      .prepare(
        `SELECT day, hour, SUM(${column}) AS value FROM activity_hourly
        WHERE guild_id=? AND day>=? AND day<=?${scope(channelId)} GROUP BY day, hour`,
      )
      .all(...args(guildId, from, to, channelId));
    for (const row of rows) grid[weekdayOf(row.day)][row.hour] += row.value;
    return grid;
  }
  function firstDay(guildId) {
    return (
      db
        .prepare("SELECT MIN(day) AS d FROM activity_hourly WHERE guild_id=?")
        .get(String(guildId))?.d || null
    );
  }
  function channelsSeen(guildId, from, to) {
    return db
      .prepare(
        `SELECT channel_id AS channelId, SUM(messages) AS messages, SUM(reactions) AS reactions,
          SUM(voice_ms) AS voiceMs FROM activity_hourly
        WHERE guild_id=? AND day>=? AND day<=? GROUP BY channel_id`,
      )
      .all(String(guildId), from, to);
  }
  // Tổng tin mỗi ngày lấy từ Discord cho những ngày bot chưa ghi (xem history.js).
  function savePastMessages(guildId, day, messages) {
    db.prepare(
      `INSERT INTO activity_past_messages (guild_id, day, messages) VALUES (?, ?, ?)
      ON CONFLICT(guild_id, day) DO UPDATE SET messages=excluded.messages`,
    ).run(String(guildId), day, messages);
  }
  function pastMessages(guildId, from, to) {
    return db
      .prepare(
        "SELECT day, messages FROM activity_past_messages WHERE guild_id=? AND day>=? AND day<=? ORDER BY day",
      )
      .all(String(guildId), from, to);
  }
  function prune(at = now()) {
    db.prepare("DELETE FROM activity_past_messages WHERE day<?").run(
      addDays(vnDay(at), -RETENTION_DAYS),
    );
    return db
      .prepare("DELETE FROM activity_hourly WHERE day<?")
      .run(addDays(vnDay(at), -RETENTION_DAYS)).changes;
  }

  return {
    write,
    daily,
    distinctUsers,
    totals,
    topUsers,
    channelHours,
    weekHours,
    channelsSeen,
    firstDay,
    savePastMessages,
    pastMessages,
    prune,
  };
}

module.exports = {
  createActivityStore,
  vnDay,
  vnHour,
  addDays,
  weekdayOf,
  METRICS,
  RETENTION_DAYS,
  DAY_MS,
  HOUR_MS,
};
