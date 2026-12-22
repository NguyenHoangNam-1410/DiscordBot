"use strict";
// Kiểm tra nhanh bản mới trước khi auto-deploy.sh thay bản đang chạy:
// cú pháp mọi file, nạp các module index.js cần và dựng slash command. Không kết nối Discord.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

if (process.env.DB_PATH !== ":memory:")
  throw new Error("Chạy với DB_PATH=:memory: để không đụng database thật.");
const src = path.join(__dirname, "../src");

for (const file of fs.readdirSync(src, { recursive: true }))
  if (file.endsWith(".js")) {
    const full = path.join(src, file);
    new vm.Script(Module.wrap(fs.readFileSync(full, "utf8")), {
      filename: full,
    });
  }
const index = fs.readFileSync(path.join(src, "index.js"), "utf8");
for (const [, id] of index.matchAll(/\brequire\("([^"]+)"\)/g))
  require(id.startsWith(".") ? path.join(src, id) : id);
const { loadCommands } = require("../src/commandRegistry");
const commands = loadCommands().map((command) => command.data.toJSON());
console.log(`Bản mới nạp được, ${commands.length} lệnh.`);
process.exit(0);
