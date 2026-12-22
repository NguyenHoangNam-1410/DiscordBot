"use strict";

// Cấu hình automod theo server, lưu trong game_settings (key "automod").
const { parseDuration } = require("../utils/duration");

const SETTING_KEY = "automod";
const SNOWFLAKE = /^\d{17,20}$/;
const ACTIONS = ["delete", "warn", "mute", "kick", "ban"];
const MAX_WORDS = 1000; // tổng mọi luật
const MAX_RULES = 20;
const MAX_NAME = 40;
const RULE_ID = /^[a-z0-9]{1,12}$/;
const RULE_DEFAULT = Object.freeze({ action: "warn", duration: "10m" });
const MAX_WORD_LENGTH = 64;
const MAX_IDS = 200;
const MAX_WARNING = 500;

const DEFAULTS = Object.freeze({
  wordRules: [],
  spam: {
    enabled: false,
    channels: [],
    threshold: 3,
    windowSeconds: 30,
    action: "mute",
    duration: "1h",
    warning: "",
  },
  honeypot: {
    enabled: false,
    channelId: null,
    action: "ban",
    duration: "1d",
    warning: "",
  },
  exemptRoles: [],
});

function emptyConfig() {
  return JSON.parse(JSON.stringify(DEFAULTS));
}

function bad(message) {
  return Object.assign(new Error(message), { httpStatus: 400 });
}

