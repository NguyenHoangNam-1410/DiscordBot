"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  ChannelType,
  Collection,
  Events,
  PermissionFlagsBits,
} = require("discord.js");
const { db } = require("../src/db");
const permissions = require("../src/services/permissionService");
const { createMemberGate } = require("../src/memberGate/service");
const captcha = require("../src/memberGate/captcha");
const { moderationStore } = require("../src/moderation/store");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminAudit } = require("../src/adminAudit");

const G = "100000000000000001";
const ADMIN = "200000000000000001";
const CH = { a: "300000000000000001", b: "300000000000000002" };
const R = {
  verified: "400000000000000001",
  color: "400000000000000002",
  event: "400000000000000003",
  staff: "400000000000000004",
  botMod: "400000000000000005",
  high: "400000000000000006",
  managed: "400000000000000007",
  mute: "400000000000000008",
  boost: "400000000000000009",
};
const DAY = 86_400_000;
const HOUR = 3_600_000;
let time = Date.parse("2026-06-01T00:00:00Z");
const now = () => time;
let serial = 0;
// ID có ngày tạo tài khoản mong muốn.
const idAt = (at) =>
  String((BigInt(at - 1_420_070_400_000) << 22n) + BigInt(++serial));
const err = (code) => Object.assign(new Error("Discord " + code), { code });

const calls = [];
const denied = new Set();
let failRole = null;
const role = (id, position, flags = [], managed = false) => [
  id,
  {
    id,
    name: "role" + id.slice(-1),
    position,
    managed,
    color: 0,
    permissions: {
      has: (flag) => flags.some((f) => PermissionFlagsBits[f] === flag),
    },
  },
];
const messages = new Map();
const channel = (id, name) => [
  id,
  {
    id,
    name,
    type: ChannelType.GuildText,
    guildId: G,
    parentId: null,
    rawPosition: 0,
    permissionsFor: (who) => ({
      has: (flag) => !denied.has(who?.everyone ? "everyone:" + flag : flag),
    }),
    async send(payload) {
      const messageId = "50000000000000000" + ++serial;
      messages.set(messageId, { channelId: id, payload });
      return { id: messageId };
    },
    messages: {
      async edit(messageId, payload) {
        if (!messages.has(messageId)) throw err(10008);
        calls.push(["edit", messageId]);
        messages.get(messageId).payload = payload;
      },
      async delete(messageId) {
        if (!messages.delete(messageId)) throw err(10008);
      },
    },
  },
];
const members = new Collection();
const guild = {
  id: G,
  name: "Server thử",
  channels: {
    cache: new Collection([channel(CH.a, "verify"), channel(CH.b, "khac")]),
  },
  emojis: { cache: new Collection() },
  members: {
    cache: members,
    me: {
      id: "1",
      everyone: false,
      permissions: { has: (flag) => !denied.has("guild:" + flag) },
      roles: { highest: { position: 50 } },
    },
    async fetch(query) {
      const id = typeof query === "object" ? query.user : query;
      if (!members.has(id)) throw err(10007);
      return members.get(id);
    },
  },
  roles: {
    everyone: { id: G, everyone: true },
    cache: new Collection([
      role(G, 0),
      role(R.verified, 1),
      role(R.color, 2),
      role(R.event, 3),
      role(R.staff, 4, ["KickMembers"]),
      role(R.botMod, 5),
      role(R.high, 60),
      role(R.managed, 6, [], true),
      role(R.mute, 7),
      role(R.boost, 8),
    ]),
  },
};
Object.defineProperty(guild, "memberCount", { get: () => members.size });

const gate = createMemberGate({
  db,
  now,
  memberEvents: true,
  boosterRoles: () => [{ roleId: R.boost }],
  makeCode: () => "ACDEF",
  draw: () => Buffer.from("png"),
});
const { store } = gate;
const client = new EventEmitter();
client.guilds = { cache: new Collection([[G, guild]]) };
client.users = { fetch: async () => null };

