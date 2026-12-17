"use strict";

// Phần Discord của trang quản trị: kiểm tra quyền và đọc/ghi danh sách kênh chặn.
const { PermissionFlagsBits } = require("discord.js");
const blocks = require("../services/channelBlockService");
const permissions = require("../services/permissionService");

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
    if (permissions.isBotOwner(userId)) return true;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    return Boolean(
      member &&
      permissions.isAdminGroup(
        { ...permissions.fromMember(member), guildId: guild.id },
        db,
      ),
    );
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
  // Sửa phân quyền chỉ dành cho chủ bot và người có quyền Administrator của Discord:
  // role được cấp "admin" không tự nâng quyền cho role khác được.
  async function canManagePermissions(guildId, userId) {
    const guild = client.guilds.cache.get(String(guildId));
    if (!guild) return false;
    if (permissions.isBotOwner(userId)) return true;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    return Boolean(
      member?.permissions?.has?.(PermissionFlagsBits.Administrator),
    );
  }
  function assignableRoles(guild) {
    return [...guild.roles.cache.values()]
      .filter((role) => role.id !== guild.id && !role.managed)
      .sort((a, b) => b.position - a.position || a.id.localeCompare(b.id))
      .map((role) => ({
        id: role.id,
        name: role.name,
        color: role.color
          ? `#${role.color.toString(16).padStart(6, "0")}`
          : null,
        position: role.position,
        administrator: Boolean(
          role.permissions?.has?.(PermissionFlagsBits.Administrator),
        ),
      }));
  }
  async function listPermissions(guildId, userId) {
    const guild = guildOf(guildId);
    const roles = assignableRoles(guild);
    const known = new Set(roles.map((role) => role.id));
    const grants = permissions.grants(guild.id, db);
    const missing = new Set();
    const view = {};
    for (const { key } of permissions.PERMISSIONS) {
      view[key] = [...grants[key]].filter((id) => known.has(id));
      for (const id of grants[key]) if (!known.has(id)) missing.add(id);
    }
    return {
      guild: { id: guild.id, name: guild.name },
      catalog: permissions.PERMISSIONS,
      roles,
      grants: view,
      missingRoles: missing.size,
      canEdit: await canManagePermissions(guild.id, userId),
    };
  }
  async function setPermissions(guildId, grants, userId) {
    const guild = guildOf(guildId);
    if (!(await canManagePermissions(guild.id, userId)))
      throw Object.assign(
        new Error(
          "Chỉ chủ bot hoặc người có quyền Administrator mới được sửa phân quyền.",
        ),
        { httpStatus: 403 },
      );
    const known = new Set(assignableRoles(guild).map((role) => role.id));
    if (grants && typeof grants === "object")
      for (const roles of Object.values(grants))
        if (Array.isArray(roles) && roles.some((id) => !known.has(String(id))))
          throw Object.assign(
            new Error(
              "Có role không thuộc server, đã bị xóa hoặc là role của bot. Hãy tải lại trang.",
            ),
            { httpStatus: 400 },
          );
    return permissions.setGrants(guild.id, grants, userId, db);
  }
  return {
    isAdmin,
    listChannels,
    setBlocked,
    canManagePermissions,
    listPermissions,
    setPermissions,
  };
}

module.exports = { createAdminBackend };
