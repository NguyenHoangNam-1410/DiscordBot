"use strict";

// So khớp từ cấm và đếm spam. Thuần JS, không gọi Discord, để dễ kiểm thử.

const fold = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
// Chữ thường, mọi ký tự không phải chữ/số thành một khoảng trắng, có đệm hai đầu.
// keepAt: giữ "@" làm một phần của từ, để luật kiểu "@here" chỉ khớp lời nhắc thật.
const words = (text, keepAt = false) =>
  ` ${text
    .normalize("NFC")
    .toLowerCase()
    .replace(keepAt ? /[^\p{L}\p{N}@]+/gu : /[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
const hasMarks = (text) => fold(text) !== text;

// Mục từ cấm:
//   "từ"   → khớp nguyên từ/cụm từ.   "từ*" → từ bắt đầu bằng.   "*từ" → kết thúc bằng.   "*từ*" → chứa.
// Mục không dấu ("dit") khớp cả chữ có dấu để chặn lách luật; mục có dấu ("địt") chỉ khớp đúng dấu,
// tránh bắt nhầm từ thường (ví dụ "đi").
function compileWords(list) {
  const entries = [];
  for (const raw of list) {
    const left = raw.startsWith("*"),
      right = raw.endsWith("*") && raw.length > 1;
    const at = raw.includes("@");
    const core = words(raw.replace(/^\*+|\*+$/g, ""), at).trim();
    if (!core) continue;
    entries.push({
      raw,
      needle: `${left ? "" : " "}${core}${right ? "" : " "}`,
      folded: !hasMarks(core),
      at,
    });
  }
  return function match(content) {
    if (!content || !entries.length) return null;
    // Mục có "@" so với bản giữ "@"; mục thường so với bản bỏ "@" như trước.
    const cache = {};
    const text = (at, folded) => {
      const key = `${at}${folded}`;
      if (cache[key] === undefined) {
        const base = (cache[`${at}false`] ??= words(content, at));
        cache[key] = folded ? fold(base) : base;
      }
      return cache[key];
    };
    for (const entry of entries) {
      const haystack = text(entry.at, entry.folded);
      if (haystack.includes(entry.needle)) return entry.raw;
    }
    return null;
  };
}

// Khóa nội dung để so tin giống nhau: bỏ hoa/thường và khoảng trắng thừa; tin chỉ có file thì theo tên file.
function contentKey(content, attachments = []) {
  const text = String(content || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (text) return text.length >= 2 ? text : null;
  return attachments.length ? `files:${attachments.join("|")}` : null;
}

// Nhớ vài tin gần nhất của mỗi người; đủ "threshold" kênh khác nhau trong "windowMs" thì báo spam.
function createSpamTracker({
  now = Date.now,
  perUser = 20,
  maxUsers = 10_000,
} = {}) {
  const users = new Map();
  function record({
    guildId,
    userId,
    key,
    channelId,
    messageId,
    windowMs,
    threshold,
  }) {
    if (!key) return null;
    const id = `${guildId}:${userId}`;
    const at = now();
    const list = (users.get(id) || []).filter(
      (item) => at - item.at <= windowMs,
    );
    list.push({ key, channelId, messageId, at });
    if (list.length > perUser) list.splice(0, list.length - perUser);
    users.delete(id);
    if (users.size >= maxUsers) users.delete(users.keys().next().value);
    users.set(id, list);
    const same = list.filter((item) => item.key === key);
    if (new Set(same.map((item) => item.channelId)).size < threshold)
      return null;
    // Đã xử lý: quên các tin này để không phạt lặp lại.
    users.set(
      id,
      list.filter((item) => item.key !== key),
    );
    return same.map(({ channelId: channel, messageId: message }) => ({
      channelId: channel,
      messageId: message,
    }));
  }
  function sweep(maxAgeMs = 10 * 60_000) {
    const at = now();
    for (const [id, list] of users) {
      const fresh = list.filter((item) => at - item.at <= maxAgeMs);
      if (fresh.length) users.set(id, fresh);
      else users.delete(id);
    }
  }
  return { record, sweep, size: () => users.size };
}

module.exports = { compileWords, contentKey, createSpamTracker, fold };
