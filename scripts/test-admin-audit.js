"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ChannelType } = require("discord.js");
const { db } = require("../src/db");
const { createAdminAudit, adminAudit, diffRows } = require("../src/adminAudit");
const { trackGame, trackEmbed } = require("../src/adminAudit/discord");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const PLAYER = "200000000000000002";
const CHAT = "300000000000000001";
const GAME = "300000000000000002";
const ROLE = "400000000000000001";

function testStore() {
  let at = 1_000 * 86_400_000;
  const audit = createAdminAudit(new Database(":memory:"), { now: () => at });
  const base = { guildId: GUILD, userId: ADMIN, section: "mod" };
  let value = 1;
  const rows = () => [["a", "Mục A", value]];
  assert.equal(
    audit.track(base, rows, () => (value = 2)),
    2,
  );
  audit.track(base, rows, () => (value = 2));
  assert.equal(audit.list(GUILD).length, 1, "không đổi gì thì không ghi");
  assert.deepEqual(audit.list(GUILD)[0].changes, [
    { label: "Mục A", before: "1", after: "2" },
  ]);
  assert.throws(() =>
    audit.track(base, rows, () => {
      throw new Error("sai");
    }),
  );
  // Chụp cấu hình lỗi vẫn phải lưu được cấu hình.
  const error = console.error;
  console.error = () => {};
  const broken = () => {
    throw new Error("hỏng");
  };
  assert.equal(
    audit.track(base, broken, () => "đã lưu"),
    "đã lưu",
  );
  console.error = error;
  assert.equal(audit.list(GUILD).length, 1);

  audit.record({ ...base, userId: PLAYER, section: "logs", source: "discord" });
  audit.record({ ...base, guildId: "9", section: "logs" });
  assert.deepEqual(audit.editors(GUILD), [PLAYER, ADMIN]);
  assert.equal(audit.list(GUILD, { userId: PLAYER }).length, 1);
  assert.equal(audit.list(GUILD, { section: "logs" }).length, 1);
  const [newest] = audit.list(GUILD, { limit: 1 });
  assert.equal(newest.source, "discord");
  assert.equal(audit.list(GUILD, { before: newest.id })[0].section, "mod");
  // Quá 180 ngày thì dọn.
  at += 181 * 86_400_000;
  audit.record(base);
  assert.equal(audit.list(GUILD).length, 1);
  assert.equal(audit.list("9").length, 0);

  const ref = (id) => ({ id, text: "#" + id });
  assert.deepEqual(
    diffRows(
      [["c", "Kênh", [ref("1"), ref("2")]]],
      [
        ["c", "Kênh", [ref("2"), ref("3")]],
        ["d", "Trống", ""],
      ],
    ),
    [{ label: "Kênh", added: ["#3"], removed: ["#1"] }],
  );
}

function fakeGuild() {
  const channel = (id, name) => ({
    id,
    name,
    type: ChannelType.GuildText,
    guildId: GUILD,
    parentId: null,
    rawPosition: 1,
    permissionsFor: () => ({ has: () => true }),
  });
  const member = (id, admin) => ({
    id,
    displayName: admin ? "Nam" : "Linh",
    permissions: { has: () => admin },
    roles: { cache: new Map() },
    user: { id, username: "u" + id.slice(-1), displayAvatarURL: () => null },
  });
  const members = new Map([
    [ADMIN, member(ADMIN, true)],
    [PLAYER, member(PLAYER, false)],
  ]);
  return {
    id: GUILD,
    name: "Server thử",
    channels: {
      cache: new Map([
        [CHAT, channel(CHAT, "chung")],
        [GAME, channel(GAME, "casino")],
      ]),
    },
    roles: {
      cache: new Map([
        [
          ROLE,
          {
            id: ROLE,
            name: "Mod",
            position: 1,
            color: 0,
            permissions: { has: () => false },
          },
        ],
      ]),
    },
    members: {
      me: {
        id: "1",
        permissions: { has: () => true },
        roles: { highest: { position: 9 } },
      },
      cache: members,
      fetch: async (id) => {
        if (!members.has(id)) throw new Error("Unknown member");
        return members.get(id);
      },
    },
    emojis: { cache: new Map() },
    iconURL: () => null,
  };
}

