"use strict";

// Thống kê emoji/sticker. Chỉ lưu số đếm theo ngày (giờ Việt Nam), không lưu nội dung tin.
// Khóa: "u:<emoji unicode>", "c:<id emoji tùy chỉnh>", "s:<id sticker>".
// Nguồn: message (emoji trong tin), reaction (thả cảm xúc), sticker (gửi sticker).
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
// Sau thời gian này bỏ dấu reaction: gỡ reaction cũ hơn không còn trừ số đếm.
const MARK_RETENTION_MS = 30 * DAY_MS;
const SOURCES = Object.freeze(["message", "reaction", "sticker"]);
const KINDS = Object.freeze(["unicode", "static", "animated"]);
const TYPES = Object.freeze(["emoji", "sticker"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^(?:u:.{1,64}|[cs]:\d{17,20})$/su;

const vnDay = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
const typeOf = (key) => (String(key).startsWith("s:") ? "sticker" : "emoji");

function createEmojiStatsStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS emoji_usage (
      guild_id TEXT NOT NULL,
      emoji_key TEXT NOT NULL,
      day TEXT NOT NULL,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      uses INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, emoji_key, day, user_id, source)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_emoji_usage_day ON emoji_usage(guild_id, day);
    CREATE INDEX IF NOT EXISTS idx_emoji_usage_user ON emoji_usage(guild_id, user_id, day);
    CREATE TABLE IF NOT EXISTS emoji_catalog (
      emoji_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS emoji_reaction_marks (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji_key TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      day TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji_key)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_emoji_marks_created ON emoji_reaction_marks(created_at);
  `);
  const upsertCatalog = db.prepare(`
    INSERT INTO emoji_catalog (emoji_key, name, kind, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(emoji_key) DO UPDATE SET name=excluded.name, kind=excluded.kind, updated_at=excluded.updated_at
    WHERE emoji_catalog.name<>excluded.name OR emoji_catalog.kind<>excluded.kind`);
  const bump = db.prepare(`
    INSERT INTO emoji_usage (guild_id, emoji_key, day, user_id, source, uses) VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(guild_id, emoji_key, day, user_id, source) DO UPDATE SET uses=uses+1`);
  const drop = db.prepare(`
    UPDATE emoji_usage SET uses=uses-1
    WHERE guild_id=? AND emoji_key=? AND day=? AND user_id=? AND source='reaction' AND uses>0`);
  const clean = db.prepare(
    "DELETE FROM emoji_usage WHERE guild_id=? AND emoji_key=? AND day=? AND user_id=? AND uses<=0",
  );
  const addMark = db.prepare(`
    INSERT OR IGNORE INTO emoji_reaction_marks (message_id, user_id, emoji_key, guild_id, day, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const marksOf = db.prepare(
    "SELECT * FROM emoji_reaction_marks WHERE message_id=? AND (? IS NULL OR user_id=?) AND (? IS NULL OR emoji_key=?)",
  );
  const delMark = db.prepare(
    "DELETE FROM emoji_reaction_marks WHERE message_id=? AND user_id=? AND emoji_key=?",
  );

  function valid(item) {
    return (
      item &&
      KEY.test(String(item.key)) &&
      KINDS.includes(item.kind) &&
      typeof item.name === "string"
    );
  }
  function catalog(item, at) {
    upsertCatalog.run(item.key, item.name.slice(0, 64), item.kind, at);
  }

  // Một tin nhắn: mỗi emoji/sticker khác nhau tính 1 lượt (không nhân theo số lần lặp).
  const record = db.transaction((guildId, userId, items, source, at) => {
    let count = 0;
    for (const item of items) {
      if (!valid(item)) continue;
      catalog(item, at);
      bump.run(String(guildId), item.key, vnDay(at), String(userId), source);
      count++;
    }
    return count;
  });
  function recordMessage(guildId, userId, items, at = now()) {
    const emojis = items.filter((item) => typeOf(item.key) === "emoji");
    const stickers = items.filter((item) => typeOf(item.key) === "sticker");
    return (
      record(guildId, userId, emojis, "message", at) +
      record(guildId, userId, stickers, "sticker", at)
    );
  }

  // Thả reaction: chỉ tính một lần cho mỗi (tin, người, emoji) dù thả/gỡ nhiều lần.
  const addReaction = db.transaction(
    (guildId, messageId, userId, item, at = now()) => {
      if (!valid(item) || typeOf(item.key) !== "emoji") return false;
      const day = vnDay(at);
      const added = addMark.run(
        String(messageId),
        String(userId),
        item.key,
        String(guildId),
        day,
        at,
      ).changes;
      if (!added) return false;
      catalog(item, at);
      bump.run(String(guildId), item.key, day, String(userId), "reaction");
      return true;
    },
  );
  function undo(mark) {
    delMark.run(mark.message_id, mark.user_id, mark.emoji_key);
    drop.run(mark.guild_id, mark.emoji_key, mark.day, mark.user_id);
    clean.run(mark.guild_id, mark.emoji_key, mark.day, mark.user_id);
  }
  // Gỡ reaction: trừ đúng ngày đã cộng. userId/key null = gỡ tất cả (xóa hết reaction).
  const removeReactions = db.transaction(
    (messageId, { userId = null, key = null } = {}) => {
      const marks = marksOf.all(String(messageId), userId, userId, key, key);
      for (const mark of marks) undo(mark);
      return marks.length;
    },
  );
  function prune(at = now()) {
    return db
      .prepare("DELETE FROM emoji_reaction_marks WHERE created_at<?")
      .run(at - MARK_RETENTION_MS).changes;
  }

  // Điều kiện lọc chung cho truy vấn: khoảng ngày, loại, kiểu emoji, nguồn, người, emoji.
  function where(guildId, filter = {}) {
    const parts = ["u.guild_id=?"];
    const args = [String(guildId)];
    const add = (sql, value) => {
      if (!value) return;
      parts.push(sql);
      args.push(String(value));
    };
    add("u.day>=?", filter.from);
    add("u.day<=?", filter.to);
    if (filter.type === "sticker") parts.push("u.emoji_key LIKE 's:%'");
    else if (filter.type === "emoji") parts.push("u.emoji_key NOT LIKE 's:%'");
    add("COALESCE(c.kind, 'unicode')=?", filter.kind);
    add("u.source=?", filter.source);
    add("u.user_id=?", filter.userId);
    add("u.emoji_key=?", filter.key);
    return { sql: parts.join(" AND "), args };
  }
  const FROM =
    "FROM emoji_usage u LEFT JOIN emoji_catalog c ON c.emoji_key=u.emoji_key";

  // Mọi emoji đã dùng trong khoảng lọc, kèm tách theo nguồn và số người dùng.
  function ranking(guildId, filter) {
    const w = where(guildId, filter);
    return db
      .prepare(
        `SELECT u.emoji_key AS key, COALESCE(c.name, u.emoji_key) AS name, COALESCE(c.kind, 'unicode') AS kind,
          SUM(u.uses) AS uses,
          SUM(CASE WHEN u.source='message' THEN u.uses ELSE 0 END) AS messages,
          SUM(CASE WHEN u.source='reaction' THEN u.uses ELSE 0 END) AS reactions,
          SUM(CASE WHEN u.source='sticker' THEN u.uses ELSE 0 END) AS stickers,
          COUNT(DISTINCT u.user_id) AS users, MAX(u.day) AS lastDay
        ${FROM} WHERE ${w.sql} GROUP BY u.emoji_key HAVING SUM(u.uses)>0`,
      )
      .all(...w.args);
  }
  function topUsers(guildId, filter, limit = 10) {
    const w = where(guildId, filter);
    return db
      .prepare(
        `SELECT u.user_id AS userId, SUM(u.uses) AS uses, COUNT(DISTINCT u.emoji_key) AS distinct_
        ${FROM} WHERE ${w.sql} GROUP BY u.user_id HAVING SUM(u.uses)>0
        ORDER BY uses DESC, u.user_id LIMIT ?`,
      )
      .all(...w.args, limit)
      .map(({ distinct_, ...row }) => ({ ...row, distinct: distinct_ }));
  }
  // Theo ngày, tách theo kiểu (unicode/tĩnh/động) để vẽ cột chồng.
  function daily(guildId, filter) {
    const w = where(guildId, filter);
    return db
      .prepare(
        `SELECT u.day AS day, COALESCE(c.kind, 'unicode') AS kind, SUM(u.uses) AS uses
        ${FROM} WHERE ${w.sql} GROUP BY u.day, kind ORDER BY u.day`,
      )
      .all(...w.args);
  }
  function userCount(guildId, filter) {
    const w = where(guildId, filter);
    return db
      .prepare(
        `SELECT COUNT(DISTINCT u.user_id) AS n ${FROM} WHERE ${w.sql} AND u.uses>0`,
      )
      .get(...w.args).n;
  }
  function firstDay(guildId) {
    return (
      db
        .prepare("SELECT MIN(day) AS day FROM emoji_usage WHERE guild_id=?")
        .get(String(guildId))?.day || null
    );
  }

  return {
    recordMessage,
    addReaction,
    removeReactions,
    prune,
    ranking,
    topUsers,
    daily,
    userCount,
    firstDay,
  };
}

module.exports = {
  createEmojiStatsStore,
  vnDay,
  typeOf,
  DAY,
  DAY_MS,
  SOURCES,
  KINDS,
  TYPES,
  MARK_RETENTION_MS,
};
