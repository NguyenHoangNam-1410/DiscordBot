"use strict";

// Lịch sử chỉnh sửa: ai đổi gì, lúc nào, từ đâu (web hay lệnh Discord), giá trị trước và sau.
// Tên kênh/role được lưu dạng chữ ngay lúc sửa nên vẫn đọc được khi kênh/role đã bị xóa.
const DAY_MS = 86_400_000;
const RETENTION_DAYS = 180;
const PRUNE_EVERY_MS = 6 * 3_600_000;
const MAX_TEXT = 4000;
const MAX_ITEMS = 500;

const clip = (text, max = MAX_TEXT) => {
  const value = String(text);
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
};
const textOf = (value) => (value == null || value === "" ? null : clip(value));

// Mỗi dòng: [khóa, nhãn, giá trị]. Giá trị là chữ/số, hoặc danh sách {id, text} (so theo id).
// Trả về các thay đổi: {label, before, after} hoặc {label, added, removed}.
function diffRows(before, after) {
  const old = new Map(before.map((row) => [row[0], row]));
  const next = new Map(after.map((row) => [row[0], row]));
  const changes = [];
  for (const key of new Set([...next.keys(), ...old.keys()])) {
    const label = clip((next.get(key) || old.get(key))[1], 200);
    const a = old.get(key)?.[2] ?? null;
    const b = next.get(key)?.[2] ?? null;
    if (Array.isArray(a) || Array.isArray(b)) {
      const minus = (x, y) => {
        const ids = new Set((y || []).map((item) => item.id));
        return (x || [])
          .filter((item) => !ids.has(item.id))
          .slice(0, MAX_ITEMS)
          .map((item) => clip(item.text, 300));
      };
      const added = minus(b, a);
      const removed = minus(a, b);
      if (added.length || removed.length)
        changes.push({ label, added, removed });
    } else if (textOf(a) !== textOf(b))
      changes.push({ label, before: textOf(a), after: textOf(b) });
  }
  return changes;
}

function createAdminAudit(db, { now = Date.now, logger = null } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      section TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      changes TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_guild ON admin_audit(guild_id, id);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_at ON admin_audit(at);
  `);
  const insert = db.prepare(
    `INSERT INTO admin_audit(guild_id,at,user_id,source,section,action,target,changes)
    VALUES(?,?,?,?,?,?,?,?)`,
  );
  const prune = db.prepare("DELETE FROM admin_audit WHERE at<?");
  const select = db.prepare(
    `SELECT * FROM admin_audit WHERE guild_id=@guildId AND id<@before AND at>=@since
      AND (@userId IS NULL OR user_id=@userId) AND (@section IS NULL OR section=@section)
    ORDER BY id DESC LIMIT @limit`,
  );
  const people = db.prepare(
    `SELECT user_id AS userId, MAX(id) AS last FROM admin_audit WHERE guild_id=?
    GROUP BY user_id ORDER BY last DESC LIMIT 50`,
  );
  let pruned = -Infinity;

  // Ghi lịch sử hỏng không được làm hỏng việc lưu cấu hình: chỉ báo vào log.
  function record(entry) {
    try {
      const at = now();
      insert.run(
        String(entry.guildId),
        at,
        String(entry.userId),
        entry.source === "discord" ? "discord" : "web",
        entry.section,
        entry.action || "sửa",
        entry.target ? clip(entry.target, 200) : null,
        JSON.stringify(entry.changes || []),
      );
      if (at - pruned >= PRUNE_EVERY_MS) {
        pruned = at;
        prune.run(at - RETENTION_DAYS * DAY_MS);
      }
    } catch (error) {
      (logger || console).error("admin audit write failed", error);
    }
  }
  // Chụp cấu hình trước và sau khi chạy job, chỉ ghi khi có thay đổi thật.
  function track(entry, snapshot, job) {
    const rows = () => {
      try {
        return snapshot();
      } catch (error) {
        (logger || console).error("admin audit snapshot failed", error);
        return null;
      }
    };
    const before = rows();
    const done = (result) => {
      const after = before && rows();
      const changes = after ? diffRows(before, after) : [];
      if (changes.length) record({ ...entry, changes });
      return result;
    };
    const result = job();
    return typeof result?.then === "function"
      ? result.then(done)
      : done(result);
  }
  function list(
    guildId,
    {
      userId = null,
      section = null,
      since = 0,
      before = null,
      limit = 30,
    } = {},
  ) {
    return select
      .all({
        guildId: String(guildId),
        userId,
        section,
        since: Math.max(since, now() - RETENTION_DAYS * DAY_MS),
        before: before || Number.MAX_SAFE_INTEGER,
        limit,
      })
      .map((row) => ({
        id: row.id,
        at: row.at,
        userId: row.user_id,
        source: row.source,
        section: row.section,
        action: row.action,
        target: row.target,
        changes: JSON.parse(row.changes),
      }));
  }
  return {
    record,
    track,
    list,
    editors: (guildId) => people.all(String(guildId)).map((row) => row.userId),
  };
}

let shared = null;
const adminAudit = () => (shared ||= createAdminAudit(require("../db").db));

module.exports = {
  createAdminAudit,
  adminAudit,
  diffRows,
  RETENTION_DAYS,
};
