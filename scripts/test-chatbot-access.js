"use strict";

process.env.DB_PATH = ":memory:";
process.env.OPENAI_API_KEY = "khoa-cua-chu-bot";
process.env.ADMIN_USER_ID = "200000000000000001";
const HOME = "100000000000000001";
const OTHER = "100000000000000002";
process.env.GUILD_ID = HOME;
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const chatbot = require("../src/services/chatbotService");
const access = require("../src/services/chatbotAccessService");
const config = require("../src/services/gameConfigService");
const command = require("../src/commands/chatbot");
const game = require("../src/commands/game");
const gameConfig = require("../src/webGames/gameConfigAdmin");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const OWNER = "200000000000000001";
const STAFF = "200000000000000002";
const calls = [];
let mode = "ok";
const realFetch = global.fetch;
const fakeFetch = async (url, init) => {
  calls.push({ url, body: JSON.parse(init.body) });
  if (mode === "down")
    return { ok: false, status: 400, text: async () => "{}" };
  const content = mode === "empty" ? "" : "Chào!";
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  };
};
// Giữa tháng theo giờ Việt Nam, để cộng ngày không sang tháng khác.
const NOON = Date.parse("2027-01-10T05:00:00Z");
const DAY = 86_400_000;
const ask = (guildId, userId = "u", now = NOON) =>
  chatbot.ask({ guildId, userId, channelId: "c", text: "chào", now });

async function testLevels() {
  // Server mới mời bot: tắt, không gọi API, không trừ lượt.
  assert.equal(access.level(OTHER), "off");
  assert.equal((await ask(OTHER)).error, "NOT_ALLOWED");
  assert.equal(chatbot.isConfigured(OTHER), false);
  assert.equal(calls.length, 0);
  assert.equal((await ask(HOME)).ok, true);
  // Chưa đặt GUILD_ID: không server nào tự được bật.
  delete process.env.GUILD_ID;
  assert.equal((await ask(HOME)).error, "NOT_ALLOWED");
  process.env.GUILD_ID = HOME;
}

async function testCaps() {
  const open = { enabled: true, daily: 2, monthly: 3 };
  access.set(OTHER, open, OWNER);
  assert.equal(access.level(OTHER), "shared");
  for (const user of ["a", "b"])
    assert.equal((await ask(OTHER, user)).ok, true);
  assert.deepEqual(await ask(OTHER, "c"), {
    error: "GUILD_LIMIT",
    period: "day",
  });
  assert.equal(chatbot.usage(OTHER, "c", NOON).used, 0);
  // Sang ngày: còn đúng 1 lượt của tháng.
  assert.equal((await ask(OTHER, "a", NOON + DAY)).ok, true);
  assert.equal((await ask(OTHER, "b", NOON + DAY)).period, "month");
  assert.equal((await ask(OTHER, "b", NOON + 31 * DAY)).ok, true);
  // 00:00 giờ Việt Nam là mốc sang ngày.
  const midnight = Date.parse("2027-03-09T17:00:00Z");
  access.consume(OTHER, midnight - 1);
  assert.equal(access.usage(OTHER, midnight - 1).day, 1);
  assert.equal(access.usage(OTHER, midnight).day, 0);
  assert.equal(access.usage(OTHER, midnight).month, 1);
  // Server chính không có trần.
  for (let i = 0; i < 5; i++)
    assert.equal((await ask(HOME, "home" + i)).ok, true);

  const at = NOON + 90 * DAY;
  mode = "down";
  assert.equal((await ask(OTHER, "a", at)).error, "API");
  assert.equal(access.usage(OTHER, at).day, 0, "bị từ chối thì không tính");
  mode = "empty";
  assert.equal((await ask(OTHER, "a", at)).error, "API");
  assert.equal(access.usage(OTHER, at).day, 1, "đã trả lời thì vẫn tính");
  assert.equal(chatbot.usage(OTHER, "a", at).used, 0);
  mode = "ok";

  for (const bad of [
    { ...open, daily: 0 },
    { ...open, daily: 1.5 },
    { ...open, daily: "x" },
    { ...open, daily: 10 },
    { ...open, monthly: 200_001 },
  ])
    assert.throws(() => access.set(OTHER, bad, OWNER), { httpStatus: 400 });
  assert.throws(() => access.set(HOME, open, OWNER), /luôn được dùng/);
}

