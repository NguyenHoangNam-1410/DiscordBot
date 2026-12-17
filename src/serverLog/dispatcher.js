"use strict";

// Gom log theo kênh nhận rồi gửi theo lô: tối đa 10 embed / tin, ≤ 6000 ký tự / tin,
// tối đa MAX_SENDS tin mỗi lần xả để không vượt giới hạn ~5 tin / 5 giây của một kênh.
const MAX_EMBEDS = 10;
const MAX_CHARS = 5800;
const MAX_SENDS = 3;

function embedSize(embed) {
  let size =
    (embed.title || "").length +
    (embed.description || "").length +
    (embed.footer?.text || "").length +
    (embed.author?.name || "").length;
  for (const field of embed.fields || [])
    size += field.name.length + field.value.length;
  return size;
}

function createDispatcher({
  resolveChannel,
  send,
  explain = () => undefined,
  logger = null,
  flushMs = 2500,
  maxQueue = 100,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const queues = new Map();
  let stopped = false;

  function queueOf(channelId) {
    let queue = queues.get(channelId);
    if (!queue) {
      queue = { items: [], dropped: 0, timer: null, busy: false };
      queues.set(channelId, queue);
    }
    return queue;
  }
  function arm(channelId, queue) {
    if (queue.timer || stopped) return;
    queue.timer = setTimer(() => {
      queue.timer = null;
      flush(channelId).catch(() => {});
    }, flushMs);
    queue.timer?.unref?.();
  }
  // item: { embed, file? } — file = { name, data } gửi kèm riêng một tin.
  function enqueue(channelId, item) {
    if (!channelId || stopped) return false;
    const queue = queueOf(String(channelId));
    if (queue.items.length >= maxQueue) {
      queue.dropped++;
      return false;
    }
    queue.items.push(item);
    arm(String(channelId), queue);
    return true;
  }
  function nextBatch(queue) {
    const first = queue.items[0];
    if (first.file) {
      queue.items.shift();
      return { embeds: [first.embed], files: [first.file] };
    }
    const embeds = [];
    let size = 0;
    while (queue.items.length && embeds.length < MAX_EMBEDS) {
      const item = queue.items[0];
      if (item.file) break;
      const next = embedSize(item.embed);
      if (embeds.length && size + next > MAX_CHARS) break;
      embeds.push(queue.items.shift().embed);
      size += next;
    }
    return { embeds, files: [] };
  }
  async function flush(channelId) {
    const queue = queues.get(channelId);
    if (!queue || queue.busy) return;
    queue.busy = true;
    try {
      const channel = await resolveChannel(channelId);
      if (!channel) {
        logger?.warn({ channelId }, "server log channel unavailable");
        queue.items.length = 0;
        queue.dropped = 0;
        return;
      }
      for (let sends = 0; sends < MAX_SENDS && queue.items.length; sends++) {
        const batch = nextBatch(queue);
        if (!queue.items.length && queue.dropped) {
          const text = `⚠️ Quá nhiều sự kiện cùng lúc, đã bỏ qua ${queue.dropped} sự kiện.`;
          if (batch.embeds.length < MAX_EMBEDS && !batch.files.length)
            batch.embeds.push({ description: text, color: 0x99aab5 });
          else
            queue.items.push({ embed: { description: text, color: 0x99aab5 } });
          queue.dropped = 0;
        }
        try {
          await send(channel, {
            embeds: batch.embeds,
            files: batch.files.map((file) => ({
              attachment: Buffer.from(file.data, "utf8"),
              name: file.name,
            })),
            allowedMentions: { parse: [] },
          });
        } catch (error) {
          logger?.warn(
            {
              channelId,
              code: error.code || error.name,
              missing: error.code === 50013 ? explain(channel) : undefined,
            },
            "could not send server log",
          );
          // Không gửi được (mất quyền, kênh bị xóa…): bỏ lô này, không thử lại liên tục.
          if (
            error.code === 10003 ||
            error.code === 50001 ||
            error.code === 50013
          )
            queue.items.length = 0;
        }
      }
    } finally {
      queue.busy = false;
      if (queue.items.length) arm(channelId, queue);
      else if (!queue.timer) queues.delete(channelId);
    }
  }
  async function flushAll() {
    await Promise.all([...queues.keys()].map((id) => flush(id)));
  }
  function stop() {
    stopped = true;
    for (const queue of queues.values()) clearTimer(queue.timer);
  }
  const pending = () =>
    [...queues.values()].reduce((sum, queue) => sum + queue.items.length, 0);
  return { enqueue, flush, flushAll, stop, pending };
}

module.exports = { createDispatcher, embedSize, MAX_EMBEDS };
