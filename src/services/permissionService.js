"use strict";

// Phân quyền lệnh theo role. Thứ tự ưu tiên:
// 1. Chủ bot (ADMIN_USER_ID) có mọi quyền ở mọi server.
// 2. Nhóm admin = người có quyền Administrator của Discord hoặc có role được cấp quyền "admin".
//    Nhóm admin có mọi quyền bên dưới và bỏ qua danh sách kênh bot bị chặn.
// 3. Người còn lại chỉ dùng được lệnh khi có role được cấp đúng quyền đó.
// Mỗi quyền có cờ "above": người có role cao hơn (hoặc bằng) role thấp nhất được cấp cũng được dùng.
// Lệnh tự chọn ("cmd:<tên slash command>"): chưa cấp role nào thì ai cũng dùng được;
// đã cấp thì chỉ nhóm admin và role được cấp dùng được.
const { AsyncLocalStorage } = require("node:async_hooks");
const { PermissionFlagsBits } = require("discord.js");

const SETTING_KEY = "command_permissions";
const SNOWFLAKE = /^\d{17,20}$/;
const MAX_ROLES_PER_PERMISSION = 50;
const MAX_COMMAND_RULES = 100;
const COMMAND_KEY = /^cmd:[a-z0-9_-]{1,32}$/;

