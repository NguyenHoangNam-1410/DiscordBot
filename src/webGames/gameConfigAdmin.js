"use strict";

// Cấu hình game trên trang quản trị: dùng chung gameConfigService với lệnh /game nên hai nơi luôn khớp.
// Nhóm: bảo trì & kênh game, giới hạn cược & hệ số thắng, phần thưởng/EXP/drop/Gacha.
const { ChannelType } = require("discord.js");
const config = require("../services/gameConfigService");
const { GAMES, GAME_LABELS } = require("../services/gameChannelService");
const { BET_GAMES } = require("../services/gameBetLimitService");
const { WIN_MULTIPLIER_GAMES } = require("../services/winMultiplierService");
const rewards = require("../services/gameRewardService");
const access = require("../services/chatbotAccessService");

const SINGLE_CHANNEL = new Set(["vuatiengviet"]);
const COVUA_KEY = "REWARD_COVUA";
const COVUA_SPEC = Object.freeze({
  label: "Thưởng Cờ vua (cơ sở × N²)",
  type: "integer",
  min: 1,
  max: 40_000,
  note: "Thưởng cơ sở của ván cờ vua; nhân với bình phương số người chơi.",
});
// Thứ tự và tiêu đề các mục thưởng/EXP/drop.
const REWARD_SECTIONS = Object.freeze([
  {
    title: "Kinh tế & Vua tiếng Việt",
    keys: [
      "ECONOMY_STARTING_COINS",
      "VUATIENGVIET_REWARD",
      COVUA_KEY,
      "HARD_QUESTION_CHANCE",
      "HARD_QUESTION_DURATION_SECONDS",
      "VTV_DAILY_SKIP_LIMIT",
    ],
  },
  {
    title: "EXP & drop sau ván",
    keys: [
      "LEVEL_XP_PER_LEVEL",
      "GAME_EXP_BASE",
      "GAME_EXP_WIN_COIN_DIVISOR",
      "GAME_EXP_MAX",
      "GAME_COIN_DROP_CHANCE",
      "GAME_COIN_DROP_MIN",
      "GAME_COIN_DROP_MAX",
    ],
  },
  {
    title: "Tỷ lệ Gacha",
    keys: ["XU", "R", "SR", "SSR", "UR"].map((tier) => `GACHA_RATE_${tier}`),
  },
]);

const CHATBOT_KEYS = Object.freeze([
  "CHATBOT_PROVIDER",
  "OPENAI_MODEL",
  "CHATBOT_DAILY_LIMIT",
  "CHATBOT_MAX_TOKENS",
  "CHATBOT_RETRY_DELAY_MS",
  "CHATBOT_GOOGLE_SEARCH",
  "CHATBOT_CHANNEL",
]);
const WIN_KEYS = WIN_MULTIPLIER_GAMES.map(
  (item) => `WIN_MULT_${item.game.toUpperCase()}`,
);
const ALLOWED = new Set([
  ...GAMES.flatMap((game) => [`MAINTENANCE_${game}`, `CHANNELS_${game}`]),
  ...BET_GAMES.map((game) => `MAX_BET_${game}`),
  ...WIN_KEYS,
  "POKER_ANTE",
  ...CHATBOT_KEYS,
  ...REWARD_SECTIONS.flatMap((section) => section.keys),
]);

function fail(message, httpStatus = 400) {
  return Object.assign(new Error(message), { httpStatus });
}
function rangeText(spec) {
  return `${spec.min}–${spec.max}${spec.type === "integer" ? " (số nguyên)" : ""}`;
}

