"use strict";

// Thống kê thành viên: tổng, biến động vào/rời mỗi ngày, phân loại người rời, tuổi tài khoản lúc vào.
// Số liệu thực tế chỉ có từ lúc bật tính năng; Discord không cho tra lịch sử.
const { Events, AuditLogEvent } = require("discord.js");
const { createMemberStatsStore, vnDay, addDays, DAY_MS } = require("./store");

const RANGES = Object.freeze({
  "7d": { label: "7 ngày", days: 7 },
  "30d": { label: "30 ngày", days: 30 },
  "90d": { label: "90 ngày", days: 90 },
  "365d": { label: "1 năm", days: 365 },
  all: { label: "Toàn bộ", days: null },
});
const TENURE_BUCKETS = [
  ["lt1h", "Dưới 1 giờ", 3_600_000],
  ["lt1d", "1–24 giờ", DAY_MS],
  ["lt7d", "1–7 ngày", 7 * DAY_MS],
  ["lt30d", "7–30 ngày", 30 * DAY_MS],
  ["lt90d", "30–90 ngày", 90 * DAY_MS],
  ["ge90d", "Trên 90 ngày", Infinity],
];
const AGE_BUCKETS = [
  ["lt1d", "Dưới 1 ngày", DAY_MS],
  ["lt7d", "1–7 ngày", 7 * DAY_MS],
  ["lt30d", "7–30 ngày", 30 * DAY_MS],
  ["lt180d", "1–6 tháng", 180 * DAY_MS],
  ["lt365d", "6–12 tháng", 365 * DAY_MS],
  ["ge365d", "Trên 1 năm", Infinity],
];
const CAUSE_LABELS = Object.freeze({
  self: "Tự rời",
  kick: "Bị kick",
  ban: "Bị ban",
});
const FETCH_EVERY_MS = 20 * 3_600_000;
const SNAPSHOT_EVERY_MS = 3_600_000;
const QUICK_LEAVE_MS = DAY_MS;

function bucketize(values, buckets) {
  const out = buckets.map(([key, label]) => ({ key, label, count: 0 }));
  for (const value of values) {
    const index = buckets.findIndex(([, , limit]) => value < limit);
    out[index === -1 ? out.length - 1 : index].count++;
  }
  return out;
}
const invalid = (message) =>
  Object.assign(new Error(message), { code: "INVALID" });

