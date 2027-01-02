"use strict";

process.env.DB_PATH = ":memory:";
process.env.GUILD_ID = "100000000000000001"; // server chính
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");
const { db } = require("../src/db");
const config = require("../src/services/gameConfigService");
const channelsService = require("../src/services/gameChannelService");
const bets = require("../src/services/gameBetLimitService");
const wins = require("../src/services/winMultiplierService");
const rewards = require("../src/services/gameRewardService");
const gameConfig = require("../src/webGames/gameConfigAdmin");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const CH = {
  a: "300000000000000001",
  b: "300000000000000002",
  voice: "300000000000000003",
};
const channel = (id, name, type = ChannelType.GuildText) => [
  id,
  {
    id,
    name,
    type,
    rawPosition: 1,
    parentId: null,
    permissionsFor: () => ({ has: () => true }),
  },
];
const guild = {
  id: GUILD,
  name: "Server thử",
  channels: {
    cache: new Map([
      channel(CH.a, "game-1"),
      channel(CH.b, "game-2"),
      channel(CH.voice, "voice", ChannelType.GuildVoice),
    ]),
  },
  members: { me: null, fetch: async () => null },
};

function testRead() {
  const view = gameConfig.read(GUILD);
  assert.equal(view.maintenance.length, channelsService.GAMES.length);
  const vtv = view.maintenance.find((row) => row.game === "vuatiengviet");
  assert.equal(vtv.single, true);
  assert.equal(vtv.maintenance.value, 0);
  assert.deepEqual(vtv.channels.ids, []);
  assert.equal(view.limits.bets.length, bets.BET_GAMES.length);
  assert.equal(view.limits.bets[0].item.value, 100000);
  assert.equal(view.limits.wins.length, 3);
  assert.equal(view.limits.ante.key, "POKER_ANTE");
  const all = view.rewards.flatMap((section) => section.items);
  for (const key of [
    "ECONOMY_STARTING_COINS",
    "REWARD_COVUA",
    "GAME_COIN_DROP_MIN",
    "GACHA_RATE_UR",
  ])
    assert.ok(
      all.some((item) => item.key === key),
      key,
    );
  assert.ok(
    !all.some((item) => item.key.startsWith("GAME_DIAMOND")),
    "mục đã ngừng không hiện",
  );
  // Không rò RegExp/nội bộ.
  assert.ok(!JSON.stringify(view).includes("storage"));
}

function testWrite() {
  // Ghi nhiều mục cùng lúc: bảo trì, kênh, cược tối đa, hệ số thắng, thưởng, drop (min trước max đủ cao).
  gameConfig.write(
    guild,
    [
      { key: "MAINTENANCE_poker", value: "1" },
      { key: "CHANNELS_baucua", value: `${CH.a},${CH.b}` },
      { key: "CHANNELS_vuatiengviet", value: CH.b },
      { key: "MAX_BET_taixiu", value: "5000" },
      { key: "WIN_MULT_BLACKJACK", value: "2,5" },
      { key: "POKER_ANTE", value: "80" },
      { key: "ECONOMY_STARTING_COINS", value: "2500" },
      { key: "REWARD_COVUA", value: "300" },
      { key: "GAME_COIN_DROP_MIN", value: "900" },
      { key: "GAME_COIN_DROP_MAX", value: "1200" },
      { key: "GACHA_RATE_UR", value: "6" },
    ],
    ADMIN,
    db,
  );
  // Dịch vụ dùng chung (cũng là thứ /game đọc) thấy đúng giá trị.
  assert.equal(channelsService.isGameMaintenance(GUILD, "poker"), true);
  assert.deepEqual(
    channelsService
      .getGameChannels(GUILD, "baucua")
      .map((r) => r.channel_id)
      .sort(),
    [CH.a, CH.b],
  );
  assert.equal(
    channelsService.getGameChannel(GUILD, "vuatiengviet").channel_id,
    CH.b,
  );
  assert.equal(bets.getGameBetLimit(GUILD, "taixiu"), 5000);
  assert.equal(wins.getWinMultiplier(GUILD, "blackjack"), 2.5);
  assert.equal(config.getGameConfig(GUILD, "POKER_ANTE"), 80);
  assert.equal(config.getGameConfig(GUILD, "ECONOMY_STARTING_COINS"), 2500);
  assert.equal(rewards.getGameReward(GUILD, "covua"), 300);
  assert.equal(config.getGameConfig(GUILD, "GAME_COIN_DROP_MIN"), 900);
  assert.equal(config.getGameConfig(GUILD, "GAME_COIN_DROP_MAX"), 1200);
  const view = gameConfig.read(GUILD);
  assert.equal(
    view.maintenance.find((r) => r.game === "poker").maintenance.value,
    1,
  );
  assert.equal(
    view.maintenance.find((r) => r.game === "baucua").channels.customized,
    true,
  );
  assert.equal(view.limits.ante.customized, true);

  // Khoảng drop: đưa min lên trên max cũ cùng với max mới vẫn được (thử lại theo thứ tự).
  gameConfig.write(
    guild,
    [
      { key: "GAME_COIN_DROP_MIN", value: "2000" },
      { key: "GAME_COIN_DROP_MAX", value: "3000" },
    ],
    ADMIN,
    db,
  );
  assert.equal(config.getGameConfig(GUILD, "GAME_COIN_DROP_MIN"), 2000);
  assert.throws(
    () =>
      gameConfig.write(
        guild,
        [{ key: "GAME_COIN_DROP_MIN", value: "9000" }],
        ADMIN,
        db,
      ),
    /tối thiểu/,
  );
  assert.equal(config.getGameConfig(GUILD, "GAME_COIN_DROP_MIN"), 2000);

  // Khôi phục mặc định.
  gameConfig.write(
    guild,
    [
      { key: "MAX_BET_taixiu", reset: true },
      { key: "REWARD_COVUA", reset: true },
      { key: "CHANNELS_baucua", reset: true },
    ],
    ADMIN,
    db,
  );
  assert.equal(bets.getGameBetLimit(GUILD, "taixiu"), 100000);
  assert.equal(rewards.getGameReward(GUILD, "covua"), 100);
  assert.deepEqual(channelsService.getGameChannels(GUILD, "baucua"), []);
}

