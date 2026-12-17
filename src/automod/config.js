"use strict";

// Cấu hình automod theo server, lưu trong game_settings (key "automod").
const { parseDuration } = require("../utils/duration");

const SETTING_KEY = "automod";
const SNOWFLAKE = /^\d{17,20}$/;
const ACTIONS = ["delete", "warn", "mute", "kick", "ban"];
const MAX_WORDS = 500;
const MAX_WORD_LENGTH = 64;
const MAX_IDS = 200;

const DEFAULTS = Object.freeze({
  words: { enabled: false, list: [], action: "warn", duration: "10m" },
  spam: {
    enabled: false,
    channels: [],
    threshold: 3,
    windowSeconds: 30,
    action: "mute",
    duration: "1h",
  },
  honeypot: { enabled: false, channelId: null, action: "ban", duration: "1d" },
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
  const words = input.words || {};
  let list = Array.isArray(words.list)
    ? words.list.map((word) => String(word).trim()).filter(Boolean)
    : [];
  if (list.length > MAX_WORDS) {
    if (strict) throw bad(`Tối đa ${MAX_WORDS} từ cấm.`);
    list = list.slice(0, MAX_WORDS);
  }
  const tooLong = list.find((word) => word.length > MAX_WORD_LENGTH);
  if (tooLong && strict)
    throw bad(
      `Từ cấm dài tối đa ${MAX_WORD_LENGTH} ký tự: "${tooLong.slice(0, 20)}…"`,
    );
  list = list.filter((word) => word.length <= MAX_WORD_LENGTH);
  config.words = {
    enabled: Boolean(words.enabled),
    list: [...new Set(list)],
    action: action(words.action, DEFAULTS.words.action, "từ cấm"),
    duration: duration(words.duration, DEFAULTS.words.duration, "từ cấm"),
  };
  if (strict && config.words.enabled && !config.words.list.length)
    throw bad("Nhập ít nhất một từ cấm trước khi bật.");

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
  emptyConfig,
  normalizeConfig,
  createAutomodConfig,
  automodConfig,
};
