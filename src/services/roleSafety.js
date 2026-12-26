"use strict";

// Kiểm tra role trước khi để bot gắn hộ người khác (role mute, reaction role).
const { PermissionFlagsBits } = require("discord.js");
const permissions = require("./permissionService");

const STAFF_FLAGS = [
  "Administrator",
  "ManageGuild",
  "ManageRoles",
  "ManageChannels",
  "BanMembers",
  "KickMembers",
  "ModerateMembers",
  "ManageMessages",
  "ManageWebhooks",
  "MentionEveryone",
];
const hasStaffPermission = (role) =>
  STAFF_FLAGS.some((flag) =>
    role.permissions?.has?.(PermissionFlagsBits[flag]),
  );

// Role đang được cấp quyền trong bot (admin, kiểm duyệt, giveaway…), kể cả qua cờ "mọi role cao hơn".
function hasBotPermission(guild, role, db) {
  const grants = permissions.grants(guild.id, db);
  const above = permissions.aboveKeys(guild.id, db);
  return Object.entries(grants).some(([key, ids]) => {
    if (permissions.isCommandKey(key) || !ids.size) return false;
    if (ids.has(role.id)) return true;
    if (!above.has(key)) return false;
    const positions = [...ids]
      .map((id) => guild.roles.cache.get(id)?.position)
      .filter((position) => position != null);
    return positions.length > 0 && role.position >= Math.min(...positions);
  });
}

// Lý do không cho thành viên tự nhận role này (null = được).
function selfAssignProblem(guild, role, db) {
  if (!role || role.id === guild.id) return "Role không còn";
  if (role.managed) return "Role của bot/tích hợp";
  if (hasStaffPermission(role)) return "Có quyền quản trị";
  if (hasBotPermission(guild, role, db)) return "Được cấp quyền trong bot";
  if (role.position >= (guild.members.me?.roles?.highest?.position ?? 0))
    return "Cao hơn bot";
  return null;
}

module.exports = { hasStaffPermission, hasBotPermission, selfAssignProblem };
