"use strict";

// Xóa tin hàng loạt: chọn N tin mới nhất của kênh, chờ xác nhận rồi xóa đúng những tin đã chọn.
// Discord chỉ cho xóa hàng loạt tin chưa quá 14 ngày, mỗi lần tối đa 100 tin. Tin cũ hơn phải
// xóa từng tin và bị giới hạn tốc độ chặt, nên có trần riêng, tiến độ và nút dừng.
const { randomBytes } = require("node:crypto");

const MAX_COUNT = 500;
const BATCH = 100;
const PAGE = 100;
const CONFIRM_MS = 5 * 60_000;
const MAX_PENDING = 200;
const MAX_AGE_MS = 14 * 86_400_000;
const MAX_OLD = 100;
const OLD_EACH_MS = 4000; // ước tính, Discord không công bố giới hạn thật
const RUN_MS = 13 * 60_000; // tương tác hết hạn sau 15 phút, dừng trước để còn báo được kết quả
const PROGRESS_MS = 5000;
const UNKNOWN_MESSAGE = 10008;

const sentAt = (id) => Number(BigInt(id) >> 22n) + 1_420_070_400_000;

function createPurge({ now = Date.now, logger = null } = {}) {
  const pending = new Map(); // mã → {userId, channel, ids, expiresAt}
  const running = new Map(); // kênh → {token, userId, stopped}
  let observer = {};

  function sweep() {
    for (const [token, job] of pending)
      if (job.expiresAt <= now()) pending.delete(token);
    while (pending.size >= MAX_PENDING)
      pending.delete(pending.keys().next().value);
  }
  // Tin mới nhất trước. Bỏ qua tin ghim và tin hệ thống không xóa được, đủ trần tin cũ thì dừng.
  async function collect(channel, count) {
    const messages = [];
    const result = { messages, pinned: 0, locked: 0, old: 0, oldCapped: false };
    let before;
    while (messages.length < count) {
      const page = [
        ...(
          await channel.messages.fetch({
            limit: PAGE,
            cache: false,
            ...(before && { before }),
          })
        ).values(),
      ].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
      for (const message of page) {
        if (messages.length >= count) break;
        if (message.pinned) {
          result.pinned++;
          continue;
        }
        if (!message.deletable) {
          result.locked++;
          continue;
        }
        // Chừa thời gian chờ xác nhận để tin không quá hạn giữa chừng.
        if (now() - sentAt(message.id) > MAX_AGE_MS - CONFIRM_MS * 2) {
          if (result.old >= MAX_OLD) {
            result.oldCapped = true;
            return result;
          }
          result.old++;
        }
        messages.push(message);
      }
      if (page.length < PAGE) break;
      before = page.at(-1).id;
    }
    return result;
  }
  async function prepare({ channel, userId, count }) {
    const found = await collect(channel, count);
    if (!found.messages.length) return { ...found, token: null };
    sweep();
    const token = randomBytes(8).toString("hex");
    const expiresAt = now() + CONFIRM_MS;
    pending.set(token, {
      userId,
      channel,
      token,
      ids: found.messages.map((message) => message.id),
      old: found.old,
      expiresAt,
    });
    return { ...found, token, expiresAt };
  }
  // Lấy ra là mất, nên bấm hai lần chỉ xóa một lần.
  function take(token, userId) {
    const job = pending.get(token);
    if (!job || job.userId !== userId) return null;
    pending.delete(token);
    return job.expiresAt > now() ? job : null;
  }
  // Còn đúng một tin và người khác đã xóa trước thì không coi là lỗi.
  async function attempt(work) {
    try {
      await work();
      return true;
    } catch (error) {
      if (error.code !== UNKNOWN_MESSAGE) throw error;
      return false;
    }
  }
  // stopped: "user" (bấm Dừng), "time" (chạy quá lâu) hoặc null.
  async function execute(job, moderator, onProgress = () => {}) {
    const { channel } = job;
    const state = { token: job.token, userId: job.userId, stopped: null };
    const base = {
      guildId: channel.guildId,
      channelId: channel.id,
      moderator,
    };
    const total = job.ids.length;
    let done = 0;
    let failure = null;
    running.set(channel.id, state);
    try {
      const startedAt = now();
      const isNew = (id) => startedAt - sentAt(id) < MAX_AGE_MS - CONFIRM_MS;
      const fresh = job.ids.filter(isNew);
      const old = job.ids.filter((id) => !isNew(id));
      for (let i = 0; i < fresh.length && !state.stopped; i += BATCH) {
        const batch = fresh.slice(i, i + BATCH);
        observer.before?.(base);
        if (await attempt(() => channel.bulkDelete(batch)))
          done += batch.length;
      }
      const oldFrom = now();
      let shownAt = -Infinity;
      for (const [i, id] of old.entries()) {
        if (!state.stopped && now() - startedAt > RUN_MS)
          state.stopped = "time";
        if (state.stopped) break;
        if (now() - shownAt >= PROGRESS_MS) {
          shownAt = now();
          const each = i ? (shownAt - oldFrom) / i : OLD_EACH_MS;
          onProgress({ done, total, leftMs: each * (old.length - i) });
        }
        if (await attempt(() => channel.messages.delete(id))) done++;
      }
    } catch (error) {
      failure = error;
      logger?.warn(
        { code: error.code || error.name, channelId: channel.id },
        "bulk delete failed",
      );
    } finally {
      running.delete(channel.id);
    }
    if (done) observer.after?.({ ...base, count: done });
    return { done, total, failure, stopped: state.stopped };
  }
  function stop(token, userId) {
    for (const state of running.values())
      if (state.token === token && state.userId === userId) {
        state.stopped = "user";
        return true;
      }
    return false;
  }
  return {
    prepare,
    take,
    execute,
    stop,
    isRunning: (channelId) => running.has(channelId),
    cancel: (token, userId) => Boolean(take(token, userId)),
    // Nhật ký server: before để biết ai ra lệnh, after để ghi mod log.
    observe(next) {
      observer = next;
    },
  };
}

let shared = null;
function purge(options) {
  return (shared ||= createPurge(options));
}

module.exports = {
  createPurge,
  purge,
  MAX_COUNT,
  MAX_OLD,
  CONFIRM_MS,
  MAX_AGE_MS,
  OLD_EACH_MS,
  RUN_MS,
};