function testChatbot() {
  const view = gameConfig.read(GUILD).chatbot;
  assert.equal(view.items.length, 7);
  assert.equal(view.status.defaultModels.openai, "gpt-4o-mini");
  assert.deepEqual(gameConfig.read(GUILD).pity, { SR: 10, SSR: 25, UR: 50 });
  assert.ok(
    !JSON.stringify(view).includes(String(process.env.OPENAI_API_KEY || "sk-")),
    "không lộ khóa API",
  );
  gameConfig.write(
    guild,
    [
      { key: "CHATBOT_PROVIDER", value: "gemini" },
      { key: "OPENAI_MODEL", value: "gemini-a,gemini-b" },
      { key: "CHATBOT_DAILY_LIMIT", value: "40" },
      { key: "CHATBOT_CHANNEL", value: CH.a },
    ],
    ADMIN,
    db,
  );
  const chatbot = require("../src/services/chatbotService");
  assert.equal(chatbot.dailyLimit(GUILD), 40);
  assert.deepEqual(chatbot.models(GUILD), ["gemini-a", "gemini-b"]);
  assert.equal(chatbot.getChannelId(GUILD), CH.a);
  assert.throws(
    () =>
      gameConfig.write(
        guild,
        [{ key: "CHATBOT_PROVIDER", value: "skynet" }],
        ADMIN,
        db,
      ),
    /một trong/,
  );
  assert.throws(
    () =>
      gameConfig.write(
        guild,
        [{ key: "CHATBOT_CHANNEL", value: CH.voice }],
        ADMIN,
        db,
      ),
    /kênh văn bản/,
  );
  gameConfig.write(
    guild,
    [
      { key: "CHATBOT_CHANNEL", reset: true },
      { key: "CHATBOT_PROVIDER", reset: true },
    ],
    ADMIN,
    db,
  );
  assert.equal(chatbot.getChannelId(GUILD), null);
}

// Nút "Kiểm tra kết nối AI": thử từng model đã lưu, không lộ nội dung lỗi, không trừ lượt.
async function testConnection() {
  const saved = { fetch: global.fetch, key: process.env.OPENAI_API_KEY };
  const calls = [];
  const SECRET = "sk-bi-mat";
  global.fetch = async (url, options) => {
    const { model } = JSON.parse(options.body);
    calls.push({
      url: String(url),
      model,
      auth: options.headers.authorization,
    });
    if (model === "good")
      return { ok: true, status: 200, json: async () => ({}) };
    const [status, body] = {
      missing: [404, "no such model"],
      badkey: [400, `API key not valid: ${SECRET}`],
    }[model];
    return { ok: false, status, text: async () => body };
  };
  try {
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(() => gameConfig.testChatbot(GUILD, 0), /khóa API/);
    process.env.OPENAI_API_KEY = SECRET;
    gameConfig.write(
      guild,
      [{ key: "OPENAI_MODEL", value: "good,missing,badkey" }],
      ADMIN,
      db,
    );
    const rows = db
      .prepare("SELECT COUNT(*) AS n FROM chatbot_requests")
      .get().n;
    const { results } = await gameConfig.testChatbot(GUILD, 0);
    assert.deepEqual(
      results.map((row) => [row.model, row.ok, row.reason]),
      [
        ["good", true, undefined],
        ["missing", false, "model"],
        ["badkey", false, "key"],
      ],
    );
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => call.auth === "Bearer " + SECRET));
    assert.ok(!JSON.stringify(results).includes(SECRET), "không lộ khóa");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM chatbot_requests").get().n,
      rows,
      "không ghi vào thống kê",
    );
    await assert.rejects(() => gameConfig.testChatbot(GUILD, 5_000), /10 giây/);
    await gameConfig.testChatbot(GUILD, 10_000);
  } finally {
    global.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved.key;
  }
}

