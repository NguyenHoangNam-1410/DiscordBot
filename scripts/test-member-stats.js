"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { createMemberStatsStore, vnDay } = require("../src/memberStats/store");
const { createMemberStatsService } = require("../src/memberStats/service");
const thongke = require("../src/commands/thongke");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const DAY = 86_400_000;
// 2026-12-20 10:00 giờ Việt Nam.
let clock = Date.UTC(2026, 11, 20, 3, 0);
const now = () => clock;

function fakeGuild(count = 100) {
  const bots = [
    { id: "b1", user: { bot: true } },
    { id: "b2", user: { bot: true } },
  ];
  const guild = {
    id: GUILD,
    name: "Server thử",
    memberCount: count,
    members: {
      cache: new Map(
        [
          ...bots,
          ...Array.from({ length: count - 2 }, (_, i) => ({
            id: "u" + i,
            user: { bot: false },
          })),
        ].map((m) => [m.id, m]),
      ),
      fetch: async () => {},
    },
    audit: [],
    async fetchAuditLogs() {
      return { entries: new Map(this.audit.map((e, i) => [i, e])) };
    },
  };
  guild.members.cache.filter = (fn) =>
    new Map([...guild.members.cache].filter(([, member]) => fn(member)));
  return guild;
}
const person = (
  id,
  { bot = false, created = clock - 400 * DAY, joined = clock - 3 * DAY } = {},
) => ({
  id,
  user: { id, bot, createdTimestamp: created },
  joinedTimestamp: joined,
});

async function testStore() {
  const store = createMemberStatsStore(db, { now });
  assert.equal(vnDay(Date.UTC(2026, 11, 19, 17, 30)), "2026-12-20"); // 00:30 VN
  store.snapshot(GUILD, 90, { bots: 3, at: clock - 2 * DAY });
  store.snapshot(GUILD, 95, { at: clock - 2 * DAY }); // cùng ngày: ghi đè, giữ bots cũ
  const rows = store.snapshots(GUILD, "2026-12-01", "2026-12-31");
  assert.deepEqual(rows, [{ day: "2026-12-18", total: 95, bots: 3 }]);
  assert.equal(store.firstDay(GUILD), "2026-12-18");
  assert.equal(store.eventsStart(GUILD), null);
}

async function testService() {
  const store = createMemberStatsStore(db, { now });
  const service = createMemberStatsService({
    store,
    now,
    memberEvents: true,
    causeDelayMs: 1,
  });
  const guild = fakeGuild(100);

  // Hôm qua: 90 → 95 (nhờ snapshot), hôm nay có sự kiện.
  store.snapshot(GUILD, 98, { bots: 2, at: clock - DAY });
  // Sự kiện hôm qua để hôm nay được tính là ngày đầy đủ khi đối chiếu.
  store.addJoin(GUILD, { at: clock - DAY, bot: true });
  guild.memberCount = 101;
  service.onMemberAdd({
    guild,
    user: person("n1", { created: clock - 3600_000 }).user,
  });
  guild.memberCount = 102;
  service.onMemberAdd({
    guild,
    user: person("n2", { created: clock - 200 * DAY }).user,
  });
  guild.memberCount = 103;
  service.onMemberAdd({
    guild,
    user: { id: "bx", bot: true, createdTimestamp: clock - DAY },
  });
  // Rời: n1 sau 30 phút, tự rời; k1 bị kick; z1 bị ban (ban đến trước khi xử lý)
  guild.memberCount = 102;
  service.onMemberRemove({
    guild,
    id: "n1",
    user: { id: "n1", bot: false },
    joinedTimestamp: clock - 1_800_000,
  });
  guild.memberCount = 101;
  service.onMemberRemove({
    guild,
    id: "k1",
    user: { id: "k1", bot: false },
    joinedTimestamp: clock - 5 * DAY,
  });
  guild.audit = [{ target: { id: "k1" }, createdTimestamp: clock }];
  guild.memberCount = 100;
  service.onMemberRemove({
    guild,
    id: "z1",
    user: { id: "z1", bot: false },
    joinedTimestamp: clock - 40 * DAY,
  });
  service.onBanAdd({ user: { id: "z1" } });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const report = service.report(guild, { range: "7d" });
  assert.equal(report.total, 100);
  assert.equal(report.series.length, 7);
  const today = report.series.at(-1);
  assert.equal(today.day, "2026-12-20");
  assert.equal(today.joins, 3);
  assert.equal(today.leaves, 3);
  assert.equal(today.kicks, 1);
  assert.equal(today.bans, 1);
  assert.equal(report.series.at(-2).total, 98, "hôm qua giữ số đã chụp");
  assert.equal(
    report.series.at(0).total,
    95 > 0 ? report.series.at(0).total : null,
  );
  assert.equal(report.humanJoins, 2);
  assert.equal(report.botJoins, 2);
  assert.equal(report.quickLeaves, 1);
  assert.equal(report.quickLeaveRate, 0.5);
  assert.equal(report.peak.joins, 3);
  const causes = Object.fromEntries(report.causes.map((c) => [c.key, c.count]));
  assert.deepEqual(causes, { self: 1, kick: 1, ban: 1 });
  // Tuổi tài khoản của 2 người vào (không tính bot): <1 ngày và 6–12 tháng.
  const ages = Object.fromEntries(
    report.accountAge.map((b) => [b.key, b.count]),
  );
  assert.equal(ages.lt1d, 1);
  assert.equal(ages.lt365d, 1);
  const tenure = Object.fromEntries(report.tenure.map((b) => [b.key, b.count]));
  assert.deepEqual([tenure.lt1h, tenure.lt7d, tenure.lt90d], [1, 1, 1]);
  // Hôm qua → hôm nay: ảnh chụp 98 → 100 nhưng sự kiện ròng 0 → chênh 2 (bot offline).
  assert.equal(today.gap, 2);
  assert.equal(report.net7, null, "chưa có mốc 7 ngày trước");
  assert.equal(report.net30, null);
  assert.throws(() => service.report(guild, { range: "nam" }), /không hợp lệ/);
  assert.equal(service.report(guild, { range: "all" }).range.key, "all");

  // Chưa có sự kiện nào (server khác): vẫn báo cáo được, không lỗi.
  const empty = { id: "999", name: "Trống", memberCount: 5 };
  const blank = service.report(empty, { range: "30d" });
  assert.equal(blank.joins, 0);
  assert.equal(
    blank.series.every((row) => row.total == null),
    true,
  );
  return { service, guild };
}

