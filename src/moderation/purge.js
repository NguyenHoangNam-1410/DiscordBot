"use strict";

// Xóa tin hàng loạt: chọn N tin mới nhất của kênh, chờ xác nhận rồi xóa đúng những tin đã chọn.
// Discord chỉ cho xóa hàng loạt tin chưa quá 14 ngày, mỗi lần tối đa 100 tin.
const { randomBytes } = require("node:crypto");

const MAX_COUNT = 500;
const BATCH = 100;
const PAGE = 100;
const CONFIRM_MS = 5 * 60_000;
const MAX_PENDING = 200;
const MAX_AGE_MS = 14 * 86_400_000;
const UNKNOWN_MESSAGE = 10008;

const sentAt = (id) => Number(BigInt(id) >> 22n) + 1_420_070_400_000;

function createPurge({ now = Date.now, logger = null } = {}) {
  const pending = new Map(); // mã → {userId, channel, ids, expiresAt}
  let observer = {};

  function sweep() {
    for (const [token, job] of pending)
      if (job.expiresAt <= now()) pending.delete(token);
    while (pending.size >= MAX_PENDING)
      pending.delete(pending.keys().next().value);
  }
  // Tin mới nhất trước. Bỏ qua tin ghim và tin hệ thống không xóa được, gặp tin quá 14 ngày thì dừng.
  async function collect(channel, count) {
    const messages = [];
    const result = { messages, pinned: 0, locked: 0, tooOld: false };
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
        // Chừa thời gian chờ xác nhận để tin không quá hạn giữa chừng.
        if (now() - sentAt(message.id) > MAX_AGE_MS - CONFIRM_MS * 2) {
          result.tooOld = true;
          return result;
        }
        if (message.pinned) result.pinned++;
        else if (!message.deletable) result.locked++;
        else messages.push(message);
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
      ids: found.messages.map((message) => message.id),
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
  async function execute(job, moderator) {
    const { channel } = job;
    const ids = job.ids.filter((id) => now() - sentAt(id) < MAX_AGE_MS);
    const base = {
      guildId: channel.guildId,
      channelId: channel.id,
      moderator,
    };
    let done = 0;
    let failure = null;
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const batch = ids.slice(i, i + BATCH);
        observer.before?.(base);
        try {
          await channel.bulkDelete(batch);
          done += batch.length;
        } catch (error) {
          // Còn đúng một tin và người khác đã xóa trước.
          if (error.code !== UNKNOWN_MESSAGE) throw error;
        }
      }
    } catch (error) {
      failure = error;
      logger?.warn(
        { code: error.code || error.name, channelId: channel.id },
        "bulk delete failed",
      );
    }
    if (done) observer.after?.({ ...base, count: done });
    return { done, total: job.ids.length, failure };
  }
  return {
    prepare,
    take,
    execute,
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

module.exports = { createPurge, purge, MAX_COUNT, CONFIRM_MS, MAX_AGE_MS };
