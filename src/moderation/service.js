"use strict";

// Lõi xử lý ban/kick/mute. Không phụ thuộc kiểu lệnh (prefix/slash), nên lệnh sau này dùng lại được.
const permissions = require("../services/permissionService");
const { addDuration, parseDuration } = require("../utils/duration");

const DAY_SECONDS = 24 * 60 * 60;
const AUDIT_REASON_MAX = 512;

class ModerationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new ModerationError(code, message);
};

const topPosition = (member) => member?.roles?.highest?.position ?? 0;
const roleList = (member) => [...(member?.roles?.cache?.values() || [])];

function createModeration({ store, logger = null, now = Date.now }) {
  let client = null,
    timer = null,
    stopped = false;

  function auditReason(moderator, reason) {
    const name =
      moderator.user?.tag || moderator.user?.username || moderator.id;
    return `${name}: ${reason || "Không có lý do"}`.slice(0, AUDIT_REASON_MAX);
  }
  async function fetchMember(guild, userId) {
    return guild.members.fetch(String(userId)).catch(() => null);
  }
  // Role người dùng tự có (bỏ @everyone và role do Discord/tích hợp quản lý).
  function ownRoles(guild, member, excludeRoleId = null) {
    return roleList(member)
      .filter(
        (role) =>
          role.id !== guild.id && !role.managed && role.id !== excludeRoleId,
      )
      .map((role) => role.id);
  }
  function checkTarget(guild, moderator, targetId, member) {
    const botId = guild.members.me?.id || client?.user?.id;
    if (targetId === moderator.id)
      fail("SELF", "Không thể tự xử lý chính mình.");
    if (targetId === botId) fail("BOT", "Không thể xử lý bot.");
    if (targetId === guild.ownerId)
      fail("OWNER", "Không thể xử lý chủ server.");
    const overrides =
      permissions.isBotOwner(moderator.id) || moderator.id === guild.ownerId;
    // Bot tự xử lý (automod) chỉ bị chặn bởi thứ tự role của Discord.
    if (
      moderator.id !== botId &&
      permissions.isBotOwner(targetId) &&
      !permissions.isBotOwner(moderator.id)
    )
      fail("OWNER", "Không thể xử lý chủ bot.");
    if (!member) return;
    if (!overrides && topPosition(moderator) <= topPosition(member))
      fail(
        "HIERARCHY",
        "Role cao nhất của bạn phải cao hơn role cao nhất của người này.",
      );
    if (topPosition(guild.members.me) <= topPosition(member))
      fail(
        "BOT_HIERARCHY",
        "Role của bot phải cao hơn role cao nhất của người này. Hãy kéo role bot lên trên.",
      );
  }
  // Role thật của người dùng: khi đang hardmute thì là danh sách đã cất, khi mute thường thì bỏ role mute.
  function realRoles(guild, member, mute) {
    if (mute?.kind === "hardmute") return mute.saved_roles;
    return ownRoles(guild, member, mute?.role_id);
  }

  async function ban(ctx, action) {
    const { guild, moderator, targetId, reason } = ctx;
    // Automod truyền deleteDays riêng; lệnh của người thì theo cài đặt của server.
    const deleteDays = ctx.deleteDays ?? store.defaults(guild.id).banDays;
    const member = await fetchMember(guild, targetId);
    checkTarget(guild, moderator, targetId, member);
    const existing = await guild.bans.fetch(targetId).catch(() => null);
    if (existing) fail("ALREADY_BANNED", "Người này đã bị ban.");
    if (member) {
      // ban / softban giữ role: trả lại nếu được unban và vào lại. hardban thì bỏ.
      if (action === "hardban") store.clearRestore(guild.id, targetId);
      else
        store.saveRestore(
          guild.id,
          targetId,
          realRoles(guild, member, store.getMute(guild.id, targetId)),
          action,
          now(),
        );
    }
    await guild.bans.create(targetId, {
      deleteMessageSeconds: action === "softban" ? 0 : deleteDays * DAY_SECONDS,
      reason: auditReason(moderator, reason),
    });
    return { member };
  }
  async function unban({ guild, moderator, targetId, reason }) {
    const existing = await guild.bans.fetch(targetId).catch(() => null);
    if (!existing) fail("NOT_BANNED", "Người này không bị ban.");
    await guild.bans.remove(targetId, auditReason(moderator, reason));
    return {};
  }
  async function kick({ guild, moderator, targetId, reason }) {
    const member = await fetchMember(guild, targetId);
    if (!member) fail("NOT_MEMBER", "Người này không ở trong server.");
    checkTarget(guild, moderator, targetId, member);
    store.saveRestore(
      guild.id,
      targetId,
      realRoles(guild, member, store.getMute(guild.id, targetId)),
      "kick",
      now(),
    );
    await member.kick(auditReason(moderator, reason));
    return { member };
  }
  function muteRoleOf(guild) {
    const roleId = store.muteRole(guild.id);
    const role = roleId && guild.roles.cache.get(roleId);
    if (!role)
      fail(
        "NO_MUTE_ROLE",
        "Server chưa cấu hình role mute. Admin vào `/admin web` → Kiểm duyệt để chọn role.",
      );
    if (topPosition(guild.members.me) <= role.position)
      fail(
        "BOT_HIERARCHY",
        "Role mute đang cao hơn role của bot. Hãy kéo role bot lên trên role mute.",
      );
    return role;
  }
  async function mute(ctx, kind) {
    const { guild, moderator, targetId, reason } = ctx;
    const duration =
      ctx.duration || parseDuration(store.defaults(guild.id).mute);
    const role = muteRoleOf(guild);
    const member = await fetchMember(guild, targetId);
    if (!member) fail("NOT_MEMBER", "Người này không ở trong server.");
    checkTarget(guild, moderator, targetId, member);
    const current = store.getMute(guild.id, targetId);
    if (current)
      fail(
        "ALREADY_MUTED",
        `Người này đang bị ${current.kind} tới <t:${Math.floor(current.expires_at / 1000)}:f>. Dùng \`unmute\` trước.`,
      );
    const expiresAt = addDuration(now(), duration);
    const audit = auditReason(moderator, reason);
    let saved = [];
    if (kind === "hardmute") {
      saved = ownRoles(guild, member, role.id);
      const kept = roleList(member)
        .filter((r) => r.id !== guild.id && r.managed)
        .map((r) => r.id);
      await member.roles.set([...kept, role.id], audit);
    } else await member.roles.add(role.id, audit);
    store.saveMute({
      guildId: guild.id,
      userId: targetId,
      kind,
      roleId: role.id,
      savedRoles: saved,
      moderatorId: moderator.id,
      reason,
      expiresAt,
      now: now(),
    });
    schedule();
    return { member, expiresAt, duration, removedRoles: saved.length };
  }
  // Gỡ mute: trả role đã cất (hardmute), bỏ role mute. Role đã bị xóa hoặc cao hơn bot thì bỏ qua.
  async function release(guild, mute, reasonText) {
    const member = await fetchMember(guild, mute.user_id);
    const me = topPosition(guild.members.me);
    let skipped = 0;
    if (member) {
      const restore = mute.saved_roles.filter((id) => {
        const role = guild.roles.cache.get(id);
        const ok = role && !role.managed && role.position < me;
        if (!ok) skipped++;
        return ok;
      });
      const next = new Set(
        roleList(member)
          .map((role) => role.id)
          .filter((id) => id !== guild.id && id !== mute.role_id),
      );
      for (const id of restore) next.add(id);
      await member.roles.set([...next], reasonText);
    } else if (mute.kind === "hardmute" && mute.saved_roles.length)
      // Đã rời server: trả role khi người đó vào lại.
      store.saveRestore(
        guild.id,
        mute.user_id,
        mute.saved_roles,
        "unmute",
        now(),
      );
    store.deleteMute(guild.id, mute.user_id);
    return { member, skipped };
  }
  async function unmute({ guild, moderator, targetId, reason }) {
    const current = store.getMute(guild.id, targetId);
    if (!current) fail("NOT_MUTED", "Người này không bị mute.");
    const result = await release(
      guild,
      current,
      auditReason(moderator, reason),
    );
    return { ...result, kind: current.kind };
  }

  const HANDLERS = {
    ban: (ctx) => ban(ctx, "ban"),
    hardban: (ctx) => ban(ctx, "hardban"),
    softban: (ctx) => ban(ctx, "softban"),
    unban,
    kick,
    mute: (ctx) => mute(ctx, "mute"),
    hardmute: (ctx) => mute(ctx, "hardmute"),
    unmute,
  };
  const listeners = [];
  // Báo cho nhật ký server; lỗi của listener không làm hỏng lệnh.
  function notify(event) {
    for (const listener of listeners)
      try {
        listener(event);
      } catch (error) {
        logger?.warn({ err: error.message }, "moderation listener failed");
      }
  }
  function onAction(listener) {
    listeners.push(listener);
  }
  async function run(action, ctx) {
    const handler = HANDLERS[action];
    if (!handler) throw new Error(`Unknown moderation action: ${action}`);
    const result = await handler(ctx);
    store.log({
      guildId: ctx.guild.id,
      action,
      targetId: ctx.targetId,
      moderatorId: ctx.moderator.id,
      reason: ctx.reason || null,
      expiresAt: result.expiresAt ?? null,
      now: now(),
    });
    notify({
      guildId: ctx.guild.id,
      action,
      targetId: ctx.targetId,
      moderatorId: ctx.moderator.id,
      reason: ctx.reason || null,
      expiresAt: result.expiresAt ?? null,
    });
    return result;
  }

  async function expireDue() {
    if (!client) return;
    for (const mute of store.expiredMutes(now())) {
      const guild = client.guilds.cache.get(mute.guild_id);
      if (!guild) {
        store.deleteMute(mute.guild_id, mute.user_id);
        continue;
      }
      try {
        await release(guild, mute, "Hết thời gian mute");
        store.log({
          guildId: guild.id,
          action: "unmute",
          targetId: mute.user_id,
          moderatorId: client.user?.id || "system",
          reason: "Hết thời gian",
          now: now(),
        });
        notify({
          guildId: guild.id,
          action: "unmute",
          targetId: mute.user_id,
          moderatorId: client.user?.id || "system",
          reason: "Hết thời gian",
        });
      } catch (error) {
        logger?.warn(
          { code: error.code || error.name, guildId: guild.id },
          "could not lift expired mute",
        );
        // Thử lại sau, trừ khi người đó đã không còn (Unknown Member).
        if (error.code === 10007) store.deleteMute(guild.id, mute.user_id);
        else
          store.saveMute({
            ...mute,
            guildId: mute.guild_id,
            userId: mute.user_id,
            roleId: mute.role_id,
            savedRoles: mute.saved_roles,
            moderatorId: mute.moderator_id,
            expiresAt: now() + 5 * 60_000,
            now: mute.created_at,
          });
      }
    }
  }
  function schedule() {
    if (stopped || !client) return;
    clearTimeout(timer);
    const next = store.nextMuteExpiry();
    if (next == null) return;
    const delay = Math.max(1000, Math.min(60_000, next - now()));
    timer = setTimeout(async () => {
      try {
        await expireDue();
      } finally {
        schedule();
      }
    }, delay);
    timer.unref?.();
  }
  function start(discordClient) {
    client = discordClient;
    stopped = false;
    schedule();
  }
  function stop() {
    stopped = true;
    clearTimeout(timer);
  }

  // Cần intent Server Members: trả role sau ban/kick và áp lại mute khi người đó vào lại server.
  async function onMemberJoin(member) {
    const guild = member.guild;
    const restore = store.takeRestore(guild.id, member.id);
    const mute = store.getMute(guild.id, member.id);
    const me = topPosition(guild.members.me);
    const assignable = (restore?.roles || []).filter((id) => {
      const role = guild.roles.cache.get(id);
      return role && !role.managed && role.position < me;
    });
    if (mute && mute.expires_at > now()) {
      if (mute.kind === "hardmute") {
        // Giữ role trong danh sách cất để trả khi hết hardmute.
        store.saveMute({
          guildId: guild.id,
          userId: member.id,
          kind: mute.kind,
          roleId: mute.role_id,
          savedRoles: [...new Set([...mute.saved_roles, ...assignable])],
          moderatorId: mute.moderator_id,
          reason: mute.reason,
          expiresAt: mute.expires_at,
          now: mute.created_at,
        });
        await member.roles.add(
          mute.role_id,
          "Áp lại hardmute khi vào lại server",
        );
      } else
        await member.roles.add(
          [...new Set([...assignable, mute.role_id])],
          "Áp lại mute khi vào lại server",
        );
      return { reapplied: mute.kind, restored: assignable.length };
    }
    if (assignable.length)
      await member.roles.add(
        assignable,
        "Trả lại role sau khi được gỡ ban/kick",
      );
    return { restored: assignable.length };
  }

  return {
    run,
    start,
    stop,
    expireDue,
    onMemberJoin,
    schedule,
    onAction,
  };
}

module.exports = {
  createModeration,
  ModerationError,
};