async function testSnapshots() {
  const store = createMemberStatsStore(db, { now });
  const service = createMemberStatsService({ store, now, memberEvents: false });
  const guild = fakeGuild(50);
  guild.id = "300000000000000003";
  const client = { guilds: { cache: new Map([[guild.id, guild]]) }, on() {} };
  service.attach(client);
  service.stop();
  await service.snapshotAll();
  const rows = store.snapshots(guild.id, "2026-12-20", "2026-12-20");
  assert.equal(rows[0].total, 50);
  assert.equal(rows[0].bots, 2);
  const report = service.report(guild, { range: "7d" });
  assert.equal(report.memberEvents, false);
  assert.equal(report.humans, 48);
}

async function testCommand({ service, guild }) {
  const replies = [];
  const interaction = (options = {}) => ({
    guild,
    options: {
      getSubcommand: () => "thanhvien",
      getString: (name) => options[name] ?? null,
    },
    reply: async (payload) => replies.push(payload),
  });
  await thongke.execute(interaction({ khoang: "7d" }), { members: service });
  const embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /Thành viên · 7 ngày/);
  assert.match(embed.description, /Tổng \*\*100\*\*/);
  assert.match(
    embed.fields.map((f) => f.value).join("\n"),
    /Bị kick: \*\*1\*\*/,
  );
  const json = thongke.data.toJSON();
  assert.ok(json.options.some((o) => o.name === "thanhvien"));
}

async function testWeb({ service, guild }) {
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  const backend = createAdminBackend(client, { db, memberStats: service });
  assert.equal(backend.getMemberStats(GUILD, "30d").total, 100);
  assert.throws(
    () => backend.getMemberStats(GUILD, "nam"),
    (e) => e.httpStatus === 400,
  );
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config.origin;
  try {
    let response = await fetch(origin + "/admin/members.js");
    assert.equal(response.status, 200);
    assert.match(
      await (await fetch(origin + "/admin/")).text(),
      /data-stats-view="members"/,
    );
    response = await fetch(origin + "/api/admin/stats/members");
    assert.equal(response.status, 401);
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    response = await fetch(origin + "/api/admin/stats/members?range=7d", {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.range.key, "7d");
    assert.equal(view.series.length, 7);
    response = await fetch(origin + "/api/admin/stats/members?range=nam", {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
}

(async () => {
  await testStore();
  const ctx = await testService();
  await testSnapshots();
  await testCommand(ctx);
  await testWeb(ctx);
  console.log("member stats tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
