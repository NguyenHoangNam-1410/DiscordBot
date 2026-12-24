"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const {
  createActivityStore,
  vnDay,
  vnHour,
} = require("../src/activityStats/store");
const { createActivityService } = require("../src/activityStats/service");
const thongke = require("../src/commands/thongke");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const A = "200000000000000002";
const B = "200000000000000003";
const C = "200000000000000004";
const CH = {
  chat: "300000000000000001",
  memes: "300000000000000002",
  voice: "300000000000000003",
  afk: "300000000000000004",
  thread: "300000000000000005",
};
const HOUR = 3_600_000;
const DAY = 86_400_000;
// Thứ Bảy 2026-12-19 20:30 giờ Việt Nam (= 13:30 UTC).
let clock = Date.UTC(2026, 11, 19, 13, 30);
const now = () => clock;

const channel = (id, name, voice = false) => [
  id,
  { id, name, isVoiceBased: () => voice },
];
const guild = {
  id: GUILD,
  name: "Server thử",
  afkChannelId: CH.afk,
  channels: {
    cache: new Map([
      channel(CH.chat, "chung"),
      channel(CH.memes, "meme"),
      channel(CH.voice, "phòng-họp", true),
      channel(CH.afk, "afk", true),
    ]),
  },
  voiceStates: { cache: new Map() },
  members: {
    fetch: async (id) => {
      if (![ADMIN, A, B, C].includes(id)) throw new Error("Unknown member");
      return {
        displayName: "Người " + id.slice(-1),
        user: {
          id,
          username: "u" + id.slice(-1),
          displayAvatarURL: () => null,
        },
      };
    },
  },
};
const message = (userId, channelId, extra = {}) => ({
  guildId: GUILD,
  channelId,
  channel: { isThread: () => false, ...(extra.channel || {}) },
  author: { id: userId, bot: false },
  system: false,
  ...extra,
});
const reaction = (channelId) => ({
  message: { guildId: GUILD, channelId, channel: { isThread: () => false } },
});
const voiceState = (userId, channelId, bot = false) => ({
  id: userId,
  channelId,
  guild,
  member: { user: { bot } },
});

function setup() {
  const store = createActivityStore(db, { now });
  return createActivityService({ store, now });
}

async function testTracking() {
  const service = setup();
  assert.equal(vnHour(clock), 20);
  assert.equal(vnDay(Date.UTC(2026, 11, 19, 17, 30)), "2026-12-20");

  // Chat: 3 tin của A ở #chung, 1 của B ở #meme, bot/webhook/hệ thống/DM bị bỏ qua.
  for (let i = 0; i < 3; i++) service.onMessage(message(A, CH.chat));
  service.onMessage(message(B, CH.memes));
  service.onMessage(
    message("999", CH.chat, { author: { id: "999", bot: true } }),
  );
  service.onMessage(message(C, CH.chat, { webhookId: "1" }));
  service.onMessage(message(C, CH.chat, { system: true }));
  service.onMessage({ ...message(C, CH.chat), guildId: null });
  // Tin trong thread tính cho kênh cha.
  service.onMessage(
    message(C, CH.thread, {
      channel: { isThread: () => true, parentId: CH.memes },
    }),
  );
  // Reaction: người thật tính, bot không.
  service.onReaction(reaction(CH.chat), { id: B, bot: false });
  service.onReaction(reaction(CH.chat), { id: "999", bot: true });

  // Voice: A vào phòng 19:50 → 21:10 (đi qua ranh giới giờ), B vào AFK (không tính), bot bỏ qua.
  clock = Date.UTC(2026, 11, 19, 12, 50);
  service.onVoice(voiceState(A, null), voiceState(A, CH.voice));
  service.onVoice(voiceState(B, null), voiceState(B, CH.afk));
  service.onVoice(
    voiceState("888", null, true),
    voiceState("888", CH.voice, true),
  );
  service.onVoice(voiceState(A, CH.voice), voiceState(A, CH.voice)); // tắt mic: bỏ qua
  clock = Date.UTC(2026, 11, 19, 14, 10);
  service.onVoice(voiceState(A, CH.voice), voiceState(A, null));
  clock = Date.UTC(2026, 11, 19, 13, 30);

  const report = service.report(guild, { range: "7d" });
  assert.equal(report.totals.messages, 5);
  assert.equal(report.totals.reactions, 1);
  assert.equal(report.totals.voiceMinutes, 80);
  assert.equal(report.today, 3 + 0, "A, B, C hoạt động; bot không tính");
  assert.equal(report.unique.chat, 3);
  assert.equal(report.unique.react, 1);
  assert.equal(report.unique.voice, 1);
  assert.equal(report.wau, 3);
  assert.equal(report.since, "2026-12-19");
  assert.equal(report.avgDaily, 3, "chỉ chia cho ngày có số liệu");
  assert.equal(report.series.length, 7);
  assert.equal(report.series.at(-1).messages, 5);
  assert.equal(report.top.chat[0].userId, A);
  assert.equal(report.top.chat[0].messages, 3);
  assert.equal(report.top.voice[0].voiceMinutes, 80);
  assert.equal(report.top.react[0].userId, B);

  // Bản đồ nhiệt kênh × giờ (chat): #chung 3 tin lúc 20h, #meme 2 tin (cả thread).
  const heat = Object.fromEntries(report.channels.map((c) => [c.name, c]));
  assert.equal(heat.chung.hours[20], 3);
  assert.equal(heat.meme.total, 2);
  // Voice: 19:50–20:00 = 10 phút giờ 19; 20:00–21:00 = 60 phút; 21:00–21:10 = 10 phút.
  const voice = service.report(guild, { range: "7d", metric: "voice" });
  const room = voice.channels.find((c) => c.name === "phòng-họp");
  assert.equal(room.voice, true);
  assert.deepEqual(
    [room.hours[19], room.hours[20], room.hours[21]],
    [10, 60, 10],
  );
  // Thứ × giờ: Thứ Bảy = 5.
  const week = service.report(guild, { range: "7d", metric: "chat" }).week;
  assert.equal(week[5][20], 5);
  assert.deepEqual(service.report(guild, { metric: "chat" }).peak, {
    weekday: 5,
    hour: 20,
    value: 5,
  });
  // Lọc theo một kênh.
  const only = service.report(guild, { channelId: CH.memes });
  assert.equal(only.totals.messages, 2);
  assert.equal(only.channel.name, "meme");

  assert.throws(() => service.report(guild, { range: "nam" }), /không hợp lệ/);
  assert.throws(() => service.report(guild, { metric: "x" }), /không hợp lệ/);
  assert.throws(
    () => service.report(guild, { channelId: "abc" }),
    /không hợp lệ/,
  );
  return service;
}

