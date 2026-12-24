"use strict";

process.env.DB_PATH = ":memory:";
process.env.ADMIN_USER_ID = "200000000000000099";
const assert = require("node:assert/strict");
const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const {
  parseDuration,
  addDuration,
  formatDuration,
} = require("../src/utils/duration");
const { createModerationStore } = require("../src/moderation/store");
const { createModeration } = require("../src/moderation/service");
const {
  parseCommand,
  createPrefixHandler,
} = require("../src/moderation/prefix");
const perms = require("../src/services/permissionService");
const { db } = require("../src/db");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const OWNER_BOT = "200000000000000099";
const SERVER_OWNER = "200000000000000098";
const BOT = "200000000000000097";
const MOD = "200000000000000001";
const TARGET = "200000000000000002";
const HIGH = "200000000000000003";
const OUTSIDER = "200000000000000004";
const R = {
  botRole: "400000000000000010",
  modRole: "400000000000000008",
  high: "400000000000000009",
  member: "400000000000000002",
  vip: "400000000000000003",
  booster: "400000000000000004",
  mute: "400000000000000005",
  admin: "400000000000000011",
  bigMute: "400000000000000012",
};

function testDuration() {
  assert.deepEqual(parseDuration("2h10m"), { h: 2, m: 10 });
  assert.deepEqual(parseDuration("2h 10m"), { h: 2, m: 10 });
  assert.deepEqual(parseDuration("3Y"), { Y: 3 });
  assert.deepEqual(parseDuration("1Y 2M 3d 4h 5m 6s"), {
    Y: 1,
    M: 2,
    d: 3,
    h: 4,
    m: 5,
    s: 6,
  });
  for (const bad of [
    "10m 2h",
    "10m2h",
    "2h2h",
    "2h 2h",
    "0m",
    "0h0m",
    "abc",
    "2x",
    "2 h",
    "",
    "1M1Y",
    "101Y",
  ])
    assert.throws(() => parseDuration(bad), undefined, bad);
  assert.throws(() => parseDuration("10m 2h"), /lớn tới nhỏ/);
  // Tháng/năm cộng theo lịch.
  assert.equal(
    new Date(addDuration(Date.UTC(2026, 0, 15), { M: 1 })).toISOString(),
    "2026-02-15T00:00:00.000Z",
  );
  assert.equal(
    addDuration(Date.UTC(2026, 0, 1), { h: 2, m: 10 }),
    Date.UTC(2026, 0, 1, 2, 10),
  );
  assert.equal(formatDuration({ h: 2, m: 10 }), "2 giờ 10 phút");
}

function testParse() {
  assert.equal(parseCommand("hello"), null);
  assert.equal(parseCommand("!banana 1"), null);
  assert.deepEqual(parseCommand(`!ban <@${TARGET}> spam  link`), {
    name: "ban",
    targetId: TARGET,
    duration: null,
    reason: "spam  link",
  });
  assert.equal(parseCommand(`!BAN <@!${TARGET}>`).targetId, TARGET);
  assert.equal(parseCommand(`!kick ${TARGET}`).reason, null);
  assert.match(parseCommand("!kick").error, /Cách dùng/);
  assert.match(parseCommand("!kick @someone").error, /Cách dùng/);
  assert.deepEqual(parseCommand(`!mute ${TARGET} 2h 10m chửi bậy`), {
    name: "mute",
    targetId: TARGET,
    duration: { h: 2, m: 10 },
    reason: "chửi bậy",
  });
  assert.deepEqual(parseCommand(`!hardmute ${TARGET}`).duration, null);
  assert.equal(parseCommand(`!mute ${TARGET} spam`).reason, "spam");
  assert.match(
    parseCommand(`!mute ${TARGET} 10m 2h spam`).error,
    /lớn tới nhỏ/,
  );
  assert.match(parseCommand(`!mute ${TARGET} 10m2h`).error, /lớn tới nhỏ/);
  // Lệnh không có thời gian thì "2h" là lý do.
  assert.equal(parseCommand(`!ban ${TARGET} 2h`).reason, "2h");
  assert.equal(
    parseCommand(`!ban ${TARGET} ${"x".repeat(255)}`).reason.length,
    255,
  );
  assert.match(
    parseCommand(`!ban ${TARGET} ${"x".repeat(256)}`).error,
    /tối đa 255/,
  );
  assert.equal(parseCommand(`!unmute ${TARGET} vì sao`).reason, null);
  assert.equal(parseCommand(`?ban ${TARGET}`, "?").name, "ban");
}