// Thêm lệnh mới: thêm một mục ở đây rồi gọi can(..., "<key>") trong lệnh.
const PERMISSIONS = Object.freeze([
  {
    key: "admin",
    group: "Quản trị",
    label: "Nhóm admin bot",
    description:
      "Mọi lệnh quản trị và kiểm duyệt của bot, bỏ qua kênh chặn. Không tự có quyền vào admin web (cấp ở mục bên dưới).",
  },
  {
    key: "admin.web",
    group: "Quản trị",
    label: "Admin web",
    description:
      "Mở và dùng trang /admin web. Độc lập với nhóm admin bot; chủ bot và người có quyền Administrator luôn vào được.",
  },
  {
    key: "giveaway",
    group: "Sự kiện",
    label: "Giveaway",
    description: "/giveaway: tạo, sửa trên web, kết thúc, reroll.",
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
// Lệnh chữ không có slash nhưng vẫn cho giới hạn trong mục Lệnh tự chọn.
const TEXT_COMMANDS = Object.freeze([
  {
    name: "steal",
    description:
      "Lấy sticker/emoji từ tin được reply, admin thêm thẳng vào server.",
  },
]);
const commandKey = (name) => `cmd:${String(name || "").toLowerCase()}`;
const isCommandKey = (key) => COMMAND_KEY.test(key);
const validKey = (key) => KEYS.has(key) || isCommandKey(key);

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

function emptyRules() {
  return {
    grants: Object.fromEntries([...KEYS].map((key) => [key, new Set()])),
    above: new Set(),
  };
}
// Giá trị lưu: mảng role (dạng cũ) hoặc { roles, above }.
function parseEntry(value) {
  if (Array.isArray(value)) return { roles: value, above: false };
  if (value && typeof value === "object")
    return {
      roles: Array.isArray(value.roles) ? value.roles : [],
      above: value.above === true,
    };
  return { roles: [], above: false };
}
function rules(guildId, db = database()) {
  const id = String(guildId || "");
  if (!id) return emptyRules();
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
  const result = emptyRules();
  if (stored && typeof stored === "object")
    for (const [key, value] of Object.entries(stored)) {
      if (!validKey(key)) continue;
      const entry = parseEntry(value);
      const roles = new Set(
        entry.roles.map(String).filter((roleId) => SNOWFLAKE.test(roleId)),
      );
      if (!roles.size && !KEYS.has(key)) continue;
      result.grants[key] = roles;
      if (entry.above && roles.size) result.above.add(key);
    }
  cache.set(id, result);
  return result;
}
// key -> Set(role ID), gồm quyền có sẵn và lệnh tự chọn đã cấp role.
function grants(guildId, db) {
  return rules(guildId, db).grants;
}
// Các quyền bật cờ "mọi role cao hơn".
function aboveKeys(guildId, db) {
  return rules(guildId, db).above;
}

function setGrants(guildId, input, adminId, db = database()) {
  const invalid = () =>
    Object.assign(new Error("Dữ liệu phân quyền không hợp lệ."), {
      httpStatus: 400,
    });
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw invalid();
  const stored = {};
  let commands = 0;
  for (const [key, value] of Object.entries(input)) {
    if (!validKey(key)) throw invalid();
    if (
      !Array.isArray(value) &&
      (!value || typeof value !== "object" || !Array.isArray(value.roles))
    )
      throw invalid();
    const { roles, above } = parseEntry(value);
    if (roles.length > MAX_ROLES_PER_PERMISSION) throw invalid();
    const unique = [...new Set(roles.map(String))];
    if (unique.some((roleId) => !SNOWFLAKE.test(roleId))) throw invalid();
    if (!unique.length) continue;
    if (isCommandKey(key) && ++commands > MAX_COMMAND_RULES) throw invalid();
    stored[key] = above ? { roles: unique.sort(), above: true } : unique.sort();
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

// Vị trí role: GuildMember có roles.cache kèm vị trí; member thô chỉ có ID nên tra trong guild.
function rolePosition(actor, roleId) {
  const role =
    actor?.guild?.roles?.cache?.get?.(roleId) ||
    actor?.member?.roles?.cache?.get?.(roleId);
  return typeof role?.position === "number" ? role.position : null;
}
function holdsGrant(actor, key, db) {
  const allowed = grants(actor.guildId, db)[key];
  if (!allowed?.size) return false;
  const roles = memberRoleIds(actor.member);
  if (roles.some((roleId) => allowed.has(roleId))) return true;
  if (!aboveKeys(actor.guildId, db).has(key)) return false;
  // Ngưỡng = role thấp nhất còn tồn tại trong danh sách được cấp.
  const floor = Math.min(
    ...[...allowed]
      .map((roleId) => rolePosition(actor, roleId))
      .filter((position) => position !== null),
  );
  if (!Number.isFinite(floor)) return false;
  return roles.some((roleId) => {
    if (roleId === actor.guildId) return false; // @everyone
    const position = rolePosition(actor, roleId);
    return position !== null && position >= floor;
  });
}

// actor: { guildId, userId, member, permissions, guild? }
function isAdminGroup(actor, db) {
  if (isBotOwner(actor?.userId)) return true;
  // memberPermissions chỉ có trong server, nên DM không bao giờ có Administrator.
  if (hasAdministrator(actor?.permissions ?? actor?.member?.permissions))
    return true;
  if (!actor?.guildId) return false;
  return holdsGrant(actor, "admin", db);
}

// Quyền vào admin web tách khỏi nhóm admin bot: chỉ chủ bot, Administrator của Discord
// hoặc role được cấp "admin.web". Role "admin" của bot không tự có quyền này.
function canAdminWeb(actor, db) {
  if (isBotOwner(actor?.userId)) return true;
  if (hasAdministrator(actor?.permissions ?? actor?.member?.permissions))
    return true;
  if (!actor?.guildId) return false;
  return holdsGrant(actor, "admin.web", db);
}

function can(actor, key, db) {
  if (!KEYS.has(key)) throw new Error(`Unknown permission: ${key}`);
  if (isAdminGroup(actor, db)) return true;
  if (!actor?.guildId) return false;
  return holdsGrant(actor, key, db);
}

// Lệnh tự chọn: chỉ bị giới hạn khi admin đã cấp role cho lệnh đó trong server.
function isCommandRestricted(guildId, commandName, db) {
  if (!guildId) return false;
  return Boolean(grants(guildId, db)[commandKey(commandName)]?.size);
}
function canUseCommand(actor, commandName, db) {
  if (!isCommandRestricted(actor?.guildId, commandName, db)) return true;
  if (isAdminGroup(actor, db)) return true;
  return holdsGrant(actor, commandKey(commandName), db);
}
// Lệnh chữ (!steal, !poker…): trả lời và trả về true nếu người gửi không được dùng.
async function denyMessageCommand(message, commandName) {
  if (!message?.guildId || canUseCommand(fromMessage(message), commandName))
    return false;
  const prefix = process.env.COMMAND_PREFIX || "!";
  await message
    .reply({
      content: `Bạn không có quyền dùng **${prefix}${commandName}** ở server này.`,
      allowedMentions: { parse: [], repliedUser: false },
    })
    .catch(() => {});
  return true;
}

function fromInteraction(interaction) {
  return {
    guildId: interaction.guildId || null,
    userId: interaction.user?.id,
    member: interaction.member || null,
    permissions: interaction.memberPermissions || null,
    guild: interaction.guild || null,
  };
}
function fromMessage(message) {
  return {
    guildId: message.guildId || null,
    userId: message.author?.id,
    member: message.member || null,
    permissions: message.member?.permissions || null,
    guild: message.guild || null,
  };
}
function fromMember(member) {
  return {
    guildId: member?.guild?.id || null,
    userId: member?.id,
    member,
    permissions: member?.permissions || null,
    guild: member?.guild || null,
  };
}

const isAdminInteraction = (interaction) =>
  isAdminGroup(fromInteraction(interaction));
const canAdminWebInteraction = (interaction) =>
  canAdminWeb(fromInteraction(interaction));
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
  MAX_COMMAND_RULES,
  TEXT_COMMANDS,
  commandKey,
  isCommandKey,
  botOwnerIds,
  isBotOwner,
  grants,
  aboveKeys,
  setGrants,
  memberRoleIds,
  isAdminGroup,
  canAdminWeb,
  can,
  isCommandRestricted,
  canUseCommand,
  denyMessageCommand,
  fromInteraction,
  fromMessage,
  fromMember,
  isAdminInteraction,
  canAdminWebInteraction,
  isAdminMessage,
  runAsAdmin,
  runUnblocked,
  bypassesChannelBlock,
  requirePermission,
  clearCache,
};
