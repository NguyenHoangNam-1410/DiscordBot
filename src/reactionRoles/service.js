"use strict";

// Reaction role: bot đăng một khung có danh sách emoji → role; thành viên bấm emoji để nhận role,
// bỏ emoji để trả role. Chế độ "single" chỉ giữ một role trong bảng.
const { Events, PermissionFlagsBits, Routes } = require("discord.js");
const { createReactionRoleStore } = require("./store");
const {
  fail,
  prepareText,
  parseColor,
  postChannel,
} = require("../announce/post");
const {
  MAX_BYTES,
  parseBanner,
  bannerFile,
  bannerImage,
} = require("../announce/banner");
const { selfAssignProblem } = require("../services/roleSafety");
const {
  UNICODE_EMOJI,
  CUSTOM_EMOJI,
  emojiKey,
  expandEmoji,
} = require("../utils/emoji");

const LIMITS = Object.freeze({
  title: 256,
  description: 2000,
  items: 20, // Discord cho tối đa 20 emoji khác nhau trên một tin
  panels: 50,
  banner: MAX_BYTES,
});
const DEFAULT_COLOR = 0x5865f2;
const MODES = ["multi", "single"];
const REASON = "Reaction role";
const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MESSAGE = 10008;
const IGNORE_MS = 30_000;

// panel.banner cần có data. edit: thay hết tệp đính kèm cũ của tin.
function render(panel, { edit = false } = {}) {
  const lines = panel.items
    .map((item) => `${item.emoji} → <@&${item.roleId}>`)
    .join("\n");
  return {
    embeds: [
      {
        color: panel.color,
        title: panel.title,
        description: [panel.description, lines].filter(Boolean).join("\n\n"),
        footer: {
          text:
            panel.mode === "single"
              ? "Bấm emoji để nhận role · chỉ giữ 1 role"
              : "Bấm emoji để nhận role · bấm lại để bỏ",
        },
        ...(panel.banner ? { image: bannerImage(panel.banner) } : {}),
      },
    ],
    ...(panel.banner ? { files: [bannerFile(panel.banner)] } : {}),
    ...(edit ? { attachments: [] } : {}),
    allowedMentions: { parse: [] },
  };
}