// ---- Server giả -------------------------------------------------------------------
function makeGuild() {
  const role = (id, name, position, extra = {}) => ({
    id,
    name,
    position,
    managed: false,
    color: 0,
    permissions: new PermissionsBitField(extra.perms || []),
    ...extra,
  });
  const roles = new Map(
    [
      role(GUILD, "@everyone", 0),
      role(R.member, "Thành viên", 1),
      role(R.vip, "VIP", 2),
      role(R.booster, "Server Booster", 3, { managed: true }),
      role(R.mute, "Muted", 4),
      role(R.modRole, "Mod", 8, {
        perms: [PermissionFlagsBits.ManageMessages],
      }),
      role(R.high, "Cao", 9),
      role(R.botRole, "Bot", 10, { managed: true }),
      role(R.admin, "Quản trị", 6, {
        perms: [PermissionFlagsBits.Administrator],
      }),
      role(R.bigMute, "Muted cao", 12),
    ].map((r) => [r.id, r]),
  );
  const calls = [];
  const members = new Map();
  const bans = new Map();
  const guild = {
    id: GUILD,
    name: "Server thử",
    ownerId: SERVER_OWNER,
    roles: { cache: roles },
    channels: { cache: new Map() },
    calls,
    bans: {
      fetch: async (id) => {
        if (!bans.has(id))
          throw Object.assign(new Error("Unknown Ban"), { code: 10026 });
        return bans.get(id);
      },
      create: async (id, options) => {
        calls.push(["ban", id, options]);
        bans.set(id, { user: { id } });
        members.delete(id);
      },
      remove: async (id, reason) => {
        calls.push(["unban", id, reason]);
        bans.delete(id);
      },
    },
    members: {
      fetch: async (id) => {
        if (!members.has(id))
          throw Object.assign(new Error("Unknown Member"), { code: 10007 });
        return members.get(id);
      },
    },
  };
  function addMember(id, roleIds) {
    const cache = new Map();
    const member = {
      id,
      guild,
      user: { id, tag: `user${id.slice(-2)}` },
      roles: {
        cache,
        get highest() {
          return [...cache.values()].reduce(
            (a, b) => (b.position > a.position ? b : a),
            roles.get(GUILD),
          );
        },
        add: async (ids, reason) => {
          calls.push(["add", id, [].concat(ids), reason]);
          for (const r of [].concat(ids)) cache.set(r, roles.get(r));
        },
        remove: async (ids, reason) => {
          calls.push(["remove", id, [].concat(ids), reason]);
          for (const r of [].concat(ids)) cache.delete(r);
        },
        set: async (ids, reason) => {
          calls.push(["set", id, [...ids].sort(), reason]);
          cache.clear();
          cache.set(GUILD, roles.get(GUILD));
          for (const r of ids) cache.set(r, roles.get(r));
        },
      },
      kick: async (reason) => {
        calls.push(["kick", id, reason]);
        members.delete(id);
      },
    };
    cache.set(GUILD, roles.get(GUILD));
    for (const r of roleIds) cache.set(r, roles.get(r));
    members.set(id, member);
    return member;
  }
  guild.addMember = addMember;
  guild.membersMap = members;
  guild.bansMap = bans;
  guild.members.me = addMember(BOT, [R.botRole]);
  addMember(MOD, [R.modRole, R.member]);
  addMember(TARGET, [R.member, R.vip, R.booster]);
  addMember(HIGH, [R.high]);
  addMember(SERVER_OWNER, [R.member]);
  addMember(OWNER_BOT, []);
  return guild;
}

