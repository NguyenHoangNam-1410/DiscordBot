"use strict";

// Khung vẽ bảng xếp hạng dạng ảnh, dùng chung cho /diemchat top và /thongke emoji|sticker. Discord thu ảnh trong embed về tối đa khoảng 400×300
// nên ảnh giữ khổ 4:3, mỗi mục một dòng, chữ to và không có chi tiết nhỏ.
const { createCanvas } = require("@napi-rs/canvas");
const { roundedRect, strongAccent, mix } = require("./profileCardService");

const WIDTH = 1000;
const ROW = 69;
const GAP = 6;
const FONT =
  '"Noto Sans", "Noto Color Emoji", "Segoe UI Emoji", "Noto Sans Math", "Noto Sans Symbols 2", "Segoe UI", sans-serif';
const BASE = "#2b2f3a";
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

const ICON = 50;
const ICON_LEFT = 107;

// rows: [{ rank, name, value, icon, square, emoji, letter, ratio, color, mine, muted, note }]
// icon: ảnh đã tải · square: không cắt tròn · emoji: vẽ ký tự emoji · letter: chữ thay ảnh
// ratio: phần nền tô màu (0–1) · note: chữ mờ sau tên
async function renderRankBoard(rows, { slots = 10 } = {}) {
  const canvas = createCanvas(WIDTH, slots * ROW + (slots - 1) * GAP);
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "middle";
  rows.forEach((row, index) => {
    const top = index * (ROW + GAP);
    const middle = top + ROW / 2 + 1;
    // Nền tô màu đủ tối để chữ luôn dễ đọc.
    ctx.save();
    roundedRect(ctx, 1.5, top + 1.5, WIDTH - 3, ROW - 3, 12);
    ctx.clip();
    ctx.fillStyle = BASE;
    ctx.fillRect(0, top, WIDTH, ROW);
    if (row.ratio > 0) {
      ctx.fillStyle = mix(BASE, strongAccent(row.color || ACCENT), 0.23);
      ctx.fillRect(0, top, WIDTH * row.ratio, ROW);
    }
    ctx.restore();
    if (row.mine) {
      roundedRect(ctx, 2, top + 2, WIDTH - 4, ROW - 4, 12);
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    ctx.textAlign = "center";
    ctx.fillStyle = MEDALS[row.medal === false ? 0 : row.rank] || INK;
    const rank = "#" + row.rank;
    ctx.font = `bold ${rank.length > 4 ? 26 : 32}px ${FONT}`;
    ctx.fillText(rank, 54, middle);

    ctx.save();
    if (row.square && row.icon) {
      // Giữ tỉ lệ ảnh gốc.
      const scale = ICON / Math.max(row.icon.width, row.icon.height);
      const [w, h] = [row.icon.width * scale, row.icon.height * scale];
      ctx.drawImage(row.icon, 132 - w / 2, top + ROW / 2 - h / 2, w, h);
    } else if (row.emoji) {
      ctx.fillStyle = INK;
      ctx.font = `42px ${FONT}`;
      ctx.fillText(row.emoji, 132, middle + 1);
    } else {
      ctx.beginPath();
      ctx.arc(132, top + ROW / 2, ICON / 2, 0, Math.PI * 2);
      ctx.clip();
      if (row.icon)
        ctx.drawImage(
          row.icon,
          ICON_LEFT,
          top + ROW / 2 - ICON / 2,
          ICON,
          ICON,
        );
      else {
        ctx.fillStyle = "#4b5163";
        ctx.fillRect(ICON_LEFT, top, ICON, ROW);
        ctx.fillStyle = INK;
        ctx.font = `bold 26px ${FONT}`;
        const [first] = segments.segment(row.name);
        ctx.fillText(row.letter || first.segment.toUpperCase(), 132, middle);
      }
    }
    ctx.restore();

    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.font = `bold 32px ${FONT}`;
    ctx.fillText(number(row.value), WIDTH - 22, middle);

    ctx.textAlign = "left";
    ctx.fillStyle = row.muted ? MUTED : INK;
    ctx.font = `${row.muted ? "" : "bold "}32px ${FONT}`;
    const name = fit(ctx, row.name, row.note ? 430 : 600);
    ctx.fillText(name, 174, middle);
    if (row.note) {
      const after = 174 + ctx.measureText(name).width + 14;
      ctx.fillStyle = MUTED;
      ctx.font = `26px ${FONT}`;
      ctx.fillText(row.note, after, middle);
    }
  });
  return canvas.encode("png");
}

module.exports = { renderRankBoard, drawable };
