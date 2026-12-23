"use strict";

// Dùng chung cho các tính năng đăng tin từ admin web (Thông báo, Reaction role).
const { PermissionFlagsBits } = require("discord.js");
const blocks = require("../services/channelBlockService");
const { expandEmoji } = require("../utils/emoji");

const fail = (message, httpStatus = 400) =>
  Object.assign(new Error(message), { httpStatus });

// @everyone/@here gõ trong nội dung không phải lời gọi: chèn ký tự ẩn để Discord không ping.
function prepareText(guild, text) {
  return expandEmoji(guild, String(text ?? "").replace(/\r\n?/g, "\n"))
    .replace(/@(everyone|here)/g, "@\u200b$1")
    .trim();
}
function parseColor(value, fallback) {
  if (value == null) return fallback;
  const match = /^#([0-9a-f]{6})$/i.exec(String(value));
  if (!match) throw fail("Màu không hợp lệ.");
  return parseInt(match[1], 16);
}

// Kênh đăng hợp lệ và bot đủ quyền gửi; trả về { channel, can(flag) }.
function postChannel(
  guild,
  channelId,
  { db, embed = false, file = false } = {},
) {
  const channel = guild.channels.cache.get(String(channelId || ""));
  if (!channel) throw fail("Hãy chọn kênh đăng.");
  const kind = blocks
    .listGuildChannels(guild, db)
    .channels.find((item) => item.id === channel.id)?.kind;
  if (!["text", "announcement"].includes(kind))
    throw fail("Chỉ đăng được vào kênh chat hoặc kênh thông báo.");
  const permissions = guild.members.me
    ? channel.permissionsFor(guild.members.me)
    : null;
  const can = (flag) => !permissions || permissions.has(flag);
  if (
    !can(PermissionFlagsBits.ViewChannel) ||
    !can(PermissionFlagsBits.SendMessages)
  )
    throw fail("Bot không có quyền gửi tin ở kênh này.");
  if (embed && !can(PermissionFlagsBits.EmbedLinks))
    throw fail("Bot thiếu quyền Embed Links ở kênh này.");
  if (file && !can(PermissionFlagsBits.AttachFiles))
    throw fail(
      "Bot thiếu quyền Attach Files ở kênh này nên chưa gửi được ảnh.",
    );
  return { channel, can };
}

module.exports = { fail, prepareText, parseColor, postChannel };