async function testService() {
  let clock = Date.UTC(2026, 11, 17, 8, 0);
  const now = () => clock;
  const store = createModerationStore(db);
  const service = createModeration({ store, now });
  const guild = makeGuild();
  const client = {
    user: { id: BOT },
    guilds: { cache: new Map([[GUILD, guild]]) },
  };
  service.start(client);
  const mod = await guild.members.fetch(MOD);
  const botOwner = await guild.members.fetch(OWNER_BOT);
  const ctx = (extra) => ({
    guild,
    moderator: mod,
    targetId: TARGET,
    reason: "spam",
    ...extra,
  });

  // Thứ bậc và mục tiêu không hợp lệ.
  await assert.rejects(service.run("ban", ctx({ targetId: MOD })), {
    code: "SELF",
  });
  await assert.rejects(service.run("ban", ctx({ targetId: BOT })), {
    code: "BOT",
  });
  await assert.rejects(service.run("ban", ctx({ targetId: SERVER_OWNER })), {
    code: "OWNER",
  });
  await assert.rejects(service.run("kick", ctx({ targetId: OWNER_BOT })), {
    code: "OWNER",
  });
  await assert.rejects(service.run("kick", ctx({ targetId: HIGH })), {
    code: "HIERARCHY",
  });
  await assert.rejects(service.run("kick", ctx({ targetId: OUTSIDER })), {
    code: "NOT_MEMBER",
  });
  // Chủ bot bỏ qua thứ bậc của người dùng, nhưng vẫn cần bot cao hơn mục tiêu.
  guild.addMember("200000000000000005", [R.bigMute]);
  await assert.rejects(
    service.run("kick", {
      guild,
      moderator: botOwner,
      targetId: "200000000000000005",
    }),
    { code: "BOT_HIERARCHY" },
  );

  // Ban: xóa tin 7 ngày, cất role (bỏ booster vì do Discord quản lý).
  await service.run("ban", ctx());
  assert.deepEqual(guild.calls.at(-1)[2].deleteMessageSeconds, 604800);
  assert.match(guild.calls.at(-1)[2].reason, /spam/);
  await assert.rejects(service.run("ban", ctx()), { code: "ALREADY_BANNED" });
  await service.run("unban", ctx({ reason: null }));
  await assert.rejects(service.run("unban", ctx()), { code: "NOT_BANNED" });
  // Vào lại: trả role đã cất.
  let rejoin = guild.addMember(TARGET, [R.booster]);
  assert.deepEqual(await service.onMemberJoin(rejoin), { restored: 2 });
  assert.ok(rejoin.roles.cache.has(R.vip) && rejoin.roles.cache.has(R.member));
  assert.equal(store.takeRestore(GUILD, TARGET), null, "restore is consumed");

  // Softban giữ tin; hardban bỏ role.
  await service.run("softban", ctx());
  assert.equal(guild.calls.at(-1)[2].deleteMessageSeconds, 0);
  await service.run("unban", ctx());
  rejoin = guild.addMember(TARGET, []);
  await service.onMemberJoin(rejoin);
  assert.ok(rejoin.roles.cache.has(R.vip));
  await service.run("hardban", ctx());
  assert.equal(guild.calls.at(-1)[2].deleteMessageSeconds, 604800);
  await service.run("unban", ctx());
  rejoin = guild.addMember(TARGET, []);
  assert.deepEqual(await service.onMemberJoin(rejoin), { restored: 0 });
  // Ban theo ID người không ở trong server vẫn được.
  await service.run("ban", ctx({ targetId: OUTSIDER }));
  assert.ok(guild.bansMap.has(OUTSIDER));

  // Kick: giữ role để trả lại.
  guild.addMember(TARGET, [R.member, R.vip]);
  await service.run("kick", ctx());
  assert.equal(guild.calls.at(-1)[0], "kick");
  rejoin = guild.addMember(TARGET, []);
  assert.deepEqual(await service.onMemberJoin(rejoin), { restored: 2 });

  // Mute cần role mute.
  await assert.rejects(service.run("mute", ctx()), { code: "NO_MUTE_ROLE" });
  store.setMuteRole(GUILD, R.bigMute, OWNER_BOT);
  await assert.rejects(service.run("mute", ctx()), { code: "BOT_HIERARCHY" });
  store.setMuteRole(GUILD, R.mute, OWNER_BOT);

  // Mute mặc định 2 giờ.
  let result = await service.run("mute", ctx());
  assert.equal(result.expiresAt, clock + 2 * 3600_000);
  let target = await guild.members.fetch(TARGET);
  assert.ok(target.roles.cache.has(R.mute));
  await assert.rejects(service.run("mute", ctx()), { code: "ALREADY_MUTED" });
  await assert.rejects(service.run("hardmute", ctx()), {
    code: "ALREADY_MUTED",
  });
  result = await service.run("unmute", ctx());
  assert.equal(result.kind, "mute");
  assert.ok(!target.roles.cache.has(R.mute));
  assert.ok(target.roles.cache.has(R.vip));
  await assert.rejects(service.run("unmute", ctx()), { code: "NOT_MUTED" });

  // Hardmute: gỡ role (giữ booster), gắn role mute; hết giờ tự trả lại.
  target = guild.addMember(TARGET, [R.member, R.vip, R.booster]);
  result = await service.run("hardmute", ctx({ duration: { m: 30 } }));
  assert.equal(result.removedRoles, 2);
  assert.deepEqual(
    [...target.roles.cache.keys()].filter((id) => id !== GUILD).sort(),
    [R.booster, R.mute].sort(),
  );
  // Trong lúc mute được thêm role mới: giữ lại khi gỡ.
  await target.roles.add(R.high);
  clock += 29 * 60_000;
  await service.expireDue();
  assert.ok(target.roles.cache.has(R.mute), "not expired yet");
  clock += 2 * 60_000;
  await service.expireDue();
  assert.deepEqual(
    [...target.roles.cache.keys()].filter((id) => id !== GUILD).sort(),
    [R.member, R.vip, R.booster, R.high].sort(),
  );
  assert.equal(store.getMute(GUILD, TARGET), null);
  assert.equal(store.history(GUILD, TARGET)[0].action, "unmute");

  // Hardmute rồi rời server: hết giờ thì role được giữ để trả khi vào lại.
  target = guild.addMember(TARGET, [R.member, R.vip]);
  await service.run("hardmute", ctx({ duration: { m: 5 } }));
  guild.membersMap.delete(TARGET);
  // Vào lại trước khi hết giờ: áp lại role mute.
  rejoin = guild.addMember(TARGET, []);
  assert.deepEqual(await service.onMemberJoin(rejoin), {
    reapplied: "hardmute",
    restored: 0,
  });
  assert.ok(rejoin.roles.cache.has(R.mute));
  guild.membersMap.delete(TARGET);
  clock += 6 * 60_000;
  await service.expireDue();
  assert.equal(store.getMute(GUILD, TARGET), null);
  rejoin = guild.addMember(TARGET, []);
  assert.deepEqual(await service.onMemberJoin(rejoin), { restored: 2 });

  // Role đã bị xóa thì bỏ qua khi trả lại.
  target = guild.addMember(TARGET, [R.member, R.vip]);
  await service.run("hardmute", ctx());
  guild.roles.cache.delete(R.vip);
  result = await service.run("unmute", ctx());
  assert.equal(result.skipped, 1);
  assert.ok(target.roles.cache.has(R.member));

  // Nhật ký.
  const history = store.history(GUILD, TARGET, 50).map((row) => row.action);
  for (const action of [
    "ban",
    "unban",
    "softban",
    "hardban",
    "kick",
    "mute",
    "hardmute",
    "unmute",
  ])
    assert.ok(history.includes(action), action);
  service.stop();
  return { guild, store, service, setClock: (v) => (clock = v) };
}

