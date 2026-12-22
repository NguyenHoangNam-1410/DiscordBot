"use strict";

// Nhập điểm từ Tatsu theo từng bước: đọc bảng điểm (chạy nền) → xem trước → nhập.
// Bản vừa đọc giữ trong RAM ít phút để số xem trước đúng bằng số được nhập.
const { fail } = require("./store");

const SNAPSHOT_MS = 15 * 60_000;
const PREVIEW_ROWS = 10;

function createTatsuFlow({ store, apiKey, fetchRankings, now, logger = null }) {
  const states = new Map(); // guildId → { reading, count, error, at, rows }

  function snapshot(guildId) {
    const state = states.get(guildId);
    if (!state?.rows || now() - state.at > SNAPSHOT_MS) return null;
    return state;
  }
  // Trả về promise đọc xong; trang admin không chờ mà hỏi lại bằng status().
  function read(guild) {
    const key = apiKey();
    if (!key)
      throw fail(
        "Chưa có TATSU_API_KEY trong .env của bot. Thêm khóa rồi khởi động lại bot.",
      );
    if (states.get(guild.id)?.reading)
      throw fail("Đang đọc bảng điểm Tatsu, chờ xong rồi thử lại.");
    const state = { reading: true, count: 0, error: null, at: 0, rows: null };
    states.set(guild.id, state);
    return (async () => {
      try {
        const rows = await fetchRankings({
          key,
          guildId: guild.id,
          onPage: (count) => (state.count = count),
        });
        if (!rows.length) throw new Error("Tatsu trả về bảng điểm trống.");
        Object.assign(state, { rows, count: rows.length, at: now() });
      } catch (error) {
        state.error = error.message;
        logger?.warn(
          { guildId: guild.id, err: error.message },
          "tatsu rankings read failed",
        );
      } finally {
        state.reading = false;
      }
    })();
  }

  // Điểm sẽ đổi thế nào nếu nhập bản vừa đọc. plain: thay hẳn; keep: giữ điểm voice và phần admin.
  function preview(guildId, rows) {
    const mine = new Map(store.rows(guildId).map((row) => [row.userId, row]));
    const score = new Map(rows.map((row) => [row.userId, row.score]));
    const totals = () => ({ total: 0, lower: 0, lost: 0 });
    const out = { plain: totals(), keep: totals() };
    let added = 0;
    let extra = 0;
    const next = (userId) => {
      const base = score.get(userId) || 0;
      return {
        plain: base,
        keep: Math.max(0, base + store.extraOf(mine.get(userId))),
      };
    };
    for (const userId of new Set([...score.keys(), ...mine.keys()])) {
      const before = mine.get(userId)?.total || 0;
      if (!before && score.get(userId)) added++;
      extra += store.extraOf(mine.get(userId));
      const after = next(userId);
      for (const mode of ["plain", "keep"]) {
        out[mode].total += after[mode];
        if (after[mode] >= before) continue;
        out[mode].lower++;
        out[mode].lost += before - after[mode];
      }
    }
    return {
      ...out,
      added,
      extra,
      rows: rows.slice(0, PREVIEW_ROWS).map(({ userId }) => ({
        userId,
        before: mine.get(userId)?.total || 0,
        ...next(userId),
      })),
    };
  }
  // So điểm tăng thêm từ lần nhập gần nhất ở Tatsu và ở bot, để chỉnh mức điểm cho khớp.
  function compare(guildId, rows) {
    const since = store.summary(guildId).lastImport?.at;
    if (!since) return null;
    const mine = new Map(store.rows(guildId).map((row) => [row.userId, row]));
    let tatsu = 0;
    let bot = 0;
    let people = 0;
    for (const { userId, score } of rows) {
      const row = mine.get(userId);
      const gained = Math.max(0, score - (row?.imported || 0));
      const earned = row?.earned || 0;
      if (gained || earned) people++;
      tatsu += gained;
      bot += earned;
    }
    return { since, tatsu, bot, people };
  }
  function status(guildId) {
    const state = states.get(guildId);
    const ready = snapshot(guildId);
    const undoAt = store.backupAt(guildId);
    return {
      hasKey: Boolean(apiKey()),
      reading: Boolean(state?.reading),
      count: state?.count || 0,
      error: state?.error || null,
      lastImport: store.summary(guildId).lastImport,
      snapshot: ready && {
        at: ready.at,
        expiresAt: ready.at + SNAPSHOT_MS,
        people: ready.rows.length,
        preview: preview(guildId, ready.rows),
        compare: compare(guildId, ready.rows),
      },
      // earned: điểm chat bot cộng từ lần nhập đó, hoàn tác thì mất.
      undo: undoAt && { at: undoAt, earned: store.summary(guildId).earned },
    };
  }
  // at: thời điểm của bản admin đã xem trước, để không nhập nhầm bản khác.
  function importNow(guild, { keep, at }, adminId) {
    const ready = snapshot(guild.id);
    if (!ready || ready.at !== Number(at))
      throw fail("Bản xem trước đã hết hạn. Đọc lại bảng điểm Tatsu.");
    store.importRows(guild.id, ready.rows, { keep: Boolean(keep), adminId });
    states.delete(guild.id);
    return ready.rows.length;
  }
  function undo(guild, adminId) {
    const people = store.undoImport(guild.id, adminId);
    states.delete(guild.id);
    return people;
  }

  return { read, status, importNow, undo };
}

module.exports = { createTatsuFlow };
