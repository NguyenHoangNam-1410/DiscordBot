"use strict";
// Đọc bảng điểm toàn thời gian của server từ Tatsu và lưu một bản trên máy. Chỉ đọc:
// không sửa gì ở Tatsu, không đụng database của bot. Hướng dẫn: docs/tatsu-rankings.md
//   node scripts/tatsu-rankings.js          lấy toàn bộ
//   node scripts/tatsu-rankings.js --first  chỉ thử trang đầu, không lưu
const fs = require("node:fs");
const path = require("node:path");
const { fetchRankings } = require("../src/chatPoints/tatsu");

async function main() {
  require("dotenv").config();
  const key = (process.env.TATSU_API_KEY || "").trim();
  const guildId = (process.env.GUILD_ID || "").trim();
  if (!key) throw new Error("Thiếu TATSU_API_KEY trong .env.");
  if (!/^\d{17,20}$/.test(guildId))
    throw new Error("Thiếu GUILD_ID trong .env.");
  const firstOnly = process.argv.includes("--first");
  const rows = await fetchRankings({
    key,
    guildId,
    firstOnly,
    onPage: (count) => console.log(`Đã đọc ${count} người…`),
  });
  const number = (value) => value.toLocaleString("vi-VN");
  console.log(`\nTop 10 (so với t!top):`);
  rows
    .slice(0, 10)
    .forEach((row, index) =>
      console.log(`#${index + 1}  ${number(row.score)}  ${row.userId}`),
    );
  if (firstOnly) return;
  const total = rows.reduce((sum, row) => sum + row.score, 0);
  console.log(
    `\n${number(rows.length)} người · tổng ${number(total)} điểm · ${number(rows.filter((row) => row.score >= 100).length)} người từ 100 điểm`,
  );
  const file = path.join(__dirname, `../data/tatsu-${guildId}.json`);
  fs.writeFileSync(
    file + ".tmp",
    JSON.stringify({ guildId, fetchedAt: new Date().toISOString(), rows }),
    { mode: 0o600 },
  );
  fs.renameSync(file + ".tmp", file);
  console.log(`Đã lưu: data/${path.basename(file)}`);
}

if (require.main === module)
  main().catch((error) => {
    console.error("❌ " + error.message);
    process.exitCode = 1;
  });
