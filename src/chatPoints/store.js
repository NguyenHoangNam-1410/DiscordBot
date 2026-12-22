"use strict";

// Điểm chat: tổng điểm mỗi người và cấu hình của từng server.
// total gồm cả voice (điểm voice, lưu riêng để xem và gỡ được).
// imported = điểm lần nhập gần nhất từ Tatsu; earned = điểm bot tự cộng từ lần nhập đó.
const { UNICODE_EMOJI, CUSTOM_EMOJI } = require("../utils/emoji");

const SETTING_KEY = "chat_points_config";
// off: tắt · trial: chỉ tính điểm, thành viên chưa thấy · live: mở lệnh và phát role.
const MODES = ["off", "trial", "live"];
const LIMITS = Object.freeze({
  points: 1_000,
  cooldownSeconds: 3_600,
  name: 40,
  rewards: 30,
  channels: 100,
  roles: 25,
  total: 1_000_000_000,
  message: 1_000,
  voiceMinutes: 60,
  voiceDaily: 100_000,
  note: 200,
});
const DEFAULT_MESSAGE = "{user} đã đặt chân đến {roleReward}";
const DEFAULTS = Object.freeze({
  mode: "off",
  min: 10,
  max: 20,
  cooldownSeconds: 120,
  name: "Điểm chat",
  emoji: "💬",
  noChannels: [],
  noRoles: [],
  stack: true,
  rewards: [],
  voice: Object.freeze({
    enabled: false,
    points: 5,
    minutes: 5,
    dailyMax: 300,
    countMuted: true,
  }),
  // channelId null = gửi ngay tại kênh thành viên đang chat.
  levelUp: Object.freeze({
    enabled: true,
    channelId: null,
    message: DEFAULT_MESSAGE,
  }),
});
// Ngày theo giờ Việt Nam, dạng 2026-12-22.
const dayOf = (ms) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
const fail = (message) =>
  Object.assign(new Error(message), { code: "INVALID", httpStatus: 400 });

function normalizeConfig(input) {
  if (!input || typeof input !== "object" || !MODES.includes(input.mode))
    throw fail("Dữ liệu điểm chat không hợp lệ.");
  const integer = (value, min, max, label) => {
    const n = Number(value);
    if (value === "" || value == null || !Number.isInteger(n))
      throw fail(`${label} phải là số nguyên.`);
    if (n < min || n > max)
      throw fail(
        `${label} phải từ ${min.toLocaleString("vi-VN")} tới ${max.toLocaleString("vi-VN")}.`,
      );
    return n;
  };
  const ids = (value, max, label) => {
    const list = [...new Set((Array.isArray(value) ? value : []).map(String))];
    if (list.some((id) => !/^\d{17,20}$/.test(id)))
      throw fail(`${label} không hợp lệ.`);
    if (list.length > max) throw fail(`${label} tối đa ${max}.`);
    return list;
  };
  const min = integer(input.min, 1, LIMITS.points, "Điểm ít nhất");
  const max = integer(input.max, 1, LIMITS.points, "Điểm nhiều nhất");
  if (max < min) throw fail("Điểm nhiều nhất không được nhỏ hơn điểm ít nhất.");
  const name = String(input.name ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > LIMITS.name)
    throw fail(`Tên điểm phải từ 1 tới ${LIMITS.name} ký tự.`);
  const emoji = String(input.emoji ?? "").trim();
  if (emoji && !UNICODE_EMOJI.test(emoji) && !CUSTOM_EMOJI.test(emoji))
    throw fail("Biểu tượng phải là 1 emoji.");
  const rows = Array.isArray(input.rewards) ? input.rewards : [];
  if (rows.length > LIMITS.rewards)
    throw fail(`Tối đa ${LIMITS.rewards} mốc role.`);
  const rewards = rows
    .map((row) => {
      const roleId = String(row?.roleId || "");
      if (!/^\d{17,20}$/.test(roleId)) throw fail("Có mốc chưa chọn role.");
      return {
        roleId,
        points: integer(row.points, 1, LIMITS.total, "Mốc điểm"),
      };
    })
    .sort((a, b) => a.points - b.points);
  if (new Set(rewards.map((row) => row.roleId)).size < rewards.length)
    throw fail("Mỗi role chỉ dùng cho 1 mốc.");
  if (new Set(rewards.map((row) => row.points)).size < rewards.length)
    throw fail("Có 2 mốc trùng số điểm.");
  // Cấu hình lưu từ trước chưa có phần này thì dùng mặc định.
  const levelUp = { ...DEFAULTS.levelUp, ...input.levelUp };
  const message = String(levelUp.message ?? "").trim();
  if (message.length > LIMITS.message)
    throw fail(`Tin lên mốc tối đa ${LIMITS.message} ký tự (kể cả mã emoji).`);
  if (levelUp.enabled && !message) throw fail("Hãy nhập nội dung tin lên mốc.");
  const channelId = levelUp.channelId ? String(levelUp.channelId) : null;
  if (channelId && !/^\d{17,20}$/.test(channelId))
    throw fail("Kênh gửi tin lên mốc không hợp lệ.");
  const voice = { ...DEFAULTS.voice, ...input.voice };
  return {
    mode: input.mode,
    min,
    max,
    cooldownSeconds: integer(
      input.cooldownSeconds,
      0,
      LIMITS.cooldownSeconds,
      "Thời gian chờ",
    ),
    name,
    emoji,
    noChannels: ids(input.noChannels, LIMITS.channels, "Kênh không tính điểm"),
    noRoles: ids(input.noRoles, LIMITS.roles, "Role không tính điểm"),
    stack: input.stack !== false,
    rewards,
    voice: {
      enabled: Boolean(voice.enabled),
      points: integer(voice.points, 1, LIMITS.points, "Điểm voice"),
      minutes: integer(voice.minutes, 1, LIMITS.voiceMinutes, "Số phút voice"),
      dailyMax: integer(
        voice.dailyMax,
        1,
        LIMITS.voiceDaily,
        "Điểm voice tối đa mỗi ngày",
      ),
      countMuted: Boolean(voice.countMuted),
    },
    levelUp: {
      enabled: Boolean(levelUp.enabled),
      channelId,
      message: message || DEFAULT_MESSAGE,
    },
  };
}

function createChatPointsStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_points (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      total INTEGER NOT NULL DEFAULT 0,
      earned INTEGER NOT NULL DEFAULT 0,
      imported INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_chat_points_rank
      ON chat_points(guild_id, total DESC, user_id);
    CREATE TABLE IF NOT EXISTS chat_points_imports (
      guild_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      people INTEGER NOT NULL,
      total INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_points_daily (
      guild_id TEXT NOT NULL,
      day TEXT NOT NULL,
      chat INTEGER NOT NULL DEFAULT 0,
      voice INTEGER NOT NULL DEFAULT 0,
      people INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, day)
    ) WITHOUT ROWID;
    -- Việc admin làm với điểm. user_id trống = việc cho cả server.
    CREATE TABLE IF NOT EXISTS chat_points_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT,
      admin_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      action TEXT NOT NULL,
      delta INTEGER NOT NULL,
      total INTEGER,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_chat_points_log
      ON chat_points_log(guild_id, id);
    CREATE INDEX IF NOT EXISTS idx_chat_points_log_user
      ON chat_points_log(guild_id, user_id, id);
    -- Bảng điểm ngay trước lần nhập gần nhất, để hoàn tác.
    CREATE TABLE IF NOT EXISTS chat_points_backup (
      guild_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `);
  // Bảng tạo trước khi có điểm voice.
  const columns = new Set(
    db.pragma("table_info(chat_points)").map((column) => column.name),
  );
  for (const [name, type] of [
    ["voice", "INTEGER NOT NULL DEFAULT 0"],
    ["voice_day", "TEXT"],
    ["voice_today", "INTEGER NOT NULL DEFAULT 0"],
    ["last_day", "TEXT"], // ngày gần nhất được bot cộng điểm
  ])
    if (!columns.has(name))
      db.exec(`ALTER TABLE chat_points ADD COLUMN ${name} ${type}`);
  const getSetting = db.prepare(
    "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
  );
  const putSetting = db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  );
  const earnRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,earned,last_day,updated_at) VALUES(@guildId,@userId,@points,@points,@day,@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET
    total=total+excluded.total,earned=earned+excluded.earned,last_day=@day,updated_at=excluded.updated_at
    RETURNING total`,
  );
  const lastDay = db.prepare(
    "SELECT last_day AS day FROM chat_points WHERE guild_id=? AND user_id=?",
  );
  const addDaily = db.prepare(
    `INSERT INTO chat_points_daily(guild_id,day,chat,voice,people) VALUES(@guildId,@day,@chat,@voice,@people)
    ON CONFLICT(guild_id,day) DO UPDATE SET
    chat=chat+excluded.chat,voice=voice+excluded.voice,people=people+excluded.people`,
  );
  const setTotal = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,updated_at) VALUES(@guildId,@userId,@total,@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET total=@total,updated_at=@at`,
  );
  const addLog = db.prepare(
    "INSERT INTO chat_points_log(guild_id,user_id,admin_id,at,action,delta,total,note) VALUES(?,?,?,?,?,?,?,?)",
  );
  const getRow = db.prepare(
    "SELECT total, earned, imported, voice FROM chat_points WHERE guild_id=? AND user_id=?",
  );
  const above = db.prepare(
    "SELECT COUNT(*) AS n FROM chat_points WHERE guild_id=? AND total>?",
  );
  const nextAbove = db.prepare(
    "SELECT MIN(total) AS total FROM chat_points WHERE guild_id=? AND total>?",
  );
  const pageRows = db.prepare(
    "SELECT user_id AS userId, total, voice FROM chat_points WHERE guild_id=? AND total>0 ORDER BY total DESC, user_id LIMIT ? OFFSET ?",
  );
  const summaryRow = db.prepare(
    "SELECT COUNT(*) AS people, COALESCE(SUM(total),0) AS total, COALESCE(SUM(earned),0) AS earned, COALESCE(SUM(voice),0) AS voice FROM chat_points WHERE guild_id=? AND total>0",
  );
  const lastImport = db.prepare(
    "SELECT at, people, total FROM chat_points_imports WHERE guild_id=?",
  );

  const voiceToday = db.prepare(
    "SELECT voice_today AS points FROM chat_points WHERE guild_id=? AND user_id=? AND voice_day=?",
  );
  const voiceRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,voice,voice_day,voice_today,last_day,updated_at)
    VALUES(@guildId,@userId,@points,@points,@day,@points,@day,@at)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET total=total+@points,voice=voice+@points,
    voice_today=CASE WHEN voice_day=@day THEN voice_today ELSE 0 END+@points,
    voice_day=@day,last_day=@day,updated_at=@at RETURNING total`,
  );
  // Cộng điểm voice, không vượt trần trong ngày (giờ Việt Nam).
  const earnVoice = db.transaction((guildId, userId, points, dailyMax) => {
    const [guild, user] = [String(guildId), String(userId)];
    const day = dayOf(now());
    const used = voiceToday.get(guild, user, day)?.points || 0;
    const gained = Math.min(points, dailyMax - used);
    if (gained <= 0) return { gained: 0, total: 0 };
    countDay(guild, user, day, { chat: 0, voice: gained });
    const { total } = voiceRow.get({
      guildId: guild,
      userId: user,
      points: gained,
      day,
      at: now(),
    });
    return { gained, total };
  });
  // Gọi trước khi cộng, lúc last_day còn là ngày cũ.
  function countDay(guildId, userId, day, gained) {
    const people = lastDay.get(guildId, userId)?.day === day ? 0 : 1;
    addDaily.run({ guildId, day, ...gained, people });
  }
  const earn = db.transaction((guildId, userId, points) => {
    const row = {
      guildId: String(guildId),
      userId: String(userId),
      day: dayOf(now()),
    };
    countDay(row.guildId, row.userId, row.day, { chat: points, voice: 0 });
    return earnRow.get({ ...row, points, at: now() }).total;
  });
  function log(guildId, adminId, action, { userId, delta, total, note } = {}) {
    addLog.run(
      String(guildId),
      userId ? String(userId) : null,
      String(adminId),
      now(),
      action,
      delta || 0,
      total ?? null,
      note || "",
    );
  }
  // next: hàm nhận điểm hiện có, trả điểm mới. Không xuống dưới 0.
  const adjust = db.transaction((guildId, userId, next, adminId, note) => {
    const row = { guildId: String(guildId), userId: String(userId) };
    const before = getRow.get(row.guildId, row.userId)?.total || 0;
    const total = Math.min(LIMITS.total, Math.max(0, next(before)));
    if (total !== before) {
      setTotal.run({ ...row, total, at: now() });
      log(guildId, adminId, "adjust", {
        userId,
        delta: total - before,
        total,
        note,
      });
    }
    return { before, total };
  });
  // Gỡ toàn bộ điểm voice khỏi tổng; giữ số đã cộng hôm nay để không cộng lại quá trần.
  const clearVoice = db.transaction((guildId, adminId) => {
    const key = String(guildId);
    const { voice } = summaryRow.get(key);
    const people = db
      .prepare(
        "UPDATE chat_points SET total=MAX(0,total-voice),voice=0 WHERE guild_id=? AND voice>0",
      )
      .run(key).changes;
    if (people)
      log(key, adminId, "clear-voice", {
        delta: -voice,
        note: `${people} người`,
      });
    return people;
  });

  const cache = new Map();
  function config(guildId) {
    const key = String(guildId);
    if (cache.has(key)) return cache.get(key);
    let value = { ...DEFAULTS };
    try {
      const saved = getSetting.get(key, SETTING_KEY)?.setting_value;
      if (saved) value = normalizeConfig(JSON.parse(saved));
    } catch {}
    cache.set(key, value);
    return value;
  }
  function setConfig(guildId, input, adminId) {
    const value = normalizeConfig(input);
    putSetting.run(
      String(guildId),
      SETTING_KEY,
      JSON.stringify(value),
      String(adminId),
      now(),
    );
    cache.set(String(guildId), value);
    return value;
  }
  function get(guildId, userId) {
    const row = getRow.get(String(guildId), String(userId));
    if (!row?.total)
      return { total: 0, earned: 0, imported: 0, voice: 0, rank: null };
    return { ...row, rank: above.get(String(guildId), row.total).n + 1 };
  }
  // Người bằng điểm có cùng hạng, giống lúc xem hạng của riêng mình.
  function page(guildId, index, size) {
    const key = String(guildId);
    const rows = pageRows.all(key, size, index * size);
    let rank = 0;
    return rows.map((row, i) => {
      if (!i) rank = above.get(key, row.total).n + 1;
      else if (row.total < rows[i - 1].total) rank = index * size + i + 1;
      return { ...row, rank };
    });
  }
  // Phần không đến từ chat: điểm voice và phần admin đã cộng/trừ.
  const extraOf = (row) => (row ? row.total - row.imported - row.earned : 0);
  const allRows = db.prepare(
    `SELECT user_id AS userId, total, earned, imported, voice, voice_day AS voiceDay,
    voice_today AS voiceToday, last_day AS lastDay FROM chat_points WHERE guild_id=?`,
  );
  const insertRow = db.prepare(
    `INSERT INTO chat_points(guild_id,user_id,total,earned,imported,voice,voice_day,voice_today,last_day,updated_at)
    VALUES(@guildId,@userId,@total,@earned,@imported,@voice,@voiceDay,@voiceToday,@lastDay,@at)`,
  );
  const deleteRows = db.prepare("DELETE FROM chat_points WHERE guild_id=?");
  const putImport = db.prepare(
    "INSERT OR REPLACE INTO chat_points_imports(guild_id,at,people,total) VALUES(?,?,?,?)",
  );
  // Thay phần điểm chat bằng số liệu Tatsu, bắt đầu tính lại từ mốc này. Lưu bản cũ để hoàn tác.
  const importRows = db.transaction((guildId, rows, { keep, adminId }) => {
    const key = String(guildId);
    const at = now();
    const old = allRows.all(key);
    db.prepare("INSERT OR REPLACE INTO chat_points_backup VALUES(?,?,?)").run(
      key,
      at,
      JSON.stringify({ rows: old, lastImport: lastImport.get(key) || null }),
    );
    const mine = new Map(old.map((row) => [row.userId, row]));
    const score = new Map(rows.map((row) => [row.userId, row.score]));
    deleteRows.run(key);
    let imported = 0;
    let after = 0;
    for (const userId of new Set([...score.keys(), ...mine.keys()])) {
      const row = mine.get(userId);
      const base = score.get(userId) || 0;
      const total = Math.min(
        LIMITS.total,
        Math.max(0, base + (keep ? extraOf(row) : 0)),
      );
      imported += base;
      after += total;
      // Người đang 0 điểm vẫn giữ dòng nếu hôm nay đã được cộng, để trần voice và số người
      // trong ngày không bị tính lại.
      if (!total && !score.has(userId) && row?.lastDay !== dayOf(at)) continue;
      insertRow.run({
        guildId: key,
        userId,
        total,
        earned: 0,
        imported: base,
        voice: keep ? row?.voice || 0 : 0,
        voiceDay: row?.voiceDay ?? null,
        voiceToday: row?.voiceToday || 0,
        lastDay: row?.lastDay ?? null,
        at,
      });
    }
    putImport.run(key, at, rows.length, imported);
    const before = old.reduce((sum, row) => sum + row.total, 0);
    log(key, adminId, "import", {
      delta: after - before,
      note: `${rows.length} người từ Tatsu`,
    });
  });
  const getBackup = db.prepare(
    "SELECT at, data FROM chat_points_backup WHERE guild_id=?",
  );
  const undoImport = db.transaction((guildId, adminId) => {
    const key = String(guildId);
    const backup = getBackup.get(key);
    if (!backup) throw fail("Không có lần nhập nào để hoàn tác.");
    const { rows, lastImport: previous } = JSON.parse(backup.data);
    const before = summaryRow.get(key).total;
    deleteRows.run(key);
    for (const row of rows) insertRow.run({ guildId: key, ...row, at: now() });
    if (previous)
      putImport.run(key, previous.at, previous.people, previous.total);
    else
      db.prepare("DELETE FROM chat_points_imports WHERE guild_id=?").run(key);
    db.prepare("DELETE FROM chat_points_backup WHERE guild_id=?").run(key);
    const after = summaryRow.get(key);
    log(key, adminId, "undo-import", { delta: after.total - before });
    return after.people;
  });

  // Số điểm cộng mỗi ngày, ngày không có gì là 0. Chỉ có từ khi bot bắt đầu ghi.
  function daily(guildId, days) {
    const key = String(guildId);
    const today = now();
    const from = dayOf(today - (days - 1) * 86_400_000);
    const saved = new Map(
      db
        .prepare(
          "SELECT day, chat, voice, people FROM chat_points_daily WHERE guild_id=? AND day>=?",
        )
        .all(key, from)
        .map((row) => [row.day, row]),
    );
    const since =
      db
        .prepare(
          "SELECT MIN(day) AS day FROM chat_points_daily WHERE guild_id=?",
        )
        .get(key).day || null;
    const rows = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = dayOf(today - i * 86_400_000);
      if (since && day < since) continue;
      const { chat = 0, voice = 0, people = 0 } = saved.get(day) || {};
      rows.push({ from: day, chat, voice, people, total: chat + voice });
    }
    return { since, rows: since ? rows : [] };
  }
  const historyRows = db.prepare(
    `SELECT id, user_id AS userId, admin_id AS adminId, at, action, delta, total, note
    FROM chat_points_log WHERE guild_id=@guildId AND (@userId IS NULL OR user_id=@userId) AND id<@before
    ORDER BY id DESC LIMIT @limit`,
  );

  return {
    config,
    setConfig,
    get,
    // Điểm của người ngay trên, null = đang đứng đầu.
    nextAbove: (guildId, total) => nextAbove.get(String(guildId), total).total,
    page,
    earn,
    earnVoice,
    clearVoice,
    adjust,
    log,
    daily,
    history: (guildId, { userId = null, before = null, limit = 20 } = {}) =>
      historyRows.all({
        guildId: String(guildId),
        userId: userId && String(userId),
        before: before || Number.MAX_SAFE_INTEGER,
        limit,
      }),
    // Người có từ points điểm trở lên, nhiều điểm trước.
    atLeast: (guildId, points) =>
      db
        .prepare(
          "SELECT user_id AS userId, total FROM chat_points WHERE guild_id=? AND total>=? ORDER BY total DESC",
        )
        .all(String(guildId), points),
    countAtLeast: (guildId, points) => above.get(String(guildId), points - 1).n,
    summary: (guildId) => ({
      ...summaryRow.get(String(guildId)),
      lastImport: lastImport.get(String(guildId)) || null,
    }),
    importRows,
    undoImport,
    backupAt: (guildId) => getBackup.get(String(guildId))?.at || null,
    rows: (guildId) => allRows.all(String(guildId)),
    extraOf,
  };
}

module.exports = {
  createChatPointsStore,
  normalizeConfig,
  LIMITS,
  MODES,
  fail,
};
