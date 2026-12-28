"use strict";

// Cấu hình và các phòng thoại tạm đang mở. Phòng bị xóa thì xóa luôn dòng.
const DEFAULTS = Object.freeze({
  enabled: false,
  hubs: [], // các kênh tạo phòng, mỗi kênh một kiểu phòng: HUB
});
const HUB = Object.freeze({
  hubId: null, // vào kênh này thì được tạo phòng
  categoryId: null,
  name: "Phòng của {user}",
  userLimit: 0, // 0 = không giới hạn
});
const STATE = Object.freeze({
  hubId: null,
  number: null, // số thứ tự trong các phòng cùng kênh tạo phòng
  locked: false,
  hidden: false,
  permitted: [],
  blocked: [],
  renames: [], // Discord chỉ cho đổi tên 2 lần mỗi 10 phút
  messageId: null,
});

function createTempVoiceStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS temp_voice_config (
      guild_id TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS temp_voice_rooms (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_temp_voice_guild ON temp_voice_rooms(guild_id);
  `);
  const sql = {
    config: db.prepare("SELECT value FROM temp_voice_config WHERE guild_id=?"),
    setConfig: db.prepare(
      `INSERT INTO temp_voice_config VALUES(?,?)
      ON CONFLICT(guild_id) DO UPDATE SET value=excluded.value`,
    ),
    get: db.prepare("SELECT * FROM temp_voice_rooms WHERE channel_id=?"),
    save: db.prepare(
      `INSERT INTO temp_voice_rooms VALUES(@id,@guildId,@ownerId,@name,@state,@createdAt)
      ON CONFLICT(channel_id) DO UPDATE SET owner_id=excluded.owner_id,
      name=excluded.name, state=excluded.state`,
    ),
    remove: db.prepare("DELETE FROM temp_voice_rooms WHERE channel_id=?"),
    list: db.prepare(
      "SELECT * FROM temp_voice_rooms WHERE guild_id=? ORDER BY created_at",
    ),
  };
  const roomOf = (row) =>
    row && {
      ...STATE,
      ...JSON.parse(row.state),
      id: row.channel_id,
      guildId: row.guild_id,
      ownerId: row.owner_id,
      name: row.name,
      createdAt: row.created_at,
    };
  return {
    config(guildId) {
      const row = sql.config.get(String(guildId));
      const saved = row ? JSON.parse(row.value) : {};
      // Bản đầu chỉ có một kênh tạo phòng, lưu thẳng trong cấu hình.
      const { enabled, hubs, ...single } = saved;
      return {
        ...DEFAULTS,
        enabled: Boolean(enabled),
        hubs: hubs || (single.hubId ? [{ ...HUB, ...single }] : []),
      };
    },
    setConfig: (guildId, value) =>
      sql.setConfig.run(String(guildId), JSON.stringify(value)),
    get: (channelId) => roomOf(sql.get.get(String(channelId))) || null,
    save({ id, guildId, ownerId, name, createdAt, ...state }) {
      sql.save.run({
        id,
        guildId,
        ownerId,
        name,
        createdAt,
        state: JSON.stringify(state),
      });
    },
    remove: (channelId) => sql.remove.run(String(channelId)),
    list: (guildId) => sql.list.all(String(guildId)).map(roomOf),
  };
}

module.exports = { HUB, STATE, createTempVoiceStore };