async function testSessionsAndPrune() {
  const service = setup();
  clock = Date.UTC(2026, 11, 19, 13, 0);
  // Phiên đang mở được tính dở dang mỗi lần flush rồi tiếp tục.
  const guildWithVoice = {
    ...guild,
    id: "100000000000000009",
    voiceStates: {
      cache: new Map([
        [C, { id: C, channelId: CH.voice, member: { user: { bot: false } } }],
      ]),
    },
  };
  const client = {
    guilds: { cache: new Map([[GUILD, guildWithVoice]]) },
    on() {},
  };
  service.attach(client);
  service.stop();
  clock += 30 * 60_000;
  service.flush();
  clock += 15 * 60_000;
  service.flush();
  const report = service.report(guildWithVoice, {
    range: "7d",
    metric: "voice",
  });
  assert.equal(report.totals.voiceMinutes, 45 + 0, "30 + 15 phút ở voice");
  // Dọn dữ liệu cũ hơn 180 ngày.
  const store = service.store;
  store.write([
    {
      guildId: GUILD,
      day: "2026-01-01",
      hour: 1,
      channelId: CH.chat,
      userId: A,
      messages: 1,
    },
  ]);
  assert.equal(store.prune(clock), 1);
  clock = Date.UTC(2026, 11, 19, 13, 30);
}