async function testBackend(guild, backend) {
  const last = async () => (await backend.getAudit(GUILD)).rows[0];
  const count = async () => (await backend.getAudit(GUILD)).rows.length;

  backend.setBlocked(GUILD, [CHAT], ADMIN);
  backend.setBlocked(GUILD, [CHAT], ADMIN);
  assert.equal(await count(), 1);
  let row = await last();
  assert.equal(row.section, "channels");
  assert.equal(row.source, "web");
  assert.deepEqual(row.changes, [
    { label: "Kênh bị chặn", added: ["#chung"], removed: [] },
  ]);
  assert.throws(() => backend.setBlocked(GUILD, ["5"], ADMIN));
  assert.equal(await count(), 1, "lưu lỗi thì không ghi");

  await backend.setPermissions(
    GUILD,
    { giveaway: { roles: [ROLE], above: true } },
    ADMIN,
  );
  row = await last();
  assert.deepEqual(row.changes, [
    { label: "Giveaway", added: ["@Mod"], removed: [] },
    { label: "Giveaway · gồm cả role cao hơn", before: null, after: "Có" },
  ]);
  await assert.rejects(backend.setPermissions(GUILD, {}, PLAYER));

  await backend.setModeration(GUILD, { muteRoleId: ROLE }, ADMIN);
  assert.deepEqual((await last()).changes, [
    { label: "Role mute", before: null, after: "@Mod" },
  ]);

  const { config } = backend.getAutomod(GUILD);
  config.wordRules.push({
    name: "Link lậu",
    enabled: true,
    list: ["xau"],
    action: "delete",
  });
  backend.setAutomod(GUILD, config, ADMIN);
  row = await last();
  assert.ok(row.changes.some((c) => c.added?.includes("xau")));

  const logs = backend.getLogs(GUILD).config;
  logs.mod = { enabled: true, channelId: CHAT };
  backend.setLogs(GUILD, logs, ADMIN);
  assert.deepEqual(
    (await last()).changes.map((c) => [c.label, c.after]),
    [
      ["Log Mod", "Bật"],
      ["Log Mod · kênh nhận", "#chung"],
    ],
  );

  backend.setCommands(
    GUILD,
    { embed: { auto: false, scope: "all", channels: [] } },
    ADMIN,
  );
  assert.deepEqual((await last()).changes, [
    { label: "Tự đổi link", before: "Bật", after: "Tắt" },
  ]);

  backend.setGameConfigs(
    GUILD,
    {
      changes: [
        { key: "MAX_BET_taixiu", value: "50000" },
        { key: "CHANNELS_taixiu", value: GAME },
        { key: "MAINTENANCE_taixiu", value: 1 },
        { key: "REWARD_COVUA", value: 200 },
      ],
    },
    ADMIN,
  );
  row = await last();
  assert.deepEqual(row.changes, [
    {
      label: "Giới hạn cược · Tài xỉu",
      before: "100.000",
      after: "50.000",
    },
    { label: "Kênh trò chơi · Tài xỉu", added: ["#casino"], removed: [] },
    { label: "Bảo trì · Tài xỉu", before: "Tắt", after: "Bật" },
    { label: "Thưởng · Cờ vua", before: "100", after: "200" },
  ]);

  // Giveaway: tạo, sửa, hủy.
  const draft = await backend.saveGiveaway(
    GUILD,
    null,
    { title: "Quà", prize: "100 xu", channelId: CHAT },
    ADMIN,
  );
  assert.equal((await last()).action, "tạo nháp");
  await backend.saveGiveaway(GUILD, draft.seq, { prize: "200 xu" }, ADMIN);
  row = await last();
  assert.equal(row.target, `#${draft.seq} 200 xu`);
  assert.deepEqual(row.changes, [
    { label: "Phần thưởng", before: "100 xu", after: "200 xu" },
  ]);
  await backend.giveawayAction(GUILD, draft.seq, "cancel", {}, ADMIN);
  assert.equal((await last()).action, "xóa nháp");

  // Điểm chat.
  const points = backend.getChatPoints(GUILD).config;
  backend.setChatPoints(
    GUILD,
    { ...points, min: 5, noChannels: [CHAT] },
    ADMIN,
  );
  assert.deepEqual(
    (await last()).changes.map((c) => c.label),
    ["Điểm ít nhất mỗi tin", "Kênh không tính điểm"],
  );
  await backend.adjustChatPoints(
    GUILD,
    { userId: PLAYER, op: "add", amount: 1500, note: "thưởng sự kiện" },
    ADMIN,
  );
  row = await last();
  assert.equal(row.target, `Linh (${PLAYER})`);
  assert.deepEqual(row.changes, [
    { label: "Tổng điểm", before: "0", after: "1.500" },
    { label: "Lý do", before: null, after: "thưởng sự kiện" },
  ]);

  // Booster.
  const booster = require("../src/booster/service").boosters().store;
  const boost = structuredClone(booster.config(GUILD));
  boost.roles.graceHours = 48;
  backend.setBooster(GUILD, boost, ADMIN);
  assert.deepEqual((await last()).changes, [
    { label: "Role riêng · giữ thêm (giờ)", before: "24", after: "48" },
  ]);

  // Lệnh Discord sửa cùng cấu hình.
  const ctx = { guild, guildId: GUILD, user: { id: PLAYER } };
  const { setGameConfig } = require("../src/services/gameConfigService");
  trackGame(ctx, ["MAX_BET_taixiu"], () =>
    setGameConfig(GUILD, "MAX_BET_taixiu", 70_000, PLAYER),
  );
  row = await last();
  assert.equal(row.source, "discord");
  assert.equal(row.userId, PLAYER);
  assert.equal(row.changes[0].after, "70.000");
  trackEmbed(ctx, () =>
    require("../src/services/embedLinkService").setAutoEnabled(
      GUILD,
      true,
      PLAYER,
    ),
  );
  assert.equal((await last()).changes[0].label, "Tự đổi link");

  // Mọi khóa sửa được trên web đều đổi được thành chữ.
  const { ALLOWED } = require("../src/webGames/gameConfigAdmin");
  const { gameRows } = require("../src/adminAudit/describe");
  for (const [key, label] of gameRows(guild, GUILD, [...ALLOWED]))
    assert.ok(label && !label.includes("undefined"), key);

  const view = await backend.getAudit(GUILD, { user: PLAYER });
  assert.equal(view.rows.length, 2);
  assert.deepEqual(view.editors, [PLAYER, ADMIN]);
  assert.equal(view.people[ADMIN].name, "Nam");
  assert.equal(
    (await backend.getAudit(GUILD, { section: "booster" })).rows.length,
    1,
  );
}

