"use strict";

process.env.DB_PATH = ":memory:";
process.env.ADMIN_USER_ID = "200000000000000099";
const assert = require("node:assert/strict");
const { ChannelType, PermissionsBitField } = require("discord.js");
const { db } = require("../src/db");
const {
  compileWords,
  contentKey,
  createSpamTracker,
} = require("../src/automod/engine");
const {
  createAutomodConfig,
  normalizeConfig,
} = require("../src/automod/config");
const { createAutomod } = require("../src/automod");
const format = require("../src/serverLog/format");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const BOT = "200000000000000097";
const USER = "200000000000000001";
const ADMIN = "200000000000000099";
const VIP = "400000000000000003";
const C = {
  general: "300000000000000001",
  memes: "300000000000000002",
  games: "300000000000000003",
  trap: "300000000000000004",
  voice: "300000000000000005",
};
let clock = Date.UTC(2026, 11, 17, 9);
const now = () => clock;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function testWords() {
  const match = compileWords(["dit", "địt mẹ", "*discord.gg*", "http*", "đĩ"]);
  assert.equal(match("Địt   MẸ mày"), "dit");
  assert.equal(match("ê đ.i.t"), null);
  // Từ có dấu chỉ khớp đúng dấu: không bắt nhầm "đi".
  assert.equal(match("đi chơi không"), null);
  assert.equal(match("ĐĨ"), "đĩ");
  assert.equal(match("vào discord.gg/abc nha"), "*discord.gg*");
  assert.equal(match("https://x.y"), "http*");
  // Nguyên từ: "dit" không khớp "edit".
  assert.equal(match("edit lại"), null);
  assert.equal(compileWords([])("bất kỳ"), null);
  // Luật "@here" chỉ khớp lời nhắc thật, không khớp chữ "where".
  const ping = compileWords(["*@here*", "*@everyone*"]);
  assert.equal(ping("where are you"), null);
  assert.equal(ping("somewhere over there"), null);
  assert.equal(ping("everyone come here"), null);
  assert.equal(ping("hi @here nhé"), "*@here*");
  assert.equal(ping("@everyone ơi"), "*@everyone*");
  // Luật thường vẫn bỏ qua "@" như trước.
  assert.equal(compileWords(["here"])("ping @here"), "here");
}

function testSpamTracker() {
  const tracker = createSpamTracker({ now });
  const record = (channelId, messageId, content = "mua acc rẻ") =>
    tracker.record({
      guildId: GUILD,
      userId: USER,
      key: contentKey(content),
      channelId,
      messageId,
      windowMs: 30_000,
      threshold: 3,
    });
  assert.equal(record(C.general, "1"), null);
  // Cùng kênh lặp lại không tính thêm kênh.
  assert.equal(record(C.general, "2"), null);
  assert.equal(record(C.memes, "3", "nội dung khác"), null);
  const hits = record(C.memes, "4", "MUA  acc rẻ");
  assert.equal(hits, null);
  const found = record(C.games, "5");
  assert.deepEqual(
    found.map((hit) => hit.messageId),
    ["1", "2", "4", "5"],
  );
  // Đã xử lý thì quên, không phạt lặp.
  assert.equal(record(C.trap, "6"), null);
  // Ngoài khoảng thời gian thì không tính.
  clock += 31_000;
  assert.equal(record(C.general, "7"), null);
  assert.equal(record(C.memes, "8"), null);
  clock += 31_000;
  assert.equal(record(C.games, "9"), null);
  assert.equal(contentKey("a"), null);
  assert.equal(contentKey("", ["x.png"]), "files:x.png");
}