async function testPrefix({ guild, store, service }) {
  perms.setGrants(GUILD, { "mod.mute": [R.modRole] }, OWNER_BOT);
  const handler = createPrefixHandler({ moderation: service, store });
  const replies = [];
  const message = (authorId, content) => ({
    guild,
    guildId: GUILD,
    content,
    author: { id: authorId, bot: false },
    member: guild.membersMap.get(authorId),
    reply: async (payload) => replies.push(payload),
  });
  guild.roles.cache.set(R.vip, {
    id: R.vip,
    name: "VIP",
    position: 2,
    managed: false,
    permissions: new PermissionsBitField(),
  });
  const target = guild.addMember(TARGET, [R.member]);
  assert.equal(await handler.handle(message(MOD, "xin chào")), false);
  // Không có quyền ban: từ chối, kể cả khi thiếu tham số.
  assert.equal(await handler.handle(message(MOD, `!ban ${TARGET}`)), true);
  assert.match(replies.pop().content, /không có quyền \*\*Ban/);
  assert.equal(await handler.handle(message(MOD, "!ban")), true);
  assert.match(replies.pop().content, /không có quyền/);
  // Có quyền mute.
  await handler.handle(message(MOD, `!mute <@${TARGET}> 1h30m nói tục`));
  let text = replies.pop();
  assert.match(
    text.content,
    /^<@\d+> đã bị mute trong 1 giờ 30 phút \(<t:\d+:R>\)\. Lý do: nói tục$/,
  );
  assert.match(text.content, /Lý do: nói tục/);
  assert.deepEqual(text.allowedMentions.parse, []);
  assert.ok(target.roles.cache.has(R.mute));
  await handler.handle(message(MOD, `!mute ${TARGET} 10m 2h`));
  assert.match(replies.pop().content, /lớn tới nhỏ/);
  await handler.handle(message(MOD, `!unmute ${TARGET}`));
  assert.match(replies.pop().content, /đã được gỡ mute\./);
  // Hardmute do admin áp: người chỉ có mod.mute không gỡ được.
  await service.run("hardmute", {
    guild,
    moderator: guild.membersMap.get(OWNER_BOT),
    targetId: TARGET,
  });
  await handler.handle(message(MOD, `!unmute ${TARGET}`));
  assert.match(replies.pop().content, /không có quyền \*\*Hardmute/);
  // Chủ bot dùng được mọi lệnh.
  await handler.handle(message(OWNER_BOT, `!unmute ${TARGET}`));
  assert.match(replies.pop().content, /đã được gỡ hardmute\./);
  await handler.handle(message(OWNER_BOT, `!kick ${HIGH} test`));
  assert.match(replies.pop().content, /^<@\d+> đã bị kick\. Lý do: test$/);
  // Lỗi từ dịch vụ được báo gọn.
  await handler.handle(message(OWNER_BOT, `!unmute ${TARGET}`));
  assert.match(replies.pop().content, /❌ Người này không bị mute/);
  // Tin của bot bị bỏ qua.
  assert.equal(
    await handler.handle({
      ...message(MOD, `!ban ${TARGET}`),
      author: { id: BOT, bot: true },
    }),
    false,
  );
}