// Chuẩn hóa cấu hình; strict=true thì báo lỗi rõ ràng thay vì lặng lẽ sửa.
function normalizeConfig(input, { strict = false } = {}) {
  const config = emptyConfig();
  if (!input || typeof input !== "object") {
    if (strict) throw bad("Cấu hình automod không hợp lệ.");
    return config;
  }
  const ids = (value, label) => {
    let list = Array.isArray(value) ? value.map(String) : [];
    if (list.length > MAX_IDS) {
      if (strict) throw bad(`Tối đa ${MAX_IDS} ${label}.`);
      list = list.slice(0, MAX_IDS);
    }
    if (list.some((id) => !SNOWFLAKE.test(id))) {
      if (strict) throw bad(`Mã ${label} không hợp lệ.`);
      list = list.filter((id) => SNOWFLAKE.test(id));
    }
    return [...new Set(list)].sort();
  };
  const action = (value, fallback, label) => {
    if (ACTIONS.includes(value)) return value;
    if (strict && value !== undefined)
      throw bad(`Hành động của ${label} không hợp lệ.`);
    return fallback;
  };
  const duration = (value, fallback, label) => {
    const text = String(value ?? fallback).trim();
    try {
      parseDuration(text);
      return text;
    } catch (error) {
      if (strict) throw bad(`Thời gian mute của ${label}: ${error.message}`);
      return fallback;
    }
  };
  // Nội dung cảnh cáo riêng; trống = câu mặc định. "{user}" là người vi phạm.
  const warning = (value, label) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (text.length > MAX_WARNING && strict)
      throw bad(
        `Nội dung cảnh cáo của ${label} dài tối đa ${MAX_WARNING} ký tự.`,
      );
    return text.slice(0, MAX_WARNING);
  };
  // Nhiều luật từ cấm, mỗi luật có danh sách và hành động riêng.
  // Cấu hình cũ (một luật "words") tự chuyển thành luật đầu tiên.
  let rules = Array.isArray(input.wordRules)
    ? input.wordRules
    : input.words && typeof input.words === "object"
      ? [{ ...input.words, id: "1", name: "Từ cấm" }]
      : [];
  if (rules.length > MAX_RULES) {
    if (strict) throw bad(`Tối đa ${MAX_RULES} luật từ cấm.`);
    rules = rules.slice(0, MAX_RULES);
  }
  const usedIds = new Set();
  let total = 0;
  config.wordRules = [];
  rules.forEach((rule, index) => {
    if (!rule || typeof rule !== "object") {
      if (strict) throw bad("Luật từ cấm không hợp lệ.");
      return;
    }
    const name =
      String(rule.name ?? "")
        .trim()
        .slice(0, MAX_NAME) || `Luật ${index + 1}`;
    let id = String(rule.id ?? "");
    if (!RULE_ID.test(id) || usedIds.has(id)) {
      let next = index + 1;
      while (usedIds.has(String(next))) next++;
      id = String(next);
    }
    usedIds.add(id);
    let list = Array.isArray(rule.list)
      ? rule.list.map((word) => String(word).trim()).filter(Boolean)
      : [];
    const tooLong = list.find((word) => word.length > MAX_WORD_LENGTH);
    if (tooLong && strict)
      throw bad(
        `Luật "${name}": từ cấm dài tối đa ${MAX_WORD_LENGTH} ký tự ("${tooLong.slice(0, 20)}…").`,
      );
    list = [...new Set(list.filter((word) => word.length <= MAX_WORD_LENGTH))];
    total += list.length;
    if (total > MAX_WORDS) {
      if (strict) throw bad(`Tổng số từ cấm tối đa ${MAX_WORDS}.`);
      list = list.slice(0, Math.max(0, list.length - (total - MAX_WORDS)));
      total = MAX_WORDS;
    }
    const label = `luật "${name}"`;
    const enabled = Boolean(rule.enabled);
    if (strict && enabled && !list.length)
      throw bad(`Luật "${name}": nhập ít nhất một từ trước khi bật.`);
    config.wordRules.push({
      id,
      name,
      enabled: enabled && list.length > 0,
      list,
      action: action(rule.action, RULE_DEFAULT.action, label),
      duration: duration(rule.duration, RULE_DEFAULT.duration, label),
      warning: warning(rule.warning, label),
    });
  });

  const spam = input.spam || {};
  const integer = (value, fallback, min, max, label) => {
    const number = Number(value ?? fallback);
    if (Number.isInteger(number) && number >= min && number <= max)
      return number;
    if (strict) throw bad(`${label} phải từ ${min} đến ${max}.`);
    return fallback;
  };
  config.spam = {
    enabled: Boolean(spam.enabled),
    channels: ids(spam.channels, "kênh"),
    threshold: integer(spam.threshold, 3, 2, 10, "Số kênh"),
    windowSeconds: integer(spam.windowSeconds, 30, 5, 600, "Khoảng thời gian"),
    action: action(spam.action, DEFAULTS.spam.action, "chống spam"),
    duration: duration(spam.duration, DEFAULTS.spam.duration, "chống spam"),
    warning: warning(spam.warning, "chống spam"),
  };

  const honeypot = input.honeypot || {};
  const channelId = honeypot.channelId ? String(honeypot.channelId) : null;
  if (channelId && !SNOWFLAKE.test(channelId)) {
    if (strict) throw bad("Mã kênh bẫy không hợp lệ.");
  }
  config.honeypot = {
    enabled:
      Boolean(honeypot.enabled) &&
      Boolean(channelId && SNOWFLAKE.test(channelId)),
    channelId: channelId && SNOWFLAKE.test(channelId) ? channelId : null,
    action: action(honeypot.action, DEFAULTS.honeypot.action, "kênh bẫy"),
    duration: duration(
      honeypot.duration,
      DEFAULTS.honeypot.duration,
      "kênh bẫy",
    ),
    warning: warning(honeypot.warning, "kênh bẫy"),
  };
  if (strict && honeypot.enabled && !config.honeypot.channelId)
    throw bad("Chọn kênh bẫy trước khi bật.");
  config.exemptRoles = ids(input.exemptRoles, "role");
  return config;
}

function createAutomodConfig(db, { now = Date.now } = {}) {
  const cache = new Map();
  const get = db.prepare(
    "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
  );
  const set = db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  );
  return {
    config(guildId) {
      const key = String(guildId || "");
      if (!key) return emptyConfig();
      if (cache.has(key)) return cache.get(key);
      let value = null;
      try {
        value = JSON.parse(get.get(key, SETTING_KEY)?.setting_value || "null");
      } catch {}
      const config = normalizeConfig(value);
      cache.set(key, config);
      return config;
    },
    setConfig(guildId, input, adminId) {
      const config = normalizeConfig(input, { strict: true });
      set.run(
        String(guildId),
        SETTING_KEY,
        JSON.stringify(config),
        String(adminId),
        now(),
      );
      cache.set(String(guildId), config);
      return config;
    },
    clearCache: () => cache.clear(),
  };
}

let shared = null;
function automodConfig() {
  return (shared ||= createAutomodConfig(require("../db").db));
}

module.exports = {
  ACTIONS,
  DEFAULTS,
  MAX_WORDS,
  MAX_RULES,
  MAX_WARNING,
  emptyConfig,
  normalizeConfig,
  createAutomodConfig,
  automodConfig,
};
