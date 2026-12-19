"use strict";

// Thống kê emoji/sticker của server: nghe tin nhắn và reaction, gộp số liệu cho lệnh /thongke và trang quản trị.
// Bỏ qua tin/reaction của bot và webhook; tin nhắn trên DM không tính.
const { Events } = require("discord.js");
const {
  createEmojiStatsStore,
  vnDay,
  typeOf,
  DAY,
  DAY_MS,
  KINDS,
  SOURCES,
  TYPES,
} = require("./store");

const CUSTOM = /<(a?):(\w{2,32}):(\d{17,20})>/g;
const PICTO = String.raw`(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*`;
const UNICODE = new RegExp(
  String.raw`\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|${PICTO}(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*`,
  "gu",
);
// Sticker: 1 PNG, 2 APNG, 3 Lottie, 4 GIF.
const ANIMATED_STICKER = new Set([2, 3, 4]);
const RANGES = Object.freeze({
  today: { days: 1, label: "Hôm nay" },
  "7d": { days: 7, label: "7 ngày" },
  "30d": { days: 30, label: "30 ngày" },
  "90d": { days: 90, label: "90 ngày" },
  all: { days: null, label: "Toàn bộ" },
});
const KIND_LABELS = Object.freeze({
  unicode: "Unicode",
  static: "Tĩnh",
  animated: "Động",
});
const SOURCE_LABELS = Object.freeze({
  message: "Trong tin nhắn",
  reaction: "Reaction",
  sticker: "Gửi sticker",
});
const MAX_CUSTOM_DAYS = 3660;
const PRUNE_MS = 6 * 3_600_000;

const invalid = (message) =>
  Object.assign(new Error(message), { httpStatus: 400, code: "INVALID" });

function unicodeItem(text) {
  const key = String(text).replace(/\uFE0F/g, "");
  if (!key || key.length > 64) return null;
  return { key: "u:" + key, name: String(text), kind: "unicode" };
}
function customItem(id, name, animated) {
  return {
    key: "c:" + id,
    name: String(name || "emoji"),
    kind: animated ? "animated" : "static",
  };
}

// Emoji khác nhau trong nội dung tin (mỗi loại tính một lần).
function parseContent(content) {
  const text = String(content || "");
  const items = new Map();
  for (const [, animated, name, id] of text.matchAll(CUSTOM)) {
    const item = customItem(id, name, animated);
    if (!items.has(item.key)) items.set(item.key, item);
  }
  for (const [match] of text.replace(CUSTOM, " ").matchAll(UNICODE)) {
    const item = unicodeItem(match);
    if (item && !items.has(item.key)) items.set(item.key, item);
  }
  return [...items.values()];
}
function reactionItem(emoji) {
  if (!emoji) return null;
  if (emoji.id) return customItem(emoji.id, emoji.name, emoji.animated);
  return emoji.name ? unicodeItem(emoji.name) : null;
}
function stickerItem(sticker) {
  if (!sticker?.id) return null;
  return {
    key: "s:" + sticker.id,
    name: String(sticker.name || "sticker"),
    kind: ANIMATED_STICKER.has(Number(sticker.format)) ? "animated" : "static",
  };
}
function messageItems(message) {
  const items = parseContent(message.content);
  for (const sticker of message.stickers?.values?.() || []) {
    const item = stickerItem(sticker);
    if (item && !items.some((other) => other.key === item.key))
      items.push(item);
  }
  return items;
}

