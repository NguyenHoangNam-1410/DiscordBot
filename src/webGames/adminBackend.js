"use strict";

// Phần Discord của trang quản trị: kiểm tra quyền và đọc/ghi danh sách kênh chặn.
const { PermissionFlagsBits } = require("discord.js");
const blocks = require("../services/channelBlockService");

function botAdminIds() {
  return String(process.env.ADMIN_USER_ID || "")
    .split(/[,;\n]/)
    .map((id) => id.trim())
    .filter(Boolean);
}

function createAdminBackend(client, { db } = {}) {
  function guildOf(guildId) {
    const guild = client.guilds.cache.get(String(guildId));
    if (!guild)
      throw Object.assign(new Error("Bot không còn ở trong server này."), {
        httpStatus: 404,
      });
    return guild;
  }
  async function isAdmin(guildId, userId) {
    const guild = client.guilds.cache.get(String(guildId));
    if (!guild) return false;
    if (botAdminIds().includes(String(userId))) return true;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    return Boolean(member?.permissions.has(PermissionFlagsBits.Administrator));
  }
  function gameChannels(guildId) {
    const {
      listGameChannels,
      GAME_LABELS,
    } = require("../services/gameChannelService");
    const map = {};
    for (const row of listGameChannels(guildId))
      (map[row.channel_id] ||= []).push(GAME_LABELS[row.game] || row.game);
    return map;
  }
  function listChannels(guildId) {
    const guild = guildOf(guildId);
    const games = gameChannels(guild.id);
    const view = blocks.listGuildChannels(guild, db);
    for (const channel of view.channels)
      channel.games = games[channel.id] || [];
    const info = blocks.blockInfo(guild.id, db);
    return { ...view, updatedAt: info?.updatedAt || null };
  }
  function setBlocked(guildId, ids, userId) {
    const guild = guildOf(guildId);
    if (!Array.isArray(ids))
      throw Object.assign(new Error("Danh sách kênh không hợp lệ."), {
        httpStatus: 400,
      });
    const known = new Set(
      blocks.listGuildChannels(guild, db).channels.map((channel) => channel.id),
    );
    if (ids.some((id) => !known.has(String(id))))
      throw Object.assign(
        new Error(
          "Có kênh không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
        ),
        { httpStatus: 400 },
      );
    return blocks.setBlockedChannels(guild.id, ids, userId, db);
  }
  return { isAdmin, listChannels, setBlocked };
}

module.exports = { createAdminBackend };
