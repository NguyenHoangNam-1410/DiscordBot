"use strict";

process.env.DB_PATH = ":memory:";
process.env.ADMIN_USER_ID = "200000000000000099";
const assert = require("node:assert/strict");
const {
  ChannelType,
  PermissionFlagsBits,
  PermissionsBitField,
} = require("discord.js");
const perms = require("../src/services/permissionService");
const blocks = require("../src/services/channelBlockService");
const { createWebServer } = require("../src/webGames/http");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const OWNER = "200000000000000099";
const DISCORD_ADMIN = "200000000000000001";
const ROLE_ADMIN = "200000000000000002";
const MOD = "200000000000000003";
const PLAYER = "200000000000000004";
const ADMIN_ROLE = "400000000000000001";
const MOD_ROLE = "400000000000000002";
const BOT_ROLE = "400000000000000003";
const CHANNEL = "300000000000000001";

const bits = (...flags) => new PermissionsBitField(flags);
const members = new Map([
  [
    DISCORD_ADMIN,
    { roles: [], perms: bits(PermissionFlagsBits.Administrator) },
  ],
  [ROLE_ADMIN, { roles: [ADMIN_ROLE], perms: bits() }],
  [MOD, { roles: [MOD_ROLE], perms: bits(PermissionFlagsBits.BanMembers) }],
  [PLAYER, { roles: [], perms: bits() }],
]);
// GuildMember thật: roles.cache là Collection.
const guildMember = (id) => {
  const data = members.get(id);
  return {
    id,
    guild: { id: GUILD },
    permissions: data.perms,
    roles: { cache: new Map(data.roles.map((role) => [role, {}])) },
  };
};
const interaction = (userId, { raw = false } = {}) => {
  const data = members.get(userId) || { roles: [], perms: bits() };
  return {
    guildId: GUILD,
    user: { id: userId },
    // Member thô của API (guild chưa cache) có roles là mảng ID.
    member: raw
      ? { roles: data.roles }
      : { roles: { cache: new Map(data.roles.map((r) => [r, {}])) } },
    memberPermissions: data.perms,
  };
};

function testResolution() {
  // Chưa cấu hình: chỉ chủ bot và Administrator.
  assert.ok(perms.isAdminInteraction(interaction(OWNER)));
  assert.ok(perms.isAdminInteraction(interaction(DISCORD_ADMIN)));
  assert.ok(!perms.isAdminInteraction(interaction(ROLE_ADMIN)));
  assert.ok(!perms.can(perms.fromInteraction(interaction(MOD)), "mod.ban"));
  // Quyền BanMembers của Discord không tự cấp quyền lệnh: chỉ cấu hình mới quyết định.
  assert.ok(!perms.can(perms.fromInteraction(interaction(MOD)), "mod.kick"));

  perms.setGrants(
    GUILD,
    { admin: [ADMIN_ROLE], "mod.ban": [MOD_ROLE], "mod.mute": [MOD_ROLE] },
    DISCORD_ADMIN,
  );
  perms.clearCache();
  assert.ok(perms.isAdminInteraction(interaction(ROLE_ADMIN)));
  assert.ok(perms.isAdminInteraction(interaction(ROLE_ADMIN, { raw: true })));
  assert.ok(perms.isAdminGroup(perms.fromMember(guildMember(ROLE_ADMIN))));
  for (const key of perms.PERMISSIONS.map((p) => p.key))
    assert.ok(perms.can(perms.fromInteraction(interaction(ROLE_ADMIN)), key));
  const mod = perms.fromInteraction(interaction(MOD, { raw: true }));
  assert.ok(perms.can(mod, "mod.ban"));
  assert.ok(perms.can(mod, "mod.mute"));
  assert.ok(!perms.can(mod, "mod.kick"));
  assert.ok(!perms.can(mod, "mod.hardmute"));
  assert.ok(!perms.can(mod, "admin"));
  assert.ok(!perms.isAdminGroup(mod));
  const player = perms.fromInteraction(interaction(PLAYER));
  for (const key of perms.PERMISSIONS.map((p) => p.key))
    assert.ok(!perms.can(player, key));
  // Chủ bot có mọi quyền kể cả ở server khác và khi không có member.
  for (const key of perms.PERMISSIONS.map((p) => p.key))
    assert.ok(perms.can({ guildId: "999999999999999999", userId: OWNER }, key));
  assert.ok(perms.isAdminGroup({ guildId: null, userId: OWNER }));
  assert.ok(!perms.isAdminGroup({ guildId: null, userId: PLAYER }));
  assert.throws(() => perms.can(player, "mod.nuke"), /Unknown permission/);
  // Quyền dạng chuỗi bitfield của API.
  assert.ok(
    perms.isAdminGroup({
      guildId: GUILD,
      userId: PLAYER,
      permissions: String(PermissionFlagsBits.Administrator),
    }),
  );
  assert.ok(
    perms.isAdminMessage({
      guildId: GUILD,
      author: { id: ROLE_ADMIN },
      member: guildMember(ROLE_ADMIN),
    }),
  );
  assert.ok(
    !perms.isAdminMessage({
      guildId: GUILD,
      author: { id: PLAYER },
      member: guildMember(PLAYER),
    }),
  );

  for (const bad of [
    null,
    [],
    { "mod.nuke": [] },
    { admin: "x" },
    { admin: ["abc"] },
    {
      admin: Array.from({ length: 51 }, (_, i) =>
        String(400000000000000100n + BigInt(i)),
      ),
    },
  ])
    assert.throws(() => perms.setGrants(GUILD, bad, OWNER), /không hợp lệ/);
  // Lỗi không làm mất cấu hình cũ.
  assert.ok(perms.grants(GUILD)["mod.ban"].has(MOD_ROLE));
}