async function testHistory() {
  const { createMessageHistory } = require("../src/activityStats/history");
  const store = createActivityStore(db);
  const calls = [];
  let answer = () => ({ totalResults: 7, doingDeepHistoricalIndex: false });
  const old = {
    id: "100000000000000008",
    createdTimestamp: Date.UTC(2026, 11, 16, 3),
    searchMessages: async (options) => {
      calls.push(options);
      return answer(options);
    },
  };
  store.write([
    {
      guildId: old.id,
      day: "2026-12-19",
      hour: 1,
      channelId: CH.chat,
      userId: A,
      messages: 4,
    },
  ]);
  const errors = [];
  const history = createMessageHistory({
    store,
    now,
    gapMs: 0,
    onError: (error) => errors.push(error),
  });
  assert.equal(history.view(old).missing, 3, "từ ngày tạo server 16 đến 18");
  history.start(old);
  history.start(old); // bấm hai lần chỉ chạy một
  assert.equal(history.view(old).running, true);
  await history.finished(old.id);
  assert.equal(calls.length, 3);
  // Ngày 18/12 giờ Việt Nam = 17:00 UTC hôm trước, hai đầu không tính.
  const msOf = (id) => Number(BigInt(id) >> 22n) + 1_420_070_400_000;
  assert.equal(msOf(calls[0].minId), Date.UTC(2026, 11, 17, 17) - 1);
  assert.equal(msOf(calls[0].maxId), Date.UTC(2026, 11, 18, 17));
  assert.deepEqual(calls[0].authorTypes, ["user"]);
  assert.deepEqual(history.view(old), {
    missing: 0,
    running: false,
    done: 3,
    total: 3,
    error: null,
  });
  const service = createActivityService({ store, now });
  const report = service.report(old, { range: "7d" });
  assert.equal(report.series.at(-2).pastMessages, 7);
  assert.equal(report.series.at(-1).pastMessages, null, "ngày bot tự đếm");
  assert.equal(report.series.at(-1).messages, 4);
  assert.equal(report.since, "2026-12-19", "không đổi ngày bắt đầu ghi");
  assert.equal(
    service.report(old, { range: "7d", channelId: CH.chat }).series.at(-2)
      .pastMessages,
    null,
    "lọc kênh thì không có số cũ",
  );

  // Đang lập chỉ mục hoặc thiếu quyền: báo lỗi, không lưu số sai; lần sau lấy tiếp.
  const other = { ...old, id: "100000000000000007" };
  answer = () => ({ totalResults: 1, doingDeepHistoricalIndex: true });
  history.start(other);
  await history.finished(other.id);
  assert.match(history.view(other).error, /lập chỉ mục/);
  assert.equal(history.view(other).missing, 3);
  answer = () => {
    throw Object.assign(new Error("Missing Access"), { code: 50001 });
  };
  history.start(other);
  await history.finished(other.id);
  assert.match(history.view(other).error, /Đọc lịch sử tin nhắn/);
  assert.equal(errors.length, 2);
  answer = () => ({ totalResults: 2, doingDeepHistoricalIndex: false });
  history.start(other);
  await history.finished(other.id);
  assert.equal(history.view(other).error, null);
  assert.equal(
    store.pastMessages(other.id, "2026-12-01", "2026-12-31").length,
    3,
  );
  store.savePastMessages(other.id, "2026-01-01", 5);
  store.prune(clock);
  assert.equal(
    store.pastMessages(other.id, "2026-01-01", "2026-01-01").length,
    0,
  );
}

async function testCommandAndWeb(service) {
  const replies = [];
  const interaction = (options = {}) => ({
    guild,
    options: {
      getSubcommand: () => "hoatdong",
      getString: (name) => options[name] ?? null,
      getChannel: (name) => options[name] ?? null,
    },
    reply: async (payload) => replies.push(payload),
  });
  await thongke.execute(interaction({ khoang: "7d" }), { activity: service });
  const embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /Hoạt động · 7 ngày/);
  assert.match(embed.description, /Hôm nay \*\*3\*\* người/);
  assert.match(
    embed.fields[0].value,
    new RegExp(`<@${A}> — \\*\\*3 tin\\*\\*`),
  );
  assert.ok(embed.fields.some((f) => f.name === "Giờ cao điểm"));
  await thongke.execute(interaction({ khoang: "7d", kenh: { id: CH.memes } }), {
    activity: service,
  });
  assert.match(replies.at(-1).embeds[0].toJSON().title, /#meme/);
  assert.ok(thongke.data.toJSON().options.some((o) => o.name === "hoatdong"));

  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  const backend = createAdminBackend(client, { db, activity: service });
  const view = await backend.getActivityStats(GUILD, { range: "7d" });
  assert.equal(view.people[A].name, "Người 2");
  await assert.rejects(
    () => backend.getActivityStats(GUILD, { range: "nam" }),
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
    assert.equal((await fetch(origin + "/admin/activity.js")).status, 200);
    assert.match(
      await (await fetch(origin + "/admin/")).text(),
      /data-stats-view="activity"/,
    );
    assert.equal(
      (await fetch(origin + "/api/admin/stats/activity")).status,
      401,
    );
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    let response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    response = await fetch(
      origin +
        `/api/admin/stats/activity?range=7d&metric=voice&channel=${CH.voice}`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.equal(json.metric, "voice");
    assert.equal(json.channel.name, "phòng-họp");
    assert.equal(json.history.running, false);
    guild.searchMessages = async () => ({ totalResults: 3 });
    const fetchPast = (headers) =>
      fetch(origin + "/api/admin/stats/activity/history", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          ...headers,
        },
        body: "{}",
      });
    assert.equal((await fetchPast({})).status, 401);
    response = await fetchPast({ Cookie: cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).running, true);
    service.history.stop();
    response = await fetch(origin + "/api/admin/stats/activity?metric=x", {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
}

(async () => {
  const service = await testTracking();
  await testSessionsAndPrune();
  await testHistory();
  await testCommandAndWeb(service);
  console.log("activity stats tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
