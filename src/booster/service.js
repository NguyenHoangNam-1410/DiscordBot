"use strict";

// Booster: thư cảm ơn khi có người boost, báo mất boost, ghi số boost theo thời gian,
// role riêng cho người đang boost (tên, màu đơn/gradient/holographic, icon) và dọn role khi ngừng boost.
const {
  Constants,
  EmbedBuilder,
  Events,
  MessageType,
  PermissionFlagsBits: Flags,
} = require("discord.js");
const {
  boosterStore,
  renderTemplate,
  tierOf,
  levelOf,
  LEVEL_GRACE_MS,
  TIERS,
} = require("./store");

const BOOST_MESSAGES = new Set([
  MessageType.GuildBoost,
  MessageType.GuildBoostTier1,
  MessageType.GuildBoostTier2,
  MessageType.GuildBoostTier3,
]);
const FEATURE_ICONS = "ROLE_ICONS";
const FEATURE_COLORS = "ENHANCED_ROLE_COLORS";
const HOLO = Constants.HolographicStyle;
const ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ICON_MAX_BYTES = 256 * 1024;
const THANKS_WINDOW_MS = 10 * 60_000;
// Chờ hết loạt boost rồi mới cảm ơn, để thư ghi đủ số lượt và Level Discord vừa cập nhật.
const THANKS_DELAY_MS = 10_000;
const THANKS_MAX_WAIT_MS = 60_000;
const MAX_BOOSTS_PER_MESSAGE = 30;
const SWEEP_MS = 30 * 60_000;
const MEMBER_LIST_TTL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const COLOR_BOOST = 0xf47fff;
const HEX = /^#?([0-9a-f]{6})$/i;
const { UNICODE_EMOJI, expandEmoji } = require("../utils/emoji");

const fail = (message, code = "BOOSTER") =>
  Object.assign(new Error(message), { code, httpStatus: 400 });
const vnDay = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
const hex = (n) =>
  n == null ? null : "#" + Number(n).toString(16).padStart(6, "0");
const fold = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .toLowerCase()
    .trim();

function parseHex(value, label) {
  const match = String(value || "")
    .trim()
    .match(HEX);
  if (!match)
    throw fail(`${label} phải là mã hex 6 chữ số, ví dụ #FF66CC.`, "INVALID");
  return parseInt(match[1], 16);
}

// Màu role từ lệnh: đơn (1 màu), gradient (2 màu), holographic (bộ màu cố định của Discord).
function parseColors(mode, primary, secondary) {
  if (mode === "holographic")
    return {
      mode,
      colors: {
        primaryColor: HOLO.Primary,
        secondaryColor: HOLO.Secondary,
        tertiaryColor: HOLO.Tertiary,
      },
    };
  const first = parseHex(primary, "Màu chính");
  if (mode === "gradient") {
    if (!secondary) throw fail("Gradient cần thêm màu phụ (mau2).", "INVALID");
    return {
      mode,
      colors: {
        primaryColor: first,
        secondaryColor: parseHex(secondary, "Màu phụ"),
        tertiaryColor: null,
      },
    };
  }
  return {
    mode: "solid",
    colors: { primaryColor: first, secondaryColor: null, tertiaryColor: null },
  };
}
function colorMode(colors) {
  if (!colors) return "solid";
  if (colors.tertiaryColor != null) return "holographic";
  if (colors.secondaryColor != null) return "gradient";
  return "solid";
}