async function testRequirePermission() {
  const replies = [];
  const make = (userId) => ({
    ...interaction(userId),
    reply: async (payload) => replies.push(payload),
  });
  assert.equal(await perms.requirePermission(make(MOD), "mod.ban"), true);
  assert.equal(await perms.requirePermission(make(MOD), "mod.kick"), false);
  assert.match(replies.pop().content, /không có quyền \*\*Kick\*\*/);
  assert.equal(replies.length, 0);
}

async function testChannelBypass() {
  blocks.setBlockedChannels(GUILD, [CHANNEL], OWNER);
  const sent = [];
  const client = {
    rest: { post: async (route) => sent.push(route) },
    channels: {
      cache: new Map([
        [CHANNEL, { id: CHANNEL, guildId: GUILD, parentId: null }],
      ]),
    },
  };
  blocks.installSendGuard(client);
  const route = `/channels/${CHANNEL}/messages`;
  await assert.rejects(client.rest.post(route, {}), { code: 50013 });
  // Phục vụ nhóm admin: gửi được, kể cả qua await/setTimeout bên trong.
  await perms.runAsAdmin(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await client.rest.post(route, {});
  });
  assert.equal(sent.length, 1);
  // Slash command / nút bấm của người thường cũng gửi được vào kênh chặn.
  await perms.runUnblocked(() => client.rest.post(route, {}));
  assert.equal(sent.length, 2);
  // Ngữ cảnh không rò ra ngoài.
  assert.equal(perms.bypassesChannelBlock(), false);
  await assert.rejects(client.rest.post(route, {}), { code: 50013 });
}

function fakeGuild() {
  const role = (id, name, position, extra = {}) => ({
    id,
    name,
    position,
    color: 0x3498db,
    managed: false,
    permissions: bits(),
    ...extra,
  });
  return {
    id: GUILD,
    name: "Server thử",
    channels: {
      cache: new Map([
        [
          CHANNEL,
          {
            id: CHANNEL,
            name: "chung",
            type: ChannelType.GuildText,
            guildId: GUILD,
            parentId: null,
            rawPosition: 1,
            permissionsFor: () => bits(PermissionFlagsBits.ViewChannel),
          },
        ],
      ]),
    },
    roles: {
      cache: new Map(
        [
          role(GUILD, "@everyone", 0),
          role(ADMIN_ROLE, "Quản lý", 5),
          role(MOD_ROLE, "Mod", 3, { color: 0 }),
          role(BOT_ROLE, "Bot", 9, { managed: true }),
        ].map((r) => [r.id, r]),
      ),
    },
    members: {
      me: {},
      fetch: async (id) => {
        if (!members.has(id)) throw new Error("Unknown member");
        return guildMember(id);
      },
    },
  };
}

