"use strict";

// Điểm chat: cộng điểm khi chat (có thời gian chờ), phát role theo mốc, nhập điểm từ Tatsu.
// Bot chỉ đếm, không lưu nội dung tin.
const { randomInt } = require("node:crypto");
const { createChatPointsStore, LIMITS, fail } = require("./store");
const { createTatsuFlow } = require("./tatsuFlow");
const { createRoleSync } = require("./roleSync");
const { selfAssignProblem } = require("../services/roleSafety");

const REASON = "Mốc điểm chat";
const ROLE_RETRY_MS = 10 * 60_000;
const SWEEP_MS = 10 * 60_000;
const VOICE_TICK_MS = 60_000;

function createChatPoints({
  db,
  logger = null,
  now = Date.now,
  random = (min, max) => randomInt(min, max + 1),
  prefix = process.env.COMMAND_PREFIX || "!",
  apiKey = () => (process.env.TATSU_API_KEY || "").trim(),
  fetchRankings = (...args) => require("./tatsu").fetchRankings(...args),
  store = createChatPointsStore(db, { now }),
  syncOptions = {},
  isMuted = (guildId, userId) =>
    Boolean(
      require("../moderation/store").moderationStore().getMute(guildId, userId),
    ),
} = {}) {
  const last = new Map(); // guild:user → lần cộng điểm gần nhất
  const roleRetry = new Map(); // guild:role → chờ tới lúc này mới thử gắn lại
  let nextSweep = 0;

  function onCooldown(key, ms) {
    const at = now();
    if (at >= nextSweep) {
      nextSweep = at + SWEEP_MS;
      const oldest = at - LIMITS.cooldownSeconds * 1000;
      for (const [id, time] of last) if (time < oldest) last.delete(id);
    }
    if (last.has(key) && at - last.get(key) < ms) return true;
    last.set(key, at);
    return false;
  }
  const isCommand = (content) => {
    const text = String(content || "").toLowerCase();
    return [prefix.toLowerCase(), "t!"].some(
      (mark) =>
        text.startsWith(mark) && /^[\p{L}\d]/u.test(text.slice(mark.length)),
    );
  };

  // Trả về số điểm vừa cộng (0 = không cộng).
  async function onMessage(message) {
    const { guild, author } = message;
    if (!guild || !author || author.bot || message.webhookId || message.system)
      return 0;
    const config = store.config(guild.id);
    if (config.mode === "off" || isCommand(message.content)) return 0;
    const { channel } = message;
    const places = [message.channelId, channel?.parentId];
    // Thread: xét cả kênh cha và danh mục của kênh cha.
    if (channel?.isThread?.()) places.push(channel.parent?.parentId);
    if (places.some((id) => id && config.noChannels.includes(id))) return 0;
    const roles = message.member?.roles?.cache;
    if (roles && config.noRoles.some((id) => roles.has(id))) return 0;
    if (
      onCooldown(`${guild.id}:${author.id}`, config.cooldownSeconds * 1000) ||
      isMuted(guild.id, author.id)
    )
      return 0;
    const points = random(config.min, config.max);
    const total = store.earn(guild.id, author.id, points);
    await reward(guild, author.id, message.member, channel, points, total);
    return points;
  }
  // Gắn role và chúc mừng sau khi vừa cộng điểm (chat hoặc voice).
  async function reward(guild, userId, member, channel, gained, total) {
    const config = store.config(guild.id);
    if (config.mode !== "live" || !config.rewards.length) return;
    const failed = await syncRoles(guild, userId, total, member);
    // Chỉ chúc mừng mốc vừa vượt qua, không nhắc mốc đã đạt từ trước.
    const crossed = config.rewards.findLast(
      (row) => row.points <= total && row.points > total - gained,
    );
    if (crossed && config.levelUp.enabled && !failed.has(crossed.roleId))
      await congratulate(guild, userId, channel, crossed, total).catch(
        (error) =>
          logger?.warn(
            { guildId: guild.id, err: error.message, code: error.code },
            "chat points level up message failed",
          ),
      );
  }
  function congratulate(guild, userId, channel, crossed, total) {
    const { channelId, message } = store.config(guild.id).levelUp;
    // Kênh đã chọn bị xóa thì gửi tại kênh đang chat.
    const target = guild.channels.cache.get(channelId) || channel;
    const values = {
      user: `<@${userId}>`,
      roleReward: `<@&${crossed.roleId}>`,
      points: total.toLocaleString("vi-VN"),
    };
    return target.send({
      content: message.replace(
        /\{(user|roleReward|points)\}/g,
        (_, key) => values[key],
      ),
      // Chỉ nhắc người vừa lên mốc, không ping cả role.
      allowedMentions: { users: [userId], roles: [], parse: [] },
    });
  }

  // ---- Voice -------------------------------------------------------------------
  const minutes = new Map(); // guild:user → số phút voice chưa đổi ra điểm
  let ticking = false;
  // Chạy mỗi phút. Bot chỉ biết ai ngồi trong kênh, không biết ai đang nói, nên chống treo
  // máy bằng điều kiện: từ 2 người không tắt loa trở lên, và trần điểm mỗi ngày.
  async function voiceTick(client) {
    if (ticking) return;
    ticking = true;
    try {
      const present = new Set();
      for (const guild of client.guilds.cache.values()) {
        const config = store.config(guild.id);
        if (config.mode === "off" || !config.voice.enabled) continue;
        await voiceGuild(guild, config, present);
      }
      for (const key of minutes.keys())
        if (!present.has(key)) minutes.delete(key);
    } finally {
      ticking = false;
    }
  }
  async function voiceGuild(guild, config, present) {
    const { voice, noChannels, noRoles } = config;
    const rooms = new Map();
    for (const state of [...guild.voiceStates.cache.values()]) {
      if (!state.channelId) continue;
      present.add(`${guild.id}:${state.id}`);
      const channel = guild.channels.cache.get(state.channelId);
      if (
        !channel ||
        channel.id === guild.afkChannelId ||
        noChannels.includes(channel.id) ||
        (channel.parentId && noChannels.includes(channel.parentId)) ||
        state.selfDeaf ||
        state.serverDeaf
      )
        continue;
      const member =
        state.member || (await guild.members.fetch(state.id).catch(() => null));
      if (!member || member.user.bot) continue;
      if (!rooms.has(channel)) rooms.set(channel, []);
      rooms.get(channel).push({ state, member });
    }
    for (const [channel, people] of rooms) {
      if (people.length < 2) continue;
      for (const { state, member } of people) {
        const silent = state.selfMute || state.serverMute || state.suppress;
        if (
          (silent && !voice.countMuted) ||
          noRoles.some((id) => member.roles.cache.has(id)) ||
          isMuted(guild.id, state.id)
        )
          continue;
        const key = `${guild.id}:${state.id}`;
        const count = (minutes.get(key) || 0) + 1;
        if (count < voice.minutes) {
          minutes.set(key, count);
          continue;
        }
        minutes.delete(key);
        const { gained, total } = store.earnVoice(
          guild.id,
          state.id,
          voice.points,
          voice.dailyMax,
        );
        if (gained)
          await reward(guild, state.id, member, channel, gained, total);
      }
    }
  }
  function startVoice(client) {
    const timer = setInterval(
      () =>
        voiceTick(client).catch((error) =>
          logger?.warn({ err: error.message }, "voice points failed"),
        ),
      VOICE_TICK_MS,
    );
    timer.unref?.();
    return timer;
  }

  // Role cần gắn/gỡ để khớp với điểm. Chỉ gỡ role mốc thấp hơn khi admin chọn "chỉ giữ role
  // cao nhất"; không gỡ role mốc chưa đạt vì có thể admin tự trao.
  function rolePlan(guildId, member, total) {
    const { rewards, stack } = store.config(guildId);
    const reached = rewards
      .filter((row) => row.points <= total)
      .map((row) => row.roleId);
    const has = (roleId) => member.roles.cache.has(roleId);
    return {
      add: (stack ? reached : reached.slice(-1)).filter((id) => !has(id)),
      remove: stack ? [] : reached.slice(0, -1).filter(has),
    };
  }
  // Trả về các role gắn không được.
  async function syncRoles(guild, userId, total, known = null) {
    const failed = new Set();
    const reached = store
      .config(guild.id)
      .rewards.filter((row) => row.points <= total);
    if (!reached.length) return failed;
    const member =
      known || (await guild.members.fetch(String(userId)).catch(() => null));
    if (!member?.roles?.cache || member.user?.bot)
      return new Set(reached.map((row) => row.roleId));
    const plan = rolePlan(guild.id, member, total);
    const change = async (action, roleId) => {
      const key = `${guild.id}:${roleId}`;
      if (roleRetry.get(key) > now()) return false;
      const problem = selfAssignProblem(
        guild,
        guild.roles.cache.get(roleId),
        db,
      );
      try {
        if (problem) throw new Error(problem);
        await member.roles[action](roleId, REASON);
        roleRetry.delete(key);
        return true;
      } catch (error) {
        roleRetry.set(key, now() + ROLE_RETRY_MS);
        logger?.warn(
          { guildId: guild.id, roleId, err: error.message },
          "chat points role failed",
        );
        return false;
      }
    };
    for (const roleId of plan.add)
      if (!(await change("add", roleId))) failed.add(roleId);
    if (failed.size) return failed;
    for (const roleId of plan.remove) await change("remove", roleId);
    return failed;
  }

  // op: add (cộng) · sub (trừ) · set (đặt thành).
  async function adjust(guild, userId, { op, amount, note }, adminId) {
    if (!/^\d{17,20}$/.test(String(userId || "")))
      throw fail("ID người dùng không hợp lệ.");
    const value = Number(amount);
    if (
      amount === "" ||
      amount == null ||
      !Number.isInteger(value) ||
      value < (op === "set" ? 0 : 1) ||
      value > LIMITS.total
    )
      throw fail(
        `Số điểm phải là số nguyên từ ${op === "set" ? 0 : 1} tới ${LIMITS.total.toLocaleString("vi-VN")}.`,
      );
    const next = {
      add: (before) => before + value,
      sub: (before) => before - value,
      set: () => value,
    }[op];
    if (!next) throw fail("Kiểu điều chỉnh không hợp lệ.");
    const reason = String(note ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (reason.length > LIMITS.note)
      throw fail(`Lý do tối đa ${LIMITS.note} ký tự.`);
    const result = store.adjust(guild.id, userId, next, adminId, reason);
    if (result.total === result.before)
      throw fail("Điểm không thay đổi so với hiện tại.");
    if (store.config(guild.id).mode === "live")
      await syncRoles(guild, userId, result.total);
    return result;
  }

  // Reset và khôi phục đụng tới điểm của mọi người nên bắt buộc có lý do để đối soát.
  function reasonOf(note) {
    const reason = String(note ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!reason) throw fail("Hãy nhập lý do.");
    if (reason.length > LIMITS.note)
      throw fail(`Lý do tối đa ${LIMITS.note} ký tự.`);
    return reason;
  }
  function notSyncing(guildId) {
    if (roleSync.status(guildId)?.running)
      throw fail("Đang đồng bộ role. Dừng hoặc chờ xong rồi thử lại.");
  }
  function reset(guildId, { note } = {}, adminId) {
    const reason = reasonOf(note);
    notSyncing(guildId);
    return store.reset(guildId, reason, adminId);
  }
  function restore(guildId, id, { note, add } = {}, adminId) {
    const reason = reasonOf(note);
    notSyncing(guildId);
    return store.restore(
      guildId,
      id,
      { add: add === true, note: reason },
      adminId,
    );
  }

  const tatsu = createTatsuFlow({ store, apiKey, fetchRankings, now, logger });
  const roleSync = createRoleSync({
    db,
    store,
    rolePlan,
    syncRoles,
    logger,
    now,
    // Admin vừa bấm đồng bộ thì thử lại ngay các role từng gắn lỗi.
    retryRoles(guildId) {
      for (const key of roleRetry.keys())
        if (key.startsWith(guildId + ":")) roleRetry.delete(key);
    },
    ...syncOptions,
  });

  return {
    store,
    onMessage,
    voiceTick,
    startVoice,
    syncRoles,
    rolePlan,
    adjust,
    reset,
    restore,
    tatsu,
    roleSync,
  };
}

let shared = null;
function chatPoints(options = {}) {
  return (shared ||= createChatPoints({ db: require("../db").db, ...options }));
}

module.exports = { createChatPoints, chatPoints, LIMITS };
