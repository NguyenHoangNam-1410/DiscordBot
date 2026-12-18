"use strict";

// Lưu giveaway trong SQLite. Mỗi server đánh số riêng (#1, #2…) để ID ngắn, dễ gõ.
const { parseDuration, addDuration } = require("../utils/duration");

const LIMITS = Object.freeze({
  title: 255,
  content: 700,
  prize: 50,
  winners: 20,
  roles: 10,
  announce: 500,
});
const MIN_MS = 10_000;
const MAX_MS = 60 * 86_400_000;
const SNOWFLAKE = /^\d{17,20}$/;
const CUSTOM_EMOJI = /^<(a?):([\w~]{2,32}):(\d{17,20})>$/;
const CONFIG_KEY = "giveaway_config";
const DEFAULT_ANNOUNCE = "{ping} Có giveaway được bắt đầu!";
const DEFAULT_EMOJI = "🎉";

const invalid = (message) =>
  Object.assign(new Error(message), { httpStatus: 400, code: "INVALID" });

// Giờ Việt Nam (UTC+7, không đổi giờ mùa hè): "18/12/2026 20:30" hoặc "2026-12-18T20:30".
function parseVietnamTime(text) {
  const value = String(text || "").trim();
  let match = value.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T]+(\d{1,2}):(\d{2})$/,
  );
  let parts;
  if (match) parts = [match[3], match[2], match[1], match[4], match[5]];
  else {
    match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
    if (match) parts = match.slice(1);
  }
  if (!parts) return null;
  const [year, month, day, hour, minute] = parts.map(Number);
  const ms = Date.UTC(year, month - 1, day, hour - 7, minute);
  const check = new Date(ms + 7 * 3_600_000);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23
  )
    return null;
  return ms;
}

// Thời gian nhập ở lệnh: thời lượng ("1d2h") hoặc thời điểm giờ Việt Nam.
function parseTiming(text, now = Date.now()) {
  const value = String(text || "").trim();
  if (!value) return null;
  const at = parseVietnamTime(value);
  if (at !== null) return { duration: null, endsAt: at };
  let parts;
  try {
    parts = parseDuration(value);
  } catch (error) {
    throw invalid(
      `${error.message} Hoặc nhập thời điểm kết thúc dạng \`20/12/2026 20:00\` (giờ Việt Nam).`,
    );
  }
  const ms = addDuration(now, parts) - now;
  if (ms < MIN_MS || ms > MAX_MS)
    throw invalid("Thời gian giveaway phải từ 10 giây tới 60 ngày.");
  return { duration: value.replace(/\s+/g, ""), endsAt: null };
}
function durationMs(duration, now) {
  return addDuration(now, parseDuration(duration)) - now;
}

function cleanEmoji(value) {
  const text = String(value ?? "").trim();
  if (!text) return DEFAULT_EMOJI;
  if (CUSTOM_EMOJI.test(text)) return text;
  // Một emoji Unicode (có thể kèm biến thể/ZWJ), không lẫn chữ.
  if (
    text.length <= 16 &&
    /^\p{Extended_Pictographic}/u.test(text) &&
    !/[\p{L}\p{N}]/u.test(text.replace(/\p{Extended_Pictographic}/gu, ""))
  )
    return text;
  throw invalid("Emoji nút phải là một emoji, ví dụ 🎉 hoặc <:ten:123…>.");
}
function roleList(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid(`${label} không hợp lệ.`);
  const ids = [...new Set(value.map(String))];
  if (ids.some((id) => !SNOWFLAKE.test(id)))
    throw invalid(`${label} không hợp lệ.`);
  if (ids.length > LIMITS.roles)
    throw invalid(`${label} tối đa ${LIMITS.roles} role.`);
  return ids.sort();
}
function optionalId(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const id = String(value);
  if (!SNOWFLAKE.test(id)) throw invalid(`${label} không hợp lệ.`);
  return id;
}
function text(value, max, label) {
  const result = String(value ?? "").trim();
  if (result.length > max)
    throw invalid(`${label} tối đa ${max} ký tự (đang có ${result.length}).`);
  return result;
}