// Khoảng thời gian theo ngày giờ Việt Nam: preset hoặc from/to (YYYY-MM-DD).
function resolveRange({ range = "30d", from = null, to = null } = {}, at) {
  const today = vnDay(at);
  if (from || to) {
    if ((from && !DAY.test(from)) || (to && !DAY.test(to)))
      throw invalid("Ngày phải có dạng YYYY-MM-DD.");
    const end = to || today;
    if (from && from > end)
      throw invalid("Ngày bắt đầu phải trước ngày kết thúc.");
    if (from && (Date.parse(end) - Date.parse(from)) / DAY_MS > MAX_CUSTOM_DAYS)
      throw invalid("Khoảng thời gian tối đa 10 năm.");
    return {
      key: "custom",
      from: from || null,
      to: end,
      label: `${from ? formatDay(from) : "đầu"} → ${formatDay(end)}`,
    };
  }
  const preset = RANGES[range];
  if (!preset) throw invalid("Khoảng thời gian không hợp lệ.");
  return {
    key: range,
    from: preset.days ? vnDay(at - (preset.days - 1) * DAY_MS) : null,
    to: today,
    label: preset.label,
  };
}
function formatDay(day) {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}
function addDays(day, n) {
  return new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);
}
// Ngày → nhãn nhóm khi khoảng dài: tuần (thứ Hai) hoặc tháng.
function bucketOf(day, bucket) {
  if (bucket === "month") return day.slice(0, 7) + "-01";
  if (bucket === "week") {
    const weekday = (new Date(Date.parse(day)).getUTCDay() + 6) % 7;
    return addDays(day, -weekday);
  }
  return day;
}
function series(rows, from, to) {
  const start = from || rows[0]?.day || to;
  const span = Math.round((Date.parse(to) - Date.parse(start)) / DAY_MS) + 1;
  const bucket = span <= 92 ? "day" : span <= 730 ? "week" : "month";
  const points = new Map();
  for (let day = start; day <= to; day = addDays(day, 1)) {
    const at = bucketOf(day, bucket);
    if (!points.has(at))
      points.set(at, {
        from: at,
        unicode: 0,
        static: 0,
        animated: 0,
        total: 0,
      });
  }
  for (const row of rows) {
    const point = points.get(bucketOf(row.day, bucket));
    if (!point) continue;
    const kind = KINDS.includes(row.kind) ? row.kind : "unicode";
    point[kind] += row.uses;
    point.total += row.uses;
  }
  return { bucket, points: [...points.values()] };
}

function emojiUrl(id, animated) {
  return `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=64`;
}
function stickerUrl(id, kind, format) {
  if (Number(format) === 3) return null; // Lottie: trình duyệt không hiển thị trực tiếp.
  return `https://cdn.discordapp.com/stickers/${id}.${Number(format) === 4 ? "gif" : "png"}?size=160`;
}
// Emoji/sticker hiện có của server (để biết cái nào chưa dùng lần nào).
function guildAssets(guild, type) {
  if (type === "sticker")
    return [...(guild?.stickers?.cache?.values?.() || [])].map((sticker) => {
      const item = stickerItem(sticker);
      return { ...item, format: Number(sticker.format) || 1 };
    });
  return [...(guild?.emojis?.cache?.values?.() || [])].map((emoji) =>
    customItem(emoji.id, emoji.name, emoji.animated),
  );
}

