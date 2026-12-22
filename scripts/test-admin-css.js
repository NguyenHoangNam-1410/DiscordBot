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
const RUNTIME = new Set(["--role"]);
const undefinedVars = new Set();
const fallbacks = new Set();
for (const [, name, fallback] of css.matchAll(/var\((--[\w-]+)(,[^)]*)?\)/g)) {
  if (!defined.has(name) && !RUNTIME.has(name)) undefinedVars.add(name);
  if (fallback && !RUNTIME.has(name)) fallbacks.add(name);
}
assert.deepEqual([...undefinedVars], [], "var() chưa được định nghĩa");
assert.deepEqual([...fallbacks], [], "var() không nên kèm giá trị dự phòng");

const hardcoded = [];
css.split("\n").forEach((line, index) => {
  if (/^\s*--[\w-]+\s*:/.test(line)) return; // khai báo token
  if (/#[0-9a-fA-F]{3,8}\b/.test(line))
    hardcoded.push(`${index + 1}: ${line.trim()}`);
});
assert.deepEqual(hardcoded, [], "màu hex viết thẳng ngoài khối token");
console.log("admin css tests passed");