function testRejects() {
  const before = config.getGameConfig(GUILD, "POKER_ANTE");
  const bad = (changes, pattern) =>
    assert.throws(() => gameConfig.write(guild, changes, ADMIN, db), pattern);
  bad([], /không hợp lệ/);
  bad([{ key: "HARDCORE_BOSS_ROSTER_VERSION", value: "1" }], /không được phép/);
  bad([{ key: "DIAMOND_DROP_CHANCE", value: "1" }], /không được phép/);
  bad(
    [
      { key: "POKER_ANTE", value: "1" },
      { key: "POKER_ANTE", value: "2" },
    ],
    /hai lần/,
  );
  bad([{ key: "MAX_BET_taixiu", value: "5" }], /Giới hạn cược/);
  bad([{ key: "WIN_MULT_TAIXIU", value: "9" }], /Hệ số thắng/);
  bad([{ key: "REWARD_COVUA", value: "0" }], /Cờ vua/);
  bad([{ key: "CHANNELS_poker", value: CH.voice }], /kênh văn bản/);
  bad([{ key: "CHANNELS_poker", value: "300000000000000999" }], /kênh văn bản/);
  bad(
    [{ key: "CHANNELS_vuatiengviet", value: `${CH.a},${CH.b}` }],
    /Vua|hợp lệ/,
  );
  // Một mục sai thì mục đúng đi cùng cũng không được lưu.
  bad(
    [
      { key: "POKER_ANTE", value: "90" },
      { key: "MAX_BET_poker", value: "1" },
    ],
    /Giới hạn cược/,
  );
  assert.equal(config.getGameConfig(GUILD, "POKER_ANTE"), before);
}

async function testWeb() {
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  const backend = createAdminBackend(client, { db });
  const view = backend.getGameConfigs(GUILD);
  assert.deepEqual(
    view.channels.map((c) => c.name),
    ["game-1", "game-2"],
    "chỉ kênh văn bản",
  );
  const config2 = { origin: "", secure: false };
  const admin = createAdminConsole({
    config: config2,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config: config2, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config2.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config2.origin;
  try {
    assert.equal((await fetch(origin + "/admin/gameconfig.js")).status, 200);
    assert.match(await (await fetch(origin + "/admin/")).text(), /app\.js/);
    assert.equal(
      (await fetch(origin + "/admin/commands/gacha")).status,
      200,
      "tab con có URL riêng",
    );
    assert.equal((await fetch(origin + "/admin/commands/khac")).status, 404);
    assert.equal(
      (
        await fetch(origin + "/api/admin/game-config/test-ai", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: "{}",
        })
      ).status,
      401,
    );
    assert.equal((await fetch(origin + "/api/admin/game-config")).status, 401);
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    let response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const headers = {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: cookie,
    };
    response = await fetch(origin + "/api/admin/game-config", { headers });
    assert.equal(response.status, 200);
    response = await fetch(origin + "/api/admin/game-config", {
      method: "POST",
      headers,
      body: JSON.stringify({ changes: [{ key: "POKER_ANTE", value: "120" }] }),
    });
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.limits.ante.value, 120);
    assert.equal(config.getGameConfig(GUILD, "POKER_ANTE"), 120);
    response = await fetch(origin + "/api/admin/game-config", {
      method: "POST",
      headers,
      body: JSON.stringify({ changes: [{ key: "POKER_ANTE", value: "1" }] }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error || "", /Ante Poker/);
    response = await fetch(origin + "/api/admin/game-config", {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
}

(async () => {
  testRead();
  testWrite();
  testChatbot();
  await testConnection();
  testRejects();
  await testWeb();
  console.log("game config admin tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
