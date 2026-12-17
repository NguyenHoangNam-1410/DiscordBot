"use strict";

// Kênh admin chặn bot nói chuyện. Bot thường có quyền Administrator, mà quyền này bỏ qua mọi
// permission overwrite theo kênh, nên việc chặn phải làm trong code của bot.
const { ChannelType, PermissionFlagsBits } = require("discord.js");

const SETTING_KEY = "blocked_channels";
const MAX_BLOCKED = 500;
const SNOWFLAKE = /^\d{17,20}$/;
const cache = new Map();

// Các kênh có thể nhận tin nhắn của bot; danh mục chỉ dùng để nhóm trên web.
const CHAT_TYPES = new Map([
  [ChannelType.GuildText, "text"],
  [ChannelType.GuildAnnouncement, "announcement"],
  [ChannelType.GuildVoice, "voice"],
  [ChannelType.GuildStageVoice, "stage"],
  [ChannelType.GuildForum, "forum"],
  [ChannelType.GuildMedia, "media"],
]);
const THREAD_TYPES = new Set([
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
]);

const database = () => require("../db").db;

function blockedChannels(guildId, db = database()) {
  const key = String(guildId || "");
  if (!key) return new Set();
  if (cache.has(key)) return cache.get(key);
  const row = db
    .prepare(
      "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
    )
    .get(key, SETTING_KEY);
  let ids = [];
  try {
    ids = JSON.parse(row?.setting_value || "[]");
  } catch {}
  const set = new Set(
    Array.isArray(ids) ? ids.filter((id) => SNOWFLAKE.test(id)) : [],
  );
  cache.set(key, set);
  return set;
}

function setBlockedChannels(guildId, ids, adminId, db = database()) {
  if (!Array.isArray(ids) || ids.length > MAX_BLOCKED)
    throw Object.assign(new Error("Danh sách kênh không hợp lệ."), {
      httpStatus: 400,
    });
  const unique = [...new Set(ids.map(String))];
  if (unique.some((id) => !SNOWFLAKE.test(id)))
    throw Object.assign(new Error("Mã kênh không hợp lệ."), {
      httpStatus: 400,
    });
  unique.sort();
  db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  ).run(
    String(guildId),
    SETTING_KEY,
    JSON.stringify(unique),
    String(adminId),
    Date.now(),
  );
  cache.set(String(guildId), new Set(unique));
  return unique;
}

function blockInfo(guildId, db = database()) {
  const row = db
    .prepare(
      "SELECT updated_by, updated_at FROM game_settings WHERE guild_id=? AND setting_key=?",
    )
    .get(String(guildId), SETTING_KEY);
  return row ? { updatedBy: row.updated_by, updatedAt: row.updated_at } : null;
}

// Luồng (thread) và bài đăng forum theo kênh cha.
function isChannelBlocked(channel, db) {
  if (!channel?.guildId) return false;
  const blocked = blockedChannels(channel.guildId, db);
  if (!blocked.size) return false;
  return (
    blocked.has(String(channel.id)) ||
    Boolean(channel.parentId && blocked.has(String(channel.parentId)))
  );
}

function blockedError() {
  // 50013 = Missing Permissions: code hiện có đã xử lý mã này như "bot không có quyền".
  return Object.assign(
    new Error("Admin đã chặn bot gửi tin nhắn trong kênh này."),
    { code: 50013, status: 403, channelBlocked: true },
  );
}

// Gửi tin, tạo thread/bài forum và tạo thread từ tin nhắn. Sửa/xóa tin cũ của bot vẫn được phép.
const SEND_ROUTE =
  /^\/channels\/(\d{17,20})\/(?:messages|threads|messages\/\d{17,20}\/threads)$/;

// Một chốt chặn duy nhất: mọi channel.send / message.reply / tạo thread đều đi qua REST POST.
// Trả lời slash command và follow-up đi qua /interactions và /webhooks nên không bị ảnh hưởng.
function installSendGuard(client, { logger = null, db } = {}) {
  const rest = client.rest;
  if (rest.__channelBlockGuard) return;
  const post = rest.post.bind(rest);
  rest.post = (route, options) => {
    const match = SEND_ROUTE.exec(String(route));
    const channelId = match?.[1];
    if (channelId) {
      const channel = client.channels.cache.get(channelId);
      // Đang phục vụ người trong nhóm admin: bỏ qua danh sách kênh chặn.
      if (
        !require("./permissionService").bypassesChannelBlock() &&
        isChannelBlocked(channel, db)
      ) {
        logger?.info(
          { channelId, guildId: channel.guildId },
          "blocked bot message in admin-blocked channel",
        );
        return Promise.reject(blockedError());
      }
    }
    return post(route, options);
  };
  rest.__channelBlockGuard = true;
}

function channelKind(channel) {
  return CHAT_TYPES.get(channel.type) || null;
}

function listGuildChannels(guild, db) {
  const blocked = blockedChannels(guild.id, db);
  const me = guild.members.me;
  const categories = [];
  const channels = [];
  for (const channel of guild.channels.cache.values()) {
    if (THREAD_TYPES.has(channel.type)) continue;
    if (channel.type === ChannelType.GuildCategory) {
      categories.push({
        id: channel.id,
        name: channel.name,
        position: channel.rawPosition ?? channel.position ?? 0,
      });
      continue;
    }
    const kind = channelKind(channel);
    if (!kind) continue;
    const permissions = me ? channel.permissionsFor(me) : null;
    channels.push({
      id: channel.id,
      name: channel.name,
      kind,
      parentId: channel.parentId || null,
      position: channel.rawPosition ?? channel.position ?? 0,
      blocked: blocked.has(channel.id),
      botCanView: permissions
        ? permissions.has(PermissionFlagsBits.ViewChannel)
        : null,
      botCanSend: permissions
        ? permissions.has(
            channel.type === ChannelType.GuildForum ||
              channel.type === ChannelType.GuildMedia
              ? PermissionFlagsBits.SendMessagesInThreads
              : PermissionFlagsBits.SendMessages,
          )
        : null,
    });
  }
  const byPosition = (a, b) =>
    a.position - b.position || a.id.localeCompare(b.id);
  categories.sort(byPosition);
  channels.sort(byPosition);
  const known = new Set(channels.map((channel) => channel.id));
  return {
    guild: { id: guild.id, name: guild.name },
    categories,
    channels,
    // Kênh đã bị xóa vẫn giữ trong danh sách chặn cho tới lần lưu kế tiếp.
    missing: [...blocked].filter((id) => !known.has(id)),
  };
}

function clearCache() {
  cache.clear();
}

module.exports = {
  SETTING_KEY,
  MAX_BLOCKED,
  blockedChannels,
  setBlockedChannels,
  blockInfo,
  isChannelBlocked,
  installSendGuard,
  listGuildChannels,
  clearCache,
};