function createMemberStatsService({
  store = createMemberStatsStore(require("../db").db),
  logger = null,
  now = Date.now,
  memberEvents = false,
  causeDelayMs = 5000,
} = {}) {
  let client = null;
  let timer = null;
  const fetched = new Map();
  const bans = new Map(); // userId → lúc bị ban
  const leaves = new Map(); // userId → {id, at}
  const warn = (what, error, extra = {}) =>
    logger?.warn(
      { err: error?.message || String(error), what, ...extra },
      "member stats failed",
    );

  // ---- Ghi nhận -----------------------------------------------------------------
  function onMemberAdd(member) {
    const guild = member.guild;
    const user = member.user;
    store.addJoin(guild.id, {
      at: now(),
      bot: Boolean(user?.bot),
      accountAgeMs:
        user?.createdTimestamp != null ? now() - user.createdTimestamp : null,
    });
    store.snapshot(guild.id, guild.memberCount, { at: now() });
  }
  function onMemberRemove(member) {
    const guild = member.guild;
    const at = now();
    const id = store.addLeave(guild.id, {
      at,
      bot: Boolean(member.user?.bot),
      tenureMs: member.joinedTimestamp ? at - member.joinedTimestamp : null,
      cause: "self",
    });
    store.snapshot(guild.id, guild.memberCount, { at });
    const userId = member.id || member.user?.id;
    if (!userId) return;
    leaves.set(userId, { id, at });
    const timeout = setTimeout(
      () => resolveCause(guild, userId, id, at).catch((e) => warn("cause", e)),
      causeDelayMs,
    );
    timeout.unref?.();
  }
  function onBanAdd(ban) {
    const at = now();
    bans.set(ban.user.id, at);
    const leave = leaves.get(ban.user.id);
    if (leave && at - leave.at < 60_000) store.markCause(leave.id, "ban");
  }
  // Rời → bị ban (sự kiện ban), bị kick (nhật ký kiểm tra) hoặc tự rời.
  async function resolveCause(guild, userId, id, at) {
    try {
      const banned = bans.get(userId);
      if (banned && Math.abs(banned - at) < 60_000) {
        store.markCause(id, "ban");
        return;
      }
      try {
        const logs = await guild.fetchAuditLogs({
          type: AuditLogEvent.MemberKick,
          limit: 5,
        });
        const hit = [...logs.entries.values()].find(
          (entry) =>
            entry.target?.id === userId &&
            Math.abs(entry.createdTimestamp - at) < 30_000,
        );
        if (hit) store.markCause(id, "kick");
      } catch {
        // Thiếu quyền xem nhật ký: coi là tự rời.
      }
    } finally {
      setTimeout(() => leaves.delete(userId), 60_000).unref?.();
      for (const [key, time] of bans)
        if (now() - time > 120_000) bans.delete(key);
    }
  }

  async function snapshotGuild(guild, { fetchBots = true } = {}) {
    let bots = null;
    const last = fetched.get(guild.id) || 0;
    if (fetchBots && now() - last > FETCH_EVERY_MS) {
      fetched.set(guild.id, now());
      try {
        await guild.members.fetch();
      } catch (error) {
        warn("fetch members", error, { guildId: guild.id });
      }
    }
    const cache = guild.members?.cache;
    if (cache && cache.size >= (guild.memberCount || 0) * 0.98)
      bots = cache.filter((member) => member.user?.bot).size;
    store.snapshot(guild.id, guild.memberCount, { bots, at: now() });
  }
  async function snapshotAll() {
    if (!client) return;
    for (const guild of client.guilds.cache.values()) {
      try {
        await snapshotGuild(guild);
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
    if (memberEvents) {
      safe(Events.GuildMemberAdd, onMemberAdd);
      safe(Events.GuildMemberRemove, onMemberRemove);
      safe(Events.GuildBanAdd, onBanAdd);
    }
    snapshotAll();
    timer = setInterval(snapshotAll, SNAPSHOT_EVERY_MS);
    timer.unref?.();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }

  // ---- Báo cáo ------------------------------------------------------------------
  function resolveRange(range, first, today) {
    const key = RANGES[range] ? range : "30d";
    const spec = RANGES[key];
    if (spec.days)
      return { key, label: spec.label, from: addDays(today, -(spec.days - 1)) };
    // Toàn bộ: từ ngày ghi nhận đầu tiên (tối thiểu 7 ngày để biểu đồ không trống).
    const lowest = addDays(today, -6);
    return {
      key,
      label: spec.label,
      from: first && first < lowest ? first : lowest,
    };
  }
  function report(guild, { range = "30d" } = {}) {
    if (range && !RANGES[range])
      throw invalid("Khoảng thời gian không hợp lệ.");
    const today = vnDay(now());
    const first = store.firstDay(guild.id);
    const span = resolveRange(range, first, today);
    // Giữ tối đa ~2 năm để biểu đồ không quá dày.
    const floor = addDays(today, -799);
    const from = span.from < floor ? floor : span.from;

    const snaps = new Map(
      store.snapshots(guild.id, from, today).map((row) => [row.day, row]),
    );
    const days = new Map(
      store.daily(guild.id, from, today).map((row) => [row.day, row]),
    );
    const eventsSince = store.eventsStart(guild.id);
    let carry = store.snapshotBefore(guild.id, from);
    let previous = null; // ngày liền trước có ảnh chụp
    const series = [];
    for (let day = from; day <= today; day = addDays(day, 1)) {
      const snap = snaps.get(day);
      const event = days.get(day) || {};
      if (snap) carry = snap;
      const joins = event.joins || 0;
      const leavesN = event.leaves || 0;
      const total = carry ? carry.total : null;
      let gap = null;
      if (
        snap &&
        previous &&
        previous.day === addDays(day, -1) &&
        eventsSince &&
        eventsSince < day
      )
        gap = snap.total - previous.total - (joins - leavesN);
      if (snap) previous = snap;
      series.push({
        day,
        total,
        bots: carry?.bots ?? null,
        joins,
        leaves: leavesN,
        net: joins - leavesN,
        kicks: event.kicks || 0,
        bans: event.bans || 0,
        gap,
        measured: Boolean(snap),
      });
    }

    const latest = series.at(-1);
    const total = guild.memberCount ?? latest?.total ?? 0;
    const bots = carry?.bots ?? null;
    // Biến động ròng n ngày gần nhất: so với ảnh chụp trước đó, nếu chưa có thì cộng vào/rời.
    const netOver = (n) => {
      const start = addDays(today, -(n - 1));
      const baseline = store.snapshotBefore(guild.id, start);
      if (baseline) return total - baseline.total;
      if (!eventsSince || eventsSince > start) return null;
      return store
        .daily(guild.id, start, today)
        .reduce((acc, row) => acc + (row.joins || 0) - (row.leaves || 0), 0);
    };
    const sums = series.reduce(
      (acc, row) => {
        acc.joins += row.joins;
        acc.leaves += row.leaves;
        return acc;
      },
      { joins: 0, leaves: 0 },
    );
    const dailyRows = store.daily(guild.id, from, today);
    const botJoins = dailyRows.reduce((a, r) => a + (r.botJoins || 0), 0);
    const tenures = store.leaveTenures(guild.id, from, today);
    const quick = tenures.filter((ms) => ms < QUICK_LEAVE_MS).length;
    const humanJoins = sums.joins - botJoins;
    const peak = series.reduce(
      (best, row) => (row.joins > (best?.joins || 0) ? row : best),
      null,
    );
    const causes = Object.fromEntries(
      Object.keys(CAUSE_LABELS).map((k) => [k, 0]),
    );
    for (const row of store.leaveCauses(guild.id, from, today))
      causes[row.cause in causes ? row.cause : "self"] += row.n;

    return {
      guild: { id: guild.id, name: guild.name },
      range: { key: span.key, label: span.label, from, to: today },
      memberEvents,
      since: first,
      eventsSince,
      total,
      bots,
      humans: bots == null ? null : Math.max(0, total - bots),
      net7: netOver(7),
      net30: netOver(30),
      joins: sums.joins,
      leaves: sums.leaves,
      humanJoins,
      botJoins,
      quickLeaves: quick,
      quickLeaveRate: humanJoins > 0 ? quick / humanJoins : null,
      peak: peak?.joins ? { day: peak.day, joins: peak.joins } : null,
      series,
      tenure: bucketize(tenures, TENURE_BUCKETS),
      accountAge: bucketize(store.joinAges(guild.id, from, today), AGE_BUCKETS),
      causes: Object.entries(causes).map(([key, count]) => ({
        key,
        label: CAUSE_LABELS[key],
        count,
      })),
    };
  }

  return {
    store,
    attach,
    stop,
    report,
    snapshotAll,
    onMemberAdd,
    onMemberRemove,
    onBanAdd,
    resolveCause,
  };
}

let shared = null;
function memberStats(options) {
  return (shared ||= createMemberStatsService(options));
}

module.exports = {
  createMemberStatsService,
  memberStats,
  RANGES,
  CAUSE_LABELS,
};
