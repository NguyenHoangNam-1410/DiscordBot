"use strict";

// Trang Kiểm duyệt của admin web: người đang bị mute, gỡ mute và lịch sử xử lý.
const permissions = require("../services/permissionService");

const PAGE = 20;
const MUTE_LIMIT = 100;
const DAY_MS = 86_400_000;
const RANGES = [7, 30, 90, 365];
const SNOWFLAKE = /^\d{17,20}$/;
const ACTIONS = Object.freeze({
  ban: "Ban",
  hardban: "Hardban",
  softban: "Softban",
  unban: "Gỡ ban",
  kick: "Kick",
  mute: "Mute",
  hardmute: "Hardmute",
  unmute: "Gỡ mute",
});
const fail = (httpStatus, message) =>
  Object.assign(new Error(message), { httpStatus });

function createModerationAdmin({
  guildOf,
  lookupUser,
  canManage,
  db,
  runtime = () => require("../moderation").moderationRuntime(),
  now = Date.now,
}) {
  async function peopleOf(guild, ids) {
    const people = {};
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        people[id] = await lookupUser(guild, id).catch(() => null);
      }),
    );
    return people;
  }
  const memberOf = (guild, userId) =>
    guild.members.fetch(String(userId)).catch(() => null);
  // Quyền như lệnh !unmute. Vào được web không có nghĩa là gỡ được mute, và không tự gỡ cho mình.
  function canUnmute(guild, member, userId, mute, manager) {
    if (manager) return true;
    if (!member || mute.user_id === String(userId)) return false;
    return permissions.can(
      { ...permissions.fromMember(member), guildId: guild.id, guild },
      mute.kind === "hardmute" ? "mod.hardmute" : "mod.mute",
      db,
    );
  }

  async function getMutes(guildId, userId) {
    const guild = guildOf(guildId);
    const { rows, total } = runtime().store.activeMutes(guild.id, MUTE_LIMIT);
    const [member, manager, people] = await Promise.all([
      memberOf(guild, userId),
      canManage(guild.id, userId),
      peopleOf(
        guild,
        rows.flatMap((row) => [row.user_id, row.moderator_id]),
      ),
    ]);
    return {
      total,
      people,
      mutes: rows.map((row) => ({
        userId: row.user_id,
        moderatorId: row.moderator_id,
        kind: row.kind,
        reason: row.reason,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        canUnmute: canUnmute(guild, member, userId, row, manager),
      })),
    };
  }

  async function unmute(guildId, targetId, userId) {
    const guild = guildOf(guildId);
    if (!SNOWFLAKE.test(String(targetId || "")))
      throw fail(400, "Người dùng không hợp lệ.");
    const { store, service } = runtime();
    const mute = store.getMute(guild.id, targetId);
    if (!mute) throw fail(409, "Người này không còn bị mute.");
    const [member, manager] = await Promise.all([
      memberOf(guild, userId),
      canManage(guild.id, userId),
    ]);
    if (!canUnmute(guild, member, userId, mute, manager))
      throw fail(403, "Bạn không có quyền gỡ mute người này.");
    try {
      await service.run("unmute", {
        guild,
        // Chủ bot có thể không ở trong server.
        moderator: member || { id: String(userId) },
        targetId: String(targetId),
        reason: "Gỡ trên admin web",
      });
    } catch (error) {
      if (error.code === "NOT_MUTED") throw fail(409, error.message);
      if (error.code === 50013)
        throw fail(
          409,
          "Bot thiếu quyền Quản lý role, hoặc role bot thấp hơn người này.",
        );
      throw error;
    }
  }

  async function getHistory(guildId, { user, by, action, range, before } = {}) {
    const guild = guildOf(guildId);
    const { store } = runtime();
    const id = (value) => (SNOWFLAKE.test(value || "") ? value : null);
    const days = Number(range);
    const rows = store.search(guild.id, {
      targetId: id(user),
      moderatorId: id(by),
      action: Object.hasOwn(ACTIONS, action || "") ? action : null,
      since: RANGES.includes(days) ? now() - days * DAY_MS : 0,
      before: Math.trunc(Number(before)) || null,
      limit: PAGE + 1,
    });
    const shown = rows.slice(0, PAGE);
    const moderators = store.moderators(guild.id);
    return {
      actions: ACTIONS,
      moderators,
      people: await peopleOf(guild, [
        ...moderators,
        ...shown.flatMap((row) => [row.target_id, row.moderator_id]),
        ...(id(user) ? [user] : []),
      ]),
      rows: shown.map((row) => ({
        id: row.id,
        action: row.action,
        targetId: row.target_id,
        moderatorId: row.moderator_id,
        reason: row.reason,
        expiresAt: row.expires_at,
        at: row.created_at,
      })),
      more: rows.length > PAGE,
    };
  }
  return { getMutes, unmute, getHistory };
}

module.exports = { createModerationAdmin };