function testConfig() {
  const store = createAutomodConfig(db, { now });
  const config = store.config(GUILD);
  assert.deepEqual(config.wordRules, []);
  assert.equal(config.honeypot.action, "ban");
  assert.throws(
    () =>
      normalizeConfig(
        { wordRules: [{ name: "Tục", enabled: true, list: [] }] },
        { strict: true },
      ),
    /Luật "Tục": nhập ít nhất một từ/,
  );
  assert.throws(
    () =>
      normalizeConfig({ wordRules: [{ action: "nuke" }] }, { strict: true }),
    /Hành động/,
  );
  assert.throws(
    () =>
      normalizeConfig(
        { spam: { action: "mute", duration: "10m 2h" } },
        { strict: true },
      ),
    /Thời gian mute/,
  );
  assert.throws(
    () => normalizeConfig({ spam: { threshold: 1 } }, { strict: true }),
    /Số kênh/,
  );
  assert.throws(
    () => normalizeConfig({ honeypot: { enabled: true } }, { strict: true }),
    /Chọn kênh bẫy/,
  );
  assert.throws(
    () =>
      normalizeConfig(
        { wordRules: Array.from({ length: 21 }, () => ({})) },
        { strict: true },
      ),
    /Tối đa 20 luật/,
  );
  assert.throws(
    () =>
      normalizeConfig(
        {
          wordRules: [
            { list: Array.from({ length: 600 }, (_, i) => "a" + i) },
            { list: Array.from({ length: 600 }, (_, i) => "b" + i) },
          ],
        },
        { strict: true },
      ),
    /Tổng số từ cấm tối đa 1000/,
  );
  // Cấu hình cũ một luật tự chuyển thành luật đầu tiên.
  const migrated = normalizeConfig({
    words: { enabled: true, list: ["x"], action: "ban" },
  });
  assert.deepEqual(migrated.wordRules, [
    {
      id: "1",
      name: "Từ cấm",
      enabled: true,
      list: ["x"],
      action: "ban",
      duration: "10m",
      warning: "",
    },
  ]);
  const saved = store.setConfig(
    GUILD,
    {
      wordRules: [
        { id: "1", enabled: true, list: [" dit ", "dit", ""], action: "mute" },
        { id: "1", name: "Quảng cáo", list: ["*discord.gg*"] },
      ],
    },
    ADMIN,
  );
  assert.deepEqual(saved.wordRules[0].list, ["dit"]);
  assert.equal(saved.wordRules[0].name, "Luật 1");
  assert.equal(saved.wordRules[0].duration, "10m");
  // Trùng mã luật: tự đổi mã.
  assert.equal(saved.wordRules[1].id, "2");
}

function fakeWorld() {
  const deleted = [];
  const sent = [];
  const runs = [];
  const timeouts = [];
  const member = (id, roles = []) => ({
    id,
    roles: { cache: new Map(roles.map((role) => [role, { id: role }])) },
    permissions: new PermissionsBitField([]),
    timeout: async (ms, reason) => timeouts.push({ id, ms, reason }),
  });
  const channels = new Map();
  const guild = {
    id: GUILD,
    ownerId: "200000000000000050",
    members: { me: { id: BOT } },
  };
  for (const id of Object.values(C))
    channels.set(id, {
      id,
      messages: { delete: async (messageId) => deleted.push(messageId) },
      send: async (payload) => {
        sent.push({ channelId: id, ...payload });
        return { delete: async () => {} };
      },
    });
  let seq = 0;
  const message = (channelId, content, { author = USER, roles = [] } = {}) => ({
    id: String(900000000000000000n + BigInt(++seq)),
    guildId: GUILD,
    guild,
    channelId,
    channel: channels.get(channelId),
    author: { id: author, username: "u" + author.slice(-2), bot: false },
    member: member(author, roles),
    content,
    attachments: new Map(),
    delete: async function () {
      deleted.push(this.id);
    },
  });
  const moderation = {
    async run(action, ctx) {
      runs.push({ action, ...ctx });
      if (action === "mute" && moderation.noMuteRole)
        throw Object.assign(new Error("no role"), { code: "NO_MUTE_ROLE" });
      return {};
    },
  };
  return {
    deleted,
    sent,
    runs,
    timeouts,
    message,
    moderation,
    client: { channels: { cache: channels } },
  };
}

// Nội dung cảnh cáo riêng của từng luật.
async function testWarning() {
  const rule = {
    enabled: true,
    list: ["t!rank"],
    warning: " {user} dùng /diemchat xem nhé, {user} ",
  };
  const store = {
    config: () =>
      normalizeConfig(
        {
          wordRules: [rule],
          honeypot: {
            enabled: true,
            channelId: C.trap,
            action: "warn",
            warning: "Đừng chat ở đây @everyone",
          },
        },
        { strict: true },
      ),
  };
  const world = fakeWorld();
  const automod = createAutomod({
    client: world.client,
    moderation: world.moderation,
    store,
    now,
  });
  assert.equal(automod.inspect(world.message(C.general, "T!rank")), true);
  automod.inspect(world.message(C.trap, "hi"));
  await flush();
  await flush();
  assert.deepEqual(
    world.sent.map((item) => item.content),
    [
      `<@${USER}> dùng /diemchat xem nhé, <@${USER}>`,
      "Đừng chat ở đây @everyone",
    ],
  );
  assert.deepEqual(world.sent[1].allowedMentions, { users: [USER] });
  assert.throws(
    () =>
      normalizeConfig(
        { wordRules: [{ ...rule, warning: "a".repeat(501) }] },
        { strict: true },
      ),
    /cảnh cáo .* tối đa 500/,
  );
  automod.stop();
}