function createReactionRoles({
  db,
  logger = null,
  now = Date.now,
  store = createReactionRoleStore(db, { now }),
  isMuted = (guildId, userId) =>
    Boolean(
      require("../moderation/store").moderationStore().getMute(guildId, userId),
    ),
} = {}) {
  let client = null;
  const busy = new Set(); // server đang lưu/xóa bảng
  const queues = new Map(); // guild:user -> việc đang chạy
  const ignored = new Map(); // reaction do bot tự gỡ: bỏ qua sự kiện gỡ tương ứng
  const warn = (what, error, extra = {}) =>
    logger?.warn({ ...extra, err: error.message, code: error.code }, what);

  // ---- Soạn và quản lý bảng ----------------------------------------------------
  function parseEmoji(guild, value) {
    const text = expandEmoji(guild, String(value ?? "").trim());
    const id = CUSTOM_EMOJI.exec(text)?.[1];
    if (id) {
      const emoji = guild.emojis?.cache?.get?.(id);
      if (!emoji || emoji.available === false)
        throw fail(`Emoji ${text} không thuộc server này hoặc đang bị khóa.`);
      return String(emoji);
    }
    if (!UNICODE_EMOJI.test(text))
      throw fail(
        text
          ? `"${text.slice(0, 40)}" không phải 1 emoji.`
          : "Có dòng chưa chọn emoji.",
      );
    return text;
  }
  function normalize(guild, input) {
    if (!input || typeof input !== "object" || !MODES.includes(input.mode))
      throw fail("Dữ liệu reaction role không hợp lệ.");
    const title = prepareText(guild, input.title).replace(/\s*\n\s*/g, " ");
    if (!title) throw fail("Hãy nhập tiêu đề.");
    if (title.length > LIMITS.title)
      throw fail(`Tiêu đề tối đa ${LIMITS.title} ký tự (kể cả mã emoji).`);
    const description = prepareText(guild, input.description);
    if (description.length > LIMITS.description)
      throw fail(`Mô tả tối đa ${LIMITS.description} ký tự (kể cả mã emoji).`);
    const rows = Array.isArray(input.items) ? input.items : [];
    if (!rows.length) throw fail("Hãy thêm ít nhất 1 emoji và role.");
    if (rows.length > LIMITS.items)
      throw fail(`Mỗi bảng tối đa ${LIMITS.items} emoji.`);
    const emojis = new Set();
    const roles = new Set();
    const items = rows.map((row) => {
      const emoji = parseEmoji(guild, row?.emoji);
      const role = guild.roles.cache.get(String(row?.roleId || ""));
      if (!role) throw fail(`Emoji ${emoji} chưa chọn role hoặc role đã xóa.`);
      const problem = selfAssignProblem(guild, role, db);
      if (problem)
        throw fail(
          `Không dùng được role ${role.name}: ${problem.toLowerCase()}.`,
        );
      if (emojis.has(emojiKey(emoji)))
        throw fail(`Emoji ${emoji} bị dùng 2 lần.`);
      if (roles.has(role.id)) throw fail(`Role ${role.name} bị dùng 2 lần.`);
      emojis.add(emojiKey(emoji));
      roles.add(role.id);
      return { emoji, roleId: role.id };
    });
    return {
      title,
      description,
      color: parseColor(input.color, DEFAULT_COLOR),
      mode: input.mode,
      items,
    };
  }
  // Bản nháp được phép còn thiếu; đủ điều kiện hay chưa thì kiểm tra lúc đăng.
  function normalizeDraft(guild, input) {
    if (!input || typeof input !== "object" || !MODES.includes(input.mode))
      throw fail("Dữ liệu reaction role không hợp lệ.");
    const title = String(input.title ?? "");
    if (title.length > LIMITS.title)
      throw fail(`Tiêu đề tối đa ${LIMITS.title} ký tự.`);
    const description = String(input.description ?? "");
    if (description.length > LIMITS.description)
      throw fail(`Mô tả tối đa ${LIMITS.description} ký tự.`);
    const rows = Array.isArray(input.items) ? input.items : [];
    if (rows.length > LIMITS.items)
      throw fail(`Mỗi bảng tối đa ${LIMITS.items} emoji.`);
    const channelId = String(input.channelId || "");
    return {
      title,
      description,
      color: parseColor(input.color, DEFAULT_COLOR),
      mode: input.mode,
      channelId: guild.channels.cache.has(channelId) ? channelId : "",
      items: rows.map((row) => ({
        emoji: String(row?.emoji ?? "")
          .trim()
          .slice(0, 64),
        roleId: /^\d{17,20}$/.test(row?.roleId) ? String(row.roleId) : null,
      })),
    };
  }
  async function exclusive(guild, fn) {
    if (busy.has(guild.id))
      throw fail("Đang lưu một bảng khác. Chờ vài giây rồi thử lại.", 409);
    busy.add(guild.id);
    try {
      return await fn();
    } finally {
      busy.delete(guild.id);
    }
  }
  const gone = (error) =>
    error?.code === UNKNOWN_MESSAGE || error?.code === UNKNOWN_CHANNEL;
  const discordError = (error) =>
    fail(`Discord không nhận thao tác: ${error.message}`, 502);

  // Bảng cần sửa (null = bảng mới, còn chỗ để tạo).
  function existing(guild, id) {
    const old = id == null ? null : store.get(guild.id, id);
    if (id != null && !old) throw fail("Không tìm thấy bảng này.", 404);
    if (!old && store.list(guild.id).length >= LIMITS.panels)
      throw fail(`Mỗi server tối đa ${LIMITS.panels} bảng, tính cả nháp.`);
    return old;
  }
  // Không gửi mục banner = giữ ảnh đang có; null = gỡ ảnh.
  function nextBanner(input, old) {
    if (input.banner !== undefined) return parseBanner(input.banner);
    return old?.banner ? store.banner(old.id) : null;
  }
  // Lưu nháp: chỉ ghi database, không đụng tới Discord.
  function saveDraft(guild, input, id = null) {
    return exclusive(guild, async () => {
      const old = existing(guild, id);
      if (old?.messageId && guild.channels.cache.has(old.channelId))
        throw fail("Bảng này đang dùng trên Discord nên không lưu nháp được.");
      const panel = store.save({
        ...normalizeDraft(guild, input),
        banner: nextBanner(input, old),
        guildId: guild.id,
        id: old?.id,
        messageId: null,
        draft: true,
      });
      return { panel, warnings: [] };
    });
  }

  // id = null: bảng mới. Tin cũ đã bị xóa thì đăng lại vào kênh đang chọn.
  function save(guild, input, id = null) {
    return exclusive(guild, async () => {
      const old = existing(guild, id);
      const panel = { ...normalize(guild, input), guildId: guild.id };
      panel.banner = nextBanner(input, old);
      if (
        !guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageRoles)
      )
        throw fail("Bot thiếu quyền Quản lý role.");

      let channel = old && guild.channels.cache.get(old.channelId);
      let message = null;
      if (old?.messageId && channel) {
        try {
          message = await channel.messages.edit(
            old.messageId,
            render(panel, { edit: true }),
          );
        } catch (error) {
          if (!gone(error)) throw discordError(error);
          store.messageGone(old.messageId);
        }
      }
      const edited = Boolean(message);
      if (!message) {
        const target = postChannel(guild, input.channelId, {
          db,
          embed: true,
          file: Boolean(panel.banner),
        });
        channel = target.channel;
        if (
          !target.can(PermissionFlagsBits.AddReactions) ||
          !target.can(PermissionFlagsBits.ReadMessageHistory)
        )
          throw fail(
            "Bot cần quyền Add Reactions và Read Message History ở kênh này.",
          );
        try {
          message = await channel.send(render(panel));
        } catch (error) {
          throw discordError(error);
        }
      }
      const saved = store.save({
        ...panel,
        id: old?.id,
        channelId: channel.id,
        messageId: message.id,
      });
      const warnings = await syncReactions(
        channel,
        message,
        saved,
        edited ? old : null,
      );
      const permissions = channel.permissionsFor?.(guild.members.me);
      if (
        panel.mode === "single" &&
        permissions &&
        !permissions.has(PermissionFlagsBits.ManageMessages)
      )
        warnings.push(
          "Bot thiếu quyền Quản lý tin nhắn ở kênh này nên không tự gỡ được emoji cũ khi đổi role (role vẫn đổi đúng).",
        );
      return { panel: saved, warnings };
    });
  }
  // Gắn emoji còn thiếu, gỡ emoji không còn trong bảng.
  async function syncReactions(channel, message, panel, old) {
    const mine = new Set(
      [...(message.reactions?.cache?.values?.() || [])]
        .filter((reaction) => reaction.me)
        .map((reaction) => emojiKey(reaction.emoji)),
    );
    const keep = new Set(panel.items.map((item) => emojiKey(item.emoji)));
    for (const item of old?.items || []) {
      if (keep.has(emojiKey(item.emoji))) continue;
      const route = Routes.channelMessageReaction(
        channel.id,
        message.id,
        routeEmoji(item.emoji),
      );
      try {
        await client.rest.delete(route);
      } catch {
        // Thiếu quyền gỡ của mọi người: ít nhất gỡ emoji của bot.
        await client.rest
          .delete(
            Routes.channelMessageOwnReaction(
              channel.id,
              message.id,
              routeEmoji(item.emoji),
            ),
          )
          .catch((error) => warn("reaction role cleanup", error));
      }
    }
    const failed = [];
    for (const item of panel.items) {
      if (mine.has(emojiKey(item.emoji))) continue;
      try {
        await message.react(item.emoji);
      } catch (error) {
        failed.push(item.emoji);
        warn("reaction role react", error, { panelId: panel.id });
      }
    }
    return failed.length
      ? [
          `Bot chưa gắn được emoji ${failed.join(" ")} vào tin. Kiểm tra quyền rồi bấm Lưu lại.`,
        ]
      : [];
  }
  const routeEmoji = (emoji) => {
    const id = CUSTOM_EMOJI.exec(emoji)?.[1];
    return encodeURIComponent(id ? `${emoji.split(":")[1]}:${id}` : emoji);
  };
  function remove(guild, id) {
    return exclusive(guild, async () => {
      const panel = store.get(guild.id, id);
      if (!panel) throw fail("Không tìm thấy bảng này.", 404);
      const channel = guild.channels.cache.get(panel.channelId);
      if (panel.messageId && channel)
        try {
          await channel.messages.delete(panel.messageId);
        } catch (error) {
          if (!gone(error)) throw discordError(error);
        }
      store.remove(guild.id, id);
    });
  }

  // ---- Bấm / bỏ emoji ----------------------------------------------------------
  // Việc của một người chạy lần lượt, để bấm nhanh nhiều emoji vẫn ra đúng kết quả.
  function enqueue(key, job) {
    const next = (queues.get(key) || Promise.resolve())
      .then(job)
      .catch((error) => warn("reaction role", error, { key }))
      .finally(() => {
        if (queues.get(key) === next) queues.delete(key);
      });
    queues.set(key, next);
    return next;
  }
  const ignoreKey = (messageId, userId, emoji) =>
    `${messageId}:${userId}:${emojiKey(emoji)}`;
  async function dropReaction(panel, item, userId) {
    const key = ignoreKey(panel.messageId, userId, item.emoji);
    if (ignored.size > 500)
      for (const [old, until] of ignored)
        if (until <= now()) ignored.delete(old);
    ignored.set(key, now() + IGNORE_MS);
    try {
      await client.rest.delete(
        Routes.channelMessageUserReaction(
          panel.channelId,
          panel.messageId,
          routeEmoji(item.emoji),
          userId,
        ),
      );
    } catch (error) {
      ignored.delete(key);
      if (!gone(error))
        warn("reaction role drop", error, { panelId: panel.id });
    }
  }
  function onReaction(reaction, user, added) {
    const messageId = reaction?.message?.id;
    if (!messageId || !store.byMessage(messageId)) return null;
    if (!user?.id || user.bot || user.id === client?.user?.id) return null;
    const key = ignoreKey(messageId, user.id, reaction.emoji);
    const until = ignored.get(key);
    if (until) {
      ignored.delete(key);
      if (!added && until > now()) return null;
    }
    const emoji = emojiKey(reaction.emoji);
    return enqueue(`${reaction.message.guildId}:${user.id}`, () =>
      apply(messageId, user.id, emoji, added),
    );
  }
  async function apply(messageId, userId, emoji, added) {
    const panel = store.byMessage(messageId);
    const item = panel?.items.find((row) => emojiKey(row.emoji) === emoji);
    const guild = item && client.guilds.cache.get(panel.guildId);
    if (!guild) return;
    // Đang mute/hardmute: không cho đổi role qua bảng (hardmute đã cất role đi).
    const role = guild.roles.cache.get(item.roleId);
    const problem = isMuted(guild.id, userId)
      ? "muted"
      : selfAssignProblem(guild, role, db);
    if (problem) {
      if (problem !== "muted")
        logger?.warn(
          {
            guildId: guild.id,
            panelId: panel.id,
            roleId: item.roleId,
            problem,
          },
          "reaction role refused",
        );
      if (added) await dropReaction(panel, item, userId);
      return;
    }
    const single = panel.mode === "single";
    // Chế độ 1 role cần danh sách role mới nhất, không dùng bản lưu tạm.
    const member = await guild.members
      .fetch({ user: userId, force: added && single })
      .catch(() => null);
    if (!member || member.user?.bot) return;
    if (!added) {
      await member.roles.remove(item.roleId, REASON);
      return;
    }
    try {
      await member.roles.add(item.roleId, REASON);
    } catch (error) {
      await dropReaction(panel, item, userId);
      throw error;
    }
    if (!single) return;
    for (const other of panel.items) {
      if (other === item || !member.roles.cache.has(other.roleId)) continue;
      await member.roles.remove(other.roleId, REASON);
      await dropReaction(panel, other, userId);
    }
  }

  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        try {
          fn(...args);
        } catch (error) {
          warn("reaction role " + name, error);
        }
      });
    safe(Events.MessageReactionAdd, (r, user) => onReaction(r, user, true));
    safe(Events.MessageReactionRemove, (r, user) => onReaction(r, user, false));
    safe(Events.MessageDelete, (message) => store.messageGone(message.id));
    safe(Events.MessageBulkDelete, (messages) => {
      for (const id of messages.keys()) store.messageGone(id);
    });
    safe(Events.ChannelDelete, (channel) => store.channelGone(channel.id));
  }
  return { attach, store, save, saveDraft, remove, onReaction };
}

let shared = null;
function reactionRoles(options = {}) {
  return (shared ||= createReactionRoles({
    db: require("../db").db,
    ...options,
  }));
}

module.exports = { createReactionRoles, reactionRoles, render, LIMITS };