async function testLocked() {
  // Giá trị server kia đã tự đặt từ trước không còn tác dụng.
  config.setGameConfig(OTHER, "OPENAI_MODEL", "model-dat-tien", STAFF);
  config.setGameConfig(HOME, "OPENAI_MODEL", "model-re", OWNER);
  assert.deepEqual(chatbot.models(OTHER), ["model-re"]);
  calls.length = 0;
  assert.equal((await ask(OTHER, "z", NOON + 120 * DAY)).ok, true);
  assert.equal(
    calls.find((call) => call.url.endsWith("/chat/completions")).body.model,
    "model-re",
  );
  const guild = { id: OTHER, channels: { cache: new Map() } };
  for (const change of [
    { key: "OPENAI_MODEL", value: "x" },
    { key: "CHATBOT_GOOGLE_SEARCH", reset: true },
  ])
    assert.throws(() => gameConfig.write(guild, [change], STAFF, db), {
      httpStatus: 403,
    });
  gameConfig.write(
    guild,
    [{ key: "CHATBOT_DAILY_LIMIT", value: "7" }],
    STAFF,
    db,
  );
  assert.equal(chatbot.dailyLimit(OTHER), 7);
  assert.equal("OPENAI_MODEL" in gameConfig.values(OTHER), false);
  assert.equal("OPENAI_MODEL" in gameConfig.values(HOME), true);
  await assert.rejects(gameConfig.testChatbot(OTHER, 0), { httpStatus: 403 });

  // Sửa bằng bảng cấu hình trong Discord cũng bị chặn.
  const replies = [];
  await game.handleConfigModal({
    guildId: OTHER,
    user: { id: STAFF },
    memberPermissions: { has: () => true },
    customId: `game-config-modal:chatbot:${STAFF}:0:OPENAI_MODEL`,
    fields: { getTextInputValue: (name) => (name === "value" ? "x" : "") },
    reply: async (payload) => replies.push(payload.content),
    update: async () => replies.push("đã lưu"),
  });
  assert.deepEqual(replies, [access.LOCKED_TEXT]);
  assert.equal(config.getGameConfig(OTHER, "OPENAI_MODEL"), "model-dat-tien");
}

async function testCommand() {
  access.set(OTHER, { enabled: false, daily: 2, monthly: 3 }, OWNER);
  const replies = [];
  const before = calls.length;
  await command.execute({
    guildId: OTHER,
    channelId: "c",
    user: { id: "u" },
    options: { getSubcommand: () => "hoi", getString: () => "chào" },
    reply: async (payload) => replies.push(payload.content),
  });
  assert.match(replies[0], /chưa được bật cho server này/);
  assert.equal(calls.length, before);
}

async function testWeb() {
  const member = (id) => ({
    id,
    permissions: { has: () => true },
    roles: { cache: new Map() },
    user: { id },
  });
  const guild = (id, name) => ({
    id,
    name,
    channels: { cache: new Map() },
    roles: { cache: new Map() },
    members: { me: null, fetch: async (key) => member(key) },
  });
  const client = {
    guilds: {
      cache: new Map([
        [HOME, guild(HOME, "Server chính")],
        [OTHER, guild(OTHER, "Server khác")],
      ]),
    },
  };
  const backend = createAdminBackend(client, { db });
  const settings = { origin: "", secure: false };
  const admin = createAdminConsole({ config: settings, backend });
  const web = createWebServer({ games: [], config: settings, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (settings.origin = `http://127.0.0.1:${web.server.address().port}`);
  const login = async (guildId, userId) => {
    const ticket = web.issueAdminTicket(guildId, userId).split("#ticket=")[1];
    const response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const headers = {
      Cookie: response.headers.get("set-cookie").split(";")[0],
      "Content-Type": "application/json",
      Origin: origin,
    };
    return async (path, input) => {
      const result = await fetch(origin + "/api/admin" + path, {
        headers,
        ...(input ? { method: "POST", body: JSON.stringify(input) } : {}),
      });
      return [result.status, await result.json()];
    };
  };
  try {
    const open = { guildId: OTHER, enabled: true, daily: 20, monthly: 300 };
    // Administrator của server kia không tự bật được, cũng không thấy danh sách server.
    const staff = await login(OTHER, STAFF);
    let [status, view] = await staff("/game-config");
    assert.equal(status, 200);
    assert.equal(view.chatbotServers, undefined);
    assert.equal(view.chatbot.access.level, "off");
    [status] = await staff("/chatbot-access", open);
    assert.equal(status, 403);
    assert.equal(access.level(OTHER), "off");

    const owner = await login(HOME, OWNER);
    [, view] = await owner("/game-config");
    assert.deepEqual(
      view.chatbotServers.map((row) => [row.name, row.home]),
      [
        ["Server chính", true],
        ["Server khác", false],
      ],
    );
    [status, view] = await owner("/chatbot-access", open);
    assert.equal(status, 200);
    assert.equal(view.servers[1].daily, 20);
    [status] = await owner("/chatbot-access", { ...open, guildId: "9" });
    assert.equal(status, 404);
    [, view] = await staff("/game-config");
    assert.equal(view.chatbot.access.level, "shared");
    assert.equal(view.chatbot.access.monthly, 300);
    assert.deepEqual(
      view.chatbot.items.map((item) => item.key),
      ["CHATBOT_DAILY_LIMIT", "CHATBOT_CHANNEL"],
    );
    const { rows } = await backend.getAudit(OTHER, { section: "commands" });
    assert.match(rows[0].changes[0].label, /khóa của chủ bot/);
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  global.fetch = fakeFetch;
  await testLevels();
  await testCaps();
  await testLocked();
  await testCommand();
  global.fetch = realFetch;
  await testWeb();
  console.log("chatbot access tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