function makeMember(id, roles = [], extra = {}) {
  const cache = new Collection(
    [G, ...roles].map((roleId) => [roleId, guild.roles.cache.get(roleId)]),
  );
  const member = {
    id,
    guild,
    displayName: "Người " + id.slice(-3),
    joinedTimestamp: now(),
    user: { id, username: "u" + id.slice(-3), bot: false },
    kickable: true,
    roles: {
      cache,
      async add(roleId) {
        if (failRole === roleId) throw err(50013);
        assert.equal(typeof roleId, "string", "gắn từng role");
        calls.push(["add", id, roleId]);
        cache.set(roleId, guild.roles.cache.get(roleId));
        await gate.onUpdate(member);
      },
    },
    async kick(reason) {
      calls.push(["kick", id, reason]);
      members.delete(id);
      gate.onLeave(member);
    },
    ...extra,
  };
  return member;
}
async function join(id, roles) {
  const member = makeMember(id, roles);
  members.set(id, member);
  await gate.onJoin(member);
  return member;
}
function leave(member, extra = {}) {
  members.delete(member.id);
  gate.onLeave({ ...member, ...extra });
}
const own = (member) =>
  [...member.roles.cache.keys()].filter((id) => id !== G).sort();

// Bấm nút hoặc gửi modal; trả về nội dung cuối cùng người dùng thấy.
async function press(member, action, typed) {
  const log = { modal: null, reply: null, ephemeral: null };
  await gate.handleInteraction({
    guild,
    member,
    customId: "verify:" + action,
    fields: { getTextInputValue: () => typed },
    showModal: async (modal) => (log.modal = modal.toJSON()),
    deferReply: async ({ flags }) => (log.ephemeral = flags),
    deferUpdate: async () => (log.updated = true),
    editReply: async (payload) => (log.reply = payload),
  });
  return log;
}
const solve = async (member, code = "acd ef") => {
  await press(member, "start");
  return press(member, "submit", code);
};
const last = () => store.logs(G, { limit: 1 })[0];

const VERIFY = {
  enabled: false,
  channelId: CH.a,
  roleId: R.verified,
  title: "Xác minh",
  description: "Bấm nút",
  button: "Xác minh",
  color: "#112233",
  attempts: 3,
  lockMinutes: 10,
  minAgeDays: 0,
  kickHours: 0,
};
const STICKY = { enabled: false, excluded: [], keepVerified: true };
const save = (verify = {}, sticky = {}) =>
  gate.save(guild, {
    verify: { ...VERIFY, ...verify },
    sticky: { ...STICKY, ...sticky },
  });
const old = () => idAt(time - 400 * DAY);