async function testWebConfig({ guild }) {
  const backend = createAdminBackend({
    guilds: { cache: new Map([[GUILD, guild]]) },
  });
  guild.membersMap.get(MOD).permissions = new PermissionsBitField();
  guild.membersMap.get(SERVER_OWNER).permissions = new PermissionsBitField([
    PermissionFlagsBits.Administrator,
  ]);
  const view = await backend.getModeration(GUILD, SERVER_OWNER);
  assert.equal(view.canEdit, true);
  assert.equal(view.muteRoleId, R.mute);
  const byId = Object.fromEntries(view.roles.map((r) => [r.id, r]));
  assert.equal(byId[R.mute].eligible, true);
  assert.equal(byId[R.admin].eligible, false);
  assert.equal(byId[R.modRole].eligible, false, "ManageMessages is risky");
  assert.equal(byId[R.bigMute].eligible, false, "above the bot");
  assert.ok(!byId[R.booster], "managed roles are hidden");
  await assert.rejects(
    backend.setModeration(GUILD, { muteRoleId: R.admin }, SERVER_OWNER),
    /quyền quản trị/,
  );
  await assert.rejects(
    backend.setModeration(GUILD, { muteRoleId: R.bigMute }, SERVER_OWNER),
    /cao hơn bot/,
  );
  await assert.rejects(
    backend.setModeration(GUILD, { muteRoleId: R.mute }, MOD),
    /Chỉ chủ bot/,
  );
  assert.equal(
    (await backend.setModeration(GUILD, { muteRoleId: null }, SERVER_OWNER))
      .muteRoleId,
    null,
  );
  assert.equal(
    (await backend.setModeration(GUILD, { muteRoleId: R.member }, OWNER_BOT))
      .muteRoleId,
    R.member,
  );
  // Giá trị mặc định: không gửi thì giữ nguyên, sai thì không ghi gì.
  assert.deepEqual(view.defaults, { mute: "2h", banDays: 7 });
  for (const defaults of [
    { mute: "10m 2h", banDays: 7 },
    { mute: "", banDays: 7 },
    { mute: "1h", banDays: 8 },
    { mute: "1h", banDays: "3" },
    { mute: "1h", banDays: -1 },
    null,
  ])
    await assert.rejects(
      backend.setModeration(
        GUILD,
        { muteRoleId: R.mute, defaults },
        SERVER_OWNER,
      ),
      { httpStatus: 400 },
    );
  assert.equal(
    (await backend.getModeration(GUILD, SERVER_OWNER)).muteRoleId,
    R.member,
  );
  const next = await backend.setModeration(
    GUILD,
    { muteRoleId: R.mute, defaults: { mute: " 1d 30m ", banDays: 0 } },
    SERVER_OWNER,
  );
  assert.deepEqual(next.defaults, { mute: "1d 30m", banDays: 0 });
  await backend.setModeration(GUILD, { muteRoleId: R.mute }, SERVER_OWNER);
  assert.deepEqual(
    (await backend.getModeration(GUILD, SERVER_OWNER)).defaults,
    next.defaults,
  );
}