// Chi tiết một mục để gửi cho trang web (không kèm RegExp hay mã nội bộ).
function view(guildId, key) {
  if (key === COVUA_KEY) {
    const value = rewards.getGameReward(guildId, "covua");
    const custom = Boolean(
      require("../db")
        .db.prepare("SELECT 1 FROM game_rewards WHERE guild_id=? AND game=?")
        .get(String(guildId), "covua"),
    );
    return {
      key,
      ...pick(COVUA_SPEC),
      fallback: rewards.DEFAULT_REWARDS.covua,
      value,
      customized: custom,
    };
  }
  const detail = config.getGameConfigDetail(guildId, key);
  return {
    key,
    ...pick(detail),
    fallback: config.getGameConfigDefault(key),
    value: detail.value,
    customized: detail.customized,
  };
}
const pick = ({ label, type, min, max, note, choices, pattern }) => ({
  label,
  type,
  min,
  max,
  note,
  ...(choices ? { choices } : {}),
  ...(pattern ? { pattern: pattern.source } : {}),
});

function channelIds(item) {
  return String(item.value || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function chatbotView(guildId) {
  const chatbot = require("../services/chatbotService");
  const level = access.level(guildId);
  return {
    access: {
      level,
      ...(level === "shared"
        ? { ...access.settings(guildId), used: access.usage(guildId) }
        : {}),
    },
    // Không bao giờ gửi khóa API; chỉ cho biết đã có hay chưa.
    status: {
      keyConfigured: Boolean(process.env.OPENAI_API_KEY),
      baseUrlOverride: Boolean(process.env.OPENAI_BASE_URL),
      models: chatbot.models(guildId),
      ready: chatbot.isConfigured(guildId),
      googleSearchActive: chatbot.useGoogleSearch(guildId),
      defaultModels: Object.fromEntries(
        Object.entries(chatbot.PROVIDERS).map(([name, item]) => [
          name,
          item.model,
        ]),
      ),
    },
    items: CHATBOT_KEYS.filter((key) => !access.isLocked(guildId, key)).map(
      (key) => view(guildId, key),
    ),
  };
}

function read(guildId) {
  return {
    pity: require("../services/gachaService").PITY,
    chatbot: chatbotView(guildId),
    maintenance: GAMES.map((game) => {
      const channels = view(guildId, `CHANNELS_${game}`);
      return {
        game,
        label: GAME_LABELS[game] || game,
        single: SINGLE_CHANNEL.has(game),
        maintenance: view(guildId, `MAINTENANCE_${game}`),
        channels: { ...channels, ids: channelIds(channels) },
      };
    }),
    limits: {
      bets: BET_GAMES.map((game) => ({
        game,
        label: GAME_LABELS[game] || game,
        item: view(guildId, `MAX_BET_${game}`),
      })),
      wins: WIN_MULTIPLIER_GAMES.map((entry) => ({
        game: entry.game,
        label: `${entry.emoji} ${entry.label}`,
        item: view(guildId, `WIN_MULT_${entry.game.toUpperCase()}`),
      })),
      ante: view(guildId, "POKER_ANTE"),
    },
    rewards: REWARD_SECTIONS.map((section) => ({
      title: section.title,
      items: section.keys.map((key) => view(guildId, key)),
    })),
  };
}

// Kiểm tra cấu hình chatbot đã lưu; mỗi server cách nhau ít nhất 10 giây.
const TEST_COOLDOWN_MS = 10_000;
const lastTests = new Map();
async function testChatbot(guildId, now = Date.now()) {
  const chatbot = require("../services/chatbotService");
  if (access.level(guildId) !== "home")
    throw fail("Chỉ kiểm tra được ở server chính của bot.", 403);
  if (!chatbot.isConfigured(guildId))
    throw fail("Chưa kiểm tra được: cần khóa API trong .env và một model.");
  if (now - (lastTests.get(guildId) ?? -Infinity) < TEST_COOLDOWN_MS)
    throw fail("Vừa kiểm tra xong, hãy đợi 10 giây rồi thử lại.", 429);
  lastTests.set(guildId, now);
  return { results: await chatbot.testConnection(guildId) };
}

function applyOne(guildId, change, userId) {
  const { key } = change;
  if (key === COVUA_KEY) {
    if (change.reset)
      return require("../db")
        .db.prepare("DELETE FROM game_rewards WHERE guild_id=? AND game=?")
        .run(String(guildId), "covua");
    try {
      return rewards.setGameReward(guildId, "covua", change.value);
    } catch {
      throw fail(
        `${COVUA_SPEC.label}: nhập số nguyên ${rangeText(COVUA_SPEC)}.`,
      );
    }
  }
  return change.reset
    ? config.resetGameConfig(guildId, key)
    : config.setGameConfig(guildId, key, change.value, userId);
}

// guild: để kiểm tra kênh. Nhận danh sách {key, value} hoặc {key, reset:true}; sai một mục thì không lưu gì.
function write(guild, changes, userId, db) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 80)
    throw fail("Danh sách thay đổi không hợp lệ.");
  const spec = (key) =>
    key === COVUA_KEY ? COVUA_SPEC : config.GAME_CONFIG_SPECS[key];
  const seen = new Set();
  const clean = [];
  for (const raw of changes) {
    const key = String(raw?.key || "");
    if (!ALLOWED.has(key))
      throw fail("Có mục cấu hình không được phép chỉnh ở đây.");
    if (access.isLocked(guild.id, key)) throw fail(access.LOCKED_TEXT, 403);
    if (seen.has(key)) throw fail("Một mục cấu hình bị gửi hai lần.");
    seen.add(key);
    clean.push(
      raw.reset
        ? { key, reset: true }
        : {
            key,
            // Số thập phân kiểu Việt Nam (2,5) cũng được nhận; kênh là chuỗi nên giữ dấu phẩy.
            value: (() => {
              const text = raw.value == null ? "" : String(raw.value).trim();
              return spec(key).type === "string"
                ? text
                : text.replace(",", ".");
            })(),
          },
    );
  }
  for (const change of clean) {
    if (
      change.reset ||
      !(
        change.key.startsWith("CHANNELS_") || change.key === "CHATBOT_CHANNEL"
      ) ||
      !change.value.trim()
    )
      continue;
    for (const id of change.value.split(/\s*,\s*/)) {
      const channel = guild.channels?.cache?.get?.(id.trim());
      if (!channel || channel.type !== ChannelType.GuildText)
        throw fail(
          "Chỉ nhận kênh văn bản thuộc server này. Hãy tải lại trang.",
        );
    }
  }
  const run = db.transaction(() => {
    // Khoảng drop tối thiểu/tối đa phụ thuộc nhau: thử lại sau khi các mục khác đã ghi.
    let pending = clean;
    for (let round = 0; round < 3 && pending.length; round++) {
      const retry = [];
      for (const change of pending) {
        try {
          applyOne(guild.id, change, userId);
        } catch (error) {
          if (error.message === "INVALID_DROP_RANGE" && round < 2) {
            retry.push(change);
            continue;
          }
          if (error.message === "INVALID_DROP_RANGE")
            throw fail("Xu drop tối thiểu không được lớn hơn tối đa.");
          if (error.message === "INVALID_GAME_CONFIG_VALUE")
            throw fail(
              `${spec(change.key).label}: giá trị phải ${
                spec(change.key).choices
                  ? `là một trong: ${spec(change.key).choices.join(", ")}`
                  : spec(change.key).type === "string"
                    ? "hợp lệ"
                    : `trong khoảng ${rangeText(spec(change.key))}`
              }.`,
            );
          throw error;
        }
      }
      pending = retry;
    }
  });
  run();
}

// Dùng cho xuất/nhập cấu hình: giá trị đã chỉnh của từng mục, null = đang theo mặc định.
const values = (guildId) =>
  Object.fromEntries(
    [...ALLOWED]
      .filter((key) => !access.isLocked(guildId, key))
      .map((key) => {
        const item = view(guildId, key);
        return [key, item.customized ? item.value : null];
      }),
  );
const fallback = (key) =>
  key === COVUA_KEY
    ? rewards.DEFAULT_REWARDS.covua
    : config.getGameConfigDefault(key);

module.exports = { read, write, testChatbot, values, fallback, ALLOWED };
