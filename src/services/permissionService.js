"use strict";

// Phân quyền lệnh theo role. Thứ tự ưu tiên:
// 1. Chủ bot (ADMIN_USER_ID) có mọi quyền ở mọi server.
// 2. Nhóm admin = người có quyền Administrator của Discord hoặc có role được cấp quyền "admin".
//    Nhóm admin có mọi quyền bên dưới và bỏ qua danh sách kênh bot bị chặn.
// 3. Người còn lại chỉ dùng được lệnh khi có role được cấp đúng quyền đó.
const { AsyncLocalStorage } = require("node:async_hooks");
const { PermissionFlagsBits } = require("discord.js");

const SETTING_KEY = "command_permissions";
const SNOWFLAKE = /^\d{17,20}$/;
const MAX_ROLES_PER_PERMISSION = 50;

// Thêm lệnh mới: thêm một mục ở đây rồi gọi can(..., "<key>") trong lệnh.
const PERMISSIONS = Object.freeze([
  {
    key: "admin",
    group: "Quản trị",
    label: "Nhóm admin bot",
    description: "Mọi lệnh quản trị và kiểm duyệt, bỏ qua kênh chặn.",
  },
  {
    key: "mod.ban",
    group: "Kiểm duyệt",
    label: "Ban / Unban",
    description: "!ban: xóa tin 7 ngày, giữ role · !unban.",
  },
  {
    key: "mod.hardban",
    group: "Kiểm duyệt",
    label: "Hardban",
    description: "!hardban: xóa tin 7 ngày, bỏ toàn bộ role.",
  },
  {
    key: "mod.softban",
    group: "Kiểm duyệt",
    label: "Softban",
    description: "!softban: chỉ ban, giữ tin và role.",
  },
  {
    key: "mod.kick",
    group: "Kiểm duyệt",
    label: "Kick",
    description: "!kick: đuổi khỏi server, có thể vào lại.",
  },
  {
    key: "mod.mute",
    group: "Kiểm duyệt",
    label: "Mute / Unmute",
    description: "!mute: gắn role mute có thời hạn · !unmute.",
  },
  {
    key: "mod.hardmute",
    group: "Kiểm duyệt",
    label: "Hardmute",
    description: "!hardmute: gỡ role, gắn role mute, hết giờ trả lại.",
  },
]);
const KEYS = new Set(PERMISSIONS.map((permission) => permission.key));

const cache = new Map();
const context = new AsyncLocalStorage();
const database = () => require("../db").db;

function botOwnerIds() {
  return String(process.env.ADMIN_USER_ID || "")
    .split(/[,;\n]/)
    .map((id) => id.trim())
    .filter(Boolean);
}
function isBotOwner(userId) {
  return Boolean(userId) && botOwnerIds().includes(String(userId));
}

function emptyGrants() {
  return Object.fromEntries([...KEYS].map((key) => [key, new Set()]));
}
function grants(guildId, db = database()) {
  const id = String(guildId || "");
  if (!id) return emptyGrants();
  if (cache.has(id)) return cache.get(id);
  const row = db
    .prepare(
      "SELECT setting_value FROM game_settings WHERE guild_id=? AND setting_key=?",
    )
    .get(id, SETTING_KEY);
  let stored = {};
  try {
    stored = JSON.parse(row?.setting_value || "{}");
  } catch {}
  const result = emptyGrants();
  for (const key of KEYS)
    for (const roleId of Array.isArray(stored?.[key]) ? stored[key] : [])
      if (SNOWFLAKE.test(roleId)) result[key].add(roleId);
  cache.set(id, result);
  return result;
}