// Kiểm tra dữ liệu sửa giveaway (từ web hoặc lệnh). Chỉ trả các trường có trong input.
function normalizeInput(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== "object")
    throw invalid("Dữ liệu không hợp lệ.");
  const out = {};
  if ("channelId" in input) out.channelId = optionalId(input.channelId, "Kênh");
  if ("title" in input) out.title = text(input.title, LIMITS.title, "Tiêu đề");
  if ("content" in input)
    out.content = text(input.content, LIMITS.content, "Nội dung");
  if ("prize" in input)
    out.prize = text(input.prize, LIMITS.prize, "Phần thưởng");
  if ("winners" in input) {
    const winners = Number(input.winners);
    if (!Number.isInteger(winners) || winners < 1 || winners > LIMITS.winners)
      throw invalid(`Số người thắng phải từ 1 tới ${LIMITS.winners}.`);
    out.winners = winners;
  }
  if ("duration" in input || "endsAt" in input) {
    if (
      input.endsAt !== undefined &&
      input.endsAt !== null &&
      input.endsAt !== ""
    ) {
      const endsAt = Number(input.endsAt);
      if (!Number.isSafeInteger(endsAt))
        throw invalid("Thời điểm kết thúc không hợp lệ.");
      if (endsAt - now < MIN_MS)
        throw invalid("Thời điểm kết thúc phải sau hiện tại ít nhất 10 giây.");
      if (endsAt - now > MAX_MS) throw invalid("Giveaway dài tối đa 60 ngày.");
      out.duration = null;
      out.endsAt = endsAt;
    } else if (input.duration) {
      const timing = parseTiming(input.duration, now);
      out.duration = timing.duration;
      out.endsAt = timing.endsAt;
      if (out.endsAt !== null && out.endsAt - now < MIN_MS)
        throw invalid("Thời điểm kết thúc phải sau hiện tại ít nhất 10 giây.");
    } else {
      out.duration = null;
      out.endsAt = null;
    }
  }
  if ("requiredRoles" in input)
    out.requiredRoles = roleList(input.requiredRoles, "Role chỉ định");
  if ("bannedRoles" in input)
    out.bannedRoles = roleList(input.bannedRoles, "Role cấm");
  if ("mentionRoles" in input)
    out.mentionRoles =
      input.mentionRoles === null
        ? null
        : roleList(input.mentionRoles, "Role đề cập");
  if ("rewardRoleId" in input)
    out.rewardRoleId = optionalId(input.rewardRoleId, "Role thưởng");
  if ("sponsorId" in input)
    out.sponsorId = optionalId(input.sponsorId, "Nhà tài trợ");
  if ("emoji" in input) out.emoji = cleanEmoji(input.emoji);
  const required = out.requiredRoles || [];
  const banned = new Set(out.bannedRoles || []);
  if (required.some((id) => banned.has(id)))
    throw invalid("Role chỉ định không được trùng với role cấm.");
  return out;
}

function createGiveawayStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS giveaways (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      channel_id TEXT,
      message_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      prize TEXT NOT NULL DEFAULT '',
      winners INTEGER NOT NULL DEFAULT 1,
      duration TEXT,
      ends_at INTEGER,
      required_roles TEXT NOT NULL DEFAULT '[]',
      banned_roles TEXT NOT NULL DEFAULT '[]',
      mention_roles TEXT,
      reward_role_id TEXT,
      sponsor_id TEXT,
      emoji TEXT NOT NULL DEFAULT '${DEFAULT_EMOJI}',
      host_id TEXT NOT NULL,
      winner_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      started_at INTEGER,
      ended_at INTEGER,
      UNIQUE(guild_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_giveaways_due ON giveaways(status, ends_at);
    CREATE INDEX IF NOT EXISTS idx_giveaways_message ON giveaways(message_id);
    CREATE TABLE IF NOT EXISTS giveaway_entries (
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (giveaway_id, user_id)
    ) WITHOUT ROWID;
  `);
  const json = (value, fallback) => {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  };
  const parse = (row) =>
    row
      ? {
          id: row.id,
          guildId: row.guild_id,
          seq: row.seq,
          status: row.status,
          channelId: row.channel_id,
          messageId: row.message_id,
          title: row.title,
          content: row.content,
          prize: row.prize,
          winners: row.winners,
          duration: row.duration,
          endsAt: row.ends_at,
          requiredRoles: json(row.required_roles, []),
          bannedRoles: json(row.banned_roles, []),
          mentionRoles:
            row.mention_roles === null ? null : json(row.mention_roles, null),
          rewardRoleId: row.reward_role_id,
          sponsorId: row.sponsor_id,
          emoji: row.emoji,
          hostId: row.host_id,
          winnerIds: json(row.winner_ids, []),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          startedAt: row.started_at,
          endedAt: row.ended_at,
        }
      : null;
  const COLUMNS = {
    status: "status",
    channelId: "channel_id",
    messageId: "message_id",
    title: "title",
    content: "content",
    prize: "prize",
    winners: "winners",
    duration: "duration",
    endsAt: "ends_at",
    requiredRoles: "required_roles",
    bannedRoles: "banned_roles",
    mentionRoles: "mention_roles",
    rewardRoleId: "reward_role_id",
    sponsorId: "sponsor_id",
    emoji: "emoji",
    winnerIds: "winner_ids",
    startedAt: "started_at",
    endedAt: "ended_at",
  };
  const JSON_FIELDS = new Set([
    "requiredRoles",
    "bannedRoles",
    "mentionRoles",
    "winnerIds",
  ]);
  const statements = {
    next: db.prepare(
      "SELECT COALESCE(MAX(seq),0)+1 AS seq FROM giveaways WHERE guild_id=?",
    ),
    insert: db.prepare(
      `INSERT INTO giveaways(guild_id,seq,host_id,created_at,updated_at) VALUES(?,?,?,?,?)`,
    ),
    byId: db.prepare("SELECT * FROM giveaways WHERE id=?"),
    bySeq: db.prepare("SELECT * FROM giveaways WHERE guild_id=? AND seq=?"),
    byMessage: db.prepare(
      "SELECT * FROM giveaways WHERE guild_id=? AND message_id=?",
    ),
    list: db.prepare(
      "SELECT * FROM giveaways WHERE guild_id=? ORDER BY seq DESC LIMIT ?",
    ),
    due: db.prepare(
      "SELECT * FROM giveaways WHERE status='running' AND ends_at<=? ORDER BY ends_at LIMIT 20",
    ),
    running: db.prepare("SELECT * FROM giveaways WHERE status='running'"),
    remove: db.prepare("DELETE FROM giveaways WHERE id=?"),
    removeEntries: db.prepare(
      "DELETE FROM giveaway_entries WHERE giveaway_id=?",
    ),
    join: db.prepare(
      "INSERT OR IGNORE INTO giveaway_entries(giveaway_id,user_id,joined_at) VALUES(?,?,?)",
    ),
    leave: db.prepare(
      "DELETE FROM giveaway_entries WHERE giveaway_id=? AND user_id=?",
    ),
    joined: db.prepare(
      "SELECT 1 FROM giveaway_entries WHERE giveaway_id=? AND user_id=?",
    ),
    count: db.prepare(
      "SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id=?",
    ),
    entries: db.prepare(
      "SELECT user_id FROM giveaway_entries WHERE giveaway_id=?",
    ),
    setting: db.prepare(
      "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
    ),
    saveSetting: db.prepare(
      `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
      VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
      setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
    ),
  };
  const create = db.transaction((guildId, hostId, fields) => {
    const seq = statements.next.get(String(guildId)).seq;
    const at = now();
    const { lastInsertRowid } = statements.insert.run(
      String(guildId),
      seq,
      String(hostId),
      at,
      at,
    );
    update(Number(lastInsertRowid), fields);
    return get(Number(lastInsertRowid));
  });
  function get(id) {
    return parse(statements.byId.get(id));
  }
  function update(id, fields) {
    const keys = Object.keys(fields).filter((key) => key in COLUMNS);
    if (!keys.length) return get(id);
    const sql = `UPDATE giveaways SET ${keys
      .map((key) => `${COLUMNS[key]}=?`)
      .join(",")},updated_at=? WHERE id=?`;
    db.prepare(sql).run(
      ...keys.map((key) =>
        JSON_FIELDS.has(key) && fields[key] !== null
          ? JSON.stringify(fields[key])
          : fields[key],
      ),
      now(),
      id,
    );
    return get(id);
  }
  // ref: số thứ tự (#12 / 12), ID tin nhắn hoặc link tin nhắn.
  function find(guildId, ref) {
    const value = String(ref ?? "").trim();
    const link = value.match(/channels\/\d+\/\d+\/(\d{17,20})/);
    if (link) return parse(statements.byMessage.get(String(guildId), link[1]));
    if (SNOWFLAKE.test(value))
      return parse(statements.byMessage.get(String(guildId), value));
    const seq = value.replace(/^#/, "");
    if (/^\d{1,9}$/.test(seq))
      return parse(statements.bySeq.get(String(guildId), Number(seq)));
    return null;
  }
  function config(guildId) {
    const stored = json(
      statements.setting.get(String(guildId), CONFIG_KEY)?.setting_value ||
        "{}",
      {},
    );
    return {
      pingRoleId: SNOWFLAKE.test(stored?.pingRoleId) ? stored.pingRoleId : null,
      announce:
        typeof stored?.announce === "string"
          ? stored.announce
          : DEFAULT_ANNOUNCE,
    };
  }
  function setConfig(guildId, input, userId) {
    const value = {
      pingRoleId: optionalId(input?.pingRoleId, "Role ping"),
      announce: text(
        input?.announce ?? DEFAULT_ANNOUNCE,
        LIMITS.announce,
        "Lời nhắn",
      ),
    };
    statements.saveSetting.run(
      String(guildId),
      CONFIG_KEY,
      JSON.stringify(value),
      String(userId),
      now(),
    );
    return config(guildId);
  }
  return {
    create,
    get,
    update,
    find,
    bySeq: (guildId, seq) =>
      parse(statements.bySeq.get(String(guildId), Number(seq))),
    list: (guildId, limit = 100) =>
      statements.list.all(String(guildId), limit).map(parse),
    due: (at = now()) => statements.due.all(at).map(parse),
    running: () => statements.running.all().map(parse),
    remove: db.transaction((id) => {
      statements.removeEntries.run(id);
      statements.remove.run(id);
    }),
    join: (id, userId) =>
      statements.join.run(id, String(userId), now()).changes > 0,
    leave: (id, userId) => statements.leave.run(id, String(userId)).changes > 0,
    joined: (id, userId) => Boolean(statements.joined.get(id, String(userId))),
    count: (id) => statements.count.get(id).n,
    entries: (id) => statements.entries.all(id).map((row) => row.user_id),
    config,
    setConfig,
  };
}

let shared = null;
function giveawayStore() {
  if (!shared) shared = createGiveawayStore(require("../db").db);
  return shared;
}

module.exports = {
  LIMITS,
  MIN_MS,
  MAX_MS,
  DEFAULT_ANNOUNCE,
  DEFAULT_EMOJI,
  parseVietnamTime,
  parseTiming,
  durationMs,
  normalizeInput,
  createGiveawayStore,
  giveawayStore,
};