// Thông báo, reaction role, Booster: dùng dịch vụ giả, không cần Discord.
async function testActions(client) {
  let panels = [];
  const backend = createAdminBackend(client, {
    db,
    audit: createAdminAudit(new Database(":memory:")),
    announce: { send: async () => ({ url: "https://discord.com/x" }) },
    reactionRole: {
      store: { list: () => panels },
      save: async (guild, input, id) => {
        const panel = {
          id: Number(id) || 7,
          channelId: CHAT,
          color: 255,
          ...input,
        };
        panels = [panel];
        return { panel, warnings: [] };
      },
      remove: async () => (panels = []),
    },
    booster: { reviewIcon: async () => {}, removeRoleOf: async () => {} },
  });
  const last = async () => (await backend.getAudit(GUILD)).rows[0];
  await backend.sendAnnounce(
    GUILD,
    {
      style: "message",
      channelId: CHAT,
      title: "không dùng",
      content: "Chào",
      ping: "roles",
      pingRoles: [ROLE],
    },
    ADMIN,
  );
  let row = await last();
  assert.equal(row.target, "#chung");
  assert.deepEqual(row.changes, [
    { label: "Ping", added: ["@Mod"], removed: [] },
    { label: "Nội dung", before: null, after: "Chào" },
    { label: "Link tin", before: null, after: "https://discord.com/x" },
  ]);
  const panel = {
    title: "Màu",
    description: "",
    mode: "single",
    items: [{ emoji: "🎉", roleId: ROLE }],
  };
  await backend.saveReactionRole(GUILD, null, panel, ADMIN);
  assert.equal((await last()).action, "tạo bảng");
  await backend.saveReactionRole(GUILD, "7", { ...panel, items: [] }, ADMIN);
  row = await last();
  assert.equal(row.action, "sửa");
  assert.deepEqual(row.changes, [
    { label: "Role", added: [], removed: ["🎉 @Mod"] },
  ]);
  await backend.removeReactionRole(GUILD, "7", ADMIN);
  row = await last();
  assert.equal(row.action, "xóa bảng");
  assert.equal(row.target, "Màu");
  await backend.boosterAction(GUILD, PLAYER, "approve", ADMIN);
  row = await last();
  assert.equal(row.action, "duyệt icon role");
  assert.equal(row.target, `Linh (${PLAYER})`);
}

async function testWeb(backend) {
  const config = { origin: "", secure: false };
  const web = createWebServer({
    games: [],
    config,
    admin: createAdminConsole({ config, backend }),
  });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const request = (path, options = {}) => fetch(config.origin + path, options);
  const login = async (userId) => {
    const ticket = web.issueAdminTicket(GUILD, userId).split("#ticket=")[1];
    const response = await request("/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: config.origin,
      },
      body: JSON.stringify({ ticket }),
    });
    return response.headers.get("set-cookie").split(";")[0];
  };
  try {
    assert.equal((await request("/admin/history")).status, 200);
    assert.equal((await request("/api/admin/audit")).status, 401);
    const Cookie = await login(ADMIN);
    const response = await request("/api/admin/audit?section=points", {
      headers: { Cookie },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).rows.length, 2);
    // Chỉ đọc: không có đường ghi hay xóa.
    for (const method of ["POST", "DELETE"]) {
      const denied = await request("/api/admin/audit", {
        method,
        headers: {
          Cookie,
          Origin: config.origin,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      assert.ok(denied.status >= 400);
    }
    // Người chỉ có quyền giveaway không xem được.
    backend.canGiveaway = async () => true;
    backend.isAdmin = async () => false;
    const limited = await login(PLAYER);
    const blocked = await request("/api/admin/audit", {
      headers: { Cookie: limited },
    });
    assert.equal(blocked.status, 403);
  } finally {
    await web.stop();
  }
}

async function main() {
  testStore();
  const guild = fakeGuild();
  const client = {
    user: { id: "1" },
    guilds: { cache: new Map([[GUILD, guild]]) },
  };
  const backend = createAdminBackend(client, { db });
  adminAudit();
  await testBackend(guild, backend);
  await testActions(client);
  await testWeb(backend);
  console.log("admin audit tests passed");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
