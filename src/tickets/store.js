"use strict";

// Cấu hình và danh sách phiếu. Phiếu đã xóa vẫn giữ dòng để số phiếu không bao giờ dùng lại.
const DEFAULTS = Object.freeze({
  enabled: false,
  channelId: null,
  messageId: null,
  title: "Cần hỗ trợ?",
  description:
    "Bấm nút bên dưới để tạo phiếu. Bot mở một kênh riêng, chỉ bạn và người phụ trách thấy.",
  color: 0x5865f2,
  button: "Tạo phiếu",
  welcome: "Hãy mô tả vấn đề của bạn, người phụ trách sẽ trả lời tại đây.",
  roleIds: [],
  openCategoryId: null,
  closedCategoryId: null,
  logChannelId: null, // null = không ghi log
  ping: true,
  maxOpen: 1,
  deleteAfter: "7d", // null = không tự xóa
});

function createTicketStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_config (
      guild_id TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      channel_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      closed_at INTEGER,
      closed_by TEXT,
      delete_at INTEGER,
      deleted_at INTEGER,
      deleted_by TEXT,
      UNIQUE (guild_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_guild ON tickets(guild_id, status);
  `);
  const sql = {
    config: db.prepare("SELECT value FROM ticket_config WHERE guild_id=?"),
    setConfig: db.prepare(
      `INSERT INTO ticket_config VALUES(?,?)
      ON CONFLICT(guild_id) DO UPDATE SET value=excluded.value`,
    ),
    add: db.prepare(
      `INSERT INTO tickets(guild_id,seq,user_id,created_at)
      SELECT @guildId, COALESCE(MAX(seq),0)+1, @userId, @at FROM tickets WHERE guild_id=@guildId`,
    ),
    get: db.prepare("SELECT * FROM tickets WHERE id=?"),
    byChannel: db.prepare("SELECT * FROM tickets WHERE channel_id=?"),
    setChannel: db.prepare("UPDATE tickets SET channel_id=? WHERE id=?"),
    drop: db.prepare("DELETE FROM tickets WHERE id=? AND channel_id IS NULL"),
    dropUnfinished: db.prepare("DELETE FROM tickets WHERE channel_id IS NULL"),
    openOf: db.prepare(
      "SELECT * FROM tickets WHERE guild_id=? AND user_id=? AND status='open' AND channel_id IS NOT NULL ORDER BY seq",
    ),
    live: db.prepare(
      "SELECT * FROM tickets WHERE guild_id=? AND status<>'deleted' AND channel_id IS NOT NULL",
    ),
    close: db.prepare(
      "UPDATE tickets SET status='closed', closed_at=?, closed_by=?, delete_at=? WHERE id=?",
    ),
    reopen: db.prepare(
      "UPDATE tickets SET status='open', closed_at=NULL, closed_by=NULL, delete_at=NULL WHERE id=?",
    ),
    // Sự kiện xóa kênh có thể tới trước: lần gọi sau chỉ bổ sung người xóa.
    remove: db.prepare(
      `UPDATE tickets SET status='deleted', delete_at=NULL,
      deleted_at=COALESCE(deleted_at,?), deleted_by=COALESCE(deleted_by,?) WHERE id=?`,
    ),
    due: db.prepare(
      "SELECT * FROM tickets WHERE status='closed' AND delete_at<=? ORDER BY delete_at LIMIT ?",
    ),
    delay: db.prepare("UPDATE tickets SET delete_at=? WHERE id=?"),
    counts: db.prepare(
      "SELECT status, COUNT(*) AS n FROM tickets WHERE guild_id=? AND channel_id IS NOT NULL GROUP BY status",
    ),
    list: db.prepare(
      `SELECT * FROM tickets WHERE guild_id=@guildId AND channel_id IS NOT NULL
      AND (@status IS NULL OR status=@status) AND (@before IS NULL OR seq<@before)
      ORDER BY seq DESC LIMIT @limit`,
    ),
  };
  return {
    config(guildId) {
      const row = sql.config.get(String(guildId));
      return {
        ...DEFAULTS,
        roleIds: [],
        ...(row ? JSON.parse(row.value) : {}),
      };
    },
    setConfig: (guildId, value) =>
      sql.setConfig.run(String(guildId), JSON.stringify(value)),
    add: (guildId, userId, at) =>
      sql.get.get(
        sql.add.run({ guildId: String(guildId), userId: String(userId), at })
          .lastInsertRowid,
      ),
    get: (id) => sql.get.get(id) || null,
    byChannel: (channelId) => sql.byChannel.get(String(channelId)) || null,
    setChannel: (id, channelId) => sql.setChannel.run(String(channelId), id),
    drop: (id) => sql.drop.run(id),
    dropUnfinished: () => sql.dropUnfinished.run(),
    openOf: (guildId, userId) =>
      sql.openOf.all(String(guildId), String(userId)),
    live: (guildId) => sql.live.all(String(guildId)),
    close: (id, by, at, deleteAt) => sql.close.run(at, by, deleteAt, id),
    reopen: (id) => sql.reopen.run(id),
    remove: (id, by, at) => sql.remove.run(at, by, id),
    due: (at, limit) => sql.due.all(at, limit),
    delay: (id, at) => sql.delay.run(at, id),
    counts: (guildId) =>
      Object.fromEntries(
        sql.counts.all(String(guildId)).map((row) => [row.status, row.n]),
      ),
    list: (guildId, { status = null, before = null, limit = 20 } = {}) =>
      sql.list.all({ guildId: String(guildId), status, before, limit }),
  };
}

module.exports = { createTicketStore };
