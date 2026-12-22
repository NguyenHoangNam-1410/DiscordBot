"use strict";

// Thống kê thành viên: chụp tổng thành viên mỗi ngày + ghi từng lượt vào/rời.
// Không lưu mã người dùng: chỉ lưu thời điểm, tuổi tài khoản lúc vào, thời gian ở lại và lý do rời.
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const CAUSES = Object.freeze(["self", "kick", "ban"]);

const vnDay = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(`${day}T00:00:00Z`) - VN_OFFSET_MS;
const addDays = (day, n) => vnDay(dayStart(day) + n * DAY_MS + DAY_MS / 2);

function createMemberStatsStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_snapshots (
      guild_id TEXT NOT NULL,
      day TEXT NOT NULL,
      total INTEGER NOT NULL,
      bots INTEGER,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, day)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS member_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      type TEXT NOT NULL,
      day TEXT NOT NULL,
      at INTEGER NOT NULL,
      is_bot INTEGER NOT NULL DEFAULT 0,
      account_age_ms INTEGER,
      tenure_ms INTEGER,
      cause TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_member_events_day ON member_events(guild_id, day);
  `);
  const putSnapshot = db.prepare(`
    INSERT INTO member_snapshots (guild_id, day, total, bots, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, day) DO UPDATE SET total=excluded.total,
      bots=COALESCE(excluded.bots, member_snapshots.bots), updated_at=excluded.updated_at`);
  const insertEvent = db.prepare(`
    INSERT INTO member_events (guild_id, type, day, at, is_bot, account_age_ms, tenure_ms, cause)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const setCause = db.prepare(
    "UPDATE member_events SET cause=? WHERE id=? AND type='leave'",
  );

  function snapshot(guildId, total, { bots = null, at = now() } = {}) {
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const botCount =
      bots == null ? null : Math.max(0, Math.min(count, Math.floor(bots)));
    putSnapshot.run(String(guildId), vnDay(at), count, botCount, at);
  }
  function addJoin(guildId, { at = now(), bot = false, accountAgeMs = null }) {
    return Number(
      insertEvent.run(
        String(guildId),
        "join",
        vnDay(at),
        at,
        bot ? 1 : 0,
        accountAgeMs == null ? null : Math.max(0, Math.floor(accountAgeMs)),
        null,
        null,
      ).lastInsertRowid,
    );
  }
  function addLeave(
    guildId,
    { at = now(), bot = false, tenureMs = null, cause = null },
  ) {
    return Number(
      insertEvent.run(
        String(guildId),
        "leave",
        vnDay(at),
        at,
        bot ? 1 : 0,
        null,
        tenureMs == null ? null : Math.max(0, Math.floor(tenureMs)),
        CAUSES.includes(cause) ? cause : null,
      ).lastInsertRowid,
    );
  }
  function markCause(id, cause) {
    if (CAUSES.includes(cause)) setCause.run(cause, id);
  }

  function snapshots(guildId, from, to) {
    return db
      .prepare(
        "SELECT day, total, bots FROM member_snapshots WHERE guild_id=? AND day>=? AND day<=? ORDER BY day",
      )
      .all(String(guildId), from, to);
  }
  function snapshotBefore(guildId, day) {
    return (
      db
        .prepare(
          "SELECT day, total, bots FROM member_snapshots WHERE guild_id=? AND day<? ORDER BY day DESC LIMIT 1",
        )
        .get(String(guildId), day) || null
    );
  }
  function daily(guildId, from, to) {
    return db
      .prepare(
        `SELECT day,
          SUM(type='join') AS joins, SUM(type='leave') AS leaves,
          SUM(type='join' AND is_bot=1) AS botJoins, SUM(type='leave' AND is_bot=1) AS botLeaves,
          SUM(type='leave' AND cause='kick') AS kicks, SUM(type='leave' AND cause='ban') AS bans
        FROM member_events WHERE guild_id=? AND day>=? AND day<=? GROUP BY day ORDER BY day`,
      )
      .all(String(guildId), from, to);
  }
  // Mẫu để tính biểu đồ phân bố (không gồm bot).
  function joinAges(guildId, from, to) {
    return db
      .prepare(
        "SELECT account_age_ms AS v FROM member_events WHERE guild_id=? AND type='join' AND is_bot=0 AND account_age_ms IS NOT NULL AND day>=? AND day<=?",
      )
      .all(String(guildId), from, to)
      .map((row) => row.v);
  }
  function leaveTenures(guildId, from, to) {
    return db
      .prepare(
        "SELECT tenure_ms AS v FROM member_events WHERE guild_id=? AND type='leave' AND is_bot=0 AND tenure_ms IS NOT NULL AND day>=? AND day<=?",
      )
      .all(String(guildId), from, to)
      .map((row) => row.v);
  }
  function leaveCauses(guildId, from, to) {
    return db
      .prepare(
        "SELECT COALESCE(cause,'self') AS cause, COUNT(*) AS n FROM member_events WHERE guild_id=? AND type='leave' AND is_bot=0 AND day>=? AND day<=? GROUP BY 1",
      )
      .all(String(guildId), from, to);
  }
  function firstDay(guildId) {
    const a = db
      .prepare("SELECT MIN(day) AS d FROM member_snapshots WHERE guild_id=?")
      .get(String(guildId))?.d;
    const b = db
      .prepare("SELECT MIN(day) AS d FROM member_events WHERE guild_id=?")
      .get(String(guildId))?.d;
    return [a, b].filter(Boolean).sort()[0] || null;
  }
  function eventsStart(guildId) {
    return (
      db
        .prepare("SELECT MIN(day) AS d FROM member_events WHERE guild_id=?")
        .get(String(guildId))?.d || null
    );
  }

  return {
    snapshot,
    addJoin,
    addLeave,
    markCause,
    snapshots,
    snapshotBefore,
    daily,
    joinAges,
    leaveTenures,
    leaveCauses,
    firstDay,
    eventsStart,
  };
}

module.exports = {
  createMemberStatsStore,
  vnDay,
  dayStart,
  addDays,
  DAY_MS,
  CAUSES,
};
