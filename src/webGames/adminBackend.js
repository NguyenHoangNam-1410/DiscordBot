"use strict";

// Phần Discord của trang quản trị: kiểm tra quyền và đọc/ghi danh sách kênh chặn.
const { PermissionFlagsBits } = require("discord.js");
const blocks = require("../services/channelBlockService");
const permissions = require("../services/permissionService");
const {
  hasStaffPermission,
  selfAssignProblem,
} = require("../services/roleSafety");

function createAdminBackend(
  client,
  {
    db,
    giveaways = null,
    emojiStats = null,
    booster = null,
    memberStats = null,
    activity = null,
    chatbotReport = null,
    announce = null,
    reactionRole = null,
    chatPoints = null,
    health = null,
    audit = null,
    moderation = null,
    memberGate = null,
    roleColors = null,
    tickets = null,
    tempVoice = null,
  } = {},
) {
  const boosterService = () =>
    booster || require("../booster/service").boosters();
  const giveawayService = () =>
    giveaways || require("../giveaway/service").giveaways();
  const statsService = () =>
    emojiStats || require("../emojiStats/service").emojiStats();
  const activityService = () =>
    activity || require("../activityStats/service").activityStats();
  const membersService = () =>
    memberStats || require("../memberStats/service").memberStats();
  const announceService = () =>
    announce || require("../announce/service").announcements({ db });
  const chatPointsService = () =>
    chatPoints || require("../chatPoints/service").chatPoints();
  const reactionRoleService = () =>
    reactionRole || require("../reactionRoles/service").reactionRoles();
  const roleColorService = () =>
    roleColors || require("../roleColors/service").roleColors();
  const memberGateService = () =>
    memberGate || require("../memberGate/service").memberGate();
  const tempVoiceService = () =>
    tempVoice || require("../tempVoice/service").tempVoice();
  const ticketService = () =>
    tickets || require("../tickets/service").tickets();
  const chatbotReports = () =>
    (chatbotReport ||=
      require("../services/chatbotReportService").createChatbotReport({
        db: db || require("../db").db,
        dailyLimit: (id) =>
          require("../services/chatbotService").dailyLimit(id),
      }));
  const auditStore = () => {
    const module = require("../adminAudit");
    return (audit ||= db ? module.createAdminAudit(db) : module.adminAudit());
  };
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
      permissions.canAdminWeb(
        { ...permissions.fromMember(member), guildId: guild.id, guild },
        db,
      ),
    );
  }
  // Các server có bot mà người này được vào trang quản trị, kiểm tra đúng quyền như lúc dùng
  // link /admin web. guildIds: chỉ xét các server này (danh sách từ Discord OAuth); bỏ trống là mọi server.
  async function discordAccess(userId, guildIds = null) {
    const check = async (guild) => {
      let scope = null;
      try {
        if (await isAdmin(guild.id, userId)) scope = "full";
        else if (await canGiveaway(guild.id, userId)) scope = "giveaway";
      } catch {}
      return (
        scope && {
          guildId: guild.id,
          name: guild.name,
          icon: guild.iconURL?.({ extension: "png", size: 64 }) || null,
          scope,
        }
      );
    };
    const list = await Promise.all(
      [...client.guilds.cache.values()]
        .filter((guild) => !guildIds || guildIds.has(guild.id))
        .map(check),
    );
    return list.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }
  // Quản lý giveaway: nhóm admin hoặc role được cấp quyền "giveaway".
  async function canGiveaway(guildId, userId) {
    const guild = client.guilds.cache.get(String(guildId));
    if (!guild) return false;
    if (permissions.isBotOwner(userId)) return true;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    return Boolean(
      member &&
      permissions.can(
        { ...permissions.fromMember(member), guildId: guild.id, guild },
        "giveaway",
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
  function muteRoleOptions(guild) {
    const botTop = guild.members.me?.roles?.highest?.position ?? 0;
    return assignableRoles(guild).map((role) => {
      const source = guild.roles.cache.get(role.id);
      // Người có quyền mute sẽ gắn được role này cho người khác.
      const risky = hasStaffPermission(source);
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
      defaults: moderationStore().defaults(guild.id),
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
    const {
      moderationStore,
      normalizeDefaults,
    } = require("../moderation/store");
    // Kiểm tra hết rồi mới ghi. Trang cũ chưa tải lại không gửi defaults thì giữ nguyên.
    let defaults = null;
    if (input?.defaults !== undefined)
      try {
        defaults = normalizeDefaults(input.defaults);
      } catch (error) {
        throw Object.assign(new Error(error.message.replaceAll("`", "")), {
          httpStatus: 400,
        });
      }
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
    moderationStore().setMuteRole(guild.id, roleId, userId);
    if (defaults) moderationStore().setDefaults(guild.id, defaults, userId);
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
    const { automodConfig, MAX_WARNING } = require("../automod/config");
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
      emojis: serverEmojis(guild),
      warnings: require("../automod").WARN_TEXT,
      maxWarning: MAX_WARNING,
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
  // Cấu hình game (bảo trì, kênh, giới hạn cược, hệ số thắng, thưởng/EXP/drop/Gacha).
  // Server dùng chung khóa AI của chủ bot: chỉ chủ bot xem và sửa.
  function chatbotServers() {
    const access = require("../services/chatbotAccessService");
    return [...client.guilds.cache.values()]
      .map((guild) => ({
        id: guild.id,
        name: guild.name,
        home: access.level(guild.id) === "home",
        ...access.settings(guild.id),
        used: access.usage(guild.id),
      }))
      .sort((a, b) => b.home - a.home || a.name.localeCompare(b.name));
  }
  function setChatbotAccess(input, userId) {
    if (!permissions.isBotOwner(userId))
      throw Object.assign(new Error("Chỉ chủ bot mới sửa được mục này."), {
        httpStatus: 403,
      });
    const guild = guildOf(input?.guildId);
    const access = require("../services/chatbotAccessService");
    const { chatbotAccessRows } = require("../adminAudit/describe");
    auditStore().track(
      { guildId: guild.id, userId: String(userId), section: "commands" },
      () => chatbotAccessRows(access.settings(guild.id)),
      () => access.set(guild.id, input, userId),
    );
    return { servers: chatbotServers() };
  }
  function getGameConfigs(guildId, userId = null) {
    const guild = guildOf(guildId);
    const gameConfig = require("./gameConfigAdmin");
    return {
      guild: { id: guild.id, name: guild.name },
      channels: blocks
        .listGuildChannels(guild, db)
        .channels.filter((channel) => channel.kind === "text")
        .sort((a, b) => a.position - b.position)
        .map(({ id, name }) => ({ id, name })),
      ...gameConfig.read(guild.id),
      ...(permissions.isBotOwner(userId)
        ? { chatbotServers: chatbotServers() }
        : {}),
    };
  }
  const testChatbot = async (guildId) =>
    require("./gameConfigAdmin").testChatbot(guildOf(guildId).id);
  function setGameConfigs(guildId, input, userId) {
    const guild = guildOf(guildId);
    require("./gameConfigAdmin").write(guild, input?.changes, userId, db);
    return getGameConfigs(guild.id);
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
  // ---- Giveaway -------------------------------------------------------------
  const GIVEAWAY_KINDS = new Set(["text", "announcement"]);
  function giveawayChannels(guild) {
    const view = blocks.listGuildChannels(guild, db);
    return view.channels
      .filter((channel) => GIVEAWAY_KINDS.has(channel.kind))
      .map(({ id, name, kind, parentId }) => ({ id, name, kind, parentId }));
  }
  function userView(user, member) {
    if (!user) return null;
    return {
      id: user.id,
      name: member?.displayName || user.globalName || user.username,
      username: user.username,
      avatar: user.displayAvatarURL?.({ size: 64 }) || null,
    };
  }
  async function lookupUser(guild, userId) {
    if (!/^\d{17,20}$/.test(String(userId || ""))) return null;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    const user =
      member?.user ||
      (await client.users?.fetch?.(String(userId)).catch(() => null));
    return userView(user, member);
  }
  const moderationAdmin = require("./moderationAdmin").createModerationAdmin({
    guildOf,
    lookupUser,
    canManage: canManagePermissions,
    db,
    ...(moderation && { runtime: () => moderation }),
  });
  function giveawayView(giveaway) {
    const service = giveawayService();
    return {
      ...giveaway,
      entries: service.store.count(giveaway.id),
      defaultMentions: service.effectiveMentions({
        ...giveaway,
        mentionRoles: null,
      }),
    };
  }
  async function listGiveaways(guildId, userId) {
    const guild = guildOf(guildId);
    const service = giveawayService();
    return {
      guild: { id: guild.id, name: guild.name },
      config: service.store.config(guild.id),
      canConfigure: await isAdmin(guild.id, userId),
      channels: giveawayChannels(guild),
      roles: assignableRoles(guild),
      emojis: serverEmojis(guild),
      giveaways: service.store.list(guild.id, 100).map(giveawayView),
    };
  }
  async function getGiveaway(guildId, ref) {
    const guild = guildOf(guildId);
    const giveaway = giveawayService().store.find(guild.id, ref);
    if (!giveaway)
      throw Object.assign(new Error("Không tìm thấy giveaway."), {
        httpStatus: 404,
      });
    const view = giveawayView(giveaway);
    view.sponsor = await lookupUser(guild, giveaway.sponsorId);
    view.host = await lookupUser(guild, giveaway.hostId);
    view.winnerUsers = await Promise.all(
      giveaway.winnerIds.slice(0, 40).map((id) => lookupUser(guild, id)),
    );
    return view;
  }
  // Kiểm tra kênh/role/người trong input thuộc server.
  async function checkGiveawayInput(guild, input) {
    const bad = (message) =>
      Object.assign(new Error(message), { httpStatus: 400 });
    if (!input || typeof input !== "object") throw bad("Dữ liệu không hợp lệ.");
    if (input.channelId) {
      const ok = giveawayChannels(guild).some(
        (channel) => channel.id === String(input.channelId),
      );
      if (!ok)
        throw bad(
          "Kênh không thuộc server, đã bị xóa hoặc không phải kênh chữ.",
        );
    }
    const roleIds = new Set(assignableRoles(guild).map((role) => role.id));
    for (const key of ["requiredRoles", "bannedRoles", "mentionRoles"])
      if (
        Array.isArray(input[key]) &&
        input[key].some((id) => !roleIds.has(String(id)))
      )
        throw bad(
          "Có role không thuộc server, đã bị xóa hoặc là role của bot.",
        );
    if (input.rewardRoleId && !roleIds.has(String(input.rewardRoleId)))
      throw bad("Role thưởng không thuộc server hoặc là role của bot.");
    if (input.sponsorId && !(await lookupUser(guild, input.sponsorId)))
      throw bad("Không tìm thấy người tài trợ theo ID này.");
    const custom = String(input.emoji || "").match(
      /^<a?:[\w~]{2,32}:(\d{17,20})>$/,
    );
    if (custom && !guild.emojis?.cache?.has?.(custom[1]))
      throw bad("Emoji tùy chỉnh phải là emoji của server này.");
  }
  async function saveGiveaway(guildId, ref, input, userId) {
    const guild = guildOf(guildId);
    await checkGiveawayInput(guild, input);
    const service = giveawayService();
    const giveaway = ref
      ? await service.edit(guild.id, ref, input)
      : service.create(guild.id, userId, input);
    return getGiveaway(guild.id, giveaway.seq);
  }
  async function giveawayAction(guildId, ref, action, input = {}) {
    const guild = guildOf(guildId);
    const service = giveawayService();
    if (action === "start") await service.start(guild.id, ref);
    else if (action === "end") await service.finish(guild.id, ref);
    else if (action === "cancel") {
      const result = await service.cancel(guild.id, ref);
      if (!result) return { deleted: true };
    } else if (action === "reroll") {
      const count =
        input?.count === undefined ||
        input?.count === null ||
        input?.count === ""
          ? null
          : Number(input.count);
      await service.reroll(guild.id, ref, count);
    } else
      throw Object.assign(new Error("Thao tác không hợp lệ."), {
        httpStatus: 400,
      });
    return getGiveaway(guild.id, ref);
  }
  function setGiveawayConfig(guildId, input, userId) {
    const guild = guildOf(guildId);
    if (
      input?.pingRoleId &&
      !assignableRoles(guild).some(
        (role) => role.id === String(input.pingRoleId),
      )
    )
      throw Object.assign(
        new Error("Role ping không thuộc server hoặc là role của bot."),
        { httpStatus: 400 },
      );
    return giveawayService().store.setConfig(guild.id, input, userId);
  }
  async function resolveUser(guildId, userId) {
    return lookupUser(guildOf(guildId), userId);
  }
  // Thống kê hoạt động (chat/reaction/voice, heatmap) cho tab Hoạt động.
  async function getActivityStats(guildId, query = {}) {
    const guild = guildOf(guildId);
    let report;
    try {
      report = activityService().report(guild, {
        range: query.range || "30d",
        metric: query.metric || "chat",
        channelId: query.channel || null,
      });
    } catch (error) {
      if (error.code === "INVALID") error.httpStatus = 400;
      throw error;
    }
    const ids = new Set();
    for (const list of Object.values(report.top))
      for (const row of list) ids.add(row.userId);
    const people = {};
    for (const id of [...ids].slice(0, 30))
      people[id] = (await lookupUser(guild, id)) || {
        id,
        name: id,
        username: null,
        avatar: null,
      };
    return { ...report, people };
  }
  // Chạy nền; trang Hoạt động hỏi lại để xem tiến độ.
  function fetchPastMessages(guildId) {
    const guild = guildOf(guildId);
    const { history } = activityService();
    history.start(guild);
    return history.view(guild);
  }
  // Thống kê chatbot (câu hỏi, token, chi phí, lỗi) cho tab Chatbot.
  async function getChatbotStats(guildId, query = {}) {
    const guild = guildOf(guildId);
    let report;
    try {
      report = chatbotReports().report(guild.id, {
        range: query.range || "30d",
        model: query.model || null,
        userId: query.user || null,
      });
    } catch (error) {
      if (error.code === "INVALID") error.httpStatus = 400;
      throw error;
    }
    const people = {};
    for (const id of new Set([
      ...report.users.map((row) => row.userId),
      ...(report.userId ? [report.userId] : []),
    ]))
      people[id] = (await lookupUser(guild, id)) || {
        id,
        name: id,
        username: null,
        avatar: null,
      };
    return {
      guild: { id: guild.id, name: guild.name },
      ...report,
      people,
    };
  }
  // Thống kê thành viên cho tab Thành viên.
  function getMemberStats(guildId, range) {
    const guild = guildOf(guildId);
    try {
      return membersService().report(guild, { range: range || "30d" });
    } catch (error) {
      if (error.code === "INVALID") error.httpStatus = 400;
      throw error;
    }
  }
  // Thống kê emoji/sticker cho tab Thống kê; query là tham số URL đã lọc ở adminConsole.
  async function getEmojiStats(guildId, query = {}) {
    const guild = guildOf(guildId);
    const userId = query.user || null;
    if (userId && !/^\d{17,20}$/.test(userId))
      throw Object.assign(new Error("Mã người dùng không hợp lệ."), {
        httpStatus: 400,
      });
    const report = statsService().report(guild, {
      type: query.type,
      range: query.range || "30d",
      from: query.from || null,
      to: query.to || null,
      kind: query.kind || null,
      source: query.source || null,
      order: query.order,
      userId,
      key: query.key || null,
      limit: 500,
    });
    const ids = [...new Set([...report.users.map((u) => u.userId), userId])]
      .filter(Boolean)
      .slice(0, 11);
    const people = {};
    for (const id of ids)
      people[id] = (await lookupUser(guild, id)) || {
        id,
        name: id,
        username: null,
        avatar: null,
      };
    return { guild: { id: guild.id, name: guild.name }, ...report, people };
  }
  function textChannels(guild) {
    return blocks
      .listGuildChannels(guild, db)
      .channels.filter((channel) =>
        ["text", "announcement"].includes(channel.kind),
      )
      .sort((a, b) => a.position - b.position);
  }
  // Emoji server còn dùng được (hết boost thì một số emoji bị khóa).
  function serverEmojis(guild) {
    return [...(guild.emojis?.cache?.values?.() || [])]
      .filter((emoji) => emoji.available !== false)
      .slice(0, 200)
      .map((emoji) => ({
        id: emoji.id,
        name: emoji.name,
        animated: Boolean(emoji.animated),
      }));
  }
  // Quyền bot cần cho trang đang mở, đọc thẳng từ Discord mỗi lần hỏi.
  function getBotPermissions(guildId, page) {
    return require("../services/botPermissionService").botPermissions(
      guildOf(guildId),
      String(page || ""),
      {
        memberGate: memberGateService,
        tickets: ticketService,
        tempVoice: tempVoiceService,
        chatPoints: chatPointsService,
        reactionRoles: reactionRoleService,
        booster: boosterService,
        moderation: () => require("../moderation/store").moderationStore(),
        automod: () => require("../automod/config").automodConfig(),
        serverLog: () => require("../serverLog/store").serverLogStore(),
        memberEvents: () => require("../moderation").memberEventsEnabled(),
      },
    );
  }
  // ---- Thông báo ------------------------------------------------------------------
  function composeChannels(guild) {
    return blocks
      .listGuildChannels(guild, db)
      .channels.map(({ id, name, kind, botCanSend }) => ({
        id,
        name,
        kind,
        botCanSend,
        postable: ["text", "announcement"].includes(kind),
      }));
  }
  function getAnnounce(guildId) {
    const guild = guildOf(guildId);
    const mod = require("../serverLog/store")
      .serverLogStore()
      .config(guild.id).mod;
    return {
      guild: { id: guild.id, name: guild.name },
      limits: require("../announce/service").LIMITS,
      channels: composeChannels(guild),
      roles: assignableRoles(guild).map(({ id, name, color }) => ({
        id,
        name,
        color,
      })),
      emojis: serverEmojis(guild),
      modLog: mod.enabled && guild.channels.cache.has(mod.channelId),
    };
  }
  function sendAnnounce(guildId, input, userId) {
    return announceService().send(guildOf(guildId), input, userId);
  }
  // ---- Reaction role --------------------------------------------------------------
  function getReactionRoles(guildId) {
    const guild = guildOf(guildId);
    const { store } = reactionRoleService();
    return {
      guild: { id: guild.id, name: guild.name },
      limits: require("../reactionRoles/service").LIMITS,
      canManageRoles: Boolean(
        guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageRoles),
      ),
      channels: composeChannels(guild),
      roles: assignableRoles(guild).map(({ id, name, color }) => ({
        id,
        name,
        color,
        problem: selfAssignProblem(guild, guild.roles.cache.get(id), db),
      })),
      emojis: serverEmojis(guild),
      panels: store.list(guild.id).map((panel) => ({
        id: panel.id,
        channelId: panel.channelId,
        messageId: panel.messageId,
        title: panel.title,
        description: panel.description,
        color: "#" + panel.color.toString(16).padStart(6, "0"),
        mode: panel.mode,
        items: panel.items,
        draft: panel.draft,
        banner: panel.banner?.hash || null,
        live: Boolean(
          panel.messageId && guild.channels.cache.has(panel.channelId),
        ),
      })),
    };
  }
  async function saveReactionRole(guildId, id, input) {
    const service = reactionRoleService();
    const { panel, warnings } = await service[
      input?.asDraft === true ? "saveDraft" : "save"
    ](guildOf(guildId), input, id);
    return { ...getReactionRoles(guildId), savedId: panel.id, warnings };
  }
  function reactionRoleBanner(guildId, id) {
    const { store } = reactionRoleService();
    return store.get(guildOf(guildId).id, id) ? store.banner(id) : null;
  }
  async function removeReactionRole(guildId, id) {
    await reactionRoleService().remove(guildOf(guildId), id);
    return getReactionRoles(guildId);
  }
  // ---- Phòng thoại tạm -----------------------------------------------------------------
  function getTempVoice(guildId) {
    const guild = guildOf(guildId);
    const { store } = tempVoiceService();
    const rooms = store.list(guild.id);
    const temporary = new Set(rooms.map((room) => room.id));
    const { categories, channels } = blocks.listGuildChannels(guild, db);
    return {
      guild: { id: guild.id, name: guild.name },
      limits: require("../tempVoice/service").LIMITS,
      blank: require("../tempVoice/service").HUB,
      config: store.config(guild.id),
      open: rooms.length,
      channels: channels
        .filter(({ id, kind }) => kind === "voice" && !temporary.has(id))
        .map(({ id, name, kind }) => ({ id, name, kind, postable: true })),
      categories: [...categories]
        .sort((a, b) => a.position - b.position)
        .map(({ id, name }) => ({
          id,
          name,
          kind: "category",
          postable: true,
        })),
    };
  }
  async function setTempVoice(guildId, input) {
    tempVoiceService().save(guildOf(guildId), input);
    return getTempVoice(guildId);
  }
  // ---- Phiếu --------------------------------------------------------------------------
  function getTickets(guildId) {
    const guild = guildOf(guildId);
    const { store } = ticketService();
    const { LIMITS, STATUS } = require("../tickets/service");
    const { color, ...config } = store.config(guild.id);
    const { categories } = blocks.listGuildChannels(guild, db);
    return {
      guild: { id: guild.id, name: guild.name },
      limits: LIMITS,
      statuses: STATUS,
      config: { ...config, color: "#" + color.toString(16).padStart(6, "0") },
      counts: store.counts(guild.id),
      channels: composeChannels(guild),
      categories: [...categories]
        .sort((a, b) => a.position - b.position)
        .map(({ id, name }) => ({ id, name })),
      roles: assignableRoles(guild).map(({ id, name, color }) => ({
        id,
        name,
        color,
      })),
      emojis: serverEmojis(guild),
    };
  }
  async function setTickets(guildId, input) {
    const { warnings } = await ticketService().save(guildOf(guildId), input);
    return { ...getTickets(guildId), warnings };
  }
  async function listTickets(guildId, { status, before } = {}) {
    const guild = guildOf(guildId);
    const { STATUS, nameOf } = require("../tickets/service");
    const PAGE = 20;
    const rows = ticketService().store.list(guild.id, {
      status: Object.hasOwn(STATUS, status || "") ? status : null,
      before: Math.trunc(Number(before)) || null,
      limit: PAGE + 1,
    });
    const shown = rows.slice(0, PAGE);
    const ids = shown.flatMap((row) => [
      row.user_id,
      row.closed_by,
      row.deleted_by,
    ]);
    const people = {};
    await Promise.all(
      [...new Set(ids)].filter(Boolean).map(async (id) => {
        people[id] = await lookupUser(guild, id).catch(() => null);
      }),
    );
    return {
      people,
      rows: shown.map((row) => ({
        seq: row.seq,
        name: nameOf(row),
        status: row.status,
        userId: row.user_id,
        channelId: row.status === "deleted" ? null : row.channel_id,
        createdAt: row.created_at,
        closedAt: row.closed_at,
        closedBy: row.closed_by,
        deleteAt: row.delete_at,
        deletedAt: row.deleted_at,
        deletedBy: row.deleted_by,
      })),
      more: rows.length > PAGE,
    };
  }
  // ---- Thành viên mới (xác minh, trả role) ------------------------------------------
  function getNewcomers(guildId) {
    const guild = guildOf(guildId);
    const service = memberGateService();
    const { LIMITS, RESULTS } = require("../memberGate/service");
    const { messageId, kickSince, color, ...verify } = service.store.config(
      guild.id,
      "verify",
    );
    const has = (flag) =>
      Boolean(guild.members.me?.permissions?.has?.(PermissionFlagsBits[flag]));
    return {
      guild: { id: guild.id, name: guild.name },
      limits: LIMITS,
      results: RESULTS,
      config: {
        verify: { ...verify, color: "#" + color.toString(16).padStart(6, "0") },
        sticky: service.store.config(guild.id, "sticky"),
        dm: service.store.config(guild.id, "dm"),
      },
      dmPausedUntil: service.dmPausedUntil(guild.id),
      messageId,
      saved: service.store.countSticky(guild.id),
      pending: service.store.countPending(guild.id),
      memberEvents: service.memberEvents,
      canManageRoles: has("ManageRoles"),
      channels: composeChannels(guild),
      roles: assignableRoles(guild).map(({ id, name, color }) => ({
        id,
        name,
        color,
        problem: selfAssignProblem(guild, guild.roles.cache.get(id), db),
      })),
      emojis: serverEmojis(guild),
    };
  }
  async function setNewcomers(guildId, input) {
    const { warnings } = await memberGateService().save(
      guildOf(guildId),
      input,
    );
    return { ...getNewcomers(guildId), warnings };
  }
  async function testNewcomerDm(guildId, userId, message) {
    await memberGateService().testDm(guildOf(guildId), userId, message);
  }
  async function listNewcomers(guildId, { q, offset } = {}) {
    const skip = Math.min(
      100_000,
      Math.max(0, Math.trunc(Number(offset)) || 0),
    );
    const { total, rows } = await memberGateService().unverified(
      guildOf(guildId),
      { query: String(q || "").slice(0, 100), offset: skip },
    );
    return {
      total,
      rows: rows.map(({ member, ...row }) => ({
        ...userView(member.user, member),
        ...row,
      })),
    };
  }
  function getNewcomerAccess(guildId) {
    const result = memberGateService().access(guildOf(guildId));
    if (!result) return { ready: false };
    const rows = (list) =>
      list.map((row) => ({
        ...row,
        channels: row.channels.map((channel) => ({
          id: channel.id,
          name: channel.name,
          type: blocks.channelKind(channel),
        })),
      }));
    return {
      ready: true,
      checked: result.checked,
      hasMute: result.hasMute,
      setup: rows(result.setup),
      open: rows(result.open),
      mute: rows(result.mute),
    };
  }
  async function newcomerAction(guildId, targetId, action, userId) {
    await memberGateService().act(guildOf(guildId), targetId, action, userId);
  }
  async function getNewcomerLog(guildId, { result, before } = {}) {
    const guild = guildOf(guildId);
    const { RESULTS } = require("../memberGate/service");
    const PAGE = 20;
    const rows = memberGateService().store.logs(guild.id, {
      result: Object.hasOwn(RESULTS, result || "") ? result : null,
      before: Math.trunc(Number(before)) || null,
      limit: PAGE + 1,
    });
    const shown = rows.slice(0, PAGE);
    const people = {};
    await Promise.all(
      [...new Set(shown.flatMap((row) => [row.user_id, row.by_user]))].map(
        async (id) => {
          if (id) people[id] = await lookupUser(guild, id).catch(() => null);
        },
      ),
    );
    return {
      people,
      rows: shown.map((row) => ({
        id: row.id,
        userId: row.user_id,
        byId: row.by_user,
        result: row.result,
        at: row.at,
      })),
      more: rows.length > PAGE,
    };
  }
  // ---- Điểm chat ------------------------------------------------------------------
  const BOARD_SIZE = 20;
  // Bỏ dấu và chữ hoa để tìm tên.
  const foldText = (text) =>
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/đ/g, "d");
  const SEARCH_LIMIT = 50;
  const pointsFail = (httpStatus, message) =>
    Object.assign(new Error(message), { httpStatus });
  // id → người để hiển thị; người đã rời server thì không có trong kết quả.
  async function peopleOf(guild, ids) {
    const wanted = [...new Set(ids)].filter(Boolean);
    const members = wanted.length
      ? await guild.members.fetch({ user: wanted }).catch(() => null)
      : null;
    return new Map(
      wanted
        .filter((id) => members?.get(id))
        .map((id) => [id, userView(members.get(id).user, members.get(id))]),
    );
  }
  function getChatPoints(guildId) {
    const guild = guildOf(guildId);
    const { store, tatsu } = chatPointsService();
    const config = store.config(guild.id);
    const reached = config.rewards.map((row) =>
      store.countAtLeast(guild.id, row.points),
    );
    const view = blocks.listGuildChannels(guild, db);
    return {
      guild: { id: guild.id, name: guild.name },
      limits: require("../chatPoints/service").LIMITS,
      config,
      // Số người đang dừng ở từng mốc và số người chưa tới mốc nào.
      milestones: config.rewards.map((row, i) => ({
        ...row,
        reached: reached[i],
        here: reached[i] - (reached[i + 1] || 0),
      })),
      tatsu: tatsu.status(guild.id).lastImport,
      canManageRoles: Boolean(
        guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageRoles),
      ),
      channels: composeChannels(guild),
      emojis: serverEmojis(guild),
      // Nhóm theo category để loại trừ cả nhóm hoặc từng kênh bên trong.
      channelGroups: [{ id: null, name: "Không thuộc category" }]
        .concat(view.categories.map(({ id, name }) => ({ id, name })))
        .map((group) => ({
          ...group,
          channels: view.channels
            .filter((channel) => channel.parentId === group.id)
            .map(({ id, name, kind }) => ({ id, name, kind })),
        }))
        .filter((group) => group.id || group.channels.length),
      roles: assignableRoles(guild).map(({ id, name, color }) => ({
        id,
        name,
        color,
        problem: selfAssignProblem(guild, guild.roles.cache.get(id), db),
      })),
      summary: store.summary(guild.id),
    };
  }
  async function listPointMembers(guildId, { page, query } = {}) {
    const guild = guildOf(guildId);
    const { store } = chatPointsService();
    const text = String(query || "")
      .trim()
      .slice(0, 100);
    if (text) return searchPointMembers(guild, store, text);
    const { people } = store.summary(guild.id);
    const pages = Math.max(1, Math.ceil(people / BOARD_SIZE));
    const index =
      Math.min(pages, Math.max(1, Math.trunc(Number(page)) || 1)) - 1;
    const rows = store.page(guild.id, index, BOARD_SIZE);
    const persons = await peopleOf(
      guild,
      rows.map((row) => row.userId),
    );
    return {
      query: "",
      people,
      page: index + 1,
      pages,
      rows: rows.map((row) => ({
        ...row,
        person: persons.get(row.userId) || null,
      })),
    };
  }
  // Tìm theo ID, mention hoặc tên; thấy cả người chưa có điểm để còn cộng điểm cho họ.
  async function searchPointMembers(guild, store, text) {
    const found = new Map();
    const id = text.match(/^(?:<@!?)?(\d{17,20})>?$/)?.[1];
    if (id) {
      const member = await guild.members.fetch(id).catch(() => null);
      if (member) found.set(id, userView(member.user, member));
      else if (store.get(guild.id, id).total || (await lookupUser(guild, id)))
        found.set(id, null);
    } else {
      const plain = foldText(text.replace(/^@/, ""));
      const add = (member) => {
        if (member?.user && !member.user.bot)
          found.set(member.user.id, userView(member.user, member));
      };
      // Discord chỉ khớp phần đầu tên; người bot đã biết thì khớp ở bất kỳ đâu, không cần dấu.
      const members = await guild.members
        .search({ query: text.replace(/^@/, ""), limit: SEARCH_LIMIT })
        .catch(() => null);
      for (const member of members?.values() || []) add(member);
      for (const member of guild.members.cache?.values() || [])
        if (
          [
            member.displayName,
            member.user?.globalName,
            member.user?.username,
          ].some((name) => name && foldText(name).includes(plain))
        )
          add(member);
    }
    const rows = [...found]
      .map(([userId, person]) => {
        const { total, voice, rank } = store.get(guild.id, userId);
        return { userId, total, voice, rank, person };
      })
      .sort((a, b) => b.total - a.total);
    return {
      query: text,
      people: rows.length,
      page: 1,
      pages: 1,
      rows: rows.slice(0, SEARCH_LIMIT),
    };
  }
  async function getPointMember(guildId, userId) {
    const guild = guildOf(guildId);
    const { store, rolePlan } = chatPointsService();
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    const row = store.get(guild.id, userId);
    const person = member
      ? userView(member.user, member)
      : await lookupUser(guild, userId);
    if (!person && !row.total)
      throw pointsFail(404, "Không tìm thấy người dùng này.");
    const plan = member?.roles?.cache
      ? rolePlan(guild.id, member, row.total)
      : { add: [], remove: [] };
    return {
      userId: String(userId),
      person,
      inServer: Boolean(member),
      joinedAt: member?.joinedTimestamp || null,
      ...row,
      adjusted: store.extraOf(row) - row.voice,
      milestones: store.config(guild.id).rewards.map((item) => ({
        ...item,
        reached: item.points <= row.total,
        has: Boolean(member?.roles?.cache?.has(item.roleId)),
      })),
      plan,
      history: await pointHistory(guild, { userId: String(userId), limit: 10 }),
    };
  }
  async function pointHistory(guild, options) {
    const rows = chatPointsService().store.history(guild.id, options);
    const persons = await peopleOf(
      guild,
      rows.flatMap((row) => [row.userId, row.adminId]),
    );
    return rows.map((row) => ({
      ...row,
      person: persons.get(row.userId) || null,
      admin: persons.get(row.adminId)?.name || null,
    }));
  }
  const HISTORY_SIZE = 20;
  async function getPointHistory(guildId, before) {
    const rows = await pointHistory(guildOf(guildId), {
      before: Math.trunc(Number(before)) || null,
      limit: HISTORY_SIZE + 1,
    });
    return {
      rows: rows.slice(0, HISTORY_SIZE),
      more: rows.length > HISTORY_SIZE,
    };
  }
  function getPointStats(guildId, days) {
    const range = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
    return {
      days: range,
      ...chatPointsService().store.daily(guildOf(guildId).id, range),
    };
  }
  // Tiến độ các việc chạy nền: đọc Tatsu và đồng bộ role.
  async function getPointJobs(guildId) {
    const guild = guildOf(guildId);
    const { tatsu, roleSync } = chatPointsService();
    const state = tatsu.status(guild.id);
    if (state.snapshot) {
      const { rows } = state.snapshot.preview;
      const persons = await peopleOf(
        guild,
        rows.map((row) => row.userId),
      );
      for (const row of rows) row.person = persons.get(row.userId) || null;
    }
    return { tatsu: state, sync: roleSync.status(guild.id) };
  }
  function setChatPoints(guildId, input, userId) {
    const guild = guildOf(guildId);
    const { store } = chatPointsService();
    // Role mới thêm phải an toàn; role cũ có vấn đề thì trang chỉ cảnh báo.
    const before = new Set(
      store.config(guild.id).rewards.map((row) => row.roleId),
    );
    for (const { roleId } of Array.isArray(input?.rewards)
      ? input.rewards.filter(Boolean)
      : []) {
      if (!roleId || before.has(String(roleId))) continue;
      const role = guild.roles.cache.get(String(roleId));
      const problem = selfAssignProblem(guild, role, db);
      if (problem)
        throw Object.assign(
          new Error(
            `Không dùng được role ${role?.name || roleId}: ${problem.toLowerCase()}.`,
          ),
          { httpStatus: 400 },
        );
    }
    // Cho gõ :tên: của emoji server.
    const { expandEmoji } = require("../utils/emoji");
    const emoji = expandEmoji(guild, String(input?.emoji ?? "").trim());
    const { prepareText, postChannel } = require("../announce/post");
    const levelUp = input?.levelUp && {
      ...input.levelUp,
      message: prepareText(guild, input.levelUp.message),
    };
    if (levelUp?.enabled && levelUp.channelId)
      postChannel(guild, levelUp.channelId, { db });
    return store.setConfig(guild.id, { ...input, emoji, levelUp }, userId);
  }
  async function adjustChatPoints(guildId, input, adminId) {
    const guild = guildOf(guildId);
    const { store, adjust } = chatPointsService();
    const person = await lookupUser(guild, input?.userId);
    // Người đã rời hoặc xóa tài khoản vẫn sửa được nếu đang có điểm.
    if (!person && !store.get(guild.id, input?.userId).total)
      throw pointsFail(404, "Không tìm thấy người dùng này.");
    const result = await adjust(guild, input.userId, input, adminId);
    return { name: person?.name || String(input.userId), ...result };
  }
  const clearVoicePoints = (guildId, adminId) =>
    chatPointsService().store.clearVoice(guildOf(guildId).id, adminId);
  const resetChatPoints = (guildId, input, adminId) =>
    chatPointsService().reset(guildOf(guildId).id, input || {}, adminId);
  const restoreChatPoints = (guildId, id, input, adminId) =>
    chatPointsService().restore(guildOf(guildId).id, id, input || {}, adminId);
  async function listPointSnapshots(guildId) {
    const guild = guildOf(guildId);
    const rows = chatPointsService().store.snapshots(guild.id);
    const persons = await peopleOf(
      guild,
      rows.map((row) => row.adminId),
    );
    return {
      rows: rows.map((row) => ({
        ...row,
        admin: persons.get(row.adminId)?.name || null,
      })),
    };
  }
  const SNAPSHOT_ROWS = 10;
  // Bản lưu so với hiện tại, để đối soát trước khi khôi phục.
  async function getPointSnapshot(guildId, id) {
    const guild = guildOf(guildId);
    const { store } = chatPointsService();
    const { rows, lastImport, backup, ...info } = store.snapshot(guild.id, id);
    const top = rows.slice(0, SNAPSHOT_ROWS).filter((row) => row.total);
    const persons = await peopleOf(guild, [
      info.adminId,
      ...top.map((row) => row.userId),
    ]);
    return {
      ...info,
      admin: persons.get(info.adminId)?.name || null,
      now: store.summary(guild.id),
      rows: top.map(({ userId, total }) => ({
        userId,
        total,
        now: store.get(guild.id, userId).total,
        person: persons.get(userId) || null,
      })),
    };
  }
  const NAME_CHUNK = 100; // số người tối đa mỗi lần hỏi Discord
  const NAMED_ROWS = 1_000;
  async function exportPointSnapshot(guildId, id) {
    const guild = guildOf(guildId);
    const { store } = chatPointsService();
    const saved = store.snapshot(guild.id, id);
    const rows = saved.rows.filter((row) => row.total);
    const persons = new Map();
    for (let i = 0; i < Math.min(rows.length, NAMED_ROWS); i += NAME_CHUNK)
      for (const [key, value] of await peopleOf(
        guild,
        rows.slice(i, i + NAME_CHUNK).map((row) => row.userId),
      ))
        persons.set(key, value);
    const now = new Map(
      store.rows(guild.id).map((row) => [row.userId, row.total]),
    );
    // Tên bắt đầu bằng = + - @ có thể bị bảng tính hiểu là công thức.
    const text = (value) =>
      `"${String(value)
        .replace(/^[=+\-@\t\r]/, "'$&")
        .replace(/"/g, '""')}"`;
    const lines = rows.map((row, index) =>
      [
        index + 1,
        // ID dài quá 15 chữ số bị Excel làm tròn nếu để dạng số.
        `"=""${row.userId}"""`,
        text(persons.get(row.userId)?.name || ""),
        row.total,
        row.earned,
        row.voice,
        row.imported,
        store.extraOf(row) - row.voice,
        now.get(row.userId) || 0,
      ].join(";"),
    );
    const day = new Date(saved.at + 7 * 3_600_000).toISOString().slice(0, 10);
    return {
      name: `diem-chat-${day}-ban-${saved.id}.csv`,
      // BOM để Excel đọc đúng tiếng Việt.
      data:
        "\ufeff" +
        [
          "STT;ID;Tên;Tổng điểm;Từ chat;Từ voice;Từ Tatsu;Admin cộng/trừ;Điểm hiện tại",
          ...lines,
        ].join("\r\n") +
        "\r\n",
    };
  }
  // Các việc chạy nền trả về ngay; lỗi ghi vào tiến độ nên không cần chờ promise.
  function readTatsuPoints(guildId) {
    chatPointsService().tatsu.read(guildOf(guildId));
  }
  const importTatsuPoints = (guildId, input, adminId) =>
    chatPointsService().tatsu.importNow(guildOf(guildId), input || {}, adminId);
  const undoTatsuImport = (guildId, adminId) =>
    chatPointsService().tatsu.undo(guildOf(guildId), adminId);
  async function scanPointRoles(guildId) {
    const guild = guildOf(guildId);
    try {
      return await chatPointsService().roleSync.scan(guild);
    } catch (error) {
      if (error.httpStatus) throw error;
      throw pointsFail(
        502,
        "Không lấy được danh sách thành viên từ Discord. Thử lại sau ít phút.",
      );
    }
  }
  function startPointRoles(guildId, adminId) {
    chatPointsService().roleSync.start(guildOf(guildId), adminId);
  }
  const stopPointRoles = (guildId) =>
    chatPointsService().roleSync.stop(guildOf(guildId).id);
  async function syncPointMember(guildId, userId) {
    const guild = guildOf(guildId);
    const { store, syncRoles } = chatPointsService();
    if (store.config(guild.id).mode !== "live")
      throw pointsFail(400, "Chỉ phát role khi trạng thái là Mở.");
    const { total } = store.get(guild.id, userId);
    const failed = await syncRoles(guild, userId, total);
    if (failed.size)
      throw pointsFail(
        400,
        "Bot chưa gắn được role. Kiểm tra quyền Quản lý role và vị trí role của bot.",
      );
  }
  // ---- Booster ----------------------------------------------------------------
  async function getBooster(guildId, days) {
    const guild = guildOf(guildId);
    const allowed = [7, 30, 90, 365, 0];
    const span = allowed.includes(Number(days)) ? Number(days) : 30;
    const view = await boosterService().report(guild, { days: span || null });
    const top = guild.members.me?.roles?.highest?.position ?? 0;
    return {
      ...view,
      days: span,
      channels: textChannels(guild).map(({ id, name, botCanSend }) => ({
        id,
        name,
        botCanSend,
      })),
      roles: assignableRoles(guild).map((role) => ({
        ...role,
        belowBot: role.position < top,
      })),
      emojis: serverEmojis(guild),
    };
  }
  const BOOSTER_EVENTS = {
    boost: ["boost"],
    unboost: ["unboost"],
    thanks: ["thanks"],
    role: ["role_created", "role_updated", "role_removed"],
    icon: ["icon_approved", "icon_rejected"],
  };
  async function getBoosterEvents(guildId, { type, before } = {}) {
    const guild = guildOf(guildId);
    const size = 10;
    const rows = boosterService().store.events(guild.id, {
      types: Object.hasOwn(BOOSTER_EVENTS, type) ? BOOSTER_EVENTS[type] : [],
      before: Math.trunc(Number(before)) || null,
      limit: size + 1,
    });
    const page = rows.slice(0, size);
    const ids = page.map((row) => row.userId);
    const people = await peopleOf(guild, ids);
    // Người đã rời server: lấy tên từ tài khoản Discord.
    await Promise.all(
      [...new Set(ids)]
        .filter((id) => id && !people.has(id))
        .map(async (id) =>
          people.set(
            id,
            userView(await client.users?.fetch?.(id).catch(() => null)),
          ),
        ),
    );
    return {
      rows: page.map((row) => ({
        ...row,
        person: people.get(row.userId) || null,
      })),
      more: rows.length > size,
    };
  }
  async function getRoleColors(guildId) {
    const guild = guildOf(guildId);
    const view = roleColorService().view(guild);
    const people = await peopleOf(
      guild,
      view.versions.map((version) => version.byId),
    );
    return {
      ...view,
      versions: view.versions.map(({ byId, ...version }) => ({
        ...version,
        by: byId ? people.get(byId)?.name || `Tài khoản ${byId}` : null,
      })),
    };
  }
  const getRoleColorDiff = (guildId, id) =>
    roleColorService().diff(guildOf(guildId), id);
  // Trả về số role sẽ được áp lại màu (chỉ với thao tác restore).
  function roleColorAction(guildId, input, userId) {
    const guild = guildOf(guildId);
    const service = roleColorService();
    if (input?.action === "save") service.save(guild, input.note, userId);
    else if (input?.action === "auto") service.setAuto(guild, input.on);
    else if (input?.action === "delete") service.remove(guild, input.id);
    else if (input?.action === "restore")
      return service.restore(guild, input.id, input.roles, userId).rows.length;
    else
      throw Object.assign(new Error("Thao tác không hợp lệ."), {
        httpStatus: 400,
      });
    return null;
  }
  function setBooster(guildId, input, userId) {
    const guild = guildOf(guildId);
    const channels = new Set(textChannels(guild).map((channel) => channel.id));
    const bad = (message) =>
      Object.assign(new Error(message), { httpStatus: 400 });
    for (const id of [input?.thanks?.channelId, input?.lossChannelId])
      if (id && !channels.has(String(id)))
        throw bad("Kênh không thuộc server hoặc không phải kênh chat.");
    const anchor = input?.roles?.anchorRoleId;
    if (anchor) {
      const role = guild.roles.cache.get(String(anchor));
      const top = guild.members.me?.roles?.highest?.position ?? 0;
      if (!role || role.managed || role.id === guild.id)
        throw bad("Role mốc không hợp lệ.");
      if (role.position >= top)
        throw bad("Role mốc phải nằm dưới role cao nhất của bot.");
    }
    return boosterService().store.setConfig(guild.id, input, userId);
  }
  async function testBooster(guildId, userId) {
    const guild = guildOf(guildId);
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    if (!member)
      throw Object.assign(new Error("Không tìm thấy bạn trong server."), {
        httpStatus: 404,
      });
    return boosterService().sendThanks(guild, member, { test: true });
  }
  function boosterIcon(guildId, userId) {
    const guild = guildOf(guildId);
    return boosterService().store.pendingIcon(guild.id, userId);
  }
  async function boosterAction(guildId, userId, action) {
    const guild = guildOf(guildId);
    const service = boosterService();
    if (action === "approve" || action === "reject")
      await service.reviewIcon(guild, userId, action === "approve");
    else if (action === "remove") await service.removeRoleOf(guild, userId);
    else
      throw Object.assign(new Error("Thao tác không hợp lệ."), {
        httpStatus: 400,
      });
    return { ok: true };
  }
  // ---- Health check ---------------------------------------------------------------
  // Cùng mức quyền với lệnh /healthcheck; không trả đường dẫn, PID hay nội dung lỗi.
  async function getHealthNow() {
    const backups = require("../services/databaseBackupService");
    const data = await require("../services/systemLoadService").collect({
      client,
      dbPath: require("../db").dbPath,
      backupDir: backups.backupDir,
    });
    const age = await backups.latestBackupAgeMs();
    const late = age > 2 * backups.getBackupStatus().intervalMinutes * 60_000;
    if (late || backups.getBackupStatus().lastError) {
      data.status = Math.max(1, data.status);
      data.warnings.push({
        level: 1,
        message: late
          ? "Đã lâu chưa có bản backup database mới"
          : "Lần backup database gần nhất bị lỗi",
      });
    }
    const { rss, cpuPercent, uptimeSeconds } = data.process;
    return {
      now: { ...data, process: { rss, cpuPercent, uptimeSeconds } },
      backup: { at: Number.isFinite(age) ? Date.now() - age : null },
    };
  }
  async function getHealth(range) {
    const history = (
      health || require("../services/healthHistoryService").healthHistory()
    ).report(range || "24h");
    return {
      ...(await getHealthNow()),
      errors: require("../services/monitoringService").getRuntimeStatus()
        .runtimeErrors,
      history,
    };
  }
  // Trang Tổng quan.
  function getOverview(guildId) {
    return require("./adminOverview").buildOverview(
      guildOf(guildId),
      {
        activity: activityService,
        members: membersService,
        chatbot: chatbotReports,
        booster: boosterService,
        giveaways: giveawayService,
        reactionRoles: reactionRoleService,
        memberGate: memberGateService,
        roleColors: roleColorService,
        tickets: ticketService,
        tempVoice: tempVoiceService,
        chatPoints: chatPointsService,
      },
      { getAutomod, getLogs, lookupUser, getHealthNow },
    );
  }
  const guildIcon = (guild) =>
    guild.iconURL?.({ extension: "png", size: 128 }) || null;
  function guildInfo(guildId) {
    const guild = guildOf(guildId);
    return { name: guild.name, icon: guildIcon(guild) };
  }
  const backend = {
    getBotPermissions,
    getOverview,
    getHealth,
    guildInfo,
    getAnnounce,
    getChatPoints,
    setChatPoints,
    adjustChatPoints,
    readTatsuPoints,
    importTatsuPoints,
    undoTatsuImport,
    scanPointRoles,
    startPointRoles,
    stopPointRoles,
    syncPointMember,
    listPointMembers,
    getPointMember,
    getPointHistory,
    getPointStats,
    getPointJobs,
    clearVoicePoints,
    resetChatPoints,
    restoreChatPoints,
    listPointSnapshots,
    getPointSnapshot,
    exportPointSnapshot,
    getTempVoice,
    setTempVoice,
    getTickets,
    setTickets,
    listTickets,
    getNewcomers,
    setNewcomers,
    listNewcomers,
    getNewcomerAccess,
    testNewcomerDm,
    newcomerAction,
    getNewcomerLog,
    getReactionRoles,
    saveReactionRole,
    reactionRoleBanner,
    removeReactionRole,
    sendAnnounce,
    getBooster,
    getBoosterEvents,
    getRoleColors,
    getRoleColorDiff,
    roleColorAction,
    setBooster,
    testBooster,
    boosterIcon,
    boosterAction,
    getEmojiStats,
    getMemberStats,
    getChatbotStats,
    getActivityStats,
    fetchPastMessages,
    canGiveaway,
    listGiveaways,
    getGiveaway,
    saveGiveaway,
    giveawayAction,
    setGiveawayConfig,
    resolveUser,
    getCommands,
    setCommands,
    getGameConfigs,
    setChatbotAccess,
    testChatbot,
    setGameConfigs,
    getAutomod,
    setAutomod,
    getLogs,
    setLogs,
    getModeration,
    setModeration,
    getMutes: moderationAdmin.getMutes,
    unmute: moderationAdmin.unmute,
    getModerationHistory: moderationAdmin.getHistory,
    isAdmin,
    discordAccess,
    listChannels,
    setBlocked,
    canManagePermissions,
    listPermissions,
    setPermissions,
  };
  const audited = require("../adminAudit/backend").withAudit(backend, {
    guildOf,
    audit: auditStore,
    db,
    lookupUser,
    booster: boosterService,
    giveaways: giveawayService,
    chatPoints: chatPointsService,
    reactionRole: reactionRoleService,
    memberGate: memberGateService,
    tickets: ticketService,
    tempVoice: tempVoiceService,
  });
  // Xuất/nhập cấu hình lưu qua chính các hàm ở trên nên có đủ kiểm tra và lịch sử.
  let transfer = null;
  const transferService = () =>
    (transfer ||= require("../configTransfer/service").createConfigTransfer({
      db: db || require("../db").db,
      backend: audited,
      guildOf,
      audit: auditStore,
      services: {
        boosterConfig: (id) => boosterService().store.config(id),
        giveawayConfig: (id) => giveawayService().store.config(id),
      },
    }));
  return {
    ...audited,
    async getTransfer(guildId) {
      const view = transferService().overview(guildId);
      const people = await peopleOf(
        guildOf(guildId),
        view.snapshots.map((row) => row.userId),
      );
      for (const row of view.snapshots)
        row.person = people.get(row.userId) || null;
      return view;
    },
    exportConfig: (...input) => transferService().exportFile(...input),
    previewConfig: (...input) => transferService().preview(...input),
    applyConfig: (...input) => transferService().apply(...input),
  };
}

module.exports = { createAdminBackend };
