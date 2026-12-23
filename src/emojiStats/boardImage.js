"use strict";

// Ảnh bảng xếp hạng cho /thongke emoji và /thongke sticker.
const { fetchAvatar } = require("../services/profileCardService");
const { renderRankBoard, drawable } = require("../services/rankBoardImage");
const shortcodes = require("../discordEmojiMap");

const plain = (text) =>
  String(text).replace(/\uFE0F|[\u{1F3FB}-\u{1F3FF}]/gu, "");
let names = null;
// 😂 → "joy". Emoji Unicode trong ảnh cần có tên để đọc được cả khi máy chủ thiếu font emoji.
function unicodeName(emoji) {
  if (!names) {
    names = new Map();
    for (const [code, value] of Object.entries(shortcodes))
      // Bỏ ":+1:", ":-1:": trong bảng xếp hạng dễ nhầm với con số.
      if (
        /^:[a-z]/.test(code) &&
        !value.startsWith("<") &&
        !names.has(plain(value))
      )
        names.set(plain(value), code.slice(1, -1));
  }
  const flag = [...emoji].map((char) => char.codePointAt(0) - 0x1f1e6);
  if (flag.length === 2 && flag.every((n) => n >= 0 && n < 26))
    return "flag_" + flag.map((n) => String.fromCharCode(97 + n)).join("");
  return names.get(plain(emoji)) || null;
}
const nameOf = (item) =>
  item.key.startsWith("u:")
    ? unicodeName(item.name) || "emoji"
    : drawable(item.name, "Không rõ tên");
const isOutside = (item) => !item.server && !item.key.startsWith("u:");

// Ảnh tĩnh là đủ: bảng không chuyển động.
const imageUrl = (item) => {
  if (!item.url) return null;
  if (item.key.startsWith("c:")) return item.url.replace(".gif?", ".png?");
  // Discord chỉ phục vụ sticker GIF ở tên miền media.
  return item.url.includes(".gif?")
    ? item.url.replace("cdn.discordapp.com", "media.discordapp.net")
    : item.url;
};

// items: dòng của trang; first: hạng của dòng đầu; max: lượt cao nhất (đầy thanh nền).
async function renderEmojiBoard(items, { first, max, medals, slots }) {
  const icons = await Promise.all(
    items.map((item) => fetchAvatar(imageUrl(item)).catch(() => null)),
  );
  return renderRankBoard(
    items.map((item, index) => {
      // Ký tự đơn như ❤ cần FE0F để ra bản màu.
      const glyph = item.key.startsWith("u:")
        ? [...item.name].length === 1
          ? item.name + "\uFE0F"
          : item.name
        : null;
      return {
        rank: first + index,
        medal: medals,
        name: nameOf(item),
        value: item.uses,
        icon: icons[index],
        square: true,
        emoji: glyph && drawable(glyph, "") !== "Không rõ tên" ? glyph : null,
        ratio: max ? item.uses / max : 0,
        note: isOutside(item) ? "ngoài server" : null,
      };
    }),
    { slots },
  );
}

module.exports = { renderEmojiBoard, nameOf, isOutside };
