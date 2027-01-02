"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { ChannelType, Collection, PermissionFlagsBits } = require("discord.js");
const { db } = require("../src/db");
const {
  botPermissions,
  MODULES,
  LABELS,
} = require("../src/services/botPermissionService");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const G = "100000000000000001";
const ADMIN = "200000000000000001";
const CH = { a: "300000000000000001", b: "300000000000000002" };
const R = { low: "400000000000000001", high: "400000000000000002" };
const server = new Set(); // quyền bot có ở cả server
const denied = new Map(); // kênh → quyền bị tắt riêng
const extra = new Map(); // kênh → quyền cấp riêng
const named = (set) => ({
  has: (flag) => [...set].some((name) => PermissionFlagsBits[name] === flag),
});
const channel = (id, name) => [
  id,
  {
    id,
    name,
    type: ChannelType.GuildText,
    guildId: G,
    parentId: null,
    rawPosition: 1,
    permissionsFor: () =>
      named(
        [...server, ...(extra.get(id) || [])].filter(
          (flag) => !denied.get(id)?.includes(flag),
        ),
      ),
  },
];
const role = (id, name, position) => [
  id,
  { id, name, position, color: 0, managed: false, permissions: named([]) },
];
const guild = {
  id: G,
  name: "Server thử",
  iconURL: () => null,
  channels: { cache: new Collection([channel(CH.a, "a"), channel(CH.b, "b")]) },
  roles: {
    cache: new Collection([role(R.low, "Thấp", 1), role(R.high, "Cao", 9)]),
  },
  emojis: { cache: new Collection() },
  members: {
    me: {
      displayName: "Bot",
      get permissions() {
        return named(server);
      },
      roles: { highest: { name: "FAIRY", position: 5 } },
    },
    fetch: async (id) => ({
      id,
      permissions: { has: () => id === ADMIN },
      roles: { cache: new Map() },
      user: { id },
    }),
  },
};
const client = { guilds: { cache: new Collection([[G, guild]]) } };
const backend = createAdminBackend(client, { db });
const view = (page) => backend.getBotPermissions(G, page).modules[0];
const bad = (rows) => rows.filter((row) => !row.ok).map((row) => row.label);

function testSpec() {
  for (const [page, spec] of Object.entries(MODULES)) {
    const flags = [...spec.needs, ...Object.keys(spec.extras || {})];
    assert.equal(new Set(flags).size, flags.length, page);
    for (const flag of flags) {
      assert.ok(LABELS[flag], flag);
      assert.ok(PermissionFlagsBits[flag], flag);
    }
  }
  // Danh sách phải đủ quyền mà chính các tính năng đòi khi bật.
  const { REQUIRED } = require("../src/serverLog/permissions");
  for (const [flag] of REQUIRED) assert.ok(MODULES.logs.needs.includes(flag));
}

async function testCheck() {
  // Chưa cấp gì: thiếu hết phần bắt buộc, phần tùy chọn không tính vào số thiếu.
  let tickets = view("tickets");
  assert.equal(tickets.missing, MODULES.tickets.needs.length);
  const rr = view("rr");
  assert.equal(rr.missing, MODULES.rr.needs.length);
  assert.equal(bad(rr.extras).length, 2);

  for (const flag of MODULES.tickets.needs) server.add(flag);
  tickets = view("tickets");
  assert.equal(tickets.missing, 0);

  // Kênh đang cấu hình tắt riêng một quyền.
  const logs = require("../src/serverLog/store").serverLogStore();
  const config = logs.config(G);
  server.add("ViewAuditLog").add("AttachFiles");
  logs.setConfig(
    G,
    { ...config, mod: { enabled: true, channelId: CH.a } },
    ADMIN,
  );
  assert.equal(view("logs").missing, 0);
  denied.set(CH.a, ["EmbedLinks"]);
  assert.deepEqual(view("logs").channels, [
    { name: "a", missing: [LABELS.EmbedLinks] },
  ]);
  assert.equal(view("logs").missing, 1);
  denied.clear();
  // Chỉ cấp ở đúng kênh đang dùng: vẫn đủ. Quyền cấp server thì không thay được.
  server.delete("SendMessages");
  extra.set(CH.a, ["SendMessages"]);
  assert.equal(view("logs").missing, 0);
  server.delete("ViewAuditLog");
  extra.set(CH.a, ["SendMessages", "ViewAuditLog"]);
  assert.deepEqual(bad(view("logs").needs), [LABELS.ViewAuditLog]);
  server.add("SendMessages").add("ViewAuditLog");
  extra.clear();

  // Role cần gắn nằm cao hơn role của bot.
  const points = require("../src/chatPoints/service").chatPoints().store;
  points.setConfig(
    G,
    {
      ...points.config(G),
      rewards: [
        { roleId: R.low, points: 1 },
        { roleId: R.high, points: 2 },
      ],
    },
    ADMIN,
  );
  assert.deepEqual(view("points").roles, ["Cao"]);
  // Mục đã xóa khỏi server thì bỏ qua, không báo lỗi.
  guild.channels.cache.delete(CH.a);
  assert.deepEqual(view("logs").channels, []);

  // Trang chủ gộp mọi tính năng; trang không cần quyền thì rỗng.
  const home = backend.getBotPermissions(G, "home");
  assert.equal(home.modules.length, Object.keys(MODULES).length);
  assert.deepEqual(home.bot, { name: "Bot", role: "FAIRY" });
  for (const page of ["channels", "constructor", "", undefined])
    assert.deepEqual(backend.getBotPermissions(G, page).modules, []);
  // Không có thông tin bot: coi như thiếu, không ném lỗi.
  const empty = { ...guild, members: { me: null } };
  const services = {
    booster: () => ({ store: { config: () => ({ thanks: {} }) } }),
  };
  assert.equal(
    botPermissions(empty, "booster", services).modules[0].missing,
    MODULES.booster.needs.length,
  );
}

async function testWeb() {
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: {
      ...backend,
      isAdmin: async (g, u) => u === ADMIN,
      canGiveaway: async () => true,
    },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (config.origin = `http://127.0.0.1:${web.server.address().port}`);
  const url = origin + "/api/admin/bot-permissions?page=";
  const login = async (userId) => {
    const ticket = web.issueAdminTicket(G, userId).split("#ticket=")[1];
    const response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    return { Cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    assert.equal((await fetch(url + "mod")).status, 401);
    const headers = await login(ADMIN);
    const result = await (await fetch(url + "mod", { headers })).json();
    assert.equal(result.modules[0].label, "Kiểm duyệt");
    // Người chỉ quản lý giveaway: chỉ xem được trang giveaway.
    const limited = await login("200000000000000002");
    assert.equal(
      (await fetch(url + "giveaway", { headers: limited })).status,
      200,
    );
    assert.equal((await fetch(url + "mod", { headers: limited })).status, 403);
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  testSpec();
  await testCheck();
  await testWeb();
  console.log("bot permission tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
