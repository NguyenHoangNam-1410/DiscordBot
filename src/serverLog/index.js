"use strict";

// Nhật ký server kiểu Dyno: chat, kiểm duyệt, role, kênh thoại, thành viên.
// Mod/role/biệt danh đọc từ sự kiện audit log (không tốn thêm lượt gọi API);
// vào/rời server cần Server Members Intent nên chỉ chạy khi MODERATION_MEMBER_EVENTS bật.
const { AuditLogEvent, AuditLogOptionsType, Events } = require("discord.js");
const { serverLogStore } = require("./store");
const { createDispatcher } = require("./dispatcher");
const format = require("./format");
const { VERIFY_REASON } = require("../memberGate/service");
const { ROOM_REASON } = require("../tempVoice/service");

const PRUNE_MS = 60 * 60_000;
// Chờ audit log xóa hàng loạt tối đa chừng này để ghi kèm người xóa.
const BULK_WAIT_MS = 3000;
// Sự kiện xóa của một đợt /xoatin tới trong khoảng này.
const PURGE_WAIT_MS = 15_000;

function createServerLog({
  client,
  store = serverLogStore(),
  logger = null,
  now = Date.now,
  memberEvents = false,
  dispatcher = null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  // Phòng thoại tạm sẽ bị xóa nên ghi tên thay cho mention.
  tempRoom = (id) =>
    require("../tempVoice/service").tempVoice().store.get(id)?.name,
}) {
  const out =
    dispatcher ||
    createDispatcher({
      logger,
      resolveChannel: async (id) => {
        const channel = client.channels.cache.get(id);
        return channel && typeof channel.send === "function" ? channel : null;
      },
      send: (channel, payload) => channel.send(payload),
      // Ghi rõ quyền còn thiếu khi Discord trả 50013 (Missing Permissions).
      explain: (channel) =>
        require("./permissions").missingLogPermissions(channel),
    });
  let pruneTimer = null;

  const target = (guildId, type) => {
    const config = store.config(guildId)[type];
    return config?.enabled && config.channelId ? config.channelId : null;
  };
  function emit(guildId, type, embed, file = null) {
    const channelId = target(guildId, type);
    if (!channelId) return false;
    return out.enqueue(channelId, file ? { embed, file } : { embed });
  }
  // Kênh bị bỏ qua tính cả luồng bên trong và kênh nằm trong danh mục bị bỏ qua.
  function channelIgnored(guildId, channel) {
    if (!guildId || !channel) return false;
    const ignored = store.config(guildId).ignoredChannels;
    if (!ignored.length) return false;
    const parentId =
      channel.parentId ??
      client.channels?.cache?.get(String(channel.id))?.parentId ??
      null;
    const grandId = parentId
      ? (client.channels?.cache?.get(String(parentId))?.parentId ?? null)
      : null;
    return [channel.id, parentId, grandId].some(
      (id) => id && ignored.includes(String(id)),
    );
  }
  // Người có role bị bỏ qua: không log sự kiện về họ (tin nhắn, kênh thoại, bị xử lý…).
  function userIgnored(guildId, userId, member = null) {
    const ignored = store.config(guildId).ignoredRoles;
    if (!ignored.length || !userId) return false;
    const known =
      member?.roles ||
      member?._roles ||
      client.guilds?.cache
        ?.get(String(guildId))
        ?.members?.cache?.get(String(userId))?.roles;
    if (!known) return false;
    const ids = known.cache
      ? [...known.cache.keys()]
      : Array.isArray(known)
        ? known
        : [];
    return ids.some((id) => ignored.includes(String(id)));
  }
  // Chat log: mọi kênh, trừ kênh nhận chat log và kênh bị bỏ qua.
  function watched(guildId, channel) {
    if (!guildId || !channel) return false;
    const chat = store.config(guildId).chat;
    if (!chat.enabled || !chat.channelId) return false;
    if (channel.id === chat.channelId) return false;
    return !channelIgnored(guildId, channel);
  }
  const userOf = (id, fallback = null) =>
    fallback?.id
      ? fallback
      : client.users?.cache?.get(String(id)) ||
        (id ? { id: String(id) } : null);

  // ---- Chat log ----
  const channelOf = (message) =>
    message.channel || { id: message.channelId, parentId: null };
  function rowOf(message) {
    return {
      id: message.id,
      guildId: message.guildId,
      channelId: message.channelId,
      authorId: message.author.id,
      authorName:
        message.member?.displayName ||
        message.author.globalName ||
        message.author.username,
      authorAvatar: message.author.displayAvatarURL?.({ size: 128 }) || null,
      content: message.content || "",
      // Chỉ lưu link CDN của Discord (không tải file về), nên không tốn RAM hay băng thông.
      attachments: [...(message.attachments?.values?.() || [])].map((file) => ({
        name: file.name,
        url: file.url || null,
        type: file.contentType || null,
      })),
      stickers: [...(message.stickers?.values?.() || [])].map((sticker) => ({
        id: sticker.id,
        name: sticker.name,
        format: sticker.format,
      })),
      createdAt: message.createdTimestamp || now(),
    };
  }
  function onMessageCreate(message) {
    if (!message.guildId || message.author?.bot) return;
    if (!watched(message.guildId, channelOf(message))) return;
    if (userIgnored(message.guildId, message.author.id, message.member)) return;
    store.saveMessage(rowOf(message));
  }
  function onMessageUpdate(before, after) {
    if (!after.guildId || after.author?.bot) return;
    if (!watched(after.guildId, channelOf(after))) return;
    if (userIgnored(after.guildId, after.author?.id, after.member)) return;
    const row = store.getMessage(after.id);
    const previous = row
      ? row.content
      : before && !before.partial
        ? before.content
        : null;
    const next = rowOf(after);
    if (row) next.createdAt = row.createdAt;
    store.saveMessage(next);
    // Không có bản cũ (tin gửi trước khi theo dõi): chỉ lưu, không log để tránh báo nhầm khi Discord tải preview link.
    if (previous == null || previous === next.content) return;
    emit(
      after.guildId,
      "chat",
      format.messageEdited(
        { row: next, before: previous, after: next.content, url: after.url },
        now(),
      ),
    );
  }
  function onMessageDelete(message) {
    if (!message.guildId) return;
    if (!watched(message.guildId, channelOf(message))) return;
    const row = store.getMessage(message.id);
    if (row) store.removeMessage(message.id);
    const data =
      row ||
      (!message.partial && message.author && !message.author.bot
        ? rowOf(message)
        : null);
    // Không biết nội dung (tin cũ hoặc tin bot): bỏ qua.
    if (!data) return;
    if (userIgnored(message.guildId, data.authorId, message.member)) return;
    emit(message.guildId, "chat", format.messageDeleted(data, now()));
  }
  function onBulkDelete(messages, channel) {
    const guildId = channel?.guildId || channel?.guild?.id;
    if (!watched(guildId, channel)) return;
    const ids = [...messages.keys()];
    const rows = store.getMessages(ids);
    const known = new Set(rows.map((row) => row.id));
    for (const message of messages.values())
      if (
        !known.has(message.id) &&
        !message.partial &&
        message.author &&
        !message.author.bot
      )
        rows.push(rowOf(message));
    store.removeMessages(ids);
    // Tin của người có role bị bỏ qua không vào file (vẫn tính trong tổng số).
    for (let i = rows.length - 1; i >= 0; i--)
      if (userIgnored(guildId, rows[i].authorId)) rows.splice(i, 1);
    const at = now();
    const send = (executor) => {
      const { embed, file } = format.bulkDeleted(
        { channelId: channel.id, count: messages.size, rows, executor },
        at,
      );
      emit(guildId, "chat", embed, file);
    };
    // Lệnh /xoatin: audit log chỉ ghi bot, nên lấy người ra lệnh thật.
    const purger = purgerOf(channel.id);
    if (purger) return send(purger);
    // Người xóa nằm trong audit log, có thể đến trước hoặc sau sự kiện này.
    const early = bulkExecutors.get(channel.id);
    if (early && at - early.at <= BULK_WAIT_MS * 2) {
      bulkExecutors.delete(channel.id);
      return send(early.executor);
    }
    finishBulk(channel.id, null);
    const timer = setTimer(() => finishBulk(channel.id, null), BULK_WAIT_MS);
    timer?.unref?.();
    pendingBulk.set(channel.id, { timer, send });
  }
  const purgers = new Map(); // kênh → người vừa dùng /xoatin
  function purgerOf(channelId) {
    const value = purgers.get(String(channelId));
    return value && now() - value.at <= PURGE_WAIT_MS ? value.user : null;
  }
  function beforePurge({ channelId, moderator }) {
    for (const [id, value] of purgers)
      if (now() - value.at > PURGE_WAIT_MS) purgers.delete(id);
    purgers.set(String(channelId), { user: moderator, at: now() });
  }
  function onPurge({ guildId, channelId, moderator, count }) {
    emit(guildId, "mod", format.purged({ channelId, moderator, count }, now()));
  }
  const pendingBulk = new Map();
  const bulkExecutors = new Map();
  function finishBulk(channelId, executor) {
    const pending = pendingBulk.get(channelId);
    if (!pending) return false;
    pendingBulk.delete(channelId);
    clearTimer(pending.timer);
    pending.send(executor);
    return true;
  }
  function onBulkAudit(channelId, executor) {
    if (finishBulk(channelId, executor)) return;
    for (const [id, value] of bulkExecutors)
      if (now() - value.at > BULK_WAIT_MS * 2) bulkExecutors.delete(id);
    if (bulkExecutors.size < 100)
      bulkExecutors.set(channelId, { executor, at: now() });
  }

  // ---- Audit log: kiểm duyệt, role, biệt danh ----
  function onAuditLogEntry(entry, guild) {
    const botId = client.user?.id;
    const byBot = entry.executorId && entry.executorId === botId;
    // Tạo, sửa, xóa phòng thoại tạm diễn ra liên tục, ghi vào sẽ ngập nhật ký.
    if (byBot && entry.reason?.startsWith(ROOM_REASON)) return;
    const executor = userOf(entry.executorId, entry.executor);
    const targetUser = userOf(
      entry.targetId,
      entry.target?.username !== undefined ? entry.target : null,
    );
    const at = entry.createdTimestamp || now();
    const changes = entry.changes || [];
    const change = (key) => changes.find((item) => item.key === key);
    const targetSkipped = userIgnored(guild.id, entry.targetId);
    const mod = (action, extra = {}) =>
      !targetSkipped &&
      emit(
        guild.id,
        "mod",
        format.modAction(
          {
            action,
            target: targetUser,
            moderator: executor,
            reason: entry.reason,
            ...extra,
          },
          at,
        ),
      );
    switch (entry.action) {
      // Lệnh !ban/!kick… của bot đã được ghi kèm người ra lệnh thật, nên bỏ bản audit của bot.
      case AuditLogEvent.MemberKick:
        if (!byBot) mod("kick");
        return;
      case AuditLogEvent.MemberBanAdd:
        if (!byBot) mod("ban");
        return;
      case AuditLogEvent.MemberBanRemove:
        if (!byBot) mod("unban");
        return;
      case AuditLogEvent.MemberUpdate: {
        const timeout = change("communication_disabled_until");
        if (timeout && !byBot) {
          const until = timeout.new ? Date.parse(timeout.new) : null;
          mod(until ? "timeout" : "untimeout", { expiresAt: until });
        }
        const nick = change("nick");
        if (nick && !targetSkipped)
          emit(
            guild.id,
            "member",
            format.nicknameChanged(
              {
                target: targetUser,
                executor,
                before: nick.old,
                after: nick.new,
              },
              at,
            ),
          );
        return;
      }
      case AuditLogEvent.MemberRoleUpdate: {
        if (targetSkipped) return;
        // Bot gắn role ở nhiều tính năng (mốc điểm, reaction role…), chỉ ghi lần cấp role xác minh.
        const reason = entry.reason || "";
        if (
          byBot &&
          reason !== VERIFY_REASON.self &&
          !reason.startsWith(VERIFY_REASON.web)
        )
          return;
        const added = change("$add")?.new || [];
        const removed = change("$remove")?.new || [];
        if (!added.length && !removed.length) return;
        emit(
          guild.id,
          "role",
          format.memberRoles(
            {
              target: targetUser,
              executor,
              added,
              removed,
              reason: byBot
                ? reason.replace(/(bởi )(\d{17,20})$/, "$1<@$2>")
                : reason,
            },
            at,
          ),
        );
        return;
      }
      case AuditLogEvent.RoleCreate:
      case AuditLogEvent.RoleUpdate:
      case AuditLogEvent.RoleDelete: {
        const kind =
          entry.action === AuditLogEvent.RoleCreate
            ? "create"
            : entry.action === AuditLogEvent.RoleDelete
              ? "delete"
              : "update";
        if (kind === "update" && !format.roleChanges(changes).length) return;
        const name = change("name");
        const role = {
          id: String(entry.targetId),
          name:
            guild.roles?.cache?.get(String(entry.targetId))?.name ||
            name?.new ||
            name?.old ||
            entry.target?.name ||
            String(entry.targetId),
        };
        emit(
          guild.id,
          "role",
          format.roleEvent(
            { kind, role, executor, changes, reason: entry.reason },
            at,
          ),
        );
        return;
      }
      case AuditLogEvent.MessageBulkDelete:
        if (byBot && purgerOf(entry.targetId)) return;
        onBulkAudit(String(entry.targetId), executor);
        return;
      case AuditLogEvent.ChannelCreate:
      case AuditLogEvent.ChannelUpdate:
      case AuditLogEvent.ChannelDelete: {
        if (channelIgnored(guild.id, { id: String(entry.targetId) })) return;
        const kind =
          entry.action === AuditLogEvent.ChannelCreate
            ? "create"
            : entry.action === AuditLogEvent.ChannelDelete
              ? "delete"
              : "update";
        // Kéo đổi thứ tự kênh hay đổi quyền gộp: không có thay đổi đáng ghi.
        if (kind === "update" && !format.channelChanges(changes).length) return;
        emit(
          guild.id,
          "mod",
          format.channelEvent(
            {
              kind,
              channel: channelInfo(guild, entry),
              executor,
              changes,
              reason: entry.reason,
            },
            at,
          ),
        );
        return;
      }
      case AuditLogEvent.ChannelOverwriteCreate:
      case AuditLogEvent.ChannelOverwriteUpdate:
      case AuditLogEvent.ChannelOverwriteDelete: {
        if (channelIgnored(guild.id, { id: String(entry.targetId) })) return;
        const kind =
          entry.action === AuditLogEvent.ChannelOverwriteCreate
            ? "create"
            : entry.action === AuditLogEvent.ChannelOverwriteDelete
              ? "delete"
              : "update";
        const extra = entry.extra || {};
        const subject = {
          id: String(extra.id || ""),
          guildId: guild.id,
          isRole:
            extra.type === AuditLogOptionsType.Role ||
            (!extra.user && extra.type !== AuditLogOptionsType.Member),
        };
        if (!subject.id) return;
        emit(
          guild.id,
          "mod",
          format.overwriteEvent(
            {
              kind,
              channel: channelInfo(guild, entry),
              executor,
              subject,
              changes,
              reason: entry.reason,
            },
            at,
          ),
        );
        return;
      }
      default:
    }
  }
  function channelInfo(guild, entry) {
    const id = String(entry.targetId);
    const cached = guild.channels?.cache?.get(id);
    const name = (entry.changes || []).find((item) => item.key === "name");
    const type = (entry.changes || []).find((item) => item.key === "type");
    return {
      id,
      name: cached?.name || entry.target?.name || name?.new || name?.old || id,
      type: cached?.type ?? entry.target?.type ?? type?.new ?? type?.old,
    };
  }

  // ---- Voice log ----
  function onVoiceState(before, after) {
    const guildId = after.guild?.id || before.guild?.id;
    if (!guildId || before.channelId === after.channelId) return;
    const member = after.member || before.member;
    if (member?.user?.bot) return;
    const user = member?.user
      ? {
          id: member.id,
          name: member.displayName || member.user.username,
          avatar: member.user.displayAvatarURL?.({ size: 128 }),
        }
      : { id: after.id || before.id };
    if (userIgnored(guildId, member?.id || after.id, member)) return;
    // Bỏ qua khi mọi kênh thoại liên quan đều bị bỏ qua.
    const related = [before.channelId, after.channelId].filter(Boolean);
    if (related.every((id) => channelIgnored(guildId, { id }))) return;
    const kind = !before.channelId
      ? "join"
      : !after.channelId
        ? "leave"
        : "move";
    emit(
      guildId,
      "voice",
      format.voiceEvent(
        {
          kind,
          user,
          from: before.channelId,
          to: after.channelId,
          fromName: before.channelId && tempRoom(before.channelId),
          toName: after.channelId && tempRoom(after.channelId),
        },
        now(),
      ),
    );
  }

  // ---- Member log ----
  function onMemberAdd(member) {
    emit(
      member.guild.id,
      "member",
      format.memberJoined(
        {
          user: member.user,
          createdAt: member.user.createdTimestamp,
          memberCount: member.guild.memberCount,
        },
        now(),
      ),
    );
  }
  function onMemberRemove(member) {
    if (userIgnored(member.guild.id, member.id, member)) return;
    const roles = member.roles?.cache
      ? [...member.roles.cache.keys()].filter((id) => id !== member.guild.id)
      : [];
    emit(
      member.guild.id,
      "member",
      format.memberLeft(
        { user: member.user, joinedAt: member.joinedTimestamp, roles },
        now(),
      ),
    );
  }

  // Lệnh kiểm duyệt của bot (!ban, !mute…, tự gỡ mute khi hết giờ).
  function onModAction({
    guildId,
    action,
    targetId,
    moderatorId,
    reason,
    expiresAt,
  }) {
    if (userIgnored(guildId, targetId)) return;
    emit(
      guildId,
      "mod",
      format.modAction(
        {
          action,
          target: userOf(targetId),
          moderator: userOf(moderatorId),
          reason,
          expiresAt,
        },
        now(),
      ),
    );
  }

  // Thông báo đăng từ admin web: luôn ghi người gửi, kể cả khi họ có role bị bỏ qua.
  function onAnnouncement(event) {
    return emit(
      event.guildId,
      "mod",
      format.announcement({ ...event, sender: userOf(event.userId) }, now()),
    );
  }

  // Automod đã xử lý một tin (từ cấm, spam, kênh bẫy).
  function onAutomod(event) {
    emit(event.guildId, "automod", format.automodEvent(event, now()));
  }

  function attach() {
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        try {
          fn(...args);
        } catch (error) {
          logger?.warn(
            { event: name, err: error.message },
            "server log handler failed",
          );
        }
      });
    safe(Events.MessageCreate, onMessageCreate);
    safe(Events.MessageUpdate, onMessageUpdate);
    safe(Events.MessageDelete, onMessageDelete);
    safe(Events.MessageBulkDelete, onBulkDelete);
    safe(Events.GuildAuditLogEntryCreate, onAuditLogEntry);
    safe(Events.VoiceStateUpdate, onVoiceState);
    if (memberEvents) {
      safe(Events.GuildMemberAdd, onMemberAdd);
      safe(Events.GuildMemberRemove, onMemberRemove);
    }
    const prune = () => {
      try {
        store.prune(now());
      } catch (error) {
        logger?.warn({ err: error.message }, "server log prune failed");
      }
    };
    prune();
    pruneTimer = setInterval(prune, PRUNE_MS);
    pruneTimer.unref?.();
  }
  async function stop() {
    clearInterval(pruneTimer);
    for (const id of [...pendingBulk.keys()]) finishBulk(id, null);
    await out.flushAll().catch(() => {});
    out.stop();
  }
  return {
    attach,
    stop,
    onMessageCreate,
    onMessageUpdate,
    onMessageDelete,
    onBulkDelete,
    onAuditLogEntry,
    onVoiceState,
    onMemberAdd,
    onMemberRemove,
    onModAction,
    beforePurge,
    onPurge,
    onAnnouncement,
    onAutomod,
    dispatcher: out,
  };
}

module.exports = { createServerLog };
