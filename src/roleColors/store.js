"use strict";

// Các phiên bản màu role của server và trạng thái ưu đãi màu nâng cao.
const { createHash } = require("node:crypto");

const KEEP = 40; // số phiên bản giữ lại mỗi server, không tính bản đang chờ áp lại

function createRoleColorStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS role_color_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      note TEXT,
      by_user TEXT,
      hash TEXT NOT NULL,
      roles TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_role_color_snapshots
      ON role_color_snapshots(guild_id, id);
    CREATE TABLE IF NOT EXISTS role_color_state (
      guild_id TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  const sql = {
    state: db.prepare("SELECT value FROM role_color_state WHERE guild_id=?"),
    setState: db.prepare(
      `INSERT INTO role_color_state VALUES(?,?)
      ON CONFLICT(guild_id) DO UPDATE SET value=excluded.value`,
    ),
    add: db.prepare(
      `INSERT INTO role_color_snapshots(guild_id,at,kind,note,by_user,hash,roles)
      VALUES(?,?,?,?,?,?,?)`,
    ),
    get: db.prepare(
      "SELECT * FROM role_color_snapshots WHERE guild_id=? AND id=?",
    ),
    list: db.prepare(
      "SELECT * FROM role_color_snapshots WHERE guild_id=? ORDER BY id DESC",
    ),
    latest: db.prepare(
      "SELECT * FROM role_color_snapshots WHERE guild_id=? ORDER BY id DESC LIMIT 1",
    ),
    remove: db.prepare(
      "DELETE FROM role_color_snapshots WHERE guild_id=? AND id=?",
    ),
  };
  const view = (row) =>
    row
      ? {
          id: row.id,
          at: row.at,
          kind: row.kind,
          note: row.note,
          byId: row.by_user,
          hash: row.hash,
          roles: JSON.parse(row.roles),
        }
      : null;
  const hashOf = (roles) =>
    createHash("sha1")
      .update(
        roles
          .map((role) => `${role.id}:${role.colors.join(",")}`)
          .sort()
          .join(";"),
      )
      .digest("base64url");

  const api = {
    // enhanced: lần trước có ưu đãi không (null = chưa biết); snapshotId: bản sẽ áp lại;
    // after: màu ngay sau khi mất ưu đãi, để biết role nào đã được sửa tay.
    state(guildId) {
      const row = sql.state.get(String(guildId));
      return {
        auto: true,
        enhanced: null,
        lostAt: null,
        snapshotId: null,
        after: null,
        last: null,
        ...(row ? JSON.parse(row.value) : {}),
      };
    },
    patchState(guildId, patch) {
      const next = { ...api.state(guildId), ...patch };
      sql.setState.run(String(guildId), JSON.stringify(next));
      return next;
    },
    hashOf,
    add(guildId, { at, kind, note = null, by = null, roles }) {
      const { lastInsertRowid } = sql.add.run(
        String(guildId),
        at,
        kind,
        note,
        by,
        hashOf(roles),
        JSON.stringify(roles),
      );
      const pinned = api.state(guildId).snapshotId;
      const extra = sql.list
        .all(String(guildId))
        .filter((row) => row.id !== pinned)
        .slice(KEEP);
      // Xóa bản tự lưu cũ nhất trước, bản lưu tay sau cùng.
      const old = sql.list
        .all(String(guildId))
        .filter(
          (row) => row.id !== pinned && row.id !== Number(lastInsertRowid),
        )
        .reverse()
        .sort(
          (a, b) => Number(a.kind === "manual") - Number(b.kind === "manual"),
        );
      for (const row of old.slice(0, extra.length))
        sql.remove.run(String(guildId), row.id);
      return Number(lastInsertRowid);
    },
    get: (guildId, id) => view(sql.get.get(String(guildId), Number(id) || 0)),
    list: (guildId) => sql.list.all(String(guildId)).map(view),
    latest: (guildId) => view(sql.latest.get(String(guildId))),
    remove: (guildId, id) =>
      sql.remove.run(String(guildId), Number(id) || 0).changes > 0,
  };
  return api;
}

module.exports = { KEEP, createRoleColorStore };