async function testWeb() {
  const guild = fakeGuild();
  const backend = createAdminBackend({
    guilds: { cache: new Map([[GUILD, guild]]) },
  });
  const view = await backend.listPermissions(GUILD, DISCORD_ADMIN);
  assert.equal(view.canEdit, true);
  assert.deepEqual(
    view.roles.map((r) => r.id),
    [ADMIN_ROLE, MOD_ROLE],
    "no @everyone or bot roles",
  );
  assert.equal(view.roles[1].color, null);
  assert.deepEqual(view.grants.admin, [ADMIN_ROLE]);
  assert.equal(
    (await backend.listPermissions(GUILD, ROLE_ADMIN)).canEdit,
    false,
  );
  assert.equal((await backend.listPermissions(GUILD, OWNER)).canEdit, true);
  assert.equal(
    await backend.isAdmin(GUILD, ROLE_ADMIN),
    false,
    "role admin của bot không tự vào admin web",
  );
  assert.equal(await backend.isAdmin(GUILD, DISCORD_ADMIN), true);
  assert.equal(await backend.isAdmin(GUILD, OWNER), true);
  perms.setGrants(
    GUILD,
    { admin: [ADMIN_ROLE], "admin.web": [MOD_ROLE] },
    OWNER,
  );
  assert.equal(
    await backend.isAdmin(GUILD, MOD),
    true,
    "role admin.web vào được",
  );
  assert.ok(perms.canAdminWeb(perms.fromMember(guildMember(MOD))));
  assert.ok(
    !perms.isAdminGroup(perms.fromMember(guildMember(MOD))),
    "admin web không kéo theo admin bot",
  );
  assert.ok(!perms.canAdminWebInteraction(interaction(PLAYER)));
  assert.ok(perms.canAdminWebInteraction(interaction(DISCORD_ADMIN)));
  perms.setGrants(
    GUILD,
    { admin: [ADMIN_ROLE], "admin.web": [ADMIN_ROLE] },
    OWNER,
  );
  assert.equal(await backend.isAdmin(GUILD, ROLE_ADMIN), true);
  assert.equal(await backend.isAdmin(GUILD, MOD), false);
  await assert.rejects(
    backend.setPermissions(GUILD, { admin: [MOD_ROLE] }, ROLE_ADMIN),
    /Chỉ chủ bot/,
  );
  await assert.rejects(
    backend.setPermissions(GUILD, { admin: [BOT_ROLE] }, DISCORD_ADMIN),
    /role của bot/,
  );
  await assert.rejects(
    backend.setPermissions(GUILD, { admin: [GUILD] }, DISCORD_ADMIN),
    /role của bot/,
  );

  const config = { origin: "", secure: false };
  const web = createWebServer({
    games: [],
    config,
    admin: createAdminConsole({ config, backend }),
  });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const post = (path, body, cookie) =>
    fetch(config.origin + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: config.origin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  const login = async (userId) => {
    const ticket = web.issueAdminTicket(GUILD, userId).split("#ticket=")[1];
    const response = await post("/api/admin/login", { ticket });
    assert.equal(response.status, 200, `login ${userId}`);
    return response.headers.get("set-cookie").split(";")[0];
  };
  try {
    const roleAdmin = await login(ROLE_ADMIN);
    let response = await fetch(config.origin + "/api/admin/permissions", {
      headers: { Cookie: roleAdmin },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).canEdit, false);
    response = await post(
      "/api/admin/permissions",
      { grants: { admin: [ADMIN_ROLE, MOD_ROLE] } },
      roleAdmin,
    );
    assert.equal(response.status, 403);
    assert.ok(!perms.grants(GUILD).admin.has(MOD_ROLE));

    const admin = await login(DISCORD_ADMIN);
    response = await post(
      "/api/admin/permissions",
      {
        grants: {
          admin: [ADMIN_ROLE],
          "mod.kick": [MOD_ROLE],
          "mod.ban": [MOD_ROLE],
        },
      },
      admin,
    );
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.deepEqual(saved.grants["mod.kick"], [MOD_ROLE]);
    assert.deepEqual(saved.grants["mod.mute"], [], "omitted keys are cleared");
    assert.ok(perms.can(perms.fromInteraction(interaction(MOD)), "mod.kick"));
    assert.ok(!perms.can(perms.fromInteraction(interaction(MOD)), "mod.mute"));

    // Gỡ role admin khỏi cấu hình: phiên của role admin mất quyền ngay ở request kế tiếp.
    response = await post("/api/admin/permissions", { grants: {} }, admin);
    assert.equal(response.status, 200);
    response = await fetch(config.origin + "/api/admin/channels", {
      headers: { Cookie: roleAdmin },
    });
    assert.equal(response.status, 403);
  } finally {
    await web.stop();
  }
}

// Cờ "mọi role cao hơn" và lệnh tự chọn (slash command bị giới hạn theo role).
async function testCommandRules() {
  const G = "100000000000000777";
  const R = {
    low: "400000000000000701",
    mid: "400000000000000702",
    high: "400000000000000703",
    other: "400000000000000704",
  };
  const guildRoles = new Map(
    [
      [G, 0],
      [R.other, 1],
      [R.low, 2],
      [R.mid, 4],
      [R.high, 6],
    ].map(([id, position]) => [id, { id, position }]),
  );
  const guild = { id: G, roles: { cache: guildRoles } };
  // Member thô (roles là mảng ID): vị trí tra qua interaction.guild.
  const actor = (userId, roles, { raw = true, admin = false } = {}) =>
    perms.fromInteraction({
      guildId: G,
      guild,
      user: { id: userId },
      member: raw
        ? { roles: [G, ...roles] }
        : {
            roles: {
              cache: new Map(
                [G, ...roles].map((id) => [id, guildRoles.get(id)]),
              ),
            },
          },
      memberPermissions: admin
        ? bits(PermissionFlagsBits.Administrator)
        : bits(),
    });
  const highUser = actor("200000000000000701", [R.high]);
  const otherUser = actor("200000000000000702", [R.other]);
  const nobody = actor("200000000000000703", []);

  // Không bật cờ: chỉ đúng role được cấp.
  perms.setGrants(G, { "mod.kick": [R.mid] }, OWNER);
  assert.ok(!perms.can(highUser, "mod.kick"));
  // Bật cờ: role cao hơn (hoặc bằng) role thấp nhất được cấp đều được dùng.
  perms.setGrants(G, { "mod.kick": { roles: [R.mid], above: true } }, OWNER);
  assert.ok(perms.can(highUser, "mod.kick"));
  assert.ok(
    perms.can(
      actor("200000000000000701", [R.high], { raw: false }),
      "mod.kick",
    ),
  );
  assert.ok(!perms.can(otherUser, "mod.kick"));
  assert.ok(!perms.can(nobody, "mod.kick"), "@everyone never counts");
  // Nhiều role: ngưỡng là role thấp nhất.
  perms.setGrants(
    G,
    { "mod.kick": { roles: [R.high, R.low], above: true } },
    OWNER,
  );
  assert.ok(perms.can(actor("200000000000000704", [R.mid]), "mod.kick"));
  assert.ok(!perms.can(otherUser, "mod.kick"));
  // Cờ cũng áp dụng cho nhóm admin.
  perms.setGrants(G, { admin: { roles: [R.mid], above: true } }, OWNER);
  assert.ok(perms.isAdminGroup(highUser));
  assert.ok(!perms.isAdminGroup(otherUser));
  assert.deepEqual([...perms.aboveKeys(G)], ["admin"]);

  // Lệnh tự chọn: chưa cấp role thì ai cũng dùng.
  perms.setGrants(G, {}, OWNER);
  assert.ok(perms.canUseCommand(nobody, "gacha"));
  perms.setGrants(
    G,
    {
      "cmd:gacha": [R.mid],
      "cmd:poker": { roles: [R.low], above: true },
      "cmd:xu": [],
    },
    OWNER,
  );
  assert.ok(perms.isCommandRestricted(G, "gacha"));
  assert.ok(!perms.isCommandRestricted(G, "xu"), "empty rule is dropped");
  assert.ok(!("cmd:xu" in perms.grants(G)));
  assert.ok(perms.canUseCommand(actor("200000000000000705", [R.mid]), "gacha"));
  assert.ok(!perms.canUseCommand(highUser, "gacha"), "no above flag");
  assert.ok(perms.canUseCommand(highUser, "poker"));
  assert.ok(!perms.canUseCommand(otherUser, "poker"));
  assert.ok(perms.canUseCommand(nobody, "baucua"), "unrestricted command");
  assert.ok(
    perms.canUseCommand(actor(OWNER, []), "gacha"),
    "bot owner bypasses",
  );
  assert.ok(
    perms.canUseCommand(
      actor("200000000000000706", [], { admin: true }),
      "gacha",
    ),
    "Administrator bypasses",
  );
  // Dữ liệu sai bị từ chối.
  assert.throws(() => perms.setGrants(G, { "cmd:Bad Name": [R.mid] }, OWNER));
  assert.throws(() => perms.setGrants(G, { "cmd:x": { above: true } }, OWNER));
  assert.throws(() =>
    perms.setGrants(
      G,
      Object.fromEntries(
        Array.from({ length: perms.MAX_COMMAND_RULES + 1 }, (_, i) => [
          `cmd:c${i}`,
          [R.mid],
        ]),
      ),
      OWNER,
    ),
  );
  // Dạng lưu cũ (mảng) vẫn đọc được sau khi xóa cache.
  perms.clearCache();
  assert.deepEqual([...perms.grants(G)["cmd:gacha"]], [R.mid]);
  assert.deepEqual([...perms.aboveKeys(G)], ["cmd:poker"]);

  // Web admin: danh mục lệnh, lưu cờ, từ chối lệnh không tồn tại.
  const web = fakeGuild();
  const backend = createAdminBackend({
    guilds: { cache: new Map([[GUILD, web]]) },
    commands: new Map(
      [
        ["gacha", "Quay gacha"],
        ["poker", "Chơi poker"],
      ].map(([name, description]) => [name, { data: { name, description } }]),
    ),
  });
  const before = perms.grants(GUILD);
  const keep = Object.fromEntries(
    Object.entries(before).map(([key, ids]) => [key, [...ids]]),
  );
  await backend.setPermissions(
    GUILD,
    {
      ...keep,
      "cmd:gacha": { roles: [MOD_ROLE], above: true },
      "mod.mute": { roles: [MOD_ROLE], above: false },
    },
    DISCORD_ADMIN,
  );
  const view = await backend.listPermissions(GUILD, DISCORD_ADMIN);
  assert.deepEqual(
    view.commands.map((command) => command.name),
    ["gacha", "poker", "steal"],
  );
  assert.equal(view.commands.find((c) => c.name === "steal").text, true);
  assert.deepEqual(view.grants["cmd:gacha"], [MOD_ROLE]);
  assert.deepEqual(view.above, ["cmd:gacha"]);
  assert.deepEqual(view.grants["mod.mute"], [MOD_ROLE]);
  await assert.rejects(
    backend.setPermissions(GUILD, { "cmd:khongco": [MOD_ROLE] }, DISCORD_ADMIN),
    /không có lệnh \/khongco/,
  );
  await assert.rejects(
    backend.setPermissions(
      GUILD,
      { "cmd:gacha": { roles: [BOT_ROLE] } },
      DISCORD_ADMIN,
    ),
    /role của bot/,
  );
  // Mod (role vị trí 3) qua cờ: role Quản lý (vị trí 5) cũng dùng được /gacha.
  const fromGuild = (userId) =>
    perms.fromInteraction({
      ...interaction(userId, { raw: true }),
      guild: web,
    });
  assert.ok(perms.canUseCommand(fromGuild(MOD), "gacha"));
  assert.ok(perms.canUseCommand(fromGuild(ROLE_ADMIN), "gacha"));
  assert.ok(!perms.canUseCommand(fromGuild(PLAYER), "gacha"));
  // Lệnh chữ: !steal bị giới hạn giống slash command.
  await backend.setPermissions(
    GUILD,
    { ...keep, "cmd:steal": [MOD_ROLE] },
    DISCORD_ADMIN,
  );
  const replies = [];
  const message = (userId) => ({
    guildId: GUILD,
    guild: web,
    author: { id: userId },
    member: {
      roles: { cache: new Map(members.get(userId).roles.map((r) => [r, {}])) },
      permissions: members.get(userId).perms,
    },
    reply: async (payload) => replies.push(payload.content),
  });
  assert.equal(await perms.denyMessageCommand(message(PLAYER), "steal"), true);
  assert.match(replies.at(-1), /không có quyền dùng \*\*!steal\*\*/);
  assert.equal(await perms.denyMessageCommand(message(MOD), "steal"), false);
  assert.equal(await perms.denyMessageCommand(message(PLAYER), "xu"), false);
  perms.setGrants(GUILD, keep, OWNER);
}

async function main() {
  testResolution();
  await testRequirePermission();
  await testChannelBypass();
  await testWeb();
  await testCommandRules();
  console.log("permission tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
