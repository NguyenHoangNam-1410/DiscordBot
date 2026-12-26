"use strict";

// Lưu phiên bản màu role để áp lại khi server mất rồi có lại ưu đãi màu nâng cao
// (gradient, holographic). Discord không nói rõ màu bị đổi thế nào khi mất ưu đãi, nên
// bot luôn so màu hiện tại với bản đã lưu và chỉ sửa role nào thật sự khác.
const { Events, PermissionFlagsBits } = require("discord.js");
const { fail } = require("../announce/post");
const { createRoleColorStore } = require("./store");

const FEATURE = "ENHANCED_ROLE_COLORS";
const CHECK_MS = 30 * 60_000;
// Chờ màu đứng yên rồi mới tự lưu: khi vừa mất ưu đãi, role có thể đổi màu trước khi
// Discord báo mất ưu đãi, không được lưu nhầm màu đã bị hạ.
const SETTLE_MS = 10 * 60_000;
const FEATURE_WAIT_MS = 60_000;
const NOTE_MAX = 100;

const colorsOf = (role) => {
  const colors = role.colors || { primaryColor: role.color ?? 0 };
  return [
    colors.primaryColor ?? 0,
    colors.secondaryColor ?? null,
    colors.tertiaryColor ?? null,
  ];
};
const sameColors = (a, b) => a.every((value, index) => value === b[index]);
const isEnhanced = (colors) => colors[1] != null || colors[2] != null;