function createEmojiStatsService({
  store = null,
  db = null,
  logger = null,
  now = Date.now,
} = {}) {
  const stats =
    store || createEmojiStatsStore(db || require("../db").db, { now });
  let client = null;
  let pruneTimer = null;
  const fail = (what, error) =>
    logger?.warn(
      { err: error?.message || String(error), what },
      "emoji stats failed",
    );

  function onMessage(message) {
    if (!message?.guildId || message.author?.bot || message.webhookId) return 0;
    const items = messageItems(message);
    if (!items.length) return 0;
    return stats.recordMessage(
      message.guildId,
      message.author.id,
      items,
      now(),
    );
  }
  async function onReactionAdd(reaction, user) {
    let message = reaction?.message;
    if (!message?.guildId || !user?.id) return false;
    if (user.partial) user = await user.fetch().catch(() => null);
    if (!user || user.bot) return false;
    const item = reactionItem(reaction.emoji);
    if (!item) return false;
    // Reaction trên tin của bot (menu chọn role, bình chọn…) không tính.
    if (!message.author) message = await message.fetch().catch(() => null);
    if (!message?.author || message.author.bot || message.webhookId)
      return false;
    return stats.addReaction(message.guildId, message.id, user.id, item, now());
  }
  function onReactionRemove(reaction, user) {
    const item = reactionItem(reaction?.emoji);
    if (!item || !reaction.message?.id || !user?.id) return 0;
    return stats.removeReactions(reaction.message.id, {
      userId: user.id,
      key: item.key,
    });
  }
  function onRemoveAll(message) {
    if (!message?.id) return 0;
    return stats.removeReactions(message.id);
  }
  function onRemoveEmoji(reaction) {
    const item = reactionItem(reaction?.emoji);
    if (!item || !reaction.message?.id) return 0;
    return stats.removeReactions(reaction.message.id, { key: item.key });
  }

  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        try {
          const result = fn(...args);
          if (result?.catch) result.catch((error) => fail(name, error));
        } catch (error) {
          fail(name, error);
        }
      });
    safe(Events.MessageCreate, onMessage);
    safe(Events.MessageReactionAdd, onReactionAdd);
    safe(Events.MessageReactionRemove, onReactionRemove);
    safe(Events.MessageReactionRemoveAll, onRemoveAll);
    safe(Events.MessageReactionRemoveEmoji, onRemoveEmoji);
    const prune = () => {
      try {
        stats.prune(now());
      } catch (error) {
        fail("prune", error);
      }
    };
    prune();
    pruneTimer = setInterval(prune, PRUNE_MS);
    pruneTimer.unref?.();
  }
  function stop() {
    if (pruneTimer) clearInterval(pruneTimer);
    pruneTimer = null;
  }

  // Báo cáo cho một server. options: range/from/to, type (emoji|sticker), kind, source,
  // order (most|least), userId (chỉ emoji của người này), key (chi tiết một emoji), limit.
  function report(guild, options = {}) {
    const guildId = String(guild?.id || options.guildId || "");
    if (!guildId) throw invalid("Thiếu server.");
    const type = TYPES.includes(options.type) ? options.type : "emoji";
    const kind = options.kind ? String(options.kind) : null;
    if (kind && !KINDS.includes(kind))
      throw invalid("Kiểu emoji không hợp lệ.");
    if (type === "sticker" && kind === "unicode")
      throw invalid("Sticker không có kiểu Unicode.");
    const source = options.source ? String(options.source) : null;
    if (source && !SOURCES.includes(source))
      throw invalid("Nguồn không hợp lệ.");
    const order = options.order === "least" ? "least" : "most";
    const userId = options.userId ? String(options.userId) : null;
    const key = options.key ? String(options.key) : null;
    if (key && typeOf(key) !== type) throw invalid("Emoji không đúng loại.");
    const range = resolveRange(options, now());
    const filter = {
      from: range.from,
      to: range.to,
      type,
      kind,
      source,
      userId,
    };

    const rows = stats.ranking(guildId, filter);
    const byKey = new Map(
      rows.map((row) => [row.key, { ...row, type, server: false }]),
    );
    const assets = guildAssets(guild, type);
    // Thêm emoji/sticker của server chưa dùng lần nào (0 lượt); khi xem riêng một người thì bỏ qua.
    for (const asset of assets) {
      const row = byKey.get(asset.key);
      if (row) {
        Object.assign(row, {
          name: asset.name,
          kind: asset.kind,
          server: true,
        });
        if (asset.format) row.format = asset.format;
      } else if (!userId && (!kind || asset.kind === kind))
        byKey.set(asset.key, {
          ...asset,
          type,
          server: true,
          uses: 0,
          messages: 0,
          reactions: 0,
          stickers: 0,
          users: 0,
          lastDay: null,
        });
    }
    const items = [...byKey.values()].map((item) => {
      const id = item.key.slice(2);
      const url = item.key.startsWith("c:")
        ? emojiUrl(id, item.kind === "animated")
        : item.key.startsWith("s:")
          ? stickerUrl(id, item.kind, item.format)
          : null;
      return { ...item, id: item.key.startsWith("u:") ? null : id, url };
    });
    items.sort((a, b) =>
      order === "least"
        ? a.uses - b.uses || a.name.localeCompare(b.name)
        : b.uses - a.uses || a.name.localeCompare(b.name),
    );
    const totals = {
      uses: 0,
      distinct: rows.length,
      users: stats.userCount(guildId, filter),
      byKind: { unicode: 0, static: 0, animated: 0 },
      bySource: { message: 0, reaction: 0, sticker: 0 },
      serverAssets: assets.length,
      unusedServerAssets: items.filter((item) => item.server && !item.uses)
        .length,
    };
    for (const row of rows) {
      totals.uses += row.uses;
      totals.byKind[KINDS.includes(row.kind) ? row.kind : "unicode"] +=
        row.uses;
      totals.bySource.message += row.messages;
      totals.bySource.reaction += row.reactions;
      totals.bySource.sticker += row.stickers;
    }
    const limit = Math.max(1, Math.min(Number(options.limit) || 500, 1000));
    const detailFilter = key ? { ...filter, key } : filter;
    return {
      guildId,
      type,
      kind,
      source,
      order,
      userId,
      key,
      range,
      since: stats.firstDay(guildId),
      totals,
      items: items.slice(0, limit),
      itemCount: items.length,
      detail: key ? items.find((item) => item.key === key) || null : null,
      users: userId ? [] : stats.topUsers(guildId, detailFilter, 10),
      series: series(stats.daily(guildId, detailFilter), range.from, range.to),
    };
  }

  // Hiển thị trong Discord: emoji tùy chỉnh bot dùng được thì hiện hình, không thì :tên:.
  function display(item) {
    if (!item) return "?";
    if (item.key.startsWith("u:")) return item.name;
    if (item.key.startsWith("s:")) return `🏷️ ${item.name}`;
    const id = item.key.slice(2);
    const usable = item.server || client?.emojis?.cache?.has?.(id);
    return usable
      ? `<${item.kind === "animated" ? "a" : ""}:${item.name}:${id}>`
      : `:${item.name}:`;
  }
  // Emoji người dùng gõ trong lệnh → khóa thống kê.
  function keyFromInput(text, guild, type = "emoji") {
    const value = String(text || "").trim();
    if (!value) return null;
    if (type === "sticker") {
      const id = value.match(/(\d{17,20})/)?.[1];
      const list = guildAssets(guild, "sticker");
      const found = id
        ? list.find((item) => item.key === "s:" + id)
        : list.find((item) => item.name.toLowerCase() === value.toLowerCase());
      return found?.key || (id ? "s:" + id : null);
    }
    const custom =
      value.match(/^<a?:\w{2,32}:(\d{17,20})>$/) ||
      value.match(/^(\d{17,20})$/);
    if (custom) return "c:" + custom[1];
    const named = value.replace(/^:|:$/g, "").toLowerCase();
    const asset = guildAssets(guild, "emoji").find(
      (item) => item.name.toLowerCase() === named,
    );
    if (asset) return asset.key;
    const unicode = parseContent(value);
    return unicode.length === 1 ? unicode[0].key : null;
  }

  return {
    store: stats,
    attach,
    stop,
    report,
    display,
    keyFromInput,
    onMessage,
    onReactionAdd,
    onReactionRemove,
    onRemoveAll,
    onRemoveEmoji,
  };
}

let shared = null;
function emojiStats(options) {
  if (!shared) shared = createEmojiStatsService(options);
  return shared;
}

module.exports = {
  createEmojiStatsService,
  emojiStats,
  parseContent,
  reactionItem,
  stickerItem,
  resolveRange,
  series,
  RANGES,
  KIND_LABELS,
  SOURCE_LABELS,
};
