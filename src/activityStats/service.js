"use strict";

// Thống kê hoạt động: ai chat, thả reaction, ngồi voice; kênh và giờ nào sôi động.
// Chỉ đếm số lượng theo giờ/kênh/người, không lưu nội dung. Bỏ qua bot. Không dùng Presence.
const { Events } = require("discord.js");
const {
  createActivityStore,
  vnDay,
  vnHour,
  addDays,
  METRICS,
  RETENTION_DAYS,
  HOUR_MS,
} = require("./store");
const { createMessageHistory } = require("./history");

const RANGES = Object.freeze({
  "7d": { label: "7 ngày", days: 7 },
  "30d": { label: "30 ngày", days: 30 },
  "90d": { label: "90 ngày", days: 90 },
  "180d": { label: "180 ngày", days: RETENTION_DAYS },
});
const METRIC_LABELS = Object.freeze({
  chat: "Tin nhắn",
  react: "Reaction",
  voice: "Voice (phút)",
});
const FLUSH_MS = 30_000;
const PRUNE_MS = 6 * 3_600_000;
const TOP_USERS = 10;
const TOP_CHANNELS = 15;

const invalid = (message) =>
  Object.assign(new Error(message), { code: "INVALID" });
const minutes = (ms) => Math.round((ms || 0) / 60_000);

