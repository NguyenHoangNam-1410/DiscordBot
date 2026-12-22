"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const {
  createHealthHistory,
  INTERVAL_MS,
  RETENTION_MS,
} = require("../src/services/healthHistoryService");
const { createAdminBackend } = require("../src/webGames/adminBackend");

(async () => {
  const start = Date.parse("2026-12-01T10:00:00+07:00");
  let at = start;
  let booted = start - 60_000;
  let cpu = 5;
  const history = createHealthHistory({
    db,
    now: () => at,
    collect: async () => ({
      process: {
        uptimeSeconds: (at - booted) / 1000,
        cpuPercent: cpu,
        rss: 100e6,
      },
      memory: { percent: 50 },
      loop: { p99Ms: 21 },
      discord: { ping: at === start ? -1 : 80 }, // -1: chưa đo được ping
    }),
  });
  assert.deepEqual(history.report().points, []);
  const run = async (count) => {
    for (let i = 0; i < count; i++) {
      await history.sample();
      at += INTERVAL_MS;
    }
  };
  await run(4); // 10:00–10:15
  cpu = 45;
  await run(2); // 10:20, 10:25
  // Khởi động lại nhanh: chỉ tính là một lần khởi động lại.
  booted = at - 30_000;
  await run(1); // 10:30
  // Ngừng một tiếng.
  at += 60 * 60_000;
  booted = at - 60_000;
  cpu = 5;
  await run(1); // 11:35
  at -= INTERVAL_MS;

  let report = history.report("24h");
  assert.equal(report.points.length, 10, "bắt đầu từ lần đo đầu, bước 10 phút");
  assert.equal(report.points[0].at, start);
  assert.equal(report.points[0].ping, 80, "bỏ qua ping chưa có");
  assert.equal(report.points[2].cpu, 45);
  assert.equal(report.points[4].missing, true);
  assert.equal(report.restarts, 2);
  assert.deepEqual(report.outages, [
    { from: start + 6 * INTERVAL_MS, to: booted },
  ]);
  report = history.report("7d");
  assert.equal(report.points.length, 2);
  assert.equal(report.points[0].cpuMax, 45);
  assert.throws(() => history.report("constructor"), { httpStatus: 400 });

  // Dữ liệu quá 30 ngày tự xóa.
  at += RETENTION_MS + 1;
  await run(1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM health_samples").get().n, 1);

  // API: có số liệu hiện tại, không lộ đường dẫn hay PID.
  const client = {
    ws: { ping: 55 },
    guilds: { cache: new Map() },
    isReady: () => true,
  };
  const view = await createAdminBackend(client, {
    db,
    health: history,
  }).getHealth();
  assert.equal(view.now.discord.ping, 55);
  assert.deepEqual(Object.keys(view.now.process).sort(), [
    "cpuPercent",
    "rss",
    "uptimeSeconds",
  ]);
  assert.equal(view.history.key, "24h");
  assert.doesNotMatch(JSON.stringify(view), /"pid"|\/home|backups/);
  console.log("health history tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
