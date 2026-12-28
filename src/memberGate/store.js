"use strict";

// Lưu cấu hình, role của người đã rời và tiến độ xác minh của từng người.
const DAY_MS = 86_400_000;
const STICKY_DAYS = 365;
const LOG_DAYS = 90;
const DEFAULTS = Object.freeze({
  sticky: Object.freeze({ enabled: false, excluded: [], keepVerified: true }),
  verify: Object.freeze({
    enabled: false,
    channelId: null,
    messageId: null,
    roleId: null,
    title: "Xác minh để vào server",
    description:
      "Bấm nút bên dưới rồi nhập mã trong ảnh để xem các kênh của server.\nKhông đọc được ảnh thì bấm **Đổi ảnh**, hoặc nhắn quản trị viên.",
    color: 0x5865f2,
    button: "Xác minh",
    attempts: 3,
    lockMinutes: 10,
    minAgeDays: 0,
    kickHours: 0,
    kickSince: null, // chỉ tính giờ auto-kick từ lúc bật, không kick ngay người đã vào trước đó
  }),
  // DM dẫn người mới tới tin xác minh. {user}, {server} được thay lúc gửi.
  dm: Object.freeze({
    enabled: false,
    message:
      "Chào {user}, chào mừng bạn đến với **{server}**!\nĐể vào server, bạn bấm nút bên dưới để đến kênh xác minh, rồi bấm **Xác minh** và nhập mã trong ảnh.",
  }),
});

function createMemberGateStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_gate_config (
      guild_id TEXT NOT NULL,
      part TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (guild_id, part)
    );
    CREATE TABLE IF NOT EXISTS sticky_roles (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      roles TEXT NOT NULL,
      held INTEGER NOT NULL DEFAULT 0,
      left_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS verify_people (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      joined_at INTEGER,
      fails INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      pending_at INTEGER,
      rejected_at INTEGER,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS verify_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      result TEXT NOT NULL,
      by_user TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_verify_log_guild ON verify_log(guild_id, id);
  `);
  const sql = {
    config: db.prepare(
      "SELECT value FROM member_gate_config WHERE guild_id=? AND part=?",
    ),
    setConfig: db.prepare(
      `INSERT INTO member_gate_config VALUES(?,?,?)
      ON CONFLICT(guild_id,part) DO UPDATE SET value=excluded.value`,
    ),
    sticky: db.prepare(
      "SELECT * FROM sticky_roles WHERE guild_id=? AND user_id=?",
    ),
    saveSticky: db.prepare(
      "INSERT OR REPLACE INTO sticky_roles VALUES(?,?,?,0,?)",
    ),
    hold: db.prepare(
      "UPDATE sticky_roles SET held=1 WHERE guild_id=? AND user_id=?",
    ),
    takeSticky: db.prepare(
      "DELETE FROM sticky_roles WHERE guild_id=? AND user_id=? RETURNING *",
    ),
    countSticky: db
      .prepare("SELECT COUNT(*) FROM sticky_roles WHERE guild_id=? AND held=0")
      .pluck(),
    person: db.prepare(
      "SELECT * FROM verify_people WHERE guild_id=? AND user_id=?",
    ),
    people: db.prepare("SELECT * FROM verify_people WHERE guild_id=?"),
    pending: db
      .prepare(
        "SELECT COUNT(*) FROM verify_people WHERE guild_id=? AND pending_at IS NOT NULL",
      )
      .pluck(),
    savePerson: db.prepare(
      `INSERT OR REPLACE INTO verify_people VALUES
      (@guild_id,@user_id,@joined_at,@fails,@locked_until,@pending_at,@rejected_at,@updated_at)`,
    ),
    clearPerson: db.prepare(
      "DELETE FROM verify_people WHERE guild_id=? AND user_id=?",
    ),
    overdue: db
      .prepare(
        `SELECT user_id FROM verify_people WHERE guild_id=? AND joined_at<=?
        AND pending_at IS NULL ORDER BY joined_at LIMIT 200`,
      )
      .pluck(),
    log: db.prepare(
      "INSERT INTO verify_log(guild_id,user_id,result,by_user,at) VALUES(?,?,?,?,?)",
    ),
    logs: db.prepare(
      `SELECT * FROM verify_log WHERE guild_id=@guildId AND id<@before
        AND (@result IS NULL OR result=@result) ORDER BY id DESC LIMIT @limit`,
    ),
  };

  function config(guildId, part) {
    const row = sql.config.get(String(guildId), part);
    let saved = {};
    try {
      saved = row ? JSON.parse(row.value) : {};
    } catch {}
    return { ...structuredClone(DEFAULTS[part]), ...saved };
  }
  const stickyOf = (row) =>
    row ? { roles: JSON.parse(row.roles), held: Boolean(row.held) } : null;
  function patchPerson(guildId, userId, patch, at) {
    const ids = [String(guildId), String(userId)];
    const old = sql.person.get(...ids) || {
      guild_id: ids[0],
      user_id: ids[1],
      joined_at: null,
      fails: 0,
      locked_until: null,
      pending_at: null,
      rejected_at: null,
    };
    const next = { ...old, ...patch, updated_at: at };
    sql.savePerson.run(next);
    return next;
  }
  return {
    config,
    setConfig: (guildId, part, value) =>
      sql.setConfig.run(String(guildId), part, JSON.stringify(value)),
    // ---- Role của người đã rời ----
    sticky: (guildId, userId) =>
      stickyOf(sql.sticky.get(String(guildId), String(userId))),
    saveSticky: (guildId, userId, roles, at) =>
      sql.saveSticky.run(
        String(guildId),
        String(userId),
        JSON.stringify(roles),
        at,
      ),
    holdSticky: (guildId, userId) =>
      sql.hold.run(String(guildId), String(userId)),
    takeSticky: (guildId, userId) =>
      stickyOf(sql.takeSticky.get(String(guildId), String(userId))),
    countSticky: (guildId) => sql.countSticky.get(String(guildId)),
    // ---- Tiến độ xác minh ----
    person: (guildId, userId) =>
      sql.person.get(String(guildId), String(userId)) || null,
    people: (guildId) => sql.people.all(String(guildId)),
    countPending: (guildId) => sql.pending.get(String(guildId)),
    patchPerson,
    clearPerson: (guildId, userId) =>
      sql.clearPerson.run(String(guildId), String(userId)),
    overdue: (guildId, joinedBefore) =>
      sql.overdue.all(String(guildId), joinedBefore),
    // ---- Lịch sử ----
    log: (guildId, userId, result, at, by = null) =>
      sql.log.run(String(guildId), String(userId), result, by, at),
    logs: (guildId, { result = null, before = null, limit = 20 } = {}) =>
      sql.logs.all({
        guildId: String(guildId),
        result,
        before: before || Number.MAX_SAFE_INTEGER,
        limit,
      }),
    prune(at) {
      db.prepare("DELETE FROM sticky_roles WHERE left_at<?").run(
        at - STICKY_DAYS * DAY_MS,
      );
      db.prepare("DELETE FROM verify_log WHERE at<?").run(
        at - LOG_DAYS * DAY_MS,
      );
      db.prepare(
        `DELETE FROM verify_people WHERE updated_at<? AND joined_at IS NULL
        AND rejected_at IS NULL`,
      ).run(at - LOG_DAYS * DAY_MS);
    },
  };
}

module.exports = { DEFAULTS, createMemberGateStore };
