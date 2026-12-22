"use strict";

const { Options } = require("discord.js");

// Bot chạy trên máy ít RAM nên giới hạn cache tin nhắn của discord.js.
// Nội dung tin cho nhật ký/automod đọc từ SQLite, còn tin cũ được fetch khi cần,
// nên không cần giữ cả lịch sử trong bộ nhớ.
const DEFAULTS = Object.freeze({
  maxPerChannel: 50, // số tin tối đa giữ trong mỗi kênh
  lifetimeSeconds: 900, // tin cũ hơn mức này bị dọn
  intervalSeconds: 300, // chu kỳ quét
});

function positiveInt(value, fallback, { min = 0, max = 1_000_000 } = {}) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

// Đọc từ env để chỉnh mà không cần sửa code; giá trị sai thì dùng mặc định.
function cacheSettings(env = process.env) {
  return {
    maxPerChannel: positiveInt(env.MESSAGE_CACHE_MAX, DEFAULTS.maxPerChannel, {
      min: 0,
      max: 1000,
    }),
    lifetimeSeconds: positiveInt(
      env.MESSAGE_CACHE_LIFETIME_SECONDS,
      DEFAULTS.lifetimeSeconds,
      { min: 30, max: 86_400 },
    ),
    intervalSeconds: positiveInt(
      env.MESSAGE_CACHE_SWEEP_SECONDS,
      DEFAULTS.intervalSeconds,
      { min: 30, max: 86_400 },
    ),
  };
}

function clientCacheOptions(env = process.env) {
  const settings = cacheSettings(env);
  return {
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: settings.maxPerChannel,
    }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      messages: {
        interval: settings.intervalSeconds,
        lifetime: settings.lifetimeSeconds,
      },
    },
  };
}

module.exports = { DEFAULTS, cacheSettings, clientCacheOptions };
