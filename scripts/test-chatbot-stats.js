"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { createChatbotReport } = require("../src/services/chatbotReportService");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const OTHER = "100000000000000002";
const ADMIN = "200000000000000001";
const U1 = "200000000000000011";
const U2 = "200000000000000012";
// Thứ Tư 18/11/2026, 10:30 giờ Việt Nam.
const NOW = Date.parse("2026-11-18T10:30:00+07:00");
const DAY = 86_400_000;

let seq = 0;
function add(row) {
  const r = {
    guild: GUILD,
    user: U1,
    turn: "t" + ++seq,
    kind: "chat",
    model: "gpt-a",
    fallback: 0,
    status: "success",
    http: 200,
    at: NOW - 60_000,
    ms: 2000,
    input: 100,
    output: 50,
    reported: null,
    estimated: null,
    ...row,
  };
  db.prepare(
    `INSERT INTO chatbot_requests(id,guild_id,user_id,turn_id,provider,endpoint_key,kind,requested_model,model,
    is_fallback,status,http_status,started_at,completed_at,input_tokens,output_tokens,total_tokens,
    reported_cost_usd,estimated_cost_usd) VALUES(?,?,?,?,'openai','k',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "r" + ++seq,
    r.guild,
    r.user,
    r.turn,
    r.kind,
    r.model,
    r.model,
    r.fallback,
    r.status,
    r.http,
    r.at,
    r.status === "pending" ? null : r.at + r.ms,
    r.input,
    r.output,
    r.input == null ? null : r.input + r.output,
    r.reported,
    r.estimated,
  );
}

const { report } = createChatbotReport({
  db,
  dailyLimit: () => 20,
  now: () => NOW,
});

function testEmpty() {
  const view = report(GUILD);
  assert.equal(view.since, null);
  assert.equal(view.totals.turns, 0);
  assert.equal(view.totals.failed, 0);
  assert.equal(view.totals.cost, null);
  assert.equal(view.series.length, 30);
  assert.equal(report(GUILD, { range: "all" }).series.length, 7);
}

function testReport() {
  // Một câu hỏi: gọi chính lỗi 429, gọi dự phòng thành công → 1 câu, 2 lần gọi.
  add({ turn: "q1", status: "failed", http: 429, input: null, output: null });
  add({ turn: "q1", model: "gpt-b", fallback: 1, reported: 0.02 });
  add({ user: U2, estimated: 0.01, ms: 4000 });
  add({ user: U2, status: "failed", http: null, input: null, output: null });
  add({ status: "pending", http: null, input: null, output: null });
  // Ranh giới ngày theo giờ Việt Nam: 00:30 hôm nay và 23:30 hôm qua (đều là 17/11 theo UTC).
  add({ at: Date.parse("2026-11-18T00:30:00+07:00") });
  add({ at: Date.parse("2026-11-17T23:30:00+07:00"), model: "gpt-b" });
  add({ at: NOW - 40 * DAY });
  add({ guild: OTHER, input: 9999 });

  const today = report(GUILD, { range: "today" });
  assert.equal(today.series.length, 1);
  assert.equal(today.totals.turns, 5);
  assert.equal(today.totals.calls, 6);
  assert.equal(today.totals.failed, 2);
  assert.equal(today.totals.fallbacks, 1);
  assert.equal(today.totals.users, 2);
  assert.ok(Math.abs(today.totals.cost - 0.03) < 1e-9, "API báo + ước tính");
  assert.equal(today.totals.missingCost, 1, "chỉ đếm lần thành công");
  assert.equal(today.totals.input, 300, "không lẫn server khác");
  assert.ok(Math.abs(today.totals.latencyMs - 8000 / 3) < 1);
  assert.deepEqual(today.errors.map((row) => row.label).sort(), [
    "Hết giờ hoặc mất kết nối",
    "Quá giới hạn (429)",
  ]);

  const month = report(GUILD);
  assert.equal(month.range.from, "2026-10-20");
  assert.equal(month.series.at(-1).day, "2026-11-18");
  assert.equal(month.series.at(-1).turns, 5);
  assert.equal(month.series.at(-2).turns, 1, "23:30 thuộc hôm qua");
  assert.equal(month.since, "2026-10-09");
  assert.equal(month.week[2][0], 1, "thứ Tư 0 giờ");
  assert.equal(month.week[1][23], 1, "thứ Ba 23 giờ");
  assert.equal(
    month.week.flat().reduce((a, b) => a + b, 0),
    month.totals.turns,
  );
  assert.equal(
    month.series.reduce((sum, row) => sum + row.input, 0),
    month.totals.input,
  );
  assert.equal(report(GUILD, { range: "all" }).series.length, 41);
  assert.equal(report(GUILD, { range: "all" }).series[0].turns, 1);

  const model = report(GUILD, { model: "gpt-b" });
  assert.equal(model.totals.calls, 2);
  assert.deepEqual(model.modelOptions, ["gpt-a", "gpt-b"], "vẫn đủ lựa chọn");
  const user = report(GUILD, { userId: U2 });
  assert.equal(user.totals.turns, 2);
  assert.deepEqual(
    user.users.map((row) => row.userId),
    [U2],
  );

  db.prepare("INSERT INTO chatbot_usage VALUES(?,?,?,?),(?,?,?,?)").run(
    GUILD,
    U1,
    "2026-11-18",
    20,
    GUILD,
    U2,
    "2026-11-18",
    3,
  );
  assert.deepEqual(report(GUILD).quota, { used: 23, exhausted: 1, limit: 20 });

  for (const bad of [{ range: "9d" }, { range: "toString" }, { userId: "x" }])
    assert.throws(
      () => report(GUILD, bad),
      (error) => error.code === "INVALID",
    );
}

async function testWeb() {
  const guild = {
    id: GUILD,
    name: "Server thử",
    members: { cache: new Map(), fetch: async () => null },
  };
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { cache: new Map(), fetch: async () => null },
  };
  const backend = createAdminBackend(client, { db, chatbotReport: { report } });
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config.origin;
  const url = origin + "/api/admin/stats/chatbot";
  try {
    assert.equal((await fetch(origin + "/admin/chatbot.js")).status, 200);
    assert.match(
      await (await fetch(origin + "/admin/")).text(),
      /data-stats-view="chatbot"/,
    );
    assert.equal((await fetch(url)).status, 401);
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    let response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const headers = {
      Cookie: response.headers.get("set-cookie").split(";")[0],
    };
    response = await fetch(url + "?range=today&model=gpt-b", { headers });
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.guild.name, "Server thử");
    assert.equal(view.totals.calls, 1);
    assert.ok(view.people[U1]);
    assert.ok(!JSON.stringify(view).includes("endpoint"), "không lộ endpoint");
    assert.equal((await fetch(url + "?range=9d", { headers })).status, 400);
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  testEmpty();
  testReport();
  await testWeb();
  console.log("chatbot stats tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