function setGrants(guildId, input, adminId, db = database()) {
  const invalid = () =>
    Object.assign(new Error("Dữ liệu phân quyền không hợp lệ."), {
      httpStatus: 400,
    });
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw invalid();
  const stored = {};
  for (const [key, roles] of Object.entries(input)) {
    if (!KEYS.has(key)) throw invalid();
    if (!Array.isArray(roles) || roles.length > MAX_ROLES_PER_PERMISSION)
      throw invalid();
    const unique = [...new Set(roles.map(String))];
    if (unique.some((roleId) => !SNOWFLAKE.test(roleId))) throw invalid();
    if (unique.length) stored[key] = unique.sort();
  }
  db.prepare(
    `INSERT INTO game_settings(guild_id,setting_key,setting_value,updated_by,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(guild_id,setting_key) DO UPDATE SET
    setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
  ).run(
    String(guildId),
    SETTING_KEY,
    JSON.stringify(stored),
    String(adminId),
    Date.now(),
  );
  cache.delete(String(guildId));
  return grants(guildId, db);
}

// GuildMember (roles.cache) hoặc member thô của interaction (roles là mảng ID).
function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return [];
  if (Array.isArray(roles)) return roles.map(String);
  if (roles.cache) return [...roles.cache.keys()].map(String);
  return [];
}
function hasAdministrator(permissions) {
  if (!permissions) return false;
  if (typeof permissions.has === "function")
    return permissions.has(PermissionFlagsBits.Administrator);
  try {
    return (
      (BigInt(permissions) & PermissionFlagsBits.Administrator) ===
      PermissionFlagsBits.Administrator
    );
  } catch {
    return false;
  }
}

// actor: { guildId, userId, member, permissions }
function isAdminGroup(actor, db) {
  if (isBotOwner(actor?.userId)) return true;
  // memberPermissions chỉ có trong server, nên DM không bao giờ có Administrator.
  if (hasAdministrator(actor?.permissions ?? actor?.member?.permissions))
    return true;
  if (!actor?.guildId) return false;
  const roles = memberRoleIds(actor.member);
  const admin = grants(actor.guildId, db).admin;
  return roles.some((roleId) => admin.has(roleId));
}

function can(actor, key, db) {
  if (!KEYS.has(key)) throw new Error(`Unknown permission: ${key}`);
  if (isAdminGroup(actor, db)) return true;
  if (!actor?.guildId) return false;
  const allowed = grants(actor.guildId, db)[key];
  return memberRoleIds(actor.member).some((roleId) => allowed.has(roleId));
}

function fromInteraction(interaction) {
  return {
    guildId: interaction.guildId || null,
    userId: interaction.user?.id,
    member: interaction.member || null,
    permissions: interaction.memberPermissions || null,
  };
}
function fromMessage(message) {
  return {
    guildId: message.guildId || null,
    userId: message.author?.id,
    member: message.member || null,
    permissions: message.member?.permissions || null,
  };
}
function fromMember(member) {
  return {
    guildId: member?.guild?.id || null,
    userId: member?.id,
    member,
    permissions: member?.permissions || null,
  };
}

const isAdminInteraction = (interaction) =>
  isAdminGroup(fromInteraction(interaction));
const isAdminMessage = (message) => isAdminGroup(fromMessage(message));

// Việc bot làm trong ngữ cảnh này (phục vụ nhóm admin hoặc slash command) bỏ qua danh sách kênh chặn.
function runUnblocked(fn) {
  return context.run({ bypassChannelBlock: true }, fn);
}
const runAsAdmin = runUnblocked;
function bypassesChannelBlock() {
  return Boolean(context.getStore()?.bypassChannelBlock);
}

// Dùng ở đầu mỗi lệnh kiểm duyệt: trả về true nếu được phép, ngược lại trả lời ẩn và trả về false.
async function requirePermission(interaction, key) {
  if (interaction.guildId && can(fromInteraction(interaction), key))
    return true;
  const permission = PERMISSIONS.find((item) => item.key === key);
  const payload = {
    content: interaction.guildId
      ? `Bạn không có quyền **${permission.label}**. Admin cấp quyền cho role trong \`/admin web\` → Phân quyền lệnh.`
      : "Lệnh này chỉ dùng được trong server.",
    flags: 64, // MessageFlags.Ephemeral
  };
  if (interaction.deferred || interaction.replied)
    await interaction.followUp(payload).catch(() => {});
  else await interaction.reply(payload).catch(() => {});
  return false;
}

function clearCache() {
  cache.clear();
}

module.exports = {
  PERMISSIONS,
  SETTING_KEY,
  MAX_ROLES_PER_PERMISSION,
  botOwnerIds,
  isBotOwner,
  grants,
  setGrants,
  memberRoleIds,
  isAdminGroup,
  can,
  fromInteraction,
  fromMessage,
  fromMember,
  isAdminInteraction,
  isAdminMessage,
  runAsAdmin,
  runUnblocked,
  bypassesChannelBlock,
  requirePermission,
  clearCache,
};
