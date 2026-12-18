"use strict";

// Cấu hình nhật ký server (lưu trong game_settings) và bản sao tin nhắn để log sửa/xóa.
// Nội dung tin nằm trên đĩa (SQLite) thay vì cache RAM của discord.js, tự xóa sau RETENTION_MS.
const SETTING_KEY = "server_log";
const SNOWFLAKE = /^\d{17,20}$/;
const TYPES = ["chat", "mod", "role", "voice", "member", "automod"];
const MAX_IGNORED = 200;
const MAX_CONTENT = 4000;
const RETENTION_MS = 7 * 24 * 60 * 60_000;

function emptyConfig() {
  const config = { ignoredChannels: [], ignoredRoles: [] };
  for (const type of TYPES) config[type] = { enabled: false, channelId: null };
  return config;
}

// Chuẩn hóa dữ liệu bất kỳ thành cấu hình hợp lệ; strict=true thì báo lỗi thay vì bỏ qua.
// Kênh/role bị bỏ qua áp dụng cho mọi loại log (giống Dyno).
function normalizeConfig(input, { strict = false } = {}) {
  const fail = (message) => {
    throw Object.assign(new Error(message), { httpStatus: 400 });
  };
  const config = emptyConfig();
  if (!input || typeof input !== "object") {
    if (strict) fail("Cấu hình nhật ký không hợp lệ.");
    return config;
  }
  for (const type of TYPES) {
    const value = input[type];
    if (!value || typeof value !== "object") continue;
    const channelId = value.channelId == null ? null : String(value.channelId);
    if (channelId && !SNOWFLAKE.test(channelId)) {
      if (strict) fail("Mã kênh không hợp lệ.");
      continue;
    }
    config[type] = {
      enabled: Boolean(value.enabled) && Boolean(channelId),
      channelId,
    };
  }
  for (const [key, label] of [
    ["ignoredChannels", "kênh"],
    ["ignoredRoles", "role"],
  ]) {
    let ids = Array.isArray(input[key]) ? input[key].map(String) : [];
    if (ids.length > MAX_IGNORED) {
      if (strict) fail(`Chỉ bỏ qua tối đa ${MAX_IGNORED} ${label}.`);
      ids = ids.slice(0, MAX_IGNORED);
    }
    if (ids.some((id) => !SNOWFLAKE.test(id))) {
      if (strict) fail(`Mã ${label} không hợp lệ.`);
      ids = ids.filter((id) => SNOWFLAKE.test(id));
    }
    config[key] = [...new Set(ids)].sort();
  }
  return config;
}

function createServerLogStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_log_messages (
      message_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT,
      author_avatar TEXT,
      content TEXT NOT NULL DEFAULT '',
      attachments TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_server_log_messages_created
      ON server_log_messages(created_at);
  `);
  // Bảng cũ chưa có cột sticker.
  const columns = db
    .prepare("PRAGMA table_info(server_log_messages)")
    .all()
    .map((column) => column.name);
  if (!columns.includes("stickers"))
    db.exec(
      "ALTER TABLE server_log_messages ADD COLUMN stickers TEXT NOT NULL DEFAULT '[]'",
    );
  const cache = new Map();
  const statements = {
    getConfig: db.prepare(
      "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
    ),
    setConfig: db.prepare(
      `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
      VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
      setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
    ),
    save: db.prepare(
      `INSERT INTO server_log_messages(message_id,guild_id,channel_id,author_id,author_name,author_avatar,content,attachments,stickers,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(message_id) DO UPDATE SET
      content=excluded.content, attachments=excluded.attachments, stickers=excluded.stickers`,
    ),
    get: db.prepare("SELECT * FROM server_log_messages WHERE message_id=?"),
    remove: db.prepare("DELETE FROM server_log_messages WHERE message_id=?"),
    prune: db.prepare("DELETE FROM server_log_messages WHERE created_at < ?"),
  };
  const parse = (row) =>
    row
      ? {
          id: row.message_id,
          guildId: row.guild_id,
          channelId: row.channel_id,
          authorId: row.author_id,
          authorName: row.author_name,
          authorAvatar: row.author_avatar,
          content: row.content,
          // Bản cũ chỉ lưu tên file (chuỗi); bản mới lưu { name, url, type }.
          attachments: JSON.parse(row.attachments || "[]").map((file) =>
            typeof file === "string"
              ? { name: file, url: null, type: null }
              : file,
          ),
          stickers: JSON.parse(row.stickers || "[]"),
          createdAt: row.created_at,
        }
      : null;
  return {
    config(guildId) {
      const key = String(guildId || "");
      if (!key) return emptyConfig();
      if (cache.has(key)) return cache.get(key);
      let value = null;
      try {
        value = JSON.parse(
          statements.getConfig.get(key, SETTING_KEY)?.setting_value || "null",
        );
      } catch {}
      const config = normalizeConfig(value);
      cache.set(key, config);
      return config;
    },
    setConfig(guildId, input, adminId) {
      const config = normalizeConfig(input, { strict: true });
      statements.setConfig.run(
        String(guildId),
        SETTING_KEY,
        JSON.stringify(config),
        String(adminId),
        now(),
      );
      cache.set(String(guildId), config);
      return config;
    },
    saveMessage(message) {
      statements.save.run(
        String(message.id),
        String(message.guildId),
        String(message.channelId),
        String(message.authorId),
        message.authorName || null,
        message.authorAvatar || null,
        String(message.content || "").slice(0, MAX_CONTENT),
        JSON.stringify((message.attachments || []).slice(0, 10)),
        JSON.stringify((message.stickers || []).slice(0, 3)),
        message.createdAt || now(),
      );
    },
    getMessage: (id) => parse(statements.get.get(String(id))),
    getMessages: (ids) =>
      ids.map((id) => parse(statements.get.get(String(id)))).filter(Boolean),
    removeMessage: (id) => statements.remove.run(String(id)),
    removeMessages: db.transaction((ids) => {
      for (const id of ids) statements.remove.run(String(id));
    }),
    prune: (at = now()) => statements.prune.run(at - RETENTION_MS).changes,
    clearCache: () => cache.clear(),
  };
}

let shared = null;
function serverLogStore() {
  return (shared ||= createServerLogStore(require("../db").db));
}

module.exports = {
  createServerLogStore,
  serverLogStore,
  normalizeConfig,
  emptyConfig,
  TYPES,
  RETENTION_MS,
  MAX_CONTENT,
};
