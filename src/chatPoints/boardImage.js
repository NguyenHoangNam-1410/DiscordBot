"use strict";

// Ảnh bảng xếp hạng cho /diemchat top. Discord thu ảnh trong embed về tối đa khoảng 400×300
// nên ảnh giữ khổ 4:3, mỗi người một dòng, chữ to và không có chi tiết nhỏ.
const { createCanvas } = require("@napi-rs/canvas");
const {
  fetchAvatar,
  roundedRect,
  strongAccent,
} = require("../services/profileCardService");

const WIDTH = 1000;
const ROW = 69;
const GAP = 6;
const FONT =
  '"Noto Sans", "Noto Color Emoji", "Segoe UI Emoji", "Noto Sans Math", "Noto Sans Symbols 2", "Segoe UI", sans-serif';
const INK = "#f1f3f8";
const MUTED = "#a9b1c1";
const MEDALS = { 1: "#ffd43b", 2: "#d3dae6", 3: "#f0a05a" };
const ACCENT = "#9d7bff";
const number = (value) => Number(value).toLocaleString("vi-VN");

// Ký tự mà mọi font trên máy đều thiếu sẽ ra cùng một ô vuông với ký tự không tồn tại này.
const MISSING = "\u{10fffe}";
const probe = createCanvas(40, 40).getContext("2d", {
  willReadFrequently: true,
});
probe.font = `bold 24px ${FONT}`;
probe.textBaseline = "middle";
function shape(char) {
  probe.clearRect(0, 0, 40, 40);
  probe.fillText(char, 8, 20);
  return Buffer.from(probe.getImageData(0, 0, 40, 40).data).toString("base64");
}
let missingShape = null;
const known = new Map();
function canDraw(char) {
  if (/[\x20-\x7e\u00a0-\u024f\u1e00-\u1eff]/.test(char)) return true;
  if (/[\u200d\ufe0f]/.test(char)) return true; // chỉ nối emoji, không có hình
  if (!known.has(char)) {
    if (known.size > 2_000) known.clear();
    missingShape ||= shape(MISSING);
    known.set(char, shape(char) !== missingShape);
  }
  return known.get(char);
}
// Bỏ ký tự không vẽ được; không còn gì thì dùng username.
function drawable(name, fallback) {
  // Chữ kiểu toán học có dấu tiếng Việt (𝓣𝓾̛̉) không ghép dấu được: đổi về chữ thường.
  const raw = String(name || "");
  const styled = /[\u{1d400}-\u{1d7ff}]\p{M}/u.test(raw);
  const text = [...raw.normalize(styled ? "NFKC" : "NFC")]
    .filter(canDraw)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return /[^\s\u200d\ufe0f]/.test(text) ? text : fallback || "Không rõ tên";
}
const segments = new Intl.Segmenter("vi", { granularity: "grapheme" });
function fit(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  const parts = [...segments.segment(text)].map((item) => item.segment);
  while (
    parts.length > 1 &&
    ctx.measureText(parts.join("") + "…").width > width
  )
    parts.pop();
  return parts.join("").trimEnd() + "…";
}

// Tiến độ từ mốc đã đạt tới mốc kế tiếp; null = server chưa đặt mốc nào.
function progressOf(total, rewards) {
  if (!rewards.length) return null;
  const index = rewards.findIndex((row) => row.points > total);
  if (index < 0) return { ratio: 1, next: null, roleId: rewards.at(-1).roleId };
  const from = index ? rewards[index - 1].points : 0;
  const next = rewards[index];
  return {
    ratio: Math.max(0, (total - from) / (next.points - from)),
    next,
    roleId: next.roleId,
  };
}

// rows: [{ rank, total, name, username, avatarUrl, gone, mine, progress, color }]
async function renderBoard(rows) {
  const avatars = await Promise.all(
    rows.map((row) => fetchAvatar(row.avatarUrl)),
  );
  const canvas = createCanvas(WIDTH, 10 * ROW + 9 * GAP);
  const ctx = canvas.getContext("2d");
  const withProgress = rows.some((row) => row.progress);
  ctx.textBaseline = "middle";
  rows.forEach((row, index) => {
    const top = index * (ROW + GAP);
    const middle = top + ROW / 2 + 1;
    roundedRect(ctx, 1.5, top + 1.5, WIDTH - 3, ROW - 3, 12);
    ctx.fillStyle = row.mine ? "#3d3660" : "#2b2f3a";
    ctx.fill();
    if (row.mine) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
    }

    ctx.textAlign = "center";
    ctx.fillStyle = MEDALS[row.rank] || INK;
    const rank = "#" + row.rank;
    ctx.font = `bold ${rank.length > 4 ? 26 : 32}px ${FONT}`;
    ctx.fillText(rank, 54, middle);

    const name = row.gone ? "Đã rời server" : drawable(row.name, row.username);
    ctx.save();
    ctx.beginPath();
    ctx.arc(132, top + ROW / 2, 25, 0, Math.PI * 2);
    ctx.clip();
    if (avatars[index])
      ctx.drawImage(avatars[index], 107, top + ROW / 2 - 25, 50, 50);
    else {
      ctx.fillStyle = "#4b5163";
      ctx.fillRect(107, top, 50, ROW);
      ctx.fillStyle = INK;
      ctx.font = `bold 26px ${FONT}`;
      const [first] = segments.segment(name);
      ctx.fillText(row.gone ? "–" : first.segment.toUpperCase(), 132, middle);
    }
    ctx.restore();

    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.font = `bold 32px ${FONT}`;
    ctx.fillText(number(row.total), WIDTH - 22, middle);

    ctx.textAlign = "left";
    ctx.fillStyle = row.gone ? MUTED : INK;
    ctx.font = `${row.gone ? "" : "bold "}32px ${FONT}`;
    ctx.fillText(fit(ctx, name, withProgress ? 372 : 600), 174, middle);

    if (!row.progress) return;
    const { ratio, next } = row.progress;
    const [x, width, height] = [566, 130, 14];
    const y = top + (ROW - height) / 2;
    roundedRect(ctx, x, y, width, height, height / 2);
    ctx.fillStyle = "#4b5163";
    ctx.fill();
    if (ratio > 0) {
      roundedRect(
        ctx,
        x,
        y,
        Math.max(height, width * ratio),
        height,
        height / 2,
      );
      ctx.fillStyle = row.color ? strongAccent(row.color) : ACCENT;
      ctx.fill();
    }
    ctx.fillStyle = MUTED;
    ctx.font = `bold 25px ${FONT}`;
    // Làm tròn xuống: chưa đạt mốc thì không bao giờ hiện 100%.
    ctx.fillText(
      next ? Math.floor(ratio * 100) + "%" : "MAX",
      x + width + 10,
      middle,
    );
  });
  return canvas.encode("png");
}

module.exports = { renderBoard, progressOf, drawable };