function createActivityService({
  store = createActivityStore(require("../db").db),
  logger = null,
  now = Date.now,
} = {}) {
  let client = null;
  let flushTimer = null;
  let pruneTimer = null;
  const buffer = new Map();
  const sessions = new Map(); // "guild:user" → {guildId, userId, channelId, since}
  const warn = (what, error) =>
    logger?.warn(
      { err: error?.message || String(error), what },
      "activity stats failed",
    );

  const history = createMessageHistory({
    store,
    now,
    onError: (error) => warn("message history", error),
  });

  function bump(guildId, channelId, userId, at, field, amount = 1) {
    const day = vnDay(at);
    const hour = vnHour(at);
    const key = `${guildId}|${day}|${hour}|${channelId}|${userId}`;
    let row = buffer.get(key);
    if (!row) {
      row = {
        guildId,
        day,
        hour,
        channelId,
        userId,
        messages: 0,
        reactions: 0,
        voiceMs: 0,
      };
      buffer.set(key, row);
    }
    row[field] += amount;
  }
  // Chia thời gian ngồi voice theo từng giờ (giờ Việt Nam trùng ranh giới giờ UTC).
  function creditVoice(session, until) {
    let cursor = session.since;
    while (cursor < until) {
      const next = Math.min(
        until,
        (Math.floor(cursor / HOUR_MS) + 1) * HOUR_MS,
      );
      bump(
        session.guildId,
        session.channelId,
        session.userId,
        cursor,
        "voiceMs",
        next - cursor,
      );
      cursor = next;
    }
    session.since = until;
  }
  function flush() {
    const at = now();
    for (const session of sessions.values()) creditVoice(session, at);
    if (!buffer.size) return 0;
    const rows = [...buffer.values()];
    buffer.clear();
    try {
      store.write(rows);
    } catch (error) {
      warn("flush", error);
    }
    return rows.length;
  }

  // ---- Sự kiện ------------------------------------------------------------------
  const roomOf = (channel, fallback) =>
    channel?.isThread?.() ? channel.parentId || fallback : fallback;
  function onMessage(message) {
    if (!message.guildId || message.author?.bot || message.webhookId) return;
    if (message.system) return;
    const channelId = roomOf(message.channel, message.channelId);
    bump(message.guildId, channelId, message.author.id, now(), "messages");
  }
  function onReaction(reaction, user) {
    const message = reaction.message;
    if (!message?.guildId || user?.bot) return;
    const channelId = roomOf(message.channel, message.channelId);
    bump(message.guildId, channelId, user.id, now(), "reactions");
  }
  function open(guildId, userId, channelId, at = now()) {
    sessions.set(`${guildId}:${userId}`, {
      guildId,
      userId,
      channelId,
      since: at,
    });
  }
  function close(guildId, userId, at = now()) {
    const key = `${guildId}:${userId}`;
    const session = sessions.get(key);
    if (!session) return;
    creditVoice(session, at);
    sessions.delete(key);
  }
  function onVoice(before, after) {
    const guild = after.guild || before.guild;
    const member = after.member || before.member;
    if (!guild || member?.user?.bot) return;
    const userId = after.id || before.id;
    if (before.channelId === after.channelId) return; // tắt/bật mic, camera: bỏ qua
    close(guild.id, userId);
    if (after.channelId && after.channelId !== guild.afkChannelId)
      open(guild.id, userId, after.channelId);
  }
  // Bot vừa bật: những người đang ngồi voice tính từ bây giờ.
  function seedVoice() {
    for (const guild of client.guilds.cache.values())
      for (const state of guild.voiceStates?.cache?.values?.() || []) {
        if (!state.channelId || state.channelId === guild.afkChannelId)
          continue;
        if ((state.member || state).user?.bot) continue;
        if (!sessions.has(`${guild.id}:${state.id}`))
          open(guild.id, state.id, state.channelId);
      }
  }

  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        try {
          fn(...args);
        } catch (error) {
          warn(name, error);
        }
      });
    safe(Events.MessageCreate, onMessage);
    safe(Events.MessageReactionAdd, onReaction);
    safe(Events.VoiceStateUpdate, onVoice);
    seedVoice();
    flushTimer = setInterval(flush, FLUSH_MS);
    flushTimer.unref?.();
    const prune = () => {
      try {
        store.prune(now());
      } catch (error) {
        warn("prune", error);
      }
    };
    prune();
    pruneTimer = setInterval(prune, PRUNE_MS);
    pruneTimer.unref?.();
  }
  function stop() {
    clearInterval(flushTimer);
    clearInterval(pruneTimer);
    flushTimer = pruneTimer = null;
    history.stop();
    flush();
  }

  // ---- Báo cáo ------------------------------------------------------------------
  function channelInfo(guild, id) {
    const channel = guild.channels?.cache?.get?.(id);
    return {
      id,
      name: channel?.name || null,
      voice: Boolean(channel?.isVoiceBased?.()),
    };
  }
  function report(
    guild,
    { range = "30d", metric = "chat", channelId = null } = {},
  ) {
    const preset = RANGES[range];
    if (!preset) throw invalid("Khoảng thời gian không hợp lệ.");
    if (!METRICS.includes(metric)) throw invalid("Thước đo không hợp lệ.");
    if (channelId && !/^\d{17,20}$/.test(String(channelId)))
      throw invalid("Mã kênh không hợp lệ.");
    flush();
    const today = vnDay(now());
    const from = addDays(today, -(preset.days - 1));
    const id = guild.id;
    const rows = new Map(
      store.daily(id, from, today, channelId).map((row) => [row.day, row]),
    );
    // Số tin lấy từ Discord chỉ có cho cả server, nên bỏ khi đang lọc một kênh.
    const past = new Map(
      channelId
        ? []
        : store
            .pastMessages(id, from, today)
            .map((row) => [row.day, row.messages]),
    );
    const series = [];
    for (let day = from; day <= today; day = addDays(day, 1)) {
      const row = rows.get(day) || {};
      series.push({
        day,
        users: row.users || 0,
        chatUsers: row.chatUsers || 0,
        reactUsers: row.reactUsers || 0,
        voiceUsers: row.voiceUsers || 0,
        messages: row.messages || 0,
        pastMessages: rows.has(day) ? null : (past.get(day) ?? null),
        reactions: row.reactions || 0,
        voiceMinutes: minutes(row.voiceMs),
      });
    }
    // Trung bình chỉ tính từ ngày bot bắt đầu ghi, không chia cho những ngày chưa có số liệu.
    const since = store.firstDay(id);
    const recorded = since ? series.filter((row) => row.day >= since) : series;
    const activeDays = series.filter((row) => row.users > 0);
    const total = store.totals(id, from, today, channelId);
    const unique = store.distinctUsers(id, from, today, channelId);
    const wau = store.distinctUsers(id, addDays(today, -6), today, channelId);
    const mau = store.distinctUsers(id, addDays(today, -29), today, channelId);
    const person = (row) => ({
      userId: row.userId,
      messages: row.messages,
      reactions: row.reactions,
      voiceMinutes: minutes(row.voiceMs),
      activeDays: row.activeDays,
    });
    const top = Object.fromEntries(
      METRICS.map((key) => [
        key,
        store.topUsers(id, from, today, key, TOP_USERS, channelId).map(person),
      ]),
    );
    const channels = store
      .channelHours(id, from, today, metric, TOP_CHANNELS)
      .map((row) => ({
        ...channelInfo(guild, row.channelId),
        total: metric === "voice" ? minutes(row.total) : row.total,
        hours: metric === "voice" ? row.hours.map(minutes) : row.hours,
      }));
    const week = store
      .weekHours(id, from, today, metric, channelId)
      .map((line) => (metric === "voice" ? line.map(minutes) : line));
    let peak = null;
    week.forEach((line, weekday) =>
      line.forEach((value, hour) => {
        if (value > (peak?.value || 0)) peak = { weekday, hour, value };
      }),
    );
    const options = store
      .channelsSeen(id, from, today)
      .map((row) => ({
        ...channelInfo(guild, row.channelId),
        score: row.messages + row.reactions + minutes(row.voiceMs),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 100)
      .map(({ id: value, name, voice }) => ({ id: value, name, voice }));

    return {
      guild: { id: guild.id, name: guild.name },
      range: { key: range, label: preset.label, from, to: today },
      metric,
      metricLabel: METRIC_LABELS[metric],
      channel: channelId ? channelInfo(guild, String(channelId)) : null,
      since,
      today: series.at(-1)?.users || 0,
      avgDaily: recorded.length
        ? Math.round(
            (recorded.reduce((sum, row) => sum + row.users, 0) /
              recorded.length) *
              10,
          ) / 10
        : 0,
      activeDays: activeDays.length,
      wau: wau.users || 0,
      mau: mau.users || 0,
      unique: {
        users: unique.users || 0,
        chat: unique.chatUsers || 0,
        react: unique.reactUsers || 0,
        voice: unique.voiceUsers || 0,
      },
      totals: {
        messages: total.messages,
        reactions: total.reactions,
        voiceMinutes: minutes(total.voiceMs),
      },
      series,
      history: history.view(guild),
      top,
      channels,
      week,
      peak,
      channelOptions: options,
    };
  }

  return {
    store,
    history,
    attach,
    stop,
    flush,
    report,
    onMessage,
    onReaction,
    onVoice,
    seedVoice,
  };
}

let shared = null;
function activityStats(options) {
  return (shared ||= createActivityService(options));
}

module.exports = {
  createActivityService,
  activityStats,
  RANGES,
  METRIC_LABELS,
};
