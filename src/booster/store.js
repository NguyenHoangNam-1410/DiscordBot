"use strict";

// Dữ liệu Booster trong SQLite: cấu hình (game_settings), ảnh chụp số boost theo thời gian,
// sự kiện boost/ngừng boost và role riêng của từng người boost.
const SETTING_KEY = "booster_config";
const SNOWFLAKE = /^\d{17,20}$/;
const LIMITS = Object.freeze({
  message: 1500,
  graceHours: 720,
  cooldownSeconds: 86_400,
});
const DEFAULT_THANKS =
  "Cảm ơn {user} đã boost **{server}**! 💜 Server hiện có **{count}** boost (Level {level}).";
const DEFAULT_DM =
  "Cảm ơn bạn đã boost **{server}**! Dùng `/booster role` trong server để tạo role riêng của bạn.";
// Mốc boost của từng level (Discord).
const TIERS = Object.freeze([0, 2, 7, 14]);

const invalid = (message) =>
  Object.assign(new Error(message), { httpStatus: 400, code: "INVALID" });

function defaults() {
  return {
    thanks: {
      enabled: false,
      channelId: null,
      message: DEFAULT_THANKS,
      dm: false,
      dmMessage: DEFAULT_DM,
    },
    lossChannelId: null,
    roles: {
      enabled: false,
      anchorRoleId: null,
      graceHours: 24,
      approveIcons: false,
      cooldownSeconds: 60,
    },
  };
}

function normalizeConfig(input, { strict = false } = {}) {
  const config = defaults();
  if (!input || typeof input !== "object") {
    if (strict) throw invalid("Cấu hình Booster không hợp lệ.");
    return config;
  }
  const id = (value, label) => {
    if (value == null || value === "") return null;
    const text = String(value);
    if (SNOWFLAKE.test(text)) return text;
    if (strict) throw invalid(`Mã ${label} không hợp lệ.`);
    return null;
  };
  const text = (value, fallback, label) => {
    const result = String(value ?? "").trim();
    if (result.length > LIMITS.message) {
      if (strict) throw invalid(`${label} tối đa ${LIMITS.message} ký tự.`);
      return result.slice(0, LIMITS.message);
    }
    return result || fallback;
  };
  const integer = (value, fallback, max, label) => {
    if (value == null || value === "") return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > max) {
      if (strict) throw invalid(`${label} phải là số nguyên từ 0 tới ${max}.`);
      return fallback;
    }
    return n;
  };
  const thanks = input.thanks || {};
  config.thanks.channelId = id(thanks.channelId, "kênh cảm ơn");
  config.thanks.enabled = Boolean(thanks.enabled);
  config.thanks.message = text(thanks.message, DEFAULT_THANKS, "Thư cảm ơn");
  config.thanks.dm = Boolean(thanks.dm);
  config.thanks.dmMessage = text(thanks.dmMessage, DEFAULT_DM, "Tin DM");
  if (
    strict &&
    config.thanks.enabled &&
    !config.thanks.channelId &&
    !config.thanks.dm
  )
    throw invalid("Chọn kênh gửi thư cảm ơn hoặc bật gửi DM.");
  config.lossChannelId = id(input.lossChannelId, "kênh báo mất boost");
  const roles = input.roles || {};
  config.roles.enabled = Boolean(roles.enabled);
  config.roles.anchorRoleId = id(roles.anchorRoleId, "role neo");
  config.roles.graceHours = integer(
    roles.graceHours,
    24,
    LIMITS.graceHours,
    "Thời gian ân hạn",
  );
  config.roles.approveIcons = Boolean(roles.approveIcons);
  config.roles.cooldownSeconds = integer(
    roles.cooldownSeconds,
    60,
    LIMITS.cooldownSeconds,
    "Thời gian chờ giữa 2 lần sửa",
  );
  return config;
}

// Hai lượt boost cách nhau không quá mức này thì gộp chung một dòng nhật ký.
const BURST_MS = 10 * 60_000;

