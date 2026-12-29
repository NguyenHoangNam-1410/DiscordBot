"use strict";

// Bảng reaction role: mỗi bảng là một tin của bot kèm danh sách emoji → role.
// message_id NULL = tin đã bị xóa trên Discord, có thể đăng lại từ admin web; hoặc bản nháp
// (draft = 1) chưa đăng, có thể còn thiếu tiêu đề, kênh ("") hay role.
function createReactionRoleStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reaction_role_panels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color INTEGER NOT NULL,
      mode TEXT NOT NULL,
      items TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reaction_role_guild
      ON reaction_role_panels(guild_id, id);
    CREATE TABLE IF NOT EXISTS reaction_role_banners (
      panel_id INTEGER PRIMARY KEY,
      type TEXT NOT NULL,
      hash TEXT NOT NULL,
      data BLOB NOT NULL
    );
  `);
  if (
    !db
      .prepare("PRAGMA table_info(reaction_role_panels)")
      .all()
      .some((column) => column.name === "draft")
  )
    db.exec(
      "ALTER TABLE reaction_role_panels ADD COLUMN draft INTEGER NOT NULL DEFAULT 0",
    );
  // Chỉ kèm loại và mã ảnh; dữ liệu ảnh đọc riêng bằng banner() để không nằm trong bộ nhớ.
  const SELECT = `SELECT p.*, b.type AS banner_type, b.hash AS banner_hash
    FROM reaction_role_panels p LEFT JOIN reaction_role_banners b ON b.panel_id=p.id`;
  const view = (row) =>
    row && {
      id: row.id,
      guildId: row.guild_id,
      channelId: row.channel_id,
      messageId: row.message_id,
      title: row.title,
      description: row.description,
      color: row.color,
      mode: row.mode,
      items: JSON.parse(row.items),
      draft: Boolean(row.draft),
      banner: row.banner_hash
        ? { type: row.banner_type, hash: row.banner_hash }
        : null,
      updatedAt: row.updated_at,
    };
  // Reaction trên mọi tin đều đi qua đây nên tra bằng bộ nhớ, không đọc database.
  const byMessage = new Map();
  for (const row of db
    .prepare(`${SELECT} WHERE p.message_id IS NOT NULL`)
    .all())
    byMessage.set(row.message_id, view(row));
  const get = (guildId, id) =>
    view(
      db
        .prepare(`${SELECT} WHERE p.guild_id=? AND p.id=?`)
        .get(String(guildId), Number(id)),
    ) || null;

  return {
    get,
    byMessage: (messageId) => byMessage.get(String(messageId)) || null,
    list: (guildId) =>
      db
        .prepare(`${SELECT} WHERE p.guild_id=? ORDER BY p.id DESC`)
        .all(String(guildId))
        .map(view),
    banner: (id) =>
      db
        .prepare(
          "SELECT type,hash,data FROM reaction_role_banners WHERE panel_id=?",
        )
        .get(Number(id)) || null,
    // panel.banner: {type, hash, data} = ảnh hiện tại của bảng; null = không có ảnh.
    save: db.transaction((panel) => {
      const values = [
        panel.channelId,
        panel.messageId,
        panel.title,
        panel.description,
        panel.color,
        panel.mode,
        JSON.stringify(panel.items),
        panel.draft ? 1 : 0,
        now(),
      ];
      let id = panel.id;
      if (id) {
        const old = get(panel.guildId, id);
        if (old?.messageId) byMessage.delete(old.messageId);
        db.prepare(
          `UPDATE reaction_role_panels SET channel_id=?,message_id=?,title=?,description=?,
          color=?,mode=?,items=?,draft=?,updated_at=? WHERE guild_id=? AND id=?`,
        ).run(...values, panel.guildId, id);
      } else
        id = Number(
          db
            .prepare(
              `INSERT INTO reaction_role_panels
              (channel_id,message_id,title,description,color,mode,items,draft,updated_at,guild_id,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .run(...values, panel.guildId, now()).lastInsertRowid,
        );
      db.prepare("DELETE FROM reaction_role_banners WHERE panel_id=?").run(id);
      if (panel.banner)
        db.prepare(
          "INSERT INTO reaction_role_banners(panel_id,type,hash,data) VALUES(?,?,?,?)",
        ).run(id, panel.banner.type, panel.banner.hash, panel.banner.data);
      const saved = get(panel.guildId, id);
      if (saved?.messageId) byMessage.set(saved.messageId, saved);
      return saved;
    }),
    remove(guildId, id) {
      const old = get(guildId, id);
      if (!old) return false;
      if (old.messageId) byMessage.delete(old.messageId);
      db.prepare(
        "DELETE FROM reaction_role_panels WHERE guild_id=? AND id=?",
      ).run(String(guildId), Number(id));
      db.prepare("DELETE FROM reaction_role_banners WHERE panel_id=?").run(
        Number(id),
      );
      return true;
    },
    // Tin (hoặc cả kênh) bị xóa trên Discord: giữ bảng để đăng lại.
    messageGone(messageId) {
      if (!byMessage.delete(String(messageId))) return false;
      db.prepare(
        "UPDATE reaction_role_panels SET message_id=NULL WHERE message_id=?",
      ).run(String(messageId));
      return true;
    },
    channelGone(channelId) {
      for (const panel of [...byMessage.values()])
        if (panel.channelId === String(channelId))
          this.messageGone(panel.messageId);
    },
  };
}

module.exports = { createReactionRoleStore };
