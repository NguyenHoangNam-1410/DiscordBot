"use strict";

// Ảnh mã xác minh, vẽ bằng font đóng gói kèm bot nên máy chủ nào cũng giống nhau.
const { randomInt } = require("node:crypto");
const { createCanvas } = require("@napi-rs/canvas");
const { FONT_FAMILY } = require("../services/profileCardService");

// Bỏ các ký tự dễ nhìn nhầm: 0/O, 1/I/J/L, 2/Z, 5/S, 6/G, 8/B, U/V.
const ALPHABET = "ACDEFHKMNPQRTVWXY3479";
const LENGTH = 5;
const WIDTH = 440;
const HEIGHT = 150;
const COLORS = ["#1f3a93", "#8e2443", "#1e6b45", "#5b2a86", "#8a4b08"];

const between = (min, max) => min + (randomInt(10_001) / 10_000) * (max - min);
const pick = (list) => list[randomInt(list.length)];
const newCode = () =>
  Array.from({ length: LENGTH }, () => pick(ALPHABET)).join("");
// So khớp không phân biệt hoa thường, bỏ khoảng trắng gõ thừa.
const sameCode = (code, typed) =>
  String(typed || "")
    .replace(/\s+/g, "")
    .toUpperCase() === code;

function drawCaptcha(code) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f2f4f8";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (let i = 0; i < 260; i++) {
    ctx.globalAlpha = between(0.15, 0.45);
    ctx.fillStyle = pick(COLORS);
    ctx.fillRect(between(0, WIDTH), between(0, HEIGHT), 3, 3);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const step = (WIDTH - 60) / code.length;
  [...code].forEach((letter, index) => {
    ctx.save();
    ctx.translate(
      30 + step * (index + 0.5) + between(-8, 8),
      HEIGHT / 2 + between(-16, 16),
    );
    ctx.rotate(between(-0.3, 0.3));
    ctx.transform(1, between(-0.15, 0.15), between(-0.15, 0.15), 1, 0, 0);
    ctx.font = `bold ${Math.round(between(66, 84))}px ${FONT_FAMILY}`;
    ctx.fillStyle = pick(COLORS);
    ctx.fillText(letter, 0, 0);
    ctx.restore();
  });
  // Nét cong cùng màu chữ, cắt ngang cả dòng để máy khó tách từng chữ.
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = pick(COLORS);
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = between(2, 4);
    ctx.beginPath();
    ctx.moveTo(0, between(20, HEIGHT - 20));
    ctx.bezierCurveTo(
      WIDTH * 0.3,
      between(0, HEIGHT),
      WIDTH * 0.7,
      between(0, HEIGHT),
      WIDTH,
      between(20, HEIGHT - 20),
    );
    ctx.stroke();
  }
  return canvas.toBuffer("image/png");
}

module.exports = { ALPHABET, LENGTH, newCode, sameCode, drawCaptcha };