// "{user} {name} {server} {count} {level} {boosts}" trong mẫu thư.
function renderTemplate(template, values) {
  return String(template || "").replace(
    /\{(user|server|count|level|name|boosts)\}/g,
    (_, key) => String(values[key] ?? ""),
  );
}
function tierOf(count) {
  let tier = 0;
  for (let i = 1; i < TIERS.length; i++) if (count >= TIERS[i]) tier = i;
  return tier;
}

// Mất boost thì Discord vẫn giữ Level cũ thêm 72 giờ, nên Level đang có (premiumTier) có thể
// cao hơn Level mà số boost hiện tại đủ. short: số boost thiếu để giữ Level đó.
const LEVEL_GRACE_MS = 72 * 3_600_000;
function levelOf(count, premiumTier) {
  const earned = tierOf(count);
  const tier = Math.max(premiumTier ?? 0, earned);
  const short = Math.max(0, TIERS[tier] - count);
  return {
    count,
    tier,
    earned,
    short,
    margin: tier > 0 && !short ? count - TIERS[tier] : null,
    toNext: tier < 3 ? TIERS[tier + 1] - count : null,
  };
}

function createBoosterStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS booster_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      count INTEGER NOT NULL,
      tier INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_booster_snapshots ON booster_snapshots(guild_id, at);
    CREATE TABLE IF NOT EXISTS booster_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT,
      type TEXT NOT NULL,
      source TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_booster_events ON booster_events(guild_id, user_id, at);
    CREATE TABLE IF NOT EXISTS booster_roles (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      lost_at INTEGER,
      pending_icon BLOB,
      pending_icon_type TEXT,
      pending_at INTEGER,
      PRIMARY KEY (guild_id, user_id)
    ) WITHOUT ROWID;
  `);
  // Lúc người đó bắt đầu boost, chỉ có ở dòng ngừng boost (thêm sau, dòng cũ để trống).
  if (
    !db
      .prepare("PRAGMA table_info(booster_events)")
      .all()
      .some((column) => column.name === "since_at")
  )
    db.exec("ALTER TABLE booster_events ADD COLUMN since_at INTEGER");
  const cache = new Map();
  const getSetting = db.prepare(
    "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
  );
  const putSetting = db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  );

  function config(guildId) {
    const key = String(guildId || "");
    if (cache.has(key)) return cache.get(key);
    let value = null;
    try {
      value = JSON.parse(
        getSetting.get(key, SETTING_KEY)?.setting_value || "null",
      );
    } catch {}
    const result = normalizeConfig(value);
    cache.set(key, result);
    return result;
  }
  function setConfig(guildId, input, adminId) {
    const result = normalizeConfig(input, { strict: true });
    putSetting.run(
      String(guildId),
      SETTING_KEY,
      JSON.stringify(result),
      String(adminId),
      now(),
    );
    cache.set(String(guildId), result);
    return result;
  }

  // Chỉ ghi khi số boost đổi so với lần trước (hoặc force: mốc hằng ngày).
  function snapshot(guildId, count, { force = false, at = now() } = {}) {
    const n = Math.max(0, Number(count) || 0);
    const last = db
      .prepare(
        "SELECT count FROM booster_snapshots WHERE guild_id=? ORDER BY at DESC, id DESC LIMIT 1",
      )
      .get(String(guildId));
    if (last && last.count === n && !force)
      return { changed: false, previous: last.count };
    db.prepare(
      "INSERT INTO booster_snapshots (guild_id, at, count, tier) VALUES (?, ?, ?, ?)",
    ).run(String(guildId), at, n, tierOf(n));
    return {
      changed: !last || last.count !== n,
      previous: last ? last.count : null,
    };
  }
  function snapshots(guildId, since = 0) {
    return db
      .prepare(
        "SELECT at, count, tier FROM booster_snapshots WHERE guild_id=? AND at>=? ORDER BY at, id",
      )
      .all(String(guildId), since);
  }
  function lastSnapshotBefore(guildId, at) {
    return (
      db
        .prepare(
          "SELECT at, count FROM booster_snapshots WHERE guild_id=? AND at<? ORDER BY at DESC, id DESC LIMIT 1",
        )
        .get(String(guildId), at) || null
    );
  }

  function addEvent(guildId, userId, type, source, at = now(), sinceAt = null) {
    db.prepare(
      "INSERT INTO booster_events (guild_id, user_id, type, source, at, since_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      String(guildId),
      userId ? String(userId) : null,
      type,
      source,
      at,
      sinceAt,
    );
  }
  // Có sự kiện cùng loại của người này trong khoảng windowMs (lọc trùng giữa tin hệ thống và cập nhật thành viên).
  function recentEvent(guildId, userId, type, windowMs, at = now()) {
    return Boolean(
      db
        .prepare(
          "SELECT 1 FROM booster_events WHERE guild_id=? AND user_id=? AND type=? AND at>=? LIMIT 1",
        )
        .get(String(guildId), String(userId), type, at - windowMs),
    );
  }
  // Số lượt boost đếm được từ tin hệ thống (từ khi bật tính năng).
  function boostCounts(guildId) {
    const rows = db
      .prepare(
        `SELECT user_id, COUNT(*) AS boosts, MAX(at) AS lastAt FROM booster_events
        WHERE guild_id=? AND type='boost' AND source='system' AND user_id IS NOT NULL GROUP BY user_id`,
      )
      .all(String(guildId));
    return new Map(rows.map((row) => [row.user_id, row]));
  }
  // Dòng ngừng boost cũ chưa ghi since_at: lấy lần bắt đầu boost gần nhất mà bot thấy trước đó
  // (source 'member' là lúc chuyển từ không boost sang boost). Không thấy thì để null.
  // Các lượt boost liền nhau của một người gộp thành dòng mới nhất, kèm boosts = số lượt. Dòng
  // 'member' cạnh tin hệ thống là cùng một lượt boost nên ẩn đi.
  // Mới nhất trước. types trống = mọi loại; before: id của dòng cuối trang trước.
  function events(guildId, { types = [], before = null, limit = 30 } = {}) {
    const filter = types.length
      ? ` AND type IN (${types.map(() => "?").join(",")})`
      : "";
    const rows = db
      .prepare(
        `SELECT id, user_id AS userId, type, source, at,
          CASE WHEN type='unboost' THEN COALESCE(since_at, (
            SELECT MAX(b.at) FROM booster_events b
            WHERE b.guild_id=e.guild_id AND b.user_id=e.user_id AND b.type='boost'
              AND b.source='member' AND b.at<=e.at
          )) END AS sinceAt
        FROM booster_events e
        WHERE guild_id=? AND id<?${filter}
          AND NOT (type='boost' AND EXISTS (
            SELECT 1 FROM booster_events n
            WHERE n.guild_id=e.guild_id AND n.user_id=e.user_id AND n.type='boost'
              AND n.source='system' AND n.at BETWEEN e.at-? AND e.at+?
              AND (e.source='member' OR n.id>e.id)
          ))
        ORDER BY id DESC LIMIT ?`,
      )
      .all(
        String(guildId),
        before || Number.MAX_SAFE_INTEGER,
        ...types,
        BURST_MS,
        BURST_MS,
        limit,
      );
    const earlier = db.prepare(
      `SELECT at FROM booster_events
      WHERE guild_id=? AND user_id=? AND type='boost' AND source='system' AND id<? ORDER BY id DESC`,
    );
    for (const row of rows) {
      if (row.type !== "boost") continue;
      row.boosts = 1;
      if (row.source !== "system" || !row.userId) continue;
      let last = row.at;
      for (const { at } of earlier.iterate(
        String(guildId),
        row.userId,
        row.id,
      )) {
        if (last - at > BURST_MS) break;
        last = at;
        row.boosts++;
      }
    }
    return rows;
  }
  // Lúc số boost bắt đầu dưới mức need (lần gần nhất); null nếu chưa từng ghi được lúc còn đủ.
  function belowSince(guildId, need) {
    const enough = db
      .prepare(
        "SELECT MAX(at) AS at FROM booster_snapshots WHERE guild_id=? AND count>=?",
      )
      .get(String(guildId), need).at;
    if (enough == null) return null;
    return db
      .prepare(
        "SELECT MIN(at) AS at FROM booster_snapshots WHERE guild_id=? AND at>? AND count<?",
      )
      .get(String(guildId), enough, need).at;
  }

  const roleRow = (row) =>
    row
      ? {
          guildId: row.guild_id,
          userId: row.user_id,
          roleId: row.role_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          lostAt: row.lost_at,
          pendingIcon: row.pending_icon
            ? { type: row.pending_icon_type, at: row.pending_at }
            : null,
        }
      : null;
  function customRole(guildId, userId) {
    return roleRow(
      db
        .prepare("SELECT * FROM booster_roles WHERE guild_id=? AND user_id=?")
        .get(String(guildId), String(userId)),
    );
  }
  function customRoles(guildId) {
    return db
      .prepare(
        "SELECT * FROM booster_roles WHERE guild_id=? ORDER BY created_at",
      )
      .all(String(guildId))
      .map(roleRow);
  }
  function allCustomRoles() {
    return db.prepare("SELECT * FROM booster_roles").all().map(roleRow);
  }
  function saveRole(guildId, userId, roleId, at = now()) {
    db.prepare(
      `INSERT INTO booster_roles (guild_id, user_id, role_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET role_id=excluded.role_id, updated_at=excluded.updated_at`,
    ).run(String(guildId), String(userId), String(roleId), at, at);
  }
  function touchRole(guildId, userId, at = now()) {
    db.prepare(
      "UPDATE booster_roles SET updated_at=? WHERE guild_id=? AND user_id=?",
    ).run(at, String(guildId), String(userId));
  }
  function deleteRole(guildId, userId) {
    return db
      .prepare("DELETE FROM booster_roles WHERE guild_id=? AND user_id=?")
      .run(String(guildId), String(userId)).changes;
  }
  function setLost(guildId, userId, at) {
    db.prepare(
      "UPDATE booster_roles SET lost_at=? WHERE guild_id=? AND user_id=?",
    ).run(at, String(guildId), String(userId));
  }
  function setPendingIcon(guildId, userId, buffer, type, at = now()) {
    db.prepare(
      "UPDATE booster_roles SET pending_icon=?, pending_icon_type=?, pending_at=? WHERE guild_id=? AND user_id=?",
    ).run(
      buffer || null,
      buffer ? type : null,
      buffer ? at : null,
      String(guildId),
      String(userId),
    );
  }
  function pendingIcon(guildId, userId) {
    const row = db
      .prepare(
        "SELECT pending_icon, pending_icon_type FROM booster_roles WHERE guild_id=? AND user_id=?",
      )
      .get(String(guildId), String(userId));
    return row?.pending_icon
      ? { data: row.pending_icon, type: row.pending_icon_type }
      : null;
  }

  return {
    config,
    setConfig,
    snapshot,
    snapshots,
    lastSnapshotBefore,
    belowSince,
    addEvent,
    recentEvent,
    boostCounts,
    events,
    customRole,
    customRoles,
    allCustomRoles,
    saveRole,
    touchRole,
    deleteRole,
    setLost,
    setPendingIcon,
    pendingIcon,
    clearCache: () => cache.clear(),
  };
}

let shared = null;
function boosterStore() {
  return (shared ||= createBoosterStore(require("../db").db));
}

module.exports = {
  createBoosterStore,
  boosterStore,
  normalizeConfig,
  renderTemplate,
  tierOf,
  levelOf,
  LEVEL_GRACE_MS,
  defaults,
  TIERS,
  LIMITS,
  DEFAULT_THANKS,
  DEFAULT_DM,
};
