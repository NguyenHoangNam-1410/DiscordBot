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
  // Slash command của bot cho mục "Lệnh tự chọn".
  function commandCatalog() {
    const commands = client.commands?.values
      ? [...client.commands.values()]
      : [];
    const list = commands
      .map((command) => ({
        name: String(command.data?.name || ""),
        description: String(command.data?.description || ""),
      }))
      .filter((command) => command.name);
    const slash = new Set(list.map((command) => command.name));
    for (const command of permissions.TEXT_COMMANDS)
      if (!slash.has(command.name)) list.push({ ...command, text: true });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }
  async function listPermissions(guildId, userId) {
    const guild = guildOf(guildId);
    const roles = assignableRoles(guild);
    const known = new Set(roles.map((role) => role.id));
    const commands = commandCatalog();
    const commandKeys = new Set(
      commands.map((command) => permissions.commandKey(command.name)),
    );
    const grants = permissions.grants(guild.id, db);
    const aboveKeys = permissions.aboveKeys(guild.id, db);
    const missing = new Set();
    const view = {};
    for (const [key, ids] of Object.entries(grants)) {
      if (permissions.isCommandKey(key) && !commandKeys.has(key)) continue;
      view[key] = [...ids].filter((id) => known.has(id));
      for (const id of ids) if (!known.has(id)) missing.add(id);
    }
    return {
      guild: { id: guild.id, name: guild.name },
      catalog: permissions.PERMISSIONS,
      commands,
      roles,
      grants: view,
      above: [...aboveKeys].filter((key) => key in view),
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
    const commandKeys = new Set(
      commandCatalog().map((command) => permissions.commandKey(command.name)),
    );
    if (grants && typeof grants === "object")
      for (const [key, value] of Object.entries(grants)) {
        const roles = Array.isArray(value) ? value : value?.roles;
        if (Array.isArray(roles) && roles.some((id) => !known.has(String(id))))
          throw Object.assign(
            new Error(
              "Có role không thuộc server, đã bị xóa hoặc là role của bot. Hãy tải lại trang.",
            ),
            { httpStatus: 400 },
          );
        if (permissions.isCommandKey(key) && !commandKeys.has(key))
          throw Object.assign(
            new Error(`Bot không có lệnh /${key.slice(4)}. Hãy tải lại trang.`),
            { httpStatus: 400 },
          );
      }
    return permissions.setGrants(guild.id, grants, userId, db);
  }
  // Role mute không được mang quyền quản trị: người có quyền mute sẽ gắn được role này cho người khác.
  const DANGEROUS = [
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
  function muteRoleOptions(guild) {
    const botTop = guild.members.me?.roles?.highest?.position ?? 0;
    return assignableRoles(guild).map((role) => {
      const source = guild.roles.cache.get(role.id);
      const risky = DANGEROUS.some((flag) =>
        source.permissions?.has?.(PermissionFlagsBits[flag]),
      );
      const aboveBot = role.position >= botTop;
      return {
        ...role,
        eligible: !risky && !aboveBot,
        note: risky ? "Có quyền quản trị" : aboveBot ? "Cao hơn bot" : null,
      };
    });
  }
  async function getModeration(guildId, userId) {
    const guild = guildOf(guildId);
    const { moderationStore } = require("../moderation/store");
    const { memberEventsEnabled } = require("../moderation");
    const roles = muteRoleOptions(guild);
    const muteRoleId = moderationStore().muteRole(guild.id);
    return {
      roles,
      muteRoleId: roles.some((role) => role.id === muteRoleId)
        ? muteRoleId
        : null,
      memberEvents: memberEventsEnabled(),
      canEdit: await canManagePermissions(guild.id, userId),
    };
  }
  async function setModeration(guildId, input, userId) {
    const guild = guildOf(guildId);
    if (!(await canManagePermissions(guild.id, userId)))
      throw Object.assign(
        new Error(
          "Chỉ chủ bot hoặc người có quyền Administrator mới được sửa.",
        ),
        { httpStatus: 403 },
      );
    const roleId = input?.muteRoleId ?? null;
    if (roleId !== null) {
      const role = muteRoleOptions(guild).find(
        (item) => item.id === String(roleId),
      );
      if (!role || !role.eligible)
        throw Object.assign(
          new Error(
            role?.note
              ? `Không dùng được role này làm role mute: ${role.note.toLowerCase()}.`
              : "Role không hợp lệ. Hãy tải lại trang.",
          ),
          { httpStatus: 400 },
        );
    }
    require("../moderation/store")
      .moderationStore()
      .setMuteRole(guild.id, roleId, userId);
    return getModeration(guild.id, userId);
  }
  // Nhật ký server: kênh nhận log phải là kênh chữ/thông báo bot gửi được.
  const LOG_TARGET_KINDS = new Set(["text", "announcement"]);
  const missingOf = (guild, channelId) =>
    require("../serverLog/permissions").missingLogPermissions(
      guild.channels.cache.get(channelId),
      guild.members.me,
    );
  function getLogs(guildId) {
    const guild = guildOf(guildId);
    const { serverLogStore, TYPES } = require("../serverLog/store");
    const { memberEventsEnabled } = require("../moderation");
    const view = blocks.listGuildChannels(guild, db);
    const known = new Set(view.channels.map((channel) => channel.id));
    const knownOrCategory = new Set([
      ...known,
      ...view.categories.map((category) => category.id),
    ]);
    const roles = assignableRoles(guild);
    const knownRoles = new Set(roles.map((role) => role.id));
    const config = serverLogStore().config(guild.id);
    const clean = {
      ignoredChannels: config.ignoredChannels.filter((id) =>
        knownOrCategory.has(id),
      ),
      ignoredRoles: config.ignoredRoles.filter((id) => knownRoles.has(id)),
    };
    for (const type of TYPES) {
      const value = config[type];
      const channelId = known.has(value.channelId) ? value.channelId : null;
      clean[type] = { enabled: value.enabled && Boolean(channelId), channelId };
    }
    return {
      categories: view.categories,
      channels: view.channels.map((channel) => {
        const logTarget = LOG_TARGET_KINDS.has(channel.kind);
        const missing = logTarget ? missingOf(guild, channel.id) : [];
        return {
          id: channel.id,
          name: channel.name,
          kind: channel.kind,
          parentId: channel.parentId,
          logTarget,
          missing,
          canLog: logTarget && !missing.length,
        };
      }),
      roles,
      config: clean,
      memberEvents: memberEventsEnabled(),
    };
  }
  function setLogs(guildId, input, userId) {
    const guild = guildOf(guildId);
    const {
      serverLogStore,
      normalizeConfig,
      TYPES,
    } = require("../serverLog/store");
    const bad = (message) =>
      Object.assign(new Error(message), { httpStatus: 400 });
    const config = normalizeConfig(input, { strict: true });
    const view = blocks.listGuildChannels(guild, db);
    const channels = new Map(
      view.channels.map((channel) => [channel.id, channel]),
    );
    const ignorable = new Set([
      ...channels.keys(),
      ...view.categories.map((category) => category.id),
    ]);
    if (config.ignoredChannels.some((id) => !ignorable.has(id)))
      throw bad(
        "Có kênh không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
      );
    const roleIds = new Set(assignableRoles(guild).map((role) => role.id));
    if (config.ignoredRoles.some((id) => !roleIds.has(id)))
      throw bad(
        "Có role không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
      );
    for (const type of TYPES) {
      const value = config[type];
      if (value.channelId) {
        const channel = channels.get(value.channelId);
        if (!channel || !LOG_TARGET_KINDS.has(channel.kind))
          throw bad(
            "Kênh nhận log phải là kênh chữ của server. Hãy tải lại trang.",
          );
        const missing = missingOf(guild, channel.id);
        if (missing.length)
          throw bad(
            `Bot thiếu quyền ở #${channel.name}: ${missing.join(", ")}. Cấp cho role của bot rồi lưu lại.`,
          );
      }
    }
    for (const type of TYPES)
      if (input?.[type]?.enabled && !config[type].channelId)
        throw bad("Chọn kênh nhận log trước khi bật.");
    serverLogStore().setConfig(guild.id, config, userId);
    return getLogs(guild.id);
  }
  // Automod: từ cấm, chống spam, kênh bẫy.
  const AUTOMOD_PERMS = [
    ["ManageMessages", "Quản lý tin nhắn (xóa tin)"],
    ["ModerateMembers", "Timeout thành viên"],
    ["KickMembers", "Kick"],
    ["BanMembers", "Ban"],
    ["ManageRoles", "Quản lý role (mute)"],
  ];
  function getAutomod(guildId) {
    const guild = guildOf(guildId);
    const { automodConfig } = require("../automod/config");
    const view = blocks.listGuildChannels(guild, db);
    const known = new Set(view.channels.map((channel) => channel.id));
    const roles = assignableRoles(guild);
    const knownRoles = new Set(roles.map((role) => role.id));
    const config = JSON.parse(JSON.stringify(automodConfig().config(guild.id)));
    config.spam.channels = config.spam.channels.filter((id) => known.has(id));
    config.exemptRoles = config.exemptRoles.filter((id) => knownRoles.has(id));
    if (!known.has(config.honeypot.channelId)) {
      config.honeypot.channelId = null;
      config.honeypot.enabled = false;
    }
    const me = guild.members.me;
    const muteRoleId = require("../moderation/store")
      .moderationStore()
      .muteRole(guild.id);
    return {
      categories: view.categories,
      channels: view.channels.map(({ id, name, kind, parentId }) => ({
        id,
        name,
        kind,
        parentId,
      })),
      roles,
      config,
      muteRole: Boolean(muteRoleId && guild.roles.cache.get(muteRoleId)),
      missing: AUTOMOD_PERMS.filter(
        ([flag]) =>
          me?.permissions?.has &&
          !me.permissions.has(PermissionFlagsBits[flag]),
      ).map(([, label]) => label),
    };
  }
  function setAutomod(guildId, input, userId) {
    const guild = guildOf(guildId);
    const { automodConfig, normalizeConfig } = require("../automod/config");
    const bad = (message) =>
      Object.assign(new Error(message), { httpStatus: 400 });
    const config = normalizeConfig(input, { strict: true });
    const known = new Set(
      blocks.listGuildChannels(guild, db).channels.map((channel) => channel.id),
    );
    if (config.spam.channels.some((id) => !known.has(id)))
      throw bad(
        "Có kênh không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
      );
    if (config.honeypot.channelId && !known.has(config.honeypot.channelId))
      throw bad(
        "Kênh bẫy không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
      );
    const roleIds = new Set(assignableRoles(guild).map((role) => role.id));
    if (config.exemptRoles.some((id) => !roleIds.has(id)))
      throw bad(
        "Có role không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
      );
    automodConfig().setConfig(guild.id, config, userId);
    return getAutomod(guild.id);
  }
  // Cấu hình lệnh: hiện có tự đổi link (embed).
  function getCommands(guildId) {
    const guild = guildOf(guildId);
    const embedService = require("../services/embedLinkService");
    const view = blocks.listGuildChannels(guild, db);
    const known = new Set([
      ...view.channels.map((channel) => channel.id),
      ...view.categories.map((category) => category.id),
    ]);
    const embed = embedService.getEmbedConfig(guild.id);
    embed.channels = embed.channels.filter((id) => known.has(id));
    return {
      categories: view.categories,
      channels: view.channels.map(({ id, name, kind, parentId }) => ({
        id,
        name,
        kind,
        parentId,
      })),
      platforms: embedService.AUTO_PLATFORMS,
      embed,
    };
  }
  function setCommands(guildId, input, userId) {
    const guild = guildOf(guildId);
    const embedService = require("../services/embedLinkService");
    if (!input || typeof input !== "object" || !input.embed)
      throw Object.assign(new Error("Dữ liệu cấu hình không hợp lệ."), {
        httpStatus: 400,
      });
    const view = blocks.listGuildChannels(guild, db);
    const known = new Set([
      ...view.channels.map((channel) => channel.id),
      ...view.categories.map((category) => category.id),
    ]);
    const channels = Array.isArray(input.embed.channels)
      ? input.embed.channels
      : [];
    if (channels.some((id) => !known.has(String(id))))
      throw Object.assign(
        new Error(
          "Có kênh không thuộc server hoặc đã bị xóa. Hãy tải lại trang.",
        ),
        { httpStatus: 400 },
      );
    embedService.setEmbedConfig(guild.id, input.embed, userId);
    return getCommands(guild.id);
  }
  return {
    getCommands,
    setCommands,
    getAutomod,
    setAutomod,
    getLogs,
    setLogs,
    getModeration,
    setModeration,
    isAdmin,
    listChannels,
    setBlocked,
    canManagePermissions,
    listPermissions,
    setPermissions,
  };
}

module.exports = { createAdminBackend };
