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
    true,
    "role admins open the console",
  );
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

async function main() {
  testResolution();
  await testRequirePermission();
  await testChannelBypass();
  await testWeb();
  console.log("permission tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
