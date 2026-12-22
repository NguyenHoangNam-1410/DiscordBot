"use strict";
// Đọc bảng điểm toàn thời gian của server từ Tatsu và lưu một bản trên máy. Chỉ đọc:
// không sửa gì ở Tatsu, không đụng database của bot. Hướng dẫn: docs/tatsu-rankings.md
//   node scripts/tatsu-rankings.js          lấy toàn bộ
//   node scripts/tatsu-rankings.js --first  chỉ thử trang đầu, không lưu
const fs = require("node:fs");
const path = require("node:path");

const BASE = "https://api.tatsu.gg/v1";
const GAP_MS = 1_100; // Tatsu cho 60 lần/phút
const MAX_PAGES = 2_000;
const MAX_RETRIES = 5;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ERRORS = {
  401: "Khóa Tatsu không đúng hoặc đã bị thu hồi. Tạo lại bằng t!apikey create.",
  403: "Khóa Tatsu không có quyền đọc server này.",
  404: "Tatsu không có dữ liệu của server này. Kiểm tra GUILD_ID.",
};

async function fetchPage({ key, guildId, offset, fetchImpl, wait }) {
  for (let attempt = 0; ; attempt++) {
    let response = null;
    try {
      response = await fetchImpl(
        `${BASE}/guilds/${guildId}/rankings/all?offset=${offset}`,
        {
          headers: { Authorization: key },
          signal: AbortSignal.timeout(20_000),
        },
      );
    } catch (error) {
      if (attempt >= MAX_RETRIES)
        throw new Error(`Không kết nối được Tatsu: ${error.message}`);
    }
    if (response?.ok) {
      const { rankings } = await response.json();
      if (!Array.isArray(rankings))
        throw new Error("Tatsu trả dữ liệu khác định dạng mong đợi.");
      return rankings.map((row) => {
        const userId = String(row.user_id);
        const score = Number(row.score);
        if (!/^\d{17,20}$/.test(userId) || !Number.isSafeInteger(score))
          throw new Error("Tatsu trả dữ liệu khác định dạng mong đợi.");
        return { userId, score };
      });
    }
    if (response) {
      const retry = response.status === 429 || response.status >= 500;
      if (!retry || attempt >= MAX_RETRIES)
        throw new Error(
          ERRORS[response.status] || `Tatsu báo lỗi ${response.status}.`,
        );
    }
    const reset = Number(response?.headers.get("x-ratelimit-reset")) * 1000;
    const until = response?.status === 429 && reset ? reset - Date.now() : 0;
    await wait(Math.min(65_000, Math.max(until, 2_000 * 2 ** attempt)));
  }
}

async function fetchRankings({
  key,
  guildId,
  firstOnly = false,
  fetchImpl = fetch,
  wait = sleep,
  onPage = () => {},
}) {
  const scores = new Map();
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await fetchPage({ key, guildId, offset, fetchImpl, wait });
    const before = scores.size;
    // Hạng có thể dịch trong lúc đọc nên một người có thể lặp lại: giữ điểm cao hơn.
    for (const { userId, score } of rows)
      scores.set(userId, Math.max(score, scores.get(userId) ?? 0));
    offset += rows.length;
    onPage(scores.size);
    if (firstOnly || scores.size === before)
      return [...scores]
        .map(([userId, score]) => ({ userId, score }))
        .sort((a, b) => b.score - a.score);
    await wait(GAP_MS);
  }
  throw new Error("Bảng điểm quá dài, đã dừng để tránh lặp vô hạn.");
}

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

module.exports = { fetchRankings };