function createBoosterService({
  store = boosterStore(),
  logger = null,
  now = Date.now,
  memberEvents = false,
  thanksDelayMs = THANKS_DELAY_MS,
  download = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    return Buffer.from(await response.arrayBuffer());
  },
  bannedWord = defaultBannedWord,
} = {}) {
  let client = null;
  let sweepTimer = null;
  let dailyTimer = null;
  const memberLists = new Map();
  const pendingThanks = new Map(); // "guild:user" → loạt boost đang chờ cảm ơn
  const warn = (what, error, extra = {}) =>
    logger?.warn(
      { err: error?.message || String(error), what, ...extra },
      "booster failed",
    );

  // ---- Thư cảm ơn / báo mất boost -------------------------------------------------
  function values(guild, member, boosts = 1) {
    const count = guild.premiumSubscriptionCount ?? 0;
    return {
      user: `<@${member.id}>`,
      name: member.displayName || member.user?.username || member.id,
      server: guild.name,
      count,
      level: guild.premiumTier ?? tierOf(count),
      boosts,
    };
  }
  async function sendThanks(guild, member, { test = false, boosts = 1 } = {}) {
    const config = store.config(guild.id).thanks;
    const result = { channel: false, dm: false };
    if (!test && !config.enabled) return result;
    const data = values(guild, member, boosts);
    if (config.channelId) {
      const channel = guild.channels.cache.get(config.channelId);
      if (channel?.isTextBased?.()) {
        const embed = new EmbedBuilder()
          .setColor(COLOR_BOOST)
          .setDescription(
            expandEmoji(guild, renderTemplate(config.message, data)).slice(
              0,
              4096,
            ),
          );
        const avatar =
          member.displayAvatarURL?.({ size: 128 }) ||
          member.user?.displayAvatarURL?.({ size: 128 });
        if (avatar) embed.setThumbnail(avatar);
        if (test) embed.setFooter({ text: "Tin thử từ trang quản trị" });
        // Mẫu không dùng {boosts} thì ghi số lượt ở chân thư.
        else if (boosts > 1 && !config.message.includes("{boosts}"))
          embed.setFooter({ text: `Vừa boost ${boosts} lượt` });
        try {
          await channel.send({
            content: `<@${member.id}>`,
            embeds: [embed],
            allowedMentions: { users: [member.id] },
          });
          result.channel = true;
        } catch (error) {
          warn("thanks channel", error, { guildId: guild.id });
          if (test)
            throw fail(
              "Bot không gửi được tin vào kênh cảm ơn: " + error.message,
            );
        }
      } else if (test)
        throw fail("Kênh cảm ơn không còn tồn tại hoặc không phải kênh chat.");
    }
    if (config.dm) {
      try {
        const user = member.user || member;
        await user.send({
          content: expandEmoji(
            guild,
            renderTemplate(config.dmMessage, data),
          ).slice(0, 2000),
          allowedMentions: { parse: [] },
        });
        result.dm = true;
      } catch (error) {
        // Người dùng chặn DM (50007) là bình thường.
        if (error?.code !== 50007)
          warn("thanks dm", error, { guildId: guild.id });
      }
    }
    return result;
  }
  async function notify(guild, text) {
    const id = store.config(guild.id).lossChannelId;
    const channel = id && guild.channels.cache.get(id);
    if (!channel?.isTextBased?.()) return false;
    try {
      await channel.send({
        content: text.slice(0, 2000),
        allowedMentions: { parse: [] },
      });
      return true;
    } catch (error) {
      warn("loss notice", error, { guildId: guild.id });
      return false;
    }
  }
  // Gộp các lượt boost liền nhau thành một thư. boosts: số lượt trong tin hệ thống; cập nhật
  // thành viên truyền 0 vì cùng lượt đó còn có tin hệ thống.
  function queueThanks(guild, member, source, boosts) {
    const key = `${guild.id}:${member.id}`;
    let entry = pendingThanks.get(key);
    if (!entry) {
      if (
        store.recentEvent(
          guild.id,
          member.id,
          "thanks",
          THANKS_WINDOW_MS,
          now(),
        )
      )
        return false;
      entry = { boosts: 0, since: now(), timer: null };
      pendingThanks.set(key, entry);
    }
    Object.assign(entry, { guild, member, source });
    entry.boosts += boosts;
    clearTimeout(entry.timer);
    const left = entry.since + THANKS_MAX_WAIT_MS - now();
    entry.timer = setTimeout(
      () => flushThanks(key).catch((error) => warn("thanks", error)),
      Math.max(0, Math.min(thanksDelayMs, left)),
    );
    entry.timer.unref?.();
    return true;
  }
  async function flushThanks(key) {
    const entry = pendingThanks.get(key);
    if (!entry) return;
    pendingThanks.delete(key);
    clearTimeout(entry.timer);
    const { guild, member, source } = entry;
    store.addEvent(guild.id, member.id, "thanks", source, now());
    await sendThanks(guild, member, { boosts: Math.max(1, entry.boosts) });
  }
  // Gửi ngay mọi thư đang chờ (khi tắt bot).
  const flushAllThanks = () =>
    Promise.allSettled([...pendingThanks.keys()].map(flushThanks));

  // ---- Sự kiện Discord --------------------------------------------------------------
  async function onSystemBoost(message) {
    if (!message?.guildId || !BOOST_MESSAGES.has(message.type)) return false;
    const guild = message.guild;
    if (!guild) return false;
    // Boost nhiều lượt một lần: Discord chỉ gửi một tin, nội dung tin là số lượt.
    const boosts = Math.min(
      MAX_BOOSTS_PER_MESSAGE,
      Math.max(1, Number.parseInt(message.content, 10) || 1),
    );
    for (let i = 0; i < boosts; i++)
      store.addEvent(guild.id, message.author?.id, "boost", "system", now());
    if (message.author?.id) store.setLost(guild.id, message.author.id, null);
    store.snapshot(guild.id, guild.premiumSubscriptionCount ?? 0);
    const member =
      message.member ||
      (message.author &&
        (await guild.members.fetch(message.author.id).catch(() => null)));
    if (member) queueThanks(guild, member, "system", boosts);
    return true;
  }
  async function onMemberUpdate(oldMember, newMember) {
    if (!newMember?.guild || oldMember?.partial) return null;
    const guild = newMember.guild;
    const was = Boolean(oldMember?.premiumSince);
    const is = Boolean(newMember.premiumSince);
    if (!was && is) {
      store.addEvent(guild.id, newMember.id, "boost", "member", now());
      store.setLost(guild.id, newMember.id, null);
      queueThanks(guild, newMember, "member", 0);
      return "boost";
    }
    if (was && !is) {
      store.addEvent(
        guild.id,
        newMember.id,
        "unboost",
        "member",
        now(),
        +oldMember.premiumSince,
      );
      const role = store.customRole(guild.id, newMember.id);
      if (role && !role.lostAt) store.setLost(guild.id, newMember.id, now());
      const grace = store.config(guild.id).roles.graceHours;
      await notify(
        guild,
        `📉 **${newMember.displayName || newMember.user?.username}** (<@${newMember.id}>) đã ngừng boost.` +
          (role
            ? ` Role riêng sẽ bị gỡ sau ${grace} giờ nếu không boost lại.`
            : ""),
      );
      return "unboost";
    }
    return null;
  }
  async function onGuildUpdate(oldGuild, newGuild) {
    const before = oldGuild?.premiumSubscriptionCount;
    const after = newGuild?.premiumSubscriptionCount;
    if (after == null) return null;
    const { changed, previous } = store.snapshot(newGuild.id, after);
    const base = before ?? previous;
    const lost = changed && base != null ? Math.max(0, base - after) : 0;
    const level = levelOf(after, newGuild.premiumTier);
    const fell = oldGuild?.premiumTier > level.tier;
    if (!lost && !fell) return null;
    const text = [
      lost &&
        `📉 Server vừa mất **${lost}** boost: còn **${after}** boost (Level ${level.tier}).`,
      fell &&
        `⚠️ Server đã tụt từ Level ${oldGuild.premiumTier} xuống Level ${level.tier}.`,
      level.short
        ? `⚠️ Cần thêm **${level.short}** boost để giữ Level ${level.tier}. Discord thường giữ Level thêm 72 giờ, sau đó server tụt xuống Level ${level.earned}.`
        : lost &&
          level.margin != null &&
          (level.margin
            ? `Còn dư ${level.margin} boost so với mốc Level ${level.tier}.`
            : `Vừa đủ Level ${level.tier}, mất thêm 1 boost là thiếu.`),
    ];
    await notify(newGuild, text.filter(Boolean).join(" "));
    return lost || null;
  }

  // ---- Dọn role riêng khi ngừng boost ------------------------------------------------
  async function sweep() {
    if (!client) return { removed: 0 };
    let removed = 0;
    for (const row of store.allCustomRoles()) {
      const guild = client.guilds.cache.get(row.guildId);
      if (!guild) continue;
      try {
        const role = guild.roles.cache.get(row.roleId);
        if (!role) {
          store.deleteRole(row.guildId, row.userId);
          continue;
        }
        const member = await guild.members.fetch(row.userId).catch(() => null);
        if (member?.premiumSince) {
          if (row.lostAt) store.setLost(row.guildId, row.userId, null);
          continue;
        }
        if (!row.lostAt) {
          store.setLost(row.guildId, row.userId, now());
          continue;
        }
        const grace = store.config(row.guildId).roles.graceHours * 3_600_000;
        if (now() - row.lostAt < grace) continue;
        await role.delete("Booster: hết thời gian ân hạn sau khi ngừng boost");
        store.deleteRole(row.guildId, row.userId);
        store.addEvent(row.guildId, row.userId, "role_removed", "sweep", now());
        removed++;
      } catch (error) {
        warn("sweep", error, { guildId: row.guildId, userId: row.userId });
      }
    }
    return { removed };
  }
  function dailySnapshots() {
    if (!client) return;
    const today = vnDay(now());
    for (const guild of client.guilds.cache.values()) {
      try {
        const last = store.lastSnapshotBefore(guild.id, now() + 1);
        store.snapshot(guild.id, guild.premiumSubscriptionCount ?? 0, {
          force: !last || vnDay(last.at) !== today,
        });
      } catch (error) {
        warn("snapshot", error, { guildId: guild.id });
      }
    }
  }

  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) => warn(name, error));
      });
    safe(Events.MessageCreate, onSystemBoost);
    safe(Events.GuildUpdate, onGuildUpdate);
    if (memberEvents) safe(Events.GuildMemberUpdate, onMemberUpdate);
    dailySnapshots();
    dailyTimer = setInterval(dailySnapshots, 3_600_000);
    dailyTimer.unref?.();
    sweepTimer = setInterval(
      () => sweep().catch((error) => warn("sweep", error)),
      SWEEP_MS,
    );
    sweepTimer.unref?.();
    setTimeout(
      () => sweep().catch((error) => warn("sweep", error)),
      60_000,
    ).unref?.();
  }
  function stop() {
    clearInterval(sweepTimer);
    clearInterval(dailyTimer);
    sweepTimer = dailyTimer = null;
    return flushAllThanks();
  }

  // ---- Role riêng --------------------------------------------------------------------
  function features(guild) {
    const list = guild.features || [];
    return {
      roleIcons: list.includes(FEATURE_ICONS),
      enhancedColors: list.includes(FEATURE_COLORS),
    };
  }
  // Role mốc: role riêng nằm ngay dưới role này (mặc định: ngay dưới role cao nhất của bot).
  function referenceRole(guild) {
    const top = guild.members.me?.roles?.highest;
    const anchorId = store.config(guild.id).roles.anchorRoleId;
    const anchor = anchorId && guild.roles.cache.get(anchorId);
    if (anchor && top && anchor.position <= top.position) return anchor;
    return top || null;
  }
  function checkManage(guild) {
    const me = guild.members.me;
    if (!me?.permissions?.has?.(Flags.ManageRoles))
      throw fail(
        "Bot thiếu quyền Manage Roles (Quản lý vai trò) để tạo role riêng.",
      );
  }
  function requireBooster(member, { forView = false } = {}) {
    const config = store.config(member.guild.id).roles;
    if (!config.enabled && !forView)
      throw fail(
        "Server chưa bật role riêng cho Booster. Nhờ admin bật trong /admin web → Booster.",
      );
    if (!member.premiumSince)
      throw fail("Chỉ người đang boost server mới tạo/sửa được role riêng. 💜");
    return config;
  }
  function validateName(guild, name, ownRoleId) {
    const value = String(name || "").trim();
    if (value.length < 1 || value.length > 100)
      throw fail("Tên role dài 1–100 ký tự.", "INVALID");
    if (/@(everyone|here)/i.test(value) || /<[@#][!&]?\d+>/.test(value))
      throw fail("Tên role không được chứa mention.", "INVALID");
    if (bannedWord(guild.id, value))
      throw fail("Tên role chứa từ cấm của server.", "INVALID");
    const key = fold(value);
    const clash = [...guild.roles.cache.values()].find(
      (role) =>
        role.id !== ownRoleId &&
        role.id !== guild.id &&
        fold(role.name) === key,
    );
    if (clash)
      throw fail(
        "Đã có role khác trùng tên này. Hãy chọn tên khác.",
        "INVALID",
      );
    return value;
  }
  function checkCooldown(guild, row) {
    if (!row) return;
    const seconds = store.config(guild.id).roles.cooldownSeconds;
    const wait = row.updatedAt + seconds * 1000 - now();
    if (wait > 0)
      throw fail(
        `Bạn vừa sửa role. Thử lại sau ${Math.ceil(wait / 1000)} giây.`,
        "COOLDOWN",
      );
  }
  // Ảnh icon từ file đính kèm: PNG/JPG/WebP, tối đa 256 KB.
  async function iconFromAttachment(attachment) {
    const type = String(attachment.contentType || "")
      .split(";")[0]
      .toLowerCase();
    if (!ICON_TYPES.has(type))
      throw fail("Icon phải là ảnh PNG, JPG hoặc WebP (ảnh tĩnh).", "INVALID");
    if (attachment.size > ICON_MAX_BYTES)
      throw fail(
        "Icon tối đa 256 KB. Hãy dùng ảnh nhỏ hơn (nên vuông, từ 64×64).",
        "INVALID",
      );
    let data;
    try {
      data = await download(attachment.url);
    } catch (error) {
      throw fail("Không tải được ảnh icon từ Discord. Hãy thử lại.");
    }
    if (data.length > ICON_MAX_BYTES)
      throw fail("Icon tối đa 256 KB.", "INVALID");
    return { data, type };
  }
  const dataUri = (icon) =>
    `data:${icon.type};base64,${icon.data.toString("base64")}`;

  async function placeRole(guild, role) {
    const ref = referenceRole(guild);
    if (!ref || ref.id === role.id) return;
    // Kéo role từ dưới lên: đặt vào vị trí ref-1 thì nằm ngay dưới ref (các role ở giữa tụt xuống 1).
    if (role.position >= ref.position) return;
    const target = ref.position - 1;
    if (role.position === target) return;
    try {
      await role.setPosition(target, {
        reason: "Booster: đặt role riêng dưới role mốc",
      });
    } catch (error) {
      warn("position", error, { guildId: guild.id });
    }
  }

  // changes: { name?, colors?: {mode, primary, secondary}, icon?: {attachment}|{emoji}|{clear:true} }
  async function editRole(member, changes = {}) {
    const guild = member.guild;
    requireBooster(member);
    checkManage(guild);
    let row = store.customRole(guild.id, member.id);
    let role = row && guild.roles.cache.get(row.roleId);
    if (row && !role) {
      store.deleteRole(guild.id, member.id);
      row = null;
    }
    checkCooldown(guild, row && role ? row : null);
    const feat = features(guild);
    const body = {};
    if (changes.name !== undefined)
      body.name = validateName(guild, changes.name, role?.id);
    if (changes.colors) {
      const parsed = parseColors(
        changes.colors.mode,
        changes.colors.primary,
        changes.colors.secondary,
      );
      if (parsed.mode !== "solid" && !feat.enhancedColors)
        throw fail(
          "Server chưa có màu role nâng cao (gradient/holographic) của Discord. Hãy dùng màu đơn.",
          "INVALID",
        );
      body.colors = parsed.colors;
    }
    let pending = null;
    if (changes.icon) {
      if (!feat.roleIcons && !changes.icon.clear)
        throw fail(
          "Server cần Level 2 (7 boost) trở lên mới dùng được icon role.",
          "INVALID",
        );
      if (changes.icon.clear)
        Object.assign(body, { icon: null, unicodeEmoji: null });
      else if (changes.icon.emoji) {
        const emoji = String(changes.icon.emoji).trim();
        if (!UNICODE_EMOJI.test(emoji))
          throw fail(
            "Icon emoji phải là đúng 1 emoji Unicode (ví dụ 🌸).",
            "INVALID",
          );
        Object.assign(body, { icon: null, unicodeEmoji: emoji });
      } else if (changes.icon.attachment) {
        const icon = await iconFromAttachment(changes.icon.attachment);
        if (store.config(guild.id).roles.approveIcons) pending = icon;
        else Object.assign(body, { icon: dataUri(icon), unicodeEmoji: null });
      }
    }
    const reason = `Booster: role riêng của ${member.user?.tag || member.id}`;
    let created = false;
    if (!role) {
      const createBody = {
        name:
          body.name ||
          validateName(
            guild,
            member.displayName || member.user?.username || "Booster",
            null,
          ),
        permissions: [],
        hoist: false,
        mentionable: false,
        reason,
      };
      if (body.colors) createBody.colors = body.colors;
      if (body.unicodeEmoji) createBody.unicodeEmoji = body.unicodeEmoji;
      if (body.icon) createBody.icon = body.icon;
      role = await guild.roles.create(createBody);
      created = true;
      store.saveRole(guild.id, member.id, role.id, now());
      await placeRole(guild, role);
      await member.roles.add(role, reason);
    } else {
      const editBody = { reason };
      for (const key of ["name", "colors", "icon", "unicodeEmoji"])
        if (body[key] !== undefined) editBody[key] = body[key];
      if (Object.keys(editBody).length > 1) role = await role.edit(editBody);
      store.touchRole(guild.id, member.id, now());
      if (!member.roles.cache.has(role.id))
        await member.roles.add(role, reason);
    }
    if (pending)
      store.setPendingIcon(
        guild.id,
        member.id,
        pending.data,
        pending.type,
        now(),
      );
    else if (changes.icon) store.setPendingIcon(guild.id, member.id, null);
    store.addEvent(
      guild.id,
      member.id,
      created ? "role_created" : "role_updated",
      "command",
      now(),
    );
    return { role, created, pendingIcon: Boolean(pending) };
  }
  async function deleteOwnRole(member) {
    const row = store.customRole(member.guild.id, member.id);
    if (!row) throw fail("Bạn chưa có role riêng.");
    const role = member.guild.roles.cache.get(row.roleId);
    if (role)
      await role.delete(
        `Booster: ${member.user?.tag || member.id} xóa role riêng`,
      );
    store.deleteRole(member.guild.id, member.id);
    store.addEvent(
      member.guild.id,
      member.id,
      "role_removed",
      "command",
      now(),
    );
    return true;
  }
  // Admin: duyệt/từ chối icon đang chờ, gỡ role riêng của một người.
  async function reviewIcon(guild, userId, approve) {
    const row = store.customRole(guild.id, userId);
    const icon = store.pendingIcon(guild.id, userId);
    if (!row || !icon) throw fail("Không có icon nào đang chờ duyệt.");
    if (approve) {
      const role = guild.roles.cache.get(row.roleId);
      if (!role) throw fail("Role riêng không còn tồn tại.");
      await role.edit({
        icon: dataUri(icon),
        unicodeEmoji: null,
        reason: "Booster: admin duyệt icon",
      });
    }
    store.setPendingIcon(guild.id, userId, null);
    store.addEvent(
      guild.id,
      userId,
      approve ? "icon_approved" : "icon_rejected",
      "admin",
      now(),
    );
    return true;
  }
  async function removeRoleOf(guild, userId) {
    const row = store.customRole(guild.id, userId);
    if (!row) throw fail("Người này chưa có role riêng.");
    const role = guild.roles.cache.get(row.roleId);
    if (role) await role.delete("Booster: admin gỡ role riêng");
    store.deleteRole(guild.id, userId);
    store.addEvent(guild.id, userId, "role_removed", "admin", now());
  }

  function roleView(guild, row) {
    if (!row) return null;
    const role = guild.roles.cache.get(row.roleId);
    if (!role) return null;
    const colors = role.colors || { primaryColor: role.color };
    return {
      id: role.id,
      name: role.name,
      mode: colorMode(colors),
      primary: hex(colors.primaryColor),
      secondary: hex(colors.secondaryColor),
      tertiary: hex(colors.tertiaryColor),
      icon: role.iconURL?.({ size: 64 }) || null,
      emoji: role.unicodeEmoji || null,
      lostAt: row.lostAt,
      createdAt: row.createdAt,
      pendingIcon: Boolean(row.pendingIcon),
      updatedAt: row.updatedAt,
    };
  }

  // ---- Báo cáo -----------------------------------------------------------------------
  async function members(guild) {
    // Có Server Members Intent: lấy đủ danh sách (lưu tạm 5 phút); không có: chỉ thành viên trong cache.
    if (memberEvents) {
      const cached = memberLists.get(guild.id);
      if (cached && now() - cached.at < MEMBER_LIST_TTL_MS)
        return { list: cached.list, complete: true };
      try {
        const list = [...(await guild.members.fetch()).values()];
        memberLists.set(guild.id, { at: now(), list });
        return { list, complete: true };
      } catch (error) {
        warn("member list", error, { guildId: guild.id });
      }
    }
    return {
      list: [...(guild.members.cache?.values?.() || [])],
      complete: false,
    };
  }
  // Số boost theo ngày: từ ảnh chụp thực tế; trước ảnh chụp đầu tiên ước tính từ ngày bắt đầu boost
  // của những người đang boost (thiếu người đã ngừng và lượt boost chồng).
  function series(guildId, boosterSince, days) {
    const today = vnDay(now());
    const todayStart = Date.parse(today) - VN_OFFSET_MS;
    let start = days ? todayStart - (days - 1) * DAY_MS : null;
    const snaps = store.snapshots(guildId, 0);
    if (start == null) {
      const earliest = Math.min(
        snaps[0]?.at ?? Infinity,
        ...boosterSince,
        todayStart,
      );
      start = Date.parse(vnDay(earliest)) - VN_OFFSET_MS;
    }
    const first = snaps[0]?.at ?? Infinity;
    const points = [];
    let index = 0;
    let current = null;
    for (const s of snaps) if (s.at < start) current = s.count;
    while (index < snaps.length && snaps[index].at < start) index++;
    const totalDays = Math.round((todayStart - start) / DAY_MS) + 1;
    const bucket = totalDays > 180 ? 7 : 1;
    for (
      let dayStart = start;
      dayStart <= todayStart;
      dayStart += DAY_MS * bucket
    ) {
      const end = Math.min(dayStart + DAY_MS * bucket, todayStart + DAY_MS);
      while (index < snaps.length && snaps[index].at < end)
        current = snaps[index++].count;
      const estimated = end <= first;
      const value = estimated
        ? boosterSince.filter((at) => at < end).length
        : (current ?? 0);
      points.push({ day: vnDay(dayStart), count: value, estimated });
    }
    return { bucket: bucket === 7 ? "week" : "day", points };
  }

  async function report(guild, { days = 90 } = {}) {
    const level = levelInfo(guild);
    const { list, complete } = await members(guild);
    const counted = store.boostCounts(guild.id);
    const rows = store.customRoles(guild.id);
    const byUser = new Map(rows.map((row) => [row.userId, row]));
    const boosters = [];
    const seen = new Set();
    for (const member of list) {
      if (!member.premiumSince) continue;
      seen.add(member.id);
      boosters.push(memberView(guild, member, counted, byUser));
    }
    // Người có role riêng nhưng không có trong danh sách (đã ngừng boost hoặc chưa nằm trong cache).
    for (const row of rows) {
      if (seen.has(row.userId)) continue;
      const member = await guild.members.fetch(row.userId).catch(() => null);
      if (member?.premiumSince) {
        seen.add(member.id);
        boosters.push(memberView(guild, member, counted, byUser));
      } else {
        // Đã rời server thì vẫn lấy tên và avatar từ tài khoản Discord.
        const user =
          !member &&
          (await client?.users?.fetch?.(row.userId).catch(() => null));
        boosters.push({
          ...memberView(
            guild,
            member || { id: row.userId, user },
            counted,
            byUser,
          ),
          boosting: false,
          left: !member,
        });
      }
    }
    boosters.sort(
      (a, b) =>
        Number(b.boosting) - Number(a.boosting) ||
        (a.since ?? Infinity) - (b.since ?? Infinity),
    );
    const config = store.config(guild.id);
    const since = boosters
      .filter((b) => b.boosting && b.since)
      .map((b) => b.since);
    return {
      guild: { id: guild.id, name: guild.name },
      ...level,
      tiers: TIERS,
      boosterCount: boosters.filter((b) => b.boosting).length,
      complete,
      memberEvents,
      features: features(guild),
      boosters,
      series: series(guild.id, since, days),
      firstSnapshot: store.snapshots(guild.id, 0)[0]?.at ?? null,
      config,
      graceHours: config.roles.graceHours,
      roleSlots: { used: guild.roles.cache.size, max: 250 },
      botCanManageRoles: Boolean(
        guild.members.me?.permissions?.has?.(Flags.ManageRoles),
      ),
      referenceRole: (() => {
        const ref = referenceRole(guild);
        return ref ? { id: ref.id, name: ref.name } : null;
      })(),
    };
  }
  // Level hiện tại; đang thiếu boost thì kèm lúc bắt đầu thiếu và lúc Discord dự kiến hạ Level.
  function levelInfo(guild) {
    const level = levelOf(
      guild.premiumSubscriptionCount ?? 0,
      guild.premiumTier,
    );
    const shortSince = level.short
      ? store.belowSince(guild.id, TIERS[level.tier])
      : null;
    return {
      ...level,
      shortSince,
      dropAt: shortSince && shortSince + LEVEL_GRACE_MS,
    };
  }
  function memberView(guild, member, counted, byUser) {
    const row = byUser.get(member.id);
    const grace = store.config(guild.id).roles.graceHours * 3_600_000;
    return {
      id: member.id,
      name:
        member.displayName ||
        member.user?.globalName ||
        member.user?.username ||
        member.id,
      username: member.user?.username || null,
      avatar:
        member.displayAvatarURL?.({ size: 64 }) ||
        member.user?.displayAvatarURL?.({ size: 64 }) ||
        null,
      boosting: Boolean(member.premiumSince),
      since:
        member.premiumSinceTimestamp ??
        (member.premiumSince ? +member.premiumSince : null),
      boostsCounted: counted.get(member.id)?.boosts || 0,
      role: roleView(guild, row),
      roleRemovalAt: row?.lostAt ? row.lostAt + grace : null,
    };
  }
  // Trạng thái cho lệnh /booster thongtin.
  function status(guild, member) {
    return {
      ...levelInfo(guild),
      since: member?.premiumSinceTimestamp ?? null,
      boostsCounted: store.boostCounts(guild.id).get(member?.id)?.boosts || 0,
      role: member
        ? roleView(guild, store.customRole(guild.id, member.id))
        : null,
      rolesEnabled: store.config(guild.id).roles.enabled,
      features: features(guild),
    };
  }

  return {
    store,
    attach,
    stop,
    sweep,
    levelInfo,
    report,
    status,
    editRole,
    deleteOwnRole,
    reviewIcon,
    removeRoleOf,
    sendThanks,
    flushAllThanks,
    onSystemBoost,
    onMemberUpdate,
    onGuildUpdate,
    dailySnapshots,
    features,
    notify,
  };
}

// Tên role chứa từ cấm theo các luật automod đang bật của server.
function defaultBannedWord(guildId, text) {
  try {
    const { automodConfig } = require("../automod/config");
    const { compileWords } = require("../automod/engine");
    for (const rule of automodConfig().config(guildId).wordRules || [])
      if (rule.enabled && rule.list?.length && compileWords(rule.list)(text))
        return true;
  } catch {}
  return false;
}

let shared = null;
function boosters(options) {
  return (shared ||= createBoosterService(options));
}

module.exports = {
  createBoosterService,
  boosters,
  parseColors,
  colorMode,
  BOOST_MESSAGES,
  ICON_MAX_BYTES,
};
