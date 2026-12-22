"use strict";

// Lịch sử tải hệ thống: cứ 5 phút đo một lần rồi ghi thẳng xuống SQLite, không giữ trong RAM.
// CPU và độ trễ vòng lặp được tính trên cả 5 phút, nên không bỏ sót lúc cao điểm ngắn.
const load = require("./systemLoadService");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const INTERVAL_MS = 5 * MINUTE;
const RETENTION_MS = 30 * 24 * HOUR;
const VN_OFFSET = 7 * HOUR;
// Mỗi khoảng chia thành tối đa ~180 điểm.
const RANGES = Object.freeze({
  "24h": { label: "24 giờ", ms: 24 * HOUR, bucket: 10 * MINUTE },
  "7d": { label: "7 ngày", ms: 7 * 24 * HOUR, bucket: HOUR },
  "30d": { label: "30 ngày", ms: RETENTION_MS, bucket: 4 * HOUR },
});

function createHealthHistory({
  db,
  now = Date.now,
  logger = null,
  collect = load.collect,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS health_samples (
    at INTEGER PRIMARY KEY,
    uptime_s INTEGER NOT NULL,
    cpu REAL NOT NULL,
    memory REAL NOT NULL,
    rss INTEGER NOT NULL,
    loop_ms REAL NOT NULL,
    ping INTEGER
  )`);
  const insert = db.prepare(
    "INSERT OR REPLACE INTO health_samples(at,uptime_s,cpu,memory,rss,loop_ms,ping) VALUES(?,?,?,?,?,?,?)",
  );
  const prune = db.prepare("DELETE FROM health_samples WHERE at<?");

  async function sample(client, meter) {
    const data = await collect({ client, meter });
    const at = now();
    const ping = data.discord?.ping;
    insert.run(
      at,
      data.process.uptimeSeconds,
      data.process.cpuPercent,
      data.memory.percent,
      data.process.rss,
      data.loop.p99Ms,
      ping >= 0 ? Math.round(ping) : null,
    );
    prune.run(at - RETENTION_MS);
  }
  // Trả về timer để index.js dừng khi tắt bot.
  function start(client) {
    const meter = load.createMeter(); // riêng, để /healthcheck không làm sai số đo
    const timer = setInterval(
      () =>
        sample(client, meter).catch((error) =>
          logger?.warn({ err: error.message }, "health sample failed"),
        ),
      INTERVAL_MS,
    );
    timer.unref?.();
    return timer;
  }

  function report(range = "24h") {
    const preset = Object.hasOwn(RANGES, range) ? RANGES[range] : null;
    if (!preset)
      throw Object.assign(new Error("Khoảng thời gian không hợp lệ."), {
        httpStatus: 400,
      });
    const to = now();
    const first = db
      .prepare("SELECT MIN(at) at FROM health_samples WHERE at>=?")
      .get(to - preset.ms).at;
    const base = { key: range, label: preset.label, bucketMs: preset.bucket };
    if (first == null) return { ...base, points: [], restarts: 0, outages: [] };
    // Mốc chia theo giờ Việt Nam.
    const slot = (at) => Math.floor((at + VN_OFFSET) / preset.bucket);
    const rows = new Map(
      db
        .prepare(
          `SELECT (at+${VN_OFFSET})/${preset.bucket} slot,
          AVG(cpu) cpu,MAX(cpu) cpuMax,AVG(memory) memory,MAX(memory) memoryMax,
          AVG(rss) rss,MAX(rss) rssMax,AVG(loop_ms) loop,MAX(loop_ms) loopMax,
          AVG(ping) ping,MAX(ping) pingMax
          FROM health_samples WHERE at>=? GROUP BY slot`,
        )
        .all(first)
        .map(({ slot: key, ...row }) => [key, row]),
    );
    const points = [];
    for (let key = slot(first); key <= slot(to); key++)
      points.push({
        at: key * preset.bucket - VN_OFFSET,
        ...(rows.get(key) || { missing: true }),
      });

    let restarts = 0;
    let previous = null;
    const outages = [];
    for (const row of db
      .prepare(
        "SELECT at,uptime_s uptime FROM health_samples WHERE at>=? ORDER BY at",
      )
      .iterate(first)) {
      if (previous != null) {
        const started = row.at - row.uptime * 1000;
        const restarted = started > previous;
        if (restarted) restarts++;
        const back = restarted ? started : row.at;
        // Dưới 2 lần đo thì chỉ là khởi động lại bình thường.
        if (back - previous > 2 * INTERVAL_MS)
          outages.push({ from: previous, to: back });
      }
      previous = row.at;
    }
    return {
      ...base,
      points,
      restarts,
      outages: outages.reverse().slice(0, 5),
    };
  }
  return { start, sample, report };
}

let shared = null;
function healthHistory(options) {
  return (shared ||= createHealthHistory({
    db: require("../db").db,
    ...options,
  }));
}

module.exports = {
  createHealthHistory,
  healthHistory,
  INTERVAL_MS,
  RETENTION_MS,
};
