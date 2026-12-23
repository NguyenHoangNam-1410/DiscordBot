"use strict";

// Giữ design system của admin web nhất quán: mọi var() phải có định nghĩa,
// màu viết thẳng chỉ nằm trong khối khai báo token (--tên: giá trị).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs
  .readFileSync(
    path.join(__dirname, "../src/webGames/public/admin/style.css"),
    "utf8",
  )
  .replace(/\/\*[\s\S]*?\*\//g, "");
const defined = new Set(
  [...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]),
);
// Biến gán lúc chạy bằng JS (element.style.setProperty) nên không có trong CSS.
const RUNTIME = new Set(["--role", "--step"]);
const undefinedVars = new Set();
const fallbacks = new Set();
for (const [, name, fallback] of css.matchAll(/var\((--[\w-]+)(,[^)]*)?\)/g)) {
  if (!defined.has(name) && !RUNTIME.has(name)) undefinedVars.add(name);
  if (fallback && !RUNTIME.has(name)) fallbacks.add(name);
}
assert.deepEqual([...undefinedVars], [], "var() chưa được định nghĩa");
assert.deepEqual([...fallbacks], [], "var() không nên kèm giá trị dự phòng");

// Giao diện chỉ dùng icon trong icons.js: tên gọi phải có thật, không chèn emoji làm icon.
// Emoji được phép là nội dung mẫu: biểu tượng tham gia giveaway và ô nhập emoji.
const dir = path.join(__dirname, "../src/webGames/public/admin");
const window = {};
new Function("window", fs.readFileSync(path.join(dir, "icons.js"), "utf8"))(
  window,
);
const paths = fs.readFileSync(path.join(dir, "icons.js"), "utf8");
const known = new Set(
  [...paths.matchAll(/^    "?([\w-]+)"?:\s*"?/gm)].map((match) => match[1]),
);
for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".js"))) {
  if (file === "icons.js") continue;
  const code = fs.readFileSync(path.join(dir, file), "utf8");
  for (const [, name] of code.matchAll(/\bicon(?:Button)?\(\s*"([\w-]+)"/g))
    assert.ok(known.has(name), `${file}: không có icon ${name}`);
  const emoji = code
    .replace(/🎉|🙂|"🎮"/gu, "")
    .match(
      /[\u2705\u2713\u2717\u2699\u26a0\uff0b\u21ba]|\p{Emoji_Presentation}/u,
    );
  assert.equal(emoji, null, `${file}: dùng icons.js thay cho ${emoji}`);
}
for (const kind of ["text", "announcement", "voice", "stage", "forum", "media"])
  assert.ok(known.has(window.AdminIcon.channel(kind)), kind);

const hardcoded = [];
css.split("\n").forEach((line, index) => {
  if (/^\s*--[\w-]+\s*:/.test(line)) return; // khai báo token
  if (/#[0-9a-fA-F]{3,8}\b/.test(line))
    hardcoded.push(`${index + 1}: ${line.trim()}`);
});
assert.deepEqual(hardcoded, [], "màu hex viết thẳng ngoài khối token");
// Khoảng cách và cỡ chữ phải dùng token (--space-*, --fs-*). 1px là đường kẻ mảnh nên được phép;
// 112px là chỗ chừa cho thanh lưu dính đáy.
const loose = [];
for (const [, prop, value] of css.matchAll(
  /[\s;{]((?:scroll-)?(?:padding|margin|gap|row-gap|column-gap|font-size)(?:-[a-z]+)*|font)\s*:([^;{}]+)[;}]/g,
)) {
  const raw = (value.match(/\b\d*\.?\d+(?:px|rem)\b/g) || []).filter(
    (size) =>
      prop.startsWith("font") || !["0px", "1px", "112px"].includes(size),
  );
  if (raw.length) loose.push(`${prop}: ${value.trim()}`);
}
assert.deepEqual(loose, [], "khoảng cách/cỡ chữ viết thẳng, hãy dùng token");
// Bố cục hai cột dựa vào ".sidenav + main": chèn phần tử vào giữa thì nội dung co lại, lệch giữa
// các trang.
assert.match(
  fs.readFileSync(path.join(dir, "index.html"), "utf8"),
  /<nav class="sidenav"[\s\S]*?<\/nav>\s*<main>/,
  "main phải đứng ngay sau menu",
);
console.log("admin css tests passed");