// Danh sách đang mute, gỡ mute trên web và lịch sử có lọc.
async function testWebMutes() {
  const clock = Date.UTC(2026, 11, 18, 8, 0);
  const store = createModerationStore(db);
  const service = createModeration({ store, now: () => clock });
  const guild = makeGuild();
  service.start({
    user: { id: BOT },
    guilds: { cache: new Map([[GUILD, guild]]) },
  });
  for (const member of guild.membersMap.values())
    member.permissions = new PermissionsBitField(
      member.id === SERVER_OWNER ? [PermissionFlagsBits.Administrator] : [],
    );
  const backend = createAdminBackend(
    { guilds: { cache: new Map([[GUILD, guild]]) } },
    { moderation: { store, service } },
  );
  db.exec("DELETE FROM moderation_actions; DELETE FROM moderation_mutes");
  store.setMuteRole(GUILD, R.mute, OWNER_BOT);
  perms.setGrants(GUILD, { "mod.mute": [R.modRole] }, OWNER_BOT);
  const by = (id, targetId, extra) => ({
    guild,
    moderator: guild.membersMap.get(id),
    targetId,
    ...extra,
  });
  // Mặc định vừa lưu ở trên: mute 1 ngày 30 phút, ban không xóa tin.
  const muted = await service.run("mute", by(OWNER_BOT, TARGET));
  assert.equal(muted.expiresAt, clock + 24.5 * 3600_000);
  assert.deepEqual(muted.duration, { d: 1, m: 30 });

  let view = await backend.getMutes(GUILD, MOD);
  assert.equal(view.total, 1);
  assert.equal(view.mutes[0].userId, TARGET);
  assert.equal(view.mutes[0].canUnmute, true);
  assert.equal(
    (await backend.getMutes(GUILD, OUTSIDER)).mutes[0].canUnmute,
    false,
  );
  await assert.rejects(backend.unmute(GUILD, TARGET, OUTSIDER), {
    httpStatus: 403,
  });
  await backend.unmute(GUILD, TARGET, MOD);
  assert.ok(!guild.membersMap.get(TARGET).roles.cache.has(R.mute));
  await assert.rejects(backend.unmute(GUILD, TARGET, MOD), {
    httpStatus: 409,
  });
  await assert.rejects(backend.unmute(GUILD, "x", MOD), { httpStatus: 400 });

  // Hardmute cần quyền riêng; không ai tự gỡ cho mình, trừ Administrator.
  await service.run("hardmute", by(OWNER_BOT, TARGET));
  await assert.rejects(backend.unmute(GUILD, TARGET, MOD), {
    httpStatus: 403,
  });
  await backend.unmute(GUILD, TARGET, SERVER_OWNER);
  await service.run("mute", by(OWNER_BOT, MOD));
  guild.membersMap.get(MOD).roles.cache.set(R.modRole, { id: R.modRole });
  await assert.rejects(backend.unmute(GUILD, MOD, MOD), { httpStatus: 403 });
  assert.equal((await backend.getMutes(GUILD, MOD)).mutes[0].canUnmute, false);
  await backend.unmute(GUILD, MOD, OWNER_BOT);

  await service.run("ban", by(OWNER_BOT, TARGET, { reason: "thử" }));
  assert.equal(guild.calls.at(-1)[2].deleteMessageSeconds, 0);
  // Automod giữ 7 ngày dù server chỉnh mặc định.
  await service.run("unban", by(OWNER_BOT, TARGET));
  await service.run("ban", by(OWNER_BOT, TARGET, { deleteDays: 7 }));
  assert.equal(guild.calls.at(-1)[2].deleteMessageSeconds, 604800);

  const list = (query) => backend.getModerationHistory(GUILD, query);
  view = await list({ range: "all" });
  assert.deepEqual(
    view.rows.map((row) => row.action),
    ["ban", "unban", "ban", "unmute", "mute", "unmute", "hardmute"].concat([
      "unmute",
      "mute",
    ]),
  );
  assert.equal(view.moderators[0], OWNER_BOT);
  assert.equal(
    view.rows.find((row) => row.moderatorId === MOD).reason,
    "Gỡ trên admin web",
  );
  assert.equal((await list({ user: MOD, range: "all" })).rows.length, 2);
  assert.equal((await list({ by: MOD, range: "all" })).rows.length, 1);
  assert.equal((await list({ action: "ban", range: "all" })).rows.length, 2);
  // Bộ lọc lạ bị bỏ qua, không lỗi.
  assert.equal(
    (await list({ user: "' OR 1", action: "constructor", range: "x" })).rows
      .length,
    9,
  );
  for (let i = 0; i < 20; i++)
    store.log({
      guildId: GUILD,
      action: "kick",
      targetId: TARGET,
      moderatorId: MOD,
      now: Date.now(),
    });
  view = await list({ range: "7" });
  assert.equal(view.rows.length, 20);
  view = await list({ range: "all" });
  assert.equal(view.more, true);
  const older = await list({ range: "all", before: view.rows.at(-1).id });
  assert.equal(older.rows.length, 9);
  assert.equal(older.more, false);
  service.stop();
}

// Bot tự xử lý (automod): chủ bot không được miễn, chỉ thứ tự role Discord chặn.
async function testBotModerator() {
  const service = createModeration({
    store: createModerationStore(db),
    now: () => Date.UTC(2026, 11, 18, 8, 0),
  });
  const guild = makeGuild();
  service.start({
    user: { id: BOT },
    guilds: { cache: new Map([[GUILD, guild]]) },
  });
  const ctx = (targetId) => ({
    guild,
    moderator: guild.members.me,
    targetId,
    reason: "Automod: từ cấm",
  });
  await assert.rejects(service.run("kick", ctx(SERVER_OWNER)), {
    code: "OWNER",
  });
  guild.addMember(HIGH, [R.bigMute]);
  await assert.rejects(service.run("kick", ctx(HIGH)), {
    code: "HIERARCHY",
  });
  await service.run("kick", ctx(OWNER_BOT));
  assert.equal(guild.membersMap.has(OWNER_BOT), false);
  service.stop();
}

async function main() {
  testDuration();
  testParse();
  const state = await testService();
  await testPrefix(state);
  await testWebConfig(state);
  await testBotModerator();
  await testWebMutes();
  console.log("moderation tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