async function testRuntime() {
  const store = createAutomodConfig(db, { now });
  store.setConfig(
    GUILD,
    {
      wordRules: [
        { id: "1", name: "Tục", enabled: true, list: ["dit"], action: "warn" },
        {
          id: "2",
          name: "Quảng cáo",
          enabled: true,
          list: ["*discord.gg*", "*free nitro*"],
          action: "kick",
        },
        { id: "3", name: "Tắt", enabled: false, list: ["chao"], action: "ban" },
      ],
      spam: {
        enabled: true,
        channels: [C.general, C.memes, C.games],
        threshold: 3,
        windowSeconds: 30,
        action: "mute",
        duration: "1h",
      },
      honeypot: { enabled: true, channelId: C.trap, action: "ban" },
      exemptRoles: [VIP],
    },
    ADMIN,
  );
  const world = fakeWorld();
  const reports = [];
  const automod = createAutomod({
    client: world.client,
    moderation: world.moderation,
    store,
    report: (event) => reports.push(event),
    now,
  });

  // Tin bình thường: không xử lý.
  assert.equal(
    automod.inspect(world.message(C.general, "chào mọi người")),
    false,
  );

  // Từ cấm: xóa tin + cảnh cáo, không gọi moderation.
  const bad = world.message(C.general, "dit con");
  assert.equal(automod.inspect(bad), true);
  await flush();
  await flush();
  assert.deepEqual(world.deleted, [bad.id]);
  assert.match(world.sent[0].content, /từ cấm/);
  assert.deepEqual(world.sent[0].allowedMentions, { users: [USER] });
  assert.equal(
    world.sent[0].content,
    `⚠️ <@${USER}>, tin nhắn bị xóa: tin nhắn chứa từ cấm.`,
  );
  assert.equal(world.runs.length, 0);
  assert.equal(reports[0].rule, "words");
  assert.equal(reports[0].matched, "dit");
  assert.equal(reports[0].ruleName, "Tục");
  // Vi phạm tiếp trong 10 giây: vẫn xóa, không cảnh cáo lặp.
  automod.inspect(world.message(C.general, "dit"));
  await flush();
  await flush();
  assert.equal(world.deleted.length, 2);
  assert.equal(world.sent.length, 1);
  assert.match(reports[1].result.note, /10 giây/);

  // Luật đang tắt không xử lý.
  assert.equal(automod.inspect(world.message(C.general, "chao ban")), false);
  // Khớp hai luật: áp dụng hình phạt nặng nhất (kick > cảnh cáo).
  const both = world.message(C.general, "dit, vào discord.gg/abc", {
    author: "200000000000000066",
  });
  assert.equal(automod.inspect(both), true);
  await flush();
  await flush();
  assert.equal(world.runs.at(-1).action, "kick");
  assert.equal(world.runs.at(-1).reason, "Automod: từ cấm (Quảng cáo)");
  assert.equal(reports.at(-1).ruleName, "Quảng cáo");
  assert.match(
    format.automodEvent(reports.at(-1), clock).description,
    /Từ cấm: Quảng cáo/,
  );
  // Cooldown tính riêng theo luật: người đã bị cảnh cáo (luật Tục) vẫn bị kick (luật Quảng cáo).
  automod.inspect(world.message(C.general, "free nitro đây"));
  await flush();
  await flush();
  assert.equal(world.runs.at(-1).targetId, USER);
  assert.equal(world.runs.at(-1).action, "kick");

  // Admin (kể cả chủ bot) không được miễn: chỉ role trong Miễn trừ được bỏ qua.
  assert.equal(
    automod.inspect(world.message(C.general, "dit", { author: ADMIN })),
    true,
  );
  await flush();
  await flush();
  assert.equal(reports.at(-1).user.id, ADMIN);
  assert.equal(reports.at(-1).rule, "words");
  assert.equal(
    automod.inspect(world.message(C.trap, "hi", { roles: [VIP] })),
    false,
  );

  // Spam 3 kênh: xóa cả 3 bản, mute 1h; chưa có role mute thì dùng timeout.
  world.moderation.noMuteRole = true;
  const spam = [C.general, C.memes, C.games].map((id) =>
    world.message(id, "Mua acc giá rẻ tại đây"),
  );
  assert.equal(automod.inspect(spam[0]), false);
  assert.equal(automod.inspect(spam[1]), false);
  assert.equal(automod.inspect(spam[2]), true);
  await flush();
  await flush();
  for (const item of spam) assert.ok(world.deleted.includes(item.id));
  assert.equal(world.runs.at(-1).action, "mute");
  assert.deepEqual(world.runs.at(-1).duration, { h: 1 });
  assert.equal(world.timeouts[0].ms, 3600_000);
  assert.match(world.timeouts[0].reason, /spam/);
  const spamReport = reports.at(-1);
  assert.equal(spamReport.channels, 3);
  assert.equal(spamReport.deleted, 3);
  assert.match(spamReport.result.note, /timeout/);

  // Kênh bẫy: ban ngay, bot là người thực hiện.
  const trapped = world.message(C.trap, "check my profile", {
    author: "200000000000000077",
  });
  assert.equal(automod.inspect(trapped), true);
  await flush();
  await flush();
  const ban = world.runs.at(-1);
  assert.equal(ban.action, "ban");
  assert.equal(ban.targetId, "200000000000000077");
  assert.equal(ban.moderator.id, BOT);
  assert.equal(ban.reason, "Automod: chat vào kênh bẫy");
  assert.ok(world.deleted.includes(trapped.id));

  // Lỗi khi phạt được ghi vào log thay vì làm hỏng bot.
  world.moderation.run = async () => {
    throw Object.assign(new Error("Role của bot phải cao hơn"), {
      code: "BOT_HIERARCHY",
    });
  };
  automod.inspect(world.message(C.trap, "x", { author: "200000000000000078" }));
  await flush();
  await flush();
  assert.equal(reports.at(-1).result.ok, false);
  const embed = format.automodEvent(reports.at(-1), clock);
  assert.match(embed.description, /Kênh bẫy/);
  assert.match(
    embed.fields.find((field) => field.name === "Kết quả").value,
    /❌ Role của bot/,
  );
  // Tin của bot và tin ngoài server: bỏ qua.
  const botMessage = world.message(C.trap, "x");
  botMessage.author.bot = true;
  assert.equal(automod.inspect(botMessage), false);
  automod.stop();
}