async function main() {
  // Mặc định tắt cả hai: không lưu, không gắn gì.
  {
    assert.equal(store.config(G, "sticky").enabled, false);
    assert.equal(store.config(G, "verify").enabled, false);
    const member = makeMember(old(), [R.color]);
    leave(member);
    assert.equal(store.countSticky(G), 0);
    assert.deepEqual(own(await join(member.id)), []);
    assert.match((await press(member, "start")).reply.content, /đang tắt/);
    await save();
    assert.equal(messages.size, 0, "lưu khi tắt không đăng tin");
  }

  // ---- Trả role ----
  permissions.setGrants(G, { "mod.ban": [R.botMod] }, ADMIN, db);
  moderationStore().setMuteRole(G, R.mute, ADMIN);
  await save({}, { enabled: true, excluded: [R.event] });
  {
    const all = Object.values(R);
    const member = makeMember(old(), all);
    leave(member);
    assert.equal(store.countSticky(G), 1);
    const back = await join(member.id);
    const kept = own(back);
    for (const id of [R.staff, R.botMod, R.high, R.managed, R.boost, R.event])
      assert.ok(!kept.includes(id), "không trả role " + id);
    assert.ok(kept.includes(R.color) && kept.includes(R.verified));
    assert.equal(store.countSticky(G), 0, "trả xong thì xóa");
  }
  {
    // Bị ban: xóa role đã nhớ, dù sự kiện nào tới trước.
    const first = makeMember(old(), [R.color]);
    leave(first);
    gate.onBan({ guild, user: { id: first.id } });
    assert.equal(store.sticky(G, first.id), null);
    const second = makeMember(old(), [R.color]);
    gate.onBan({ guild, user: { id: second.id } });
    leave(second);
    assert.equal(store.sticky(G, second.id), null);
    // Không biết role lúc rời thì không giữ bản cũ.
    const third = makeMember(old(), [R.color]);
    leave(third);
    leave(third, { partial: true });
    assert.equal(store.sticky(G, third.id), null);
    // Bot khác không tính.
    const bot = makeMember(old(), [R.color], { user: { bot: true } });
    leave(bot);
    assert.equal(store.sticky(G, bot.id), null);
  }
  {
    // Đang hardmute: cất chung với role đang giữ, chưa trả.
    const member = makeMember(old(), [R.color]);
    leave(member);
    moderationStore().saveMute({
      guildId: G,
      userId: member.id,
      kind: "hardmute",
      roleId: R.mute,
      savedRoles: [R.event],
      moderatorId: ADMIN,
      expiresAt: time + HOUR,
      now: time,
    });
    const back = await join(member.id);
    assert.deepEqual(own(back), []);
    assert.deepEqual(moderationStore().getMute(G, member.id).saved_roles, [
      R.event,
      R.color,
    ]);
    // Một role lỗi không chặn các role còn lại.
    const other = makeMember(old(), [R.color, R.event, R.verified]);
    await save({}, { enabled: true });
    leave(other);
    failRole = R.color;
    assert.deepEqual(own(await join(other.id)), [R.verified, R.event].sort());
    failRole = null;
  }

  // ---- Bật xác minh ----
  await assert.rejects(save({ enabled: true, roleId: null }), /chọn role/);
  await assert.rejects(save({ enabled: true, channelId: null }), /kênh/);
  await assert.rejects(save({ roleId: R.staff }), /quyền quản trị/);
  await assert.rejects(save({ attempts: 0 }), /Số lần thử/);
  await assert.rejects(save({ title: " " }), /Tiêu đề/);
  denied.add("guild:" + PermissionFlagsBits.KickMembers);
  await assert.rejects(save({ enabled: true, kickHours: 5 }), /Kick/);
  denied.clear();
  assert.equal(messages.size, 0);
  denied.add("everyone:" + PermissionFlagsBits.ViewChannel);
  assert.match(
    (await save({ enabled: true })).warnings.join(),
    /không xem được/,
  );
  denied.clear();
  {
    const { messageId } = store.config(G, "verify");
    const { payload, channelId } = messages.get(messageId);
    assert.equal(channelId, CH.a);
    assert.equal(
      payload.components[0].toJSON().components[0].custom_id,
      "verify:start",
    );
    // Lưu lại thì sửa tin cũ; đổi kênh thì chuyển tin.
    assert.deepEqual((await save({ enabled: true })).warnings, []);
    assert.equal(store.config(G, "verify").messageId, messageId);
    await save({ enabled: true, channelId: CH.b });
    assert.equal(messages.size, 1);
    assert.equal([...messages.values()][0].channelId, CH.b);
    await save({ enabled: true });
    assert.equal([...messages.values()][0].channelId, CH.a);
  }

  // ---- Làm mã ----
  {
    const member = await join(old());
    const opened = await press(member, "start");
    assert.equal(opened.ephemeral, 64, "chỉ người bấm thấy");
    assert.equal(opened.reply.files.length, 1);
    assert.ok(!opened.reply.content.includes("ACDEF"), "không lộ mã");
    assert.equal(
      (await press(member, "code")).modal.custom_id,
      "verify:submit",
    );
    const wrong = await press(member, "submit", "xxxxx");
    assert.match(wrong.reply.content, /còn 2 lần/);
    assert.equal(wrong.reply.files.length, 1, "sai thì đổi ảnh");
    // Đổi ảnh không xóa số lần sai.
    await press(member, "new");
    assert.match(
      (await press(member, "submit", "xxxxx")).reply.content,
      /còn 1 lần/,
    );
    // Rời rồi vào lại cũng không.
    leave(member);
    const back = await join(member.id);
    assert.match((await solve(back, "sai")).reply.content, /sai 3 lần/);
    assert.equal(last().result, "locked");
    assert.match((await press(back, "start")).reply.content, /Thử lại/);
    time += 11 * 60_000;
    const ok = await solve(back);
    assert.match(ok.reply.content, /Đã xác minh/);
    assert.deepEqual(ok.reply.components, []);
    assert.deepEqual(own(back), [R.verified]);
    assert.equal(last().result, "passed");
    assert.equal(store.person(G, back.id), null);
    assert.match((await press(back, "start")).reply.content, /rồi/);

    // Ảnh hết hạn hoặc dùng rồi: đưa ảnh mới, không tính là sai.
    const slow = await join(old());
    await press(slow, "start");
    time += 6 * 60_000;
    assert.equal((await press(slow, "code")).modal, null);
    time += 6 * 60_000;
    assert.match(
      (await press(slow, "submit", "ACDEF")).reply.content,
      /hết hạn/,
    );
    assert.equal(store.person(G, slow.id).fails, 0);
    failRole = R.verified;
    assert.match((await solve(slow)).reply.content, /chưa gắn được role/);
    assert.equal(last().result, "error");
    failRole = null;

    const muted = await join(old());
    moderationStore().saveMute({
      guildId: G,
      userId: muted.id,
      kind: "mute",
      roleId: R.mute,
      moderatorId: ADMIN,
      expiresAt: time + HOUR,
      now: time,
    });
    assert.match((await solve(muted)).reply.content, /bị mute/);
    await assert.rejects(gate.act(guild, muted.id, "grant", ADMIN), /mute/);
    members.delete(muted.id);
    members.delete(slow.id);
  }

  // ---- Tài khoản mới phải chờ duyệt ----
  await save({ enabled: true, minAgeDays: 7 });
  {
    const young = await join(idAt(time - DAY));
    assert.match((await solve(young)).reply.content, /duyệt/);
    assert.deepEqual(own(young), []);
    assert.equal(store.countPending(G), 1);
    // Bấm lại không phải làm mã nữa.
    assert.match((await press(young, "start")).reply.content, /duyệt/);
    await gate.act(guild, young.id, "grant", ADMIN);
    assert.deepEqual([last().result, last().by_user], ["approved", ADMIN]);
    assert.deepEqual(own(young), [R.verified]);

    const bad = await join(idAt(time - DAY));
    await solve(bad);
    await gate.act(guild, bad.id, "reject", ADMIN);
    await assert.rejects(gate.act(guild, bad.id, "reject", ADMIN), /chờ duyệt/);
    leave(bad);
    const again = await join(bad.id);
    assert.match((await solve(again)).reply.content, /chưa duyệt/);
    await gate.act(guild, again.id, "grant", ADMIN);
    assert.equal(last().result, "manual");

    // Đủ tuổi trong lúc chờ: bấm lại là xong.
    const wait = await join(idAt(time - 6 * DAY));
    await solve(wait);
    time += 2 * DAY;
    assert.match((await press(wait, "start")).reply.content, /Đã xác minh/);
  }

  // ---- Xác minh và trả role đi cùng nhau ----
  await save({ enabled: true }, { enabled: true, keepVerified: false });
  {
    const member = makeMember(old(), [R.verified, R.color]);
    leave(member);
    let back = await join(member.id);
    assert.deepEqual(own(back), [], "chờ xác minh rồi mới trả");
    // Chưa xác minh đã rời: vẫn nhớ role cũ.
    leave(back);
    back = await join(member.id);
    await solve(back);
    assert.deepEqual(own(back), [R.verified, R.color].sort());
    // Role xác minh do bot khác gắn cũng trả role đang giữ.
    leave(back);
    back = await join(member.id);
    await back.roles.add(R.verified);
    assert.deepEqual(own(back), [R.verified, R.color].sort());
    // Giữ role xác minh: trả ngay, khỏi làm lại.
    await save({ enabled: true }, { enabled: true });
    leave(back);
    back = await join(member.id);
    assert.deepEqual(own(back), [R.verified, R.color].sort());
  }

  // ---- Tự kick ----
  {
    gate.attach(client);
    const before = await join(old());
    time += 100 * HOUR;
    await save({ enabled: true, kickHours: 24 });
    await gate.sweep();
    assert.ok(members.has(before.id), "không kick ngay khi vừa bật");
    time += 23 * HOUR;
    const later = await join(old());
    const admin = await join(old(), [R.staff]);
    const passed = await join(old());
    await solve(passed);
    const pending = await join(old());
    store.patchPerson(G, pending.id, { pending_at: time }, time);
    time += 2 * HOUR;
    await gate.sweep();
    assert.ok(!members.has(before.id), "quá hạn thì kick");
    assert.equal(last().result, "kicked");
    assert.ok(members.has(later.id));
    // Mất tin xác minh: ngừng kick; đăng lại thì tính giờ từ đầu.
    const { messageId } = store.config(G, "verify");
    client.emit(Events.MessageDelete, { id: messageId, guildId: G });
    await new Promise(setImmediate);
    assert.equal(store.config(G, "verify").messageId, null);
    time += 48 * HOUR;
    await gate.sweep();
    assert.ok(members.has(later.id));
    messages.clear();
    await save({ enabled: true, kickHours: 24 });
    await gate.sweep();
    assert.ok(members.has(later.id));
    time += 25 * HOUR;
    await gate.sweep();
    assert.ok(!members.has(later.id));
    for (const { id } of [admin, passed, pending])
      assert.ok(
        members.has(id),
        "không kick quản trị, người đã qua, chờ duyệt",
      );
    gate.stop();
  }

  // ---- DM dẫn tới tin xác minh ----
  {
    const base = {
      sticky: store.config(G, "sticky"),
      verify: { ...store.config(G, "verify"), color: "#112233", kickHours: 0 },
    };
    const wasMembers = new Map(members);
    const saveDm = (dm, verify = {}) =>
      gate.save(guild, { ...base, verify: { ...base.verify, ...verify }, dm });
    const dms = [];
    let refuse = null;
    const enter = async (roles = []) => {
      const member = makeMember(idAt(now() - 900 * DAY), roles);
      member.send = async (payload) => {
        if (refuse) throw err(refuse);
        dms.push([member.id, payload]);
      };
      members.set(member.id, member);
      await gate.onJoin(member);
      return member;
    };
    const drain = async () => {
      while (await gate.sendNextDm());
      return dms.splice(0);
    };
    gate.attach(client);
    await enter();
    time += HOUR;
    assert.deepEqual(await drain(), [], "mặc định tắt");
    await assert.rejects(
      saveDm({ enabled: true, message: " " }),
      /Nội dung DM/,
    );
    await saveDm({ enabled: true, message: "Chào {user} đến {server}" });

    const a = await enter();
    const done = await enter();
    const left = await enter();
    const started = await enter();
    time += 59_000;
    assert.deepEqual(await drain(), [], "chưa đủ 1 phút");
    done.roles.cache.set(R.verified, guild.roles.cache.get(R.verified));
    leave(left);
    await press(started, "start");
    time += 1000;
    const sent = await drain();
    assert.deepEqual(
      sent.map(([id]) => id),
      [a.id],
      "chỉ người chưa làm gì",
    );
    const [[, payload]] = sent;
    assert.equal(payload.content, `Chào <@${a.id}> đến Server thử`);
    const { messageId, channelId } = store.config(G, "verify");
    assert.equal(
      payload.components[0].toJSON().components[0].url,
      `https://discord.com/channels/${G}/${channelId}/${messageId}`,
    );
    // Rời rồi vào lại trong ngày không nhận nữa.
    leave(a);
    members.set(a.id, a);
    await gate.onJoin(a);
    time += HOUR;
    assert.deepEqual(await drain(), []);
    // Chặn DM: ghi lịch sử, vẫn gửi tiếp cho người sau.
    refuse = 50007;
    await enter();
    time += HOUR;
    await drain();
    refuse = null;
    assert.equal(store.logs(G, { result: "dm" }).length, 1);
    assert.equal(store.logs(G, { result: "dm_failed" }).length, 1);
    assert.equal(gate.dmPausedUntil(G), null);
    // Discord hạn chế: nghỉ rồi tự gửi lại được.
    refuse = 40003;
    await enter();
    await enter();
    time += HOUR;
    await drain();
    refuse = null;
    assert.ok(gate.dmPausedUntil(G));
    assert.deepEqual(await drain(), []);
    time += HOUR;
    // Vào dồn dập: bỏ hết hàng đợi.
    for (let i = 0; i < 16; i++) await enter();
    time += 60_000;
    assert.deepEqual(await drain(), [], "raid thì không gửi");
    time += HOUR;
    await enter();
    time += 60_000;
    assert.equal((await drain()).length, 1);
    // Tin xác minh bị xóa thì không có chỗ dẫn tới.
    await enter();
    const saved = store.config(G, "verify");
    store.setConfig(G, "verify", { ...saved, messageId: null });
    time += 60_000;
    assert.deepEqual(await drain(), []);
    store.setConfig(G, "verify", saved);
    // Gửi thử dùng bản đang soạn, có giới hạn tốc độ.
    await gate.testDm(guild, a.id, "Thử {server}");
    assert.equal(dms.splice(0)[0][1].content, "Thử Server thử");
    await assert.rejects(gate.testDm(guild, a.id, "Thử"), /chờ vài giây/);
    await saveDm({ enabled: false, message: "x" });
    gate.stop();
    for (const id of [...members.keys()])
      if (!wasMembers.has(id)) {
        members.delete(id);
        store.clearPerson(G, id);
      }
  }

  // ---- Admin web ----
  {
    const audit = createAdminAudit(db);
    const backend = createAdminBackend(client, { db, memberGate: gate, audit });
    const view = backend.getNewcomers(G);
    assert.equal(view.config.verify.color, "#112233");
    assert.ok(!("messageId" in view.config.verify));
    assert.equal(
      view.roles.find((item) => item.id === R.staff).problem,
      "Có quyền quản trị",
    );
    const list = await backend.listNewcomers(G, {});
    assert.equal(list.rows[0].state, "pending", "chờ duyệt lên đầu");
    assert.ok(list.rows.every((row) => row.username && row.createdAt < time));
    const [first] = list.rows;
    assert.equal((await backend.listNewcomers(G, { q: first.id })).total, 1);
    assert.equal((await backend.listNewcomers(G, { q: "không có" })).total, 0);
    await backend.newcomerAction(G, first.id, "grant", ADMIN);
    const log = await backend.getNewcomerLog(G, { result: "approved" });
    assert.equal(log.rows[0].userId, first.id);
    assert.equal(log.rows[0].byId, ADMIN);
    for (let i = 0; i < 21; i++) store.log(G, first.id, "locked", time);
    const page = await backend.getNewcomerLog(G, { result: "locked" });
    assert.deepEqual([page.rows.length, page.more], [20, true]);
    await backend.setNewcomers(
      G,
      { ...view.config, verify: { ...view.config.verify, enabled: false } },
      ADMIN,
    );
    assert.equal(messages.size, 0, "tắt thì gỡ tin");
    const entries = audit.list(G, { section: "gate" });
    const rows = Array.isArray(entries) ? entries : entries.rows;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].changes, [
      { label: "Xác minh", before: "Bật", after: "Tắt" },
    ]);
  }

  // ---- Ảnh mã ----
  for (let i = 0; i < 20; i++)
    assert.match(
      captcha.newCode(),
      new RegExp(`^[${captcha.ALPHABET}]{${captcha.LENGTH}}$`),
    );
  assert.ok(captcha.sameCode("ACDEF", " a c d e f "));
  assert.ok(!captcha.sameCode("ACDEF", ""));
  const image = captcha.drawCaptcha("ACDEF");
  assert.equal(image.toString("latin1", 1, 4), "PNG");
  assert.notDeepEqual(image, captcha.drawCaptcha("ACDEF"));
  console.log("member gate ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
