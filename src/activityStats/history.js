"use strict";

// Lấy tổng số tin nhắn mỗi ngày trước khi bot bắt đầu ghi, qua API tìm kiếm của Discord.
// Chỉ có tổng của cả server và là số gần đúng: không biết ai chat, kênh nào, giờ nào.
const { MessageSearchAuthorType, RESTJSONErrorCodes } = require("discord.js");
const { vnDay, addDays, RETENTION_DAYS, HOUR_MS } = require("./store");

const DISCORD_EPOCH = 1_420_070_400_000n;
const GAP_MS = 1_000; // nghỉ giữa hai lần hỏi để không dồn API
const TIMEOUT_MS = 120_000;
const startOf = (day) => Date.parse(`${day}T00:00:00Z`) - 7 * HOUR_MS;
const idAt = (ms) => (BigInt(ms) - DISCORD_EPOCH) << 22n;
const NOT_READY =
  "Discord đang lập chỉ mục tìm kiếm cho server. Hãy thử lại sau.";

function createMessageHistory({
  store,
  now = Date.now,
  gapMs = GAP_MS,
  timeoutMs = TIMEOUT_MS,
  onError = () => {},
}) {
  const jobs = new Map(); // guildId → {running, done, total, error, stop, finished}

  // Các ngày chưa có số, mới nhất trước.
  function missing(guild) {
    const today = vnDay(now());
    const before = store.firstDay(guild.id) || today;
    const oldest = addDays(today, -(RETENTION_DAYS - 1));
    const created = guild.createdTimestamp
      ? vnDay(guild.createdTimestamp)
      : oldest;
    const from = created > oldest ? created : oldest;
    const known = new Set(
      store.pastMessages(guild.id, from, before).map((row) => row.day),
    );
    const days = [];
    for (let day = addDays(before, -1); day >= from; day = addDays(day, -1))
      if (!known.has(day)) days.push(day);
    return days;
  }
  async function count(guild, day, stop) {
    const result = await guild.searchMessages({
      authorTypes: [MessageSearchAuthorType.User],
      minId: String(idAt(startOf(day)) - 1n),
      maxId: String(idAt(startOf(addDays(day, 1)))),
      includeNsfw: true,
      limit: 1,
      cache: false,
      signal: AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]),
    });
    // Đang lập chỉ mục thì tổng còn thiếu: không lưu số sai.
    if (result.doingDeepHistoricalIndex) throw new Error(NOT_READY);
    return result.totalResults;
  }
  function explain(error) {
    if (
      [
        RESTJSONErrorCodes.MissingPermissions,
        RESTJSONErrorCodes.MissingAccess,
      ].includes(error?.code)
    )
      return "Bot thiếu quyền Đọc lịch sử tin nhắn.";
    if (
      error?.message === NOT_READY ||
      ["AbortError", "TimeoutError"].includes(error?.name)
    )
      return NOT_READY;
    return "Không lấy được số liệu từ Discord. Hãy thử lại sau.";
  }
  async function run(guild, days, job, stop) {
    try {
      for (const day of days) {
        store.savePastMessages(guild.id, day, await count(guild, day, stop));
        job.done++;
        if (stop.aborted) return;
        if (job.done < days.length)
          await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
    } catch (error) {
      if (stop.aborted) return;
      onError(error);
      job.error = explain(error);
    } finally {
      job.running = false;
    }
  }
  // Chạy nền; dừng giữa chừng thì lần sau lấy tiếp những ngày còn thiếu.
  function start(guild) {
    if (jobs.get(guild.id)?.running) return;
    const days = missing(guild);
    if (!days.length) return;
    const stopper = new AbortController();
    const job = { running: true, done: 0, total: days.length, error: null };
    job.stop = () => stopper.abort();
    jobs.set(guild.id, job);
    job.finished = run(guild, days, job, stopper.signal);
  }
  function view(guild) {
    const job = jobs.get(guild.id);
    return {
      missing: missing(guild).length,
      running: Boolean(job?.running),
      done: job?.done || 0,
      total: job?.total || 0,
      error: job?.error || null,
    };
  }
  return {
    start,
    view,
    finished: (guildId) => jobs.get(guildId)?.finished,
    stop() {
      for (const job of jobs.values()) job.stop();
    },
  };
}

module.exports = { createMessageHistory };
