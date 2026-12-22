"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");
const { db } = require("../src/db");
const { serverLogStore, TYPES } = require("../src/serverLog/store");
const { moderationStore } = require("../src/moderation/store");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const USER = "200000000000000001";
const LOG = "300000000000000001";
const MUTE = "400000000000000001";

const allowed = { value: true };
const channel = {
  id: LOG,
  name: "log",
  type: ChannelType.GuildText,
  parentId: null,
  rawPosition: 0,
  permissionsFor: () => ({ has: () => allowed.value }),
};
const guild = {
  id: GUILD,
  name: "Server thử",
  memberCount: 120,
  premiumSubscriptionCount: 3,
  premiumTier: 1,
  channels: { cache: new Map([[LOG, channel]]) },
  roles: {
    cache: new Map([
      [MUTE, { id: MUTE, name: "Muted", position: 1, color: 0 }],
    ]),
  },
  members: {
    me: {
      permissions: { has: () => true },
      roles: { highest: { position: 9 } },
    },
    fetch: async () => {
      throw new Error("Unknown Member");
    },
  },
};
const client = {
  guilds: { cache: new Map([[GUILD, guild]]) },
  users: {
    fetch: async (id) => ({
      id,
      username: "nam",
      globalName: "Nam",
      displayAvatarURL: () => null,
    }),
  },
};

// Cảnh báo máy chủ phụ thuộc máy chạy test nên bỏ qua ở đây.
const overview = async (backend) => {
  const view = await backend.getOverview(GUILD);
  view.warnings = view.warnings.filter((item) => item.tab !== "health");
  return view;
};

(async () => {
  let view = await overview(createAdminBackend(client, { db }));
  assert.deepEqual(view.failed, []);
  assert.ok([0, 1, 2].includes(view.health.status));
  assert.ok(Number.isFinite(view.health.memory));
  assert.equal(view.stats.members.total, 120);
  assert.deepEqual(view.stats.boost, { count: 3, tier: 1 });
  assert.equal(view.stats.giveaways.running, 0);
  assert.equal(view.stats.chatbot.today, 0);
  assert.equal(
    view.features.some((item) => item.on),
    false,
  );
  assert.deepEqual(view.warnings.map((item) => item.tab).sort(), [
    "logs",
    "mod",
  ]);

  // Tên và avatar server cho thanh tiêu đề.
  const backend = createAdminBackend(client, { db });
  assert.deepEqual(backend.guildInfo(GUILD), {
    name: "Server thử",
    icon: null,
  });
  guild.iconURL = ({ size }) =>
    `https://cdn.discordapp.com/icons/x.png?${size}`;
  assert.match(backend.guildInfo(GUILD).icon, /x\.png\?128$/);

  // Bật mod log và role mute thì hết cảnh báo; có lịch sử xử lý.
  const store = serverLogStore();
  const config = store.config(GUILD);
  assert.ok(TYPES.includes("mod"));
  store.setConfig(
    GUILD,
    { ...config, mod: { enabled: true, channelId: LOG } },
    USER,
  );
  const mod = moderationStore();
  mod.setMuteRole(GUILD, MUTE, USER);
  for (let i = 1; i <= 7; i++)
    mod.log({
      guildId: GUILD,
      action: i === 7 ? "ban" : "kick",
      targetId: USER,
      moderatorId: USER,
      reason: "riêng tư",
      now: i,
    });
  view = await overview(createAdminBackend(client, { db }));
  assert.deepEqual(view.warnings, []);
  assert.equal(view.recent.length, 5);
  assert.deepEqual(view.recent[0], {
    action: "ban",
    target: "Nam",
    moderator: "Nam",
    at: 7,
  });
  allowed.value = false;
  view = await overview(createAdminBackend(client, { db }));
  assert.match(view.warnings[0].text, /thiếu quyền gửi log Mod vào #log/);
  guild.channels.cache.delete(LOG);
  view = await overview(createAdminBackend(client, { db }));
  assert.match(view.warnings[0].text, /Mod đã bị xóa/);

  // Một dịch vụ lỗi: các mục khác vẫn có số.
  const broken = createAdminBackend(client, {
    db,
    activity: {
      report() {
        throw new Error("hỏng");
      },
    },
  });
  view = await overview(broken);
  assert.deepEqual(view.failed, [{ name: "Hoạt động", message: "hỏng" }]);
  assert.equal(view.stats.activity, null);
  assert.equal(view.stats.members.total, 120);
  console.log("admin overview tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
