"use strict";

// Ảnh banner của Thông báo và Reaction role: admin web gửi lên dạng base64, bot đính kèm vào tin.
const { createHash } = require("node:crypto");
const { fail } = require("./post");

const MAX_BYTES = 3 * 1024 * 1024;
// base64 dài hơn ảnh 4/3, cộng phần chữ của tin.
const MAX_BODY = Math.ceil((MAX_BYTES * 4) / 3) + 64 * 1024;

// Nhận loại ảnh theo nội dung file, không tin tên hay loại do trình duyệt khai.
function imageType(data) {
  const ascii = (start, end) => data.toString("latin1", start, end);
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (ascii(0, 3) === "\xff\xd8\xff") return "jpg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}
const MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

// value: chuỗi base64; trống = không có banner.
function parseBanner(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw fail("Ảnh banner không hợp lệ.");
  const data = Buffer.from(value, "base64");
  if (data.length > MAX_BYTES)
    throw fail(`Ảnh banner tối đa ${MAX_BYTES / 1024 / 1024} MB.`);
  const type = imageType(data);
  if (!type) throw fail("Banner phải là ảnh PNG, JPG, WebP hoặc GIF.");
  return {
    type,
    data,
    hash: createHash("sha256").update(data).digest("hex").slice(0, 12),
  };
}
const fileName = (banner) => `banner.${banner.type}`;
const bannerFile = (banner) => ({
  attachment: banner.data,
  name: fileName(banner),
});
const bannerImage = (banner) => ({ url: `attachment://${fileName(banner)}` });

module.exports = {
  MAX_BYTES,
  MAX_BODY,
  MIME,
  parseBanner,
  bannerFile,
  bannerImage,
};
