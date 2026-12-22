"use strict";

// Bảng reaction role: mỗi bảng là một tin của bot kèm danh sách emoji → role.
// message_id NULL = tin đã bị xóa trên Discord, có thể đăng lại từ admin web.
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
  `);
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
      updatedAt: row.updated_at,
    };
  // Reaction trên mọi tin đều đi qua đây nên tra bằng bộ nhớ, không đọc database.
  const byMessage = new Map();
  for (const row of db
    .prepare("SELECT * FROM reaction_role_panels WHERE message_id IS NOT NULL")
    .all())
    byMessage.set(row.message_id, view(row));
  const get = (guildId, id) =>
    view(
      db
        .prepare("SELECT * FROM reaction_role_panels WHERE guild_id=? AND id=?")
        .get(String(guildId), Number(id)),
    ) || null;

  return {
    get,
    byMessage: (messageId) => byMessage.get(String(messageId)) || null,
    list: (guildId) =>
      db
        .prepare(
          "SELECT * FROM reaction_role_panels WHERE guild_id=? ORDER BY id DESC",
        )
        .all(String(guildId))
        .map(view),
    save(panel) {
      const values = [
        panel.channelId,
        panel.messageId,
        panel.title,
        panel.description,
        panel.color,
        panel.mode,
        JSON.stringify(panel.items),
        now(),
      ];
      let id = panel.id;
      if (id) {
        const old = get(panel.guildId, id);
        if (old?.messageId) byMessage.delete(old.messageId);
        db.prepare(
          `UPDATE reaction_role_panels SET channel_id=?,message_id=?,title=?,description=?,
          color=?,mode=?,items=?,updated_at=? WHERE guild_id=? AND id=?`,
        ).run(...values, panel.guildId, id);
      } else
        id = Number(
          db
            .prepare(
              `INSERT INTO reaction_role_panels
              (channel_id,message_id,title,description,color,mode,items,updated_at,guild_id,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?)`,
            )
            .run(...values, panel.guildId, now()).lastInsertRowid,
        );
      const saved = get(panel.guildId, id);
      if (saved?.messageId) byMessage.set(saved.messageId, saved);
      return saved;
    },
    remove(guildId, id) {
      const old = get(guildId, id);
      if (!old) return false;
      if (old.messageId) byMessage.delete(old.messageId);
      db.prepare(
        "DELETE FROM reaction_role_panels WHERE guild_id=? AND id=?",
      ).run(String(guildId), Number(id));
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
