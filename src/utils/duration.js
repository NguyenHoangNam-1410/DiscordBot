"use strict";

// Thời lượng dạng "3Y", "2h10m", "2h 10m", "1M 2d 3h".
// Đơn vị: Y năm, M tháng, d ngày, h giờ, m phút, s giây. Phải theo đúng thứ tự từ lớn tới nhỏ,
// mỗi đơn vị tối đa một lần: "10m 2h" hay "10m2h" bị từ chối.
const UNITS = ["Y", "M", "d", "h", "m", "s"];
const LABELS = {
  Y: "năm",
  M: "tháng",
  d: "ngày",
  h: "giờ",
  m: "phút",
  s: "giây",
};
const LIMITS = {
  Y: 100,
  M: 1200,
  d: 36500,
  h: 876000,
  m: 52560000,
  s: 3153600000,
};
const TOKEN = /^(?:\d+[YMdhms])+$/;
const PART = /(\d+)([YMdhms])/g;

class DurationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function parseDuration(input) {
  const text = String(input ?? "").trim();
  if (!text) throw new DurationError("EMPTY", "Chưa nhập thời gian.");
  const tokens = text.split(/\s+/);
  if (!tokens.every((token) => TOKEN.test(token)))
    throw new DurationError(
      "FORMAT",
      "Thời gian không hợp lệ. Dùng Y (năm), M (tháng), d, h, m, s, ví dụ `2h10m`, `2h 10m`, `3Y`.",
    );
  const parts = {};
  let last = -1;
  for (const [, value, unit] of tokens.join("").matchAll(PART)) {
    const index = UNITS.indexOf(unit);
    if (index <= last)
      throw new DurationError(
        "ORDER",
        "Thời gian phải viết từ đơn vị lớn tới nhỏ, mỗi đơn vị một lần (ví dụ `2h10m`, không phải `10m2h`).",
      );
    const amount = Number(value);
    if (!Number.isSafeInteger(amount) || amount > LIMITS[unit])
      throw new DurationError("RANGE", "Thời gian quá lớn.");
    parts[unit] = amount;
    last = index;
  }
  if (!Object.values(parts).some(Boolean))
    throw new DurationError("ZERO", "Thời gian phải lớn hơn 0.");
  return parts;
}

// Năm/tháng cộng theo lịch (UTC); ngày/giờ/phút/giây cộng theo mili giây.
function addDuration(from, parts) {
  const date = new Date(from);
  if (parts.Y) date.setUTCFullYear(date.getUTCFullYear() + parts.Y);
  if (parts.M) date.setUTCMonth(date.getUTCMonth() + parts.M);
  const ms =
    (parts.d || 0) * 86_400_000 +
    (parts.h || 0) * 3_600_000 +
    (parts.m || 0) * 60_000 +
    (parts.s || 0) * 1000;
  return date.getTime() + ms;
}

function formatDuration(parts) {
  return UNITS.filter((unit) => parts[unit])
    .map((unit) => `${parts[unit]} ${LABELS[unit]}`)
    .join(" ");
}

// Dùng khi tách tham số: token có thể là một phần của thời lượng.
const looksLikeDuration = (token) => TOKEN.test(String(token));

module.exports = {
  UNITS,
  DurationError,
  parseDuration,
  addDuration,
  formatDuration,
  looksLikeDuration,
};