function createRoleColors({
  db,
  logger = null,
  now = Date.now,
  store = createRoleColorStore(db),
  notify = async () => {},
}) {
  let client = null;
  const timers = new Map(); // guild → hẹn kiểm tra sau khi có thay đổi
  const changedAt = new Map(); // guild → lần đổi màu role gần nhất
  const jobs = new Map(); // guild → { done, total }
  let interval = null;
  const warn = (what, error, guildId) =>
    logger?.warn({ code: error.code, err: error.message, guildId }, what);
  const hasPerk = (guild) => Boolean(guild.features?.includes(FEATURE));
  const current = (guild) =>
    [...guild.roles.cache.values()]
      .filter((role) => role.id !== guild.id)
      .sort((a, b) => b.position - a.position)
      .map((role) => ({
        id: role.id,
        name: role.name,
        colors: colorsOf(role),
      }));

  // Bản mới giống hệt bản gần nhất thì không lưu thêm.
  function snapshot(guild, kind, { note = null, by = null } = {}) {
    const roles = current(guild);
    const latest = store.latest(guild.id);
    if (kind !== "manual" && latest?.hash === store.hashOf(roles))
      return latest.id;
    return store.add(guild.id, { at: now(), kind, note, by, roles });
  }

  // Lý do bot chưa đổi được màu role này (null = được).
  function problemOf(guild, role, colors) {
    if (!guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageRoles))
      return "Bot thiếu quyền Quản lý role";
    if (role.position >= (guild.members.me.roles.highest?.position ?? 0))
      return "Cao hơn bot";
    if (isEnhanced(colors) && !hasPerk(guild)) return "Cần ưu đãi màu nâng cao";
    return null;
  }
  // Role còn tồn tại mà màu khác bản đã lưu.
  function diff(guild, version) {
    const rows = [];
    let missing = 0;
    for (const saved of version.roles) {
      const role = guild.roles.cache.get(saved.id);
      if (!role) {
        missing++;
        continue;
      }
      const colors = colorsOf(role);
      if (!sameColors(colors, saved.colors))
        rows.push({
          id: role.id,
          name: role.name,
          now: colors,
          then: saved.colors,
          problem: problemOf(guild, role, saved.colors),
        });
    }
    return { rows, missing };
  }
  async function apply(guild, rows, reason) {
    const job = { done: 0, total: rows.length };
    const result = { applied: 0, failed: 0 };
    jobs.set(guild.id, job);
    try {
      for (const row of rows) {
        const role = guild.roles.cache.get(row.id);
        const [primaryColor, secondaryColor, tertiaryColor] = row.then;
        try {
          if (!role) throw fail("Role không còn.");
          await role.edit({
            colors: { primaryColor, secondaryColor, tertiaryColor },
            reason,
          });
          result.applied++;
        } catch (error) {
          result.failed++;
          warn("could not restore role color", error, guild.id);
        }
        job.done++;
      }
    } finally {
      jobs.delete(guild.id);
    }
    return result;
  }

  // ---- Mất và có lại ưu đãi ---------------------------------------------------------
  // Chỉ áp lại role từng có màu nâng cao, giờ về màu đơn và chưa ai sửa từ lúc mất ưu đãi.
  function pendingRows(guild, state = store.state(guild.id)) {
    const version = state.snapshotId && store.get(guild.id, state.snapshotId);
    if (!version) return { rows: [], edited: 0 };
    const rows = diff(guild, version).rows.filter(
      (row) => isEnhanced(row.then) && !isEnhanced(row.now),
    );
    const kept = rows.filter(
      (row) =>
        !state.after?.[row.id] || sameColors(state.after[row.id], row.now),
    );
    return { rows: kept, edited: rows.length - kept.length };
  }
  async function regained(guild, state) {
    const { rows, edited } = pendingRows(guild, state);
    const usable = rows.filter((row) => !row.problem);
    const result =
      state.auto && usable.length
        ? await apply(guild, usable, "Áp lại màu role sau khi có lại ưu đãi")
        : { applied: 0, failed: 0 };
    const last = {
      at: now(),
      snapshotId: state.snapshotId,
      auto: state.auto,
      ...result,
      skipped: rows.length - usable.length,
      edited,
    };
    store.patchState(guild.id, {
      enhanced: true,
      lostAt: null,
      snapshotId: null,
      after: null,
      last,
    });
    if (!rows.length && !edited) return;
    const extra = [
      result.failed && `${result.failed} role lỗi`,
      last.skipped && `${last.skipped} role bot không sửa được`,
      edited && `${edited} role đã sửa tay nên giữ nguyên`,
    ].filter(Boolean);
    await notify(
      guild,
      state.auto
        ? `🎨 Server có lại ưu đãi màu role. Đã áp lại màu cho **${result.applied}** role${extra.length ? ` (${extra.join(", ")})` : ""}.`
        : `🎨 Server có lại ưu đãi màu role. **${rows.length}** role đang chờ bạn áp lại màu ở trang Booster của admin web.`,
    );
  }
  async function lost(guild) {
    // Bản gần nhất được lưu lúc còn ưu đãi.
    const version = store.latest(guild.id);
    store.patchState(guild.id, {
      enhanced: false,
      lostAt: now(),
      snapshotId: version?.id ?? null,
      after: null,
    });
    const count = (version?.roles || []).filter((role) =>
      isEnhanced(role.colors),
    ).length;
    if (count)
      await notify(
        guild,
        `🎨 Server vừa mất ưu đãi màu role nâng cao. Bot đã giữ màu của **${count}** role để áp lại khi có đủ boost.`,
      );
  }
  const checking = new Set();
  async function check(guild) {
    if (checking.has(guild.id) || jobs.has(guild.id)) return;
    checking.add(guild.id);
    try {
      const perk = hasPerk(guild);
      const state = store.state(guild.id);
      const settled =
        now() - (changedAt.get(guild.id) ?? -Infinity) >= SETTLE_MS;
      if (perk && state.lostAt) await regained(guild, state);
      if (!perk && state.enhanced) return await lost(guild);
      if (perk !== state.enhanced)
        store.patchState(guild.id, { enhanced: perk });
      if (perk && settled) snapshot(guild, "auto");
      if (
        !perk &&
        state.lostAt &&
        !state.after &&
        now() - state.lostAt >= SETTLE_MS
      )
        store.patchState(guild.id, {
          after: Object.fromEntries(
            current(guild).map((role) => [role.id, role.colors]),
          ),
        });
    } finally {
      checking.delete(guild.id);
    }
  }
  function later(guild, delay) {
    clearTimeout(timers.get(guild.id));
    const timer = setTimeout(() => {
      timers.delete(guild.id);
      check(guild).catch((error) => warn("role color check", error, guild.id));
    }, delay);
    timer.unref?.();
    timers.set(guild.id, timer);
  }
  function onRoleUpdate(before, after) {
    if (sameColors(colorsOf(before), colorsOf(after))) return;
    changedAt.set(after.guild.id, now());
    later(after.guild, SETTLE_MS + 1000);
  }
  function onGuildUpdate(before, after) {
    if (hasPerk(before) !== hasPerk(after)) later(after, FEATURE_WAIT_MS);
  }

  // ---- Admin web ----------------------------------------------------------------------
  const versionOf = (guild, id) => {
    const version = store.get(guild.id, id);
    if (!version) throw fail("Phiên bản này không còn.", 404);
    return version;
  };
  function view(guild) {
    const state = store.state(guild.id);
    return {
      enhanced: hasPerk(guild),
      auto: state.auto,
      lostAt: state.lostAt,
      snapshotId: state.snapshotId,
      pending: state.lostAt ? pendingRows(guild, state).rows.length : 0,
      last: state.last,
      job: jobs.get(guild.id) || null,
      noteMax: NOTE_MAX,
      versions: store.list(guild.id).map((version) => ({
        id: version.id,
        at: version.at,
        kind: version.kind,
        note: version.note,
        byId: version.byId,
        total: version.roles.length,
        enhanced: version.roles.filter((role) => isEnhanced(role.colors))
          .length,
        changed: diff(guild, version).rows.length,
      })),
    };
  }
  function save(guild, note, by) {
    const text = String(note || "").trim();
    if (text.length > NOTE_MAX) throw fail(`Ghi chú tối đa ${NOTE_MAX} ký tự.`);
    return snapshot(guild, "manual", { note: text || null, by });
  }
  // Chạy nền vì Discord giới hạn tốc độ sửa role; trang web hỏi tiến độ qua view().job.
  function restore(guild, id, roleIds, by) {
    if (jobs.has(guild.id) || checking.has(guild.id))
      throw fail("Đang áp màu, chờ xong rồi thử lại.", 409);
    const version = versionOf(guild, id);
    const wanted = new Set((Array.isArray(roleIds) ? roleIds : []).map(String));
    const rows = diff(guild, version).rows.filter(
      (row) => wanted.has(row.id) && !row.problem,
    );
    if (!rows.length) throw fail("Không có role nào cần áp lại màu.");
    // Giữ màu hiện tại để còn quay lại được.
    snapshot(guild, "before", { by });
    const task = apply(
      guild,
      rows,
      `Áp phiên bản màu #${id} từ admin web bởi ${by}`,
    )
      .then((result) => {
        store.patchState(guild.id, {
          last: {
            at: now(),
            snapshotId: version.id,
            auto: false,
            ...result,
            skipped: 0,
            edited: 0,
          },
        });
        return result;
      })
      .catch((error) => warn("restore role colors", error, guild.id));
    return { rows, task };
  }
  function remove(guild, id) {
    if (store.state(guild.id).snapshotId === Number(id))
      throw fail(
        "Phiên bản này đang chờ áp lại khi có ưu đãi, chưa xóa được.",
        409,
      );
    versionOf(guild, id);
    store.remove(guild.id, id);
  }

  function checkAll() {
    for (const guild of client?.guilds.cache.values() || [])
      check(guild).catch((error) => warn("role color check", error, guild.id));
  }
  function attach(nextClient) {
    client = nextClient;
    client.on(Events.GuildRoleUpdate, onRoleUpdate);
    client.on(Events.GuildUpdate, onGuildUpdate);
    // Chờ một phút sau khi khởi động, rồi định kỳ: bù phần bỏ lỡ lúc bot tắt.
    for (const guild of client.guilds.cache.values())
      later(guild, FEATURE_WAIT_MS);
    interval = setInterval(checkAll, CHECK_MS);
    interval.unref?.();
  }
  function stop() {
    clearInterval(interval);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }
  return {
    attach,
    stop,
    store,
    check,
    onRoleUpdate,
    onGuildUpdate,
    view,
    diff: (guild, id) => diff(guild, versionOf(guild, id)),
    save,
    restore,
    remove,
    setAuto: (guild, on) =>
      store.patchState(guild.id, { auto: on === true }).auto,
    pending: (guild) => pendingRows(guild).rows.length,
  };
}

let shared = null;
function roleColors(options = {}) {
  return (shared ||= createRoleColors({
    db: require("../db").db,
    notify: (guild, text) =>
      require("../booster/service").boosters().notify(guild, text),
    ...options,
  }));
}

module.exports = { createRoleColors, roleColors };