function testBackend() {
  const channel = (id, name, type) => ({
    id,
    name,
    type,
    parentId: null,
    rawPosition: Number(id.slice(-2)),
    permissionsFor: () => ({ has: () => true }),
  });
  const guild = {
    id: GUILD,
    name: "Test",
    channels: {
      cache: new Map(
        [
          channel(C.general, "chung", ChannelType.GuildText),
          channel(C.trap, "bay", ChannelType.GuildText),
        ].map((item) => [item.id, item]),
      ),
    },
    members: {
      me: { id: BOT, permissions: new PermissionsBitField(["ManageMessages"]) },
    },
    roles: {
      cache: new Map([
        [GUILD, { id: GUILD, name: "@everyone", position: 0, color: 0 }],
        [VIP, { id: VIP, name: "VIP", position: 1, color: 0 }],
      ]),
    },
  };
  const backend = createAdminBackend(
    { guilds: { cache: new Map([[GUILD, guild]]) } },
    { db },
  );
  const view = backend.getAutomod(GUILD);
  assert.ok(view.missing.includes("Ban"));
  assert.ok(!view.missing.some((item) => /xóa tin/.test(item)));
  // Kênh trong cấu hình cũ đã bị xóa: không trả về.
  assert.deepEqual(view.config.spam.channels, [C.general]);
  assert.equal(view.config.honeypot.channelId, C.trap);
  assert.throws(
    () =>
      backend.setAutomod(
        GUILD,
        { honeypot: { enabled: true, channelId: "300000000000000088" } },
        ADMIN,
      ),
    /Kênh bẫy không thuộc server/,
  );
  assert.throws(
    () =>
      backend.setAutomod(GUILD, { exemptRoles: ["400000000000000088"] }, ADMIN),
    /role không thuộc server/,
  );
  const saved = backend.setAutomod(
    GUILD,
    { spam: { enabled: true, threshold: 4, windowSeconds: 60 } },
    ADMIN,
  );
  assert.equal(saved.config.spam.threshold, 4);
  assert.equal(saved.config.wordRules.length, 0);
}

(async () => {
  testWords();
  testSpamTracker();
  testConfig();
  await testWarning();
  await testRuntime();
  testBackend();
  console.log("automod tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
