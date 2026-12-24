"use strict";

// Lưu nhật ký xử lý, mute đang hiệu lực và role cần trả lại khi thành viên vào lại server.
const { parseDuration } = require("../utils/duration");

const SETTING_MUTE_ROLE = "moderation_mute_role";
const SETTING_DEFAULTS = "moderation_defaults";
// Dùng khi người ra lệnh không ghi thời gian mute, và số ngày tin bị xóa khi ban/hardban.
const DEFAULTS = Object.freeze({ mute: "2h", banDays: 7 });
const BAN_DAYS_MAX = 7; // Discord chỉ cho xóa tối đa 7 ngày tin nhắn.
const MUTE_TEXT_MAX = 40;

// Trả về giá trị đã chuẩn hóa, hoặc ném lỗi có nội dung cho người dùng.
function normalizeDefaults(input) {
  const mute = String(input?.mute ?? "").trim();
  if (mute.length > MUTE_TEXT_MAX) throw new Error("Thời gian mute quá dài.");
  parseDuration(mute);
  const banDays = input?.banDays;
  if (!Number.isInteger(banDays) || banDays < 0 || banDays > BAN_DAYS_MAX)
    throw new Error(`Số ngày xóa tin phải từ 0 đến ${BAN_DAYS_MAX}.`);
  return { mute, banDays };
}

function createModerationStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS moderation_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      reason TEXT,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_moderation_actions_target
      ON moderation_actions(guild_id, target_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_moderation_actions_guild
      ON moderation_actions(guild_id, id);
    CREATE TABLE IF NOT EXISTS moderation_mutes (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      role_id TEXT NOT NULL,
      saved_roles TEXT NOT NULL DEFAULT '[]',
      moderator_id TEXT NOT NULL,
      reason TEXT,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_moderation_mutes_expiry
      ON moderation_mutes(expires_at);
    CREATE TABLE IF NOT EXISTS moderation_role_restores (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      roles TEXT NOT NULL,
      action TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );
  `);
  const parseRoles = (text) => {
    try {
      const roles = JSON.parse(text || "[]");
      return Array.isArray(roles) ? roles.map(String) : [];
    } catch {
      return [];
    }
  };
  const muteRow = (row) =>
    row ? { ...row, saved_roles: parseRoles(row.saved_roles) } : null;

  return {
    log({
      guildId,
      action,
      targetId,
      moderatorId,
      reason = null,
      expiresAt = null,
      now = Date.now(),
    }) {
      return db
        .prepare(
          `INSERT INTO moderation_actions(guild_id, action, target_id, moderator_id, reason, expires_at, created_at)
          VALUES(?,?,?,?,?,?,?)`,
        )
        .run(
          String(guildId),
          action,
          String(targetId),
          String(moderatorId),
          reason,
          expiresAt,
          now,
        ).lastInsertRowid;
    },
    history(guildId, targetId, limit = 20) {
      return db
        .prepare(
          "SELECT * FROM moderation_actions WHERE guild_id=? AND target_id=? ORDER BY created_at DESC, id DESC LIMIT ?",
        )
        .all(String(guildId), String(targetId), limit);
    },
    recent(guildId, limit = 5) {
      return db
        .prepare(
          "SELECT * FROM moderation_actions WHERE guild_id=? ORDER BY id DESC LIMIT ?",
        )
        .all(String(guildId), limit);
    },
    // Lịch sử có lọc cho admin web, mới nhất trước; before: ID của dòng cuối trang trước.
    search(
      guildId,
      {
        targetId = null,
        moderatorId = null,
        action = null,
        since = 0,
        before = null,
        limit = 20,
      } = {},
    ) {
      return db
        .prepare(
          `SELECT * FROM moderation_actions WHERE guild_id=@guildId AND id<@before AND created_at>=@since
            AND (@targetId IS NULL OR target_id=@targetId)
            AND (@moderatorId IS NULL OR moderator_id=@moderatorId)
            AND (@action IS NULL OR action=@action)
          ORDER BY id DESC LIMIT @limit`,
        )
        .all({
          guildId: String(guildId),
          targetId,
          moderatorId,
          action,
          since,
          before: before || Number.MAX_SAFE_INTEGER,
          limit,
        });
    },
    // Những người từng xử lý, gần đây nhất trước.
    moderators(guildId, limit = 50) {
      return db
        .prepare(
          `SELECT moderator_id AS id, MAX(id) AS last FROM moderation_actions
          WHERE guild_id=? AND moderator_id<>'system' GROUP BY moderator_id ORDER BY last DESC LIMIT ?`,
        )
        .all(String(guildId), limit)
        .map((row) => row.id);
    },
    activeMutes(guildId, limit = 100) {
      const id = String(guildId);
      return {
        rows: db
          .prepare(
            "SELECT * FROM moderation_mutes WHERE guild_id=? ORDER BY expires_at LIMIT ?",
          )
          .all(id, limit)
          .map(muteRow),
        total: db
          .prepare(
            "SELECT COUNT(*) AS count FROM moderation_mutes WHERE guild_id=?",
          )
          .get(id).count,
      };
    },
    defaults(guildId) {
      const row = db
        .prepare(
          "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
        )
        .get(String(guildId), SETTING_DEFAULTS);
      try {
        return normalizeDefaults(JSON.parse(row.setting_value));
      } catch {
        return { ...DEFAULTS };
      }
    },
    setDefaults(guildId, input, adminId, now = Date.now()) {
      const value = normalizeDefaults(input);
      db.prepare(
        `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
        VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
        setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      ).run(
        String(guildId),
        SETTING_DEFAULTS,
        JSON.stringify(value),
        String(adminId),
        now,
      );
      return value;
    },
    getMute(guildId, userId) {
      return muteRow(
        db
          .prepare(
            "SELECT * FROM moderation_mutes WHERE guild_id=? AND user_id=?",
          )
          .get(String(guildId), String(userId)),
      );
    },
    saveMute({
      guildId,
      userId,
      kind,
      roleId,
      savedRoles = [],
      moderatorId,
      reason = null,
      expiresAt,
      now = Date.now(),
    }) {
      db.prepare(
        `INSERT INTO moderation_mutes(guild_id, user_id, kind, role_id, saved_roles, moderator_id, reason, expires_at, created_at)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(guild_id, user_id) DO UPDATE SET
        kind=excluded.kind, role_id=excluded.role_id, saved_roles=excluded.saved_roles,
        moderator_id=excluded.moderator_id, reason=excluded.reason, expires_at=excluded.expires_at, created_at=excluded.created_at`,
      ).run(
        String(guildId),
        String(userId),
        kind,
        String(roleId),
        JSON.stringify(savedRoles.map(String)),
        String(moderatorId),
        reason,
        expiresAt,
        now,
      );
    },
    deleteMute(guildId, userId) {
      return (
        db
          .prepare(
            "DELETE FROM moderation_mutes WHERE guild_id=? AND user_id=?",
          )
          .run(String(guildId), String(userId)).changes > 0
      );
    },
    expiredMutes(now = Date.now(), limit = 50) {
      return db
        .prepare(
          "SELECT * FROM moderation_mutes WHERE expires_at <= ? ORDER BY expires_at LIMIT ?",
        )
        .all(now, limit)
        .map(muteRow);
    },
    nextMuteExpiry() {
      return (
        db.prepare("SELECT MIN(expires_at) AS at FROM moderation_mutes").get()
          ?.at ?? null
      );
    },
    saveRestore(guildId, userId, roles, action, now = Date.now()) {
      db.prepare(
        `INSERT INTO moderation_role_restores(guild_id, user_id, roles, action, created_at)
        VALUES(?,?,?,?,?) ON CONFLICT(guild_id, user_id) DO UPDATE SET
        roles=excluded.roles, action=excluded.action, created_at=excluded.created_at`,
      ).run(
        String(guildId),
        String(userId),
        JSON.stringify(roles.map(String)),
        action,
        now,
      );
    },
    takeRestore(guildId, userId) {
      const row = db
        .prepare(
          "SELECT * FROM moderation_role_restores WHERE guild_id=? AND user_id=?",
        )
        .get(String(guildId), String(userId));
      if (!row) return null;
      db.prepare(
        "DELETE FROM moderation_role_restores WHERE guild_id=? AND user_id=?",
      ).run(String(guildId), String(userId));
      return { ...row, roles: parseRoles(row.roles) };
    },
    clearRestore(guildId, userId) {
      db.prepare(
        "DELETE FROM moderation_role_restores WHERE guild_id=? AND user_id=?",
      ).run(String(guildId), String(userId));
    },
    muteRole(guildId) {
      const row = db
        .prepare(
          "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
        )
        .get(String(guildId), SETTING_MUTE_ROLE);
      return row?.setting_value && /^\d{17,20}$/.test(row.setting_value)
        ? row.setting_value
        : null;
    },
    setMuteRole(guildId, roleId, adminId, now = Date.now()) {
      if (!roleId) {
        db.prepare(
          "DELETE FROM game_settings WHERE guild_id=? AND setting_key=?",
        ).run(String(guildId), SETTING_MUTE_ROLE);
        return null;
      }
      db.prepare(
        `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
        VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
        setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      ).run(
        String(guildId),
        SETTING_MUTE_ROLE,
        String(roleId),
        String(adminId),
        now,
      );
      return String(roleId);
    },
  };
}

let shared = null;
function moderationStore() {
  return (shared ||= createModerationStore(require("../db").db));
}

module.exports = {
  createModerationStore,
  moderationStore,
  normalizeDefaults,
  BAN_DAYS_MAX,
};
