"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const {
  AuditLogEvent,
  ChannelType,
  PermissionFlagsBits,
} = require("discord.js");
const { db } = require("../src/db");
const {
  createServerLogStore,
  RETENTION_MS,
} = require("../src/serverLog/store");
const { createDispatcher, embedSize } = require("../src/serverLog/dispatcher");
const { createServerLog } = require("../src/serverLog");
const format = require("../src/serverLog/format");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const BOT = "200000000000000097";
const USER = "200000000000000001";
const MOD = "200000000000000002";
const STAFF = "200000000000000003";
const IGNORED_ROLE = "400000000000000009";
const C = {
  category: "300000000000000010",
  inCategory: "300000000000000011",
  log: "300000000000000001",
  general: "300000000000000002",
  quiet: "300000000000000003",
  voice: "300000000000000004",
  thread: "300000000000000005",
  modlog: "300000000000000006",
};
let clock = Date.UTC(2026, 11, 17, 8, 0, 0);
const now = () => clock;

function fakeDispatcher() {
  const sent = [];
  return {
    sent,
    enqueue: (channelId, item) => sent.push({ channelId, ...item }) > 0,
    flushAll: async () => {},
    stop() {},
  };
}
const user = (id, name) => ({
  id,
  username: name,
  displayAvatarURL: () => `https://cdn.example/${id}.png`,
});
function message(id, channelId, content, extra = {}) {
  return {
    id,
    guildId: GUILD,
    channelId,
    channel: { id: channelId, parentId: extra.parentId || null },
    author: { ...user(USER, "nam"), bot: false },
    member: { displayName: "Nam" },
    content,
    attachments: new Map(),
    createdTimestamp: clock,
    url: `https://discord.com/channels/${GUILD}/${channelId}/${id}`,
    ...extra,
  };
}

async function testDispatcher() {
  const sends = [];
  const timers = [];
  const dispatcher = createDispatcher({
    resolveChannel: async (id) => ({ id }),
    send: async (channel, payload) =>
      sends.push({ channel: channel.id, payload }),
    flushMs: 10,
    maxQueue: 25,
    setTimer: (fn) => timers.push(fn) && { unref() {} },
    clearTimer() {},
  });
  for (let i = 0; i < 30; i++)
    dispatcher.enqueue(C.log, { embed: { description: `sự kiện ${i}` } });
  assert.equal(dispatcher.pending(), 25);
  await dispatcher.flush(C.log);
  // 25 sự kiện → 3 tin (10 + 10 + 5) và một dòng báo bỏ 5 sự kiện.
  assert.equal(sends.length, 3);
  assert.deepEqual(
    sends.map((item) => item.payload.embeds.length),
    [10, 10, 6],
  );
  assert.match(sends[2].payload.embeds[5].description, /bỏ qua 5 sự kiện/);
  assert.deepEqual(sends[0].payload.allowedMentions, { parse: [] });
  // Embed lớn được tách để mỗi tin dưới 6000 ký tự.
  sends.length = 0;
  for (let i = 0; i < 4; i++)
    dispatcher.enqueue(C.log, { embed: { description: "x".repeat(2500) } });
  await dispatcher.flush(C.log);
  assert.equal(sends.length, 2);
  for (const send of sends)
    assert.ok(
      send.payload.embeds.reduce((sum, e) => sum + embedSize(e), 0) <= 6000,
    );
  // File (xóa hàng loạt) đi riêng một tin.
  sends.length = 0;
  dispatcher.enqueue(C.log, { embed: { description: "a" } });
  dispatcher.enqueue(C.log, {
    embed: { description: "bulk" },
    file: { name: "x.txt", data: "nội dung" },
  });
  await dispatcher.flush(C.log);
  assert.equal(sends.length, 2);
  assert.equal(sends[1].payload.files[0].name, "x.txt");
  assert.equal(sends[1].payload.files[0].attachment.toString(), "nội dung");
  // Discord từ chối 50013: ghi log kèm quyền thiếu và bỏ hàng chờ.
  const warnings = [];
  const denied = createDispatcher({
    resolveChannel: async (id) => ({ id }),
    send: async () => {
      throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    },
    explain: () => ["Nhúng liên kết (Embed Links)"],
    logger: { warn: (data) => warnings.push(data) },
    setTimer: () => ({ unref() {} }),
  });
  denied.enqueue(C.log, { embed: { description: "a" } });
  denied.enqueue(C.log, { embed: { description: "b" } });
  await denied.flush(C.log);
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0].missing, ["Nhúng liên kết (Embed Links)"]);
  assert.equal(denied.pending(), 0);
}

function testStore() {
  const store = createServerLogStore(db, { now });
  assert.equal(store.config(GUILD).chat.enabled, false);
  assert.throws(
    () => store.setConfig(GUILD, { chat: { channelId: "abc" } }, MOD),
    /không hợp lệ/,
  );
  // Bật mà không có kênh nhận thì tự tắt.
  const saved = store.setConfig(
    GUILD,
    {
      mod: { enabled: true },
      chat: { enabled: true, channelId: C.log },
      ignoredChannels: [C.quiet, C.quiet],
      ignoredRoles: ["400000000000000009"],
    },
    MOD,
  );
  assert.equal(saved.mod.enabled, false);
  assert.deepEqual(saved.ignoredChannels, [C.quiet]);
  assert.deepEqual(saved.ignoredRoles, ["400000000000000009"]);
  assert.throws(
    () => store.setConfig(GUILD, { ignoredRoles: ["x"] }, MOD),
    /Mã role không hợp lệ/,
  );
  store.saveMessage({
    id: "900000000000000001",
    guildId: GUILD,
    channelId: C.general,
    authorId: USER,
    content: "y".repeat(5000),
    createdAt: clock - RETENTION_MS - 1,
  });
  assert.equal(store.getMessage("900000000000000001").content.length, 4000);
  assert.equal(store.prune(clock), 1);
  assert.equal(store.getMessage("900000000000000001"), null);
}

function setupLog() {
  const store = createServerLogStore(db, { now });
  store.clearCache();
  store.setConfig(
    GUILD,
    {
      chat: { enabled: true, channelId: C.log },
      mod: { enabled: true, channelId: C.modlog },
      role: { enabled: true, channelId: C.modlog },
      voice: { enabled: true, channelId: C.log },
      member: { enabled: true, channelId: C.log },
      ignoredChannels: [C.quiet],
      ignoredRoles: [IGNORED_ROLE],
    },
    MOD,
  );
  const dispatcher = fakeDispatcher();
  const users = new Map([
    [USER, user(USER, "nam")],
    [MOD, user(MOD, "mod")],
  ]);
  // Người có role bị bỏ qua (biết qua cache thành viên).
  const members = new Map([
    [STAFF, { id: STAFF, roles: { cache: new Map([[IGNORED_ROLE, {}]]) } }],
  ]);
  const client = {
    user: { id: BOT },
    users: { cache: users },
    guilds: {
      cache: new Map([[GUILD, { id: GUILD, members: { cache: members } }]]),
    },
    channels: {
      cache: new Map([
        [C.inCategory, { id: C.inCategory, parentId: C.category }],
        [C.category, { id: C.category, parentId: null }],
      ]),
    },
  };
  const timers = [];
  const log = createServerLog({
    client,
    store,
    dispatcher,
    now,
    setTimer: (fn) => {
      const timer = { fn, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => timer && (timer.cleared = true),
  });
  // Chạy các hẹn giờ còn hiệu lực (chờ audit log xóa hàng loạt).
  const runTimers = () => {
    for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn();
  };
  return { log, store, sent: dispatcher.sent, runTimers };
}

function testChatLog() {
  const { log, store, sent, runTimers } = setupLog();
  // Kênh không theo dõi và tin bot: không lưu.
  log.onMessageCreate(message("900000000000000010", C.quiet, "ở kênh khác"));
  log.onMessageCreate(
    message("900000000000000011", C.general, "bot", {
      author: { ...user(BOT, "bot"), bot: true },
    }),
  );
  assert.equal(store.getMessage("900000000000000010"), null);
  assert.equal(store.getMessage("900000000000000011"), null);
  // Luồng theo kênh cha.
  log.onMessageCreate(
    message("900000000000000012", C.thread, "trong luồng", {
      parentId: C.general,
    }),
  );
  assert.ok(store.getMessage("900000000000000012"));

  const original = message("900000000000000013", C.general, "xin chào");
  original.attachments = new Map([["1", { name: "anh.png" }]]);
  log.onMessageCreate(original);
  // Sửa: lấy bản cũ từ SQLite dù tin đã rời cache (partial).
  log.onMessageUpdate(
    { id: original.id, partial: true },
    message(original.id, C.general, "xin chào mọi người"),
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channelId, C.log);
  assert.equal(sent[0].embed.fields[0].value, "xin chào");
  assert.equal(sent[0].embed.fields[1].value, "xin chào __mọi người__");
  // Discord gửi update khi tải preview link: nội dung không đổi thì không log.
  log.onMessageUpdate(
    { partial: true },
    message(original.id, C.general, "xin chào mọi người"),
  );
  assert.equal(sent.length, 1);
  // Tin cũ không có trong SQLite: chỉ lưu, không log.
  log.onMessageUpdate(
    { partial: true },
    message("900000000000000014", C.general, "mới"),
  );
  assert.equal(sent.length, 1);
  assert.ok(store.getMessage("900000000000000014"));

  log.onMessageDelete({
    id: original.id,
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  assert.equal(sent.length, 2);
  assert.match(sent[1].embed.description, /xin chào mọi người/);
  assert.equal(store.getMessage(original.id), null);
  // Không rõ nội dung: bỏ qua.
  log.onMessageDelete({
    id: "900000000000000099",
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  assert.equal(sent.length, 2);

  const bulk = new Map([
    ["900000000000000012", { id: "900000000000000012", partial: true }],
    ["900000000000000014", { id: "900000000000000014", partial: true }],
    ["900000000000000098", { id: "900000000000000098", partial: true }],
  ]);
  log.onBulkDelete(bulk, { id: C.general, guildId: GUILD });
  // Chờ audit log để biết ai xóa; quá hạn thì gửi với "Không rõ".
  assert.equal(sent.length, 2);
  runTimers();
  assert.equal(sent.length, 3);
  assert.match(sent[2].embed.description, /3 tin nhắn bị xóa hàng loạt/);
  assert.equal(sent[2].embed.fields[0].value, "Không rõ");
  assert.match(sent[2].file.data, /trong luồng/);
  assert.match(sent[2].file.data, /mới/);
  // Kênh nhận chat log không tự ghi chính nó.
  log.onMessageCreate(message("900000000000000020", C.log, "log"));
  assert.equal(store.getMessage("900000000000000020"), null);
}

function testIgnore() {
  const { log, store, sent } = setupLog();
  // Mọi kênh đều được ghi, trừ kênh bị bỏ qua (cả luồng bên trong).
  log.onMessageCreate(message("900000000000000060", C.voice, "ở kênh bất kỳ"));
  assert.ok(store.getMessage("900000000000000060"));
  log.onMessageCreate(
    message("900000000000000061", C.thread, "luồng của kênh bị bỏ qua", {
      parentId: C.quiet,
    }),
  );
  assert.equal(store.getMessage("900000000000000061"), null);
  // Danh mục bị bỏ qua: kênh bên trong và luồng của kênh đó cũng bị bỏ qua.
  store.setConfig(
    GUILD,
    { ...store.config(GUILD), ignoredChannels: [C.category] },
    MOD,
  );
  log.onMessageCreate(message("900000000000000062", C.inCategory, "a"));
  log.onMessageCreate(
    message("900000000000000063", C.thread, "b", { parentId: C.inCategory }),
  );
  assert.equal(store.getMessage("900000000000000062"), null);
  assert.equal(store.getMessage("900000000000000063"), null);
  // Role bị bỏ qua: không lưu tin, không log mod/voice/role của người đó.
  const staffMessage = message("900000000000000064", C.general, "staff", {
    author: { ...user(STAFF, "staff"), bot: false },
    member: {
      displayName: "Staff",
      roles: { cache: new Map([[IGNORED_ROLE, {}]]) },
    },
  });
  log.onMessageCreate(staffMessage);
  assert.equal(store.getMessage("900000000000000064"), null);
  const guild = { id: GUILD, roles: { cache: new Map() } };
  log.onAuditLogEntry(
    {
      action: AuditLogEvent.MemberBanAdd,
      executorId: MOD,
      targetId: STAFF,
      changes: [],
    },
    guild,
  );
  log.onModAction({
    guildId: GUILD,
    action: "mute",
    targetId: STAFF,
    moderatorId: MOD,
  });
  const voice = (channelId) => ({
    id: STAFF,
    guild,
    channelId,
    member: {
      id: STAFF,
      user: user(STAFF, "staff"),
      roles: { cache: new Map([[IGNORED_ROLE, {}]]) },
    },
  });
  log.onVoiceState(voice(null), voice(C.voice));
  assert.equal(sent.length, 0);
  // Người thường vào kênh thoại bị bỏ qua: không log.
  store.setConfig(
    GUILD,
    { ...store.config(GUILD), ignoredChannels: [C.voice] },
    MOD,
  );
  const member = { id: USER, user: user(USER, "nam") };
  log.onVoiceState(
    { id: USER, guild, channelId: null, member },
    { id: USER, guild, channelId: C.voice, member },
  );
  log.onAuditLogEntry(
    {
      action: AuditLogEvent.ChannelUpdate,
      executorId: MOD,
      targetId: C.voice,
      changes: [{ key: "name", old: "a", new: "b" }],
    },
    guild,
  );
  assert.equal(sent.length, 0);
}

function testAuditAndVoice() {
  const { log, sent } = setupLog();
  const guild = { id: GUILD, roles: { cache: new Map() } };
  const entry = (action, extra = {}) => ({
    action,
    executorId: MOD,
    executor: user(MOD, "mod"),
    targetId: USER,
    target: user(USER, "nam"),
    reason: "spam",
    changes: [],
    createdTimestamp: clock,
    ...extra,
  });
  log.onAuditLogEntry(entry(AuditLogEvent.MemberBanAdd), guild);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channelId, C.modlog);
  assert.match(sent[0].embed.description, /bị ban/);
  assert.match(
    sent[0].embed.fields.find((f) => f.name === "Lý do").value,
    /spam/,
  );
  // Ban do lệnh của bot: đã ghi qua onModAction nên bỏ bản audit.
  log.onAuditLogEntry(
    entry(AuditLogEvent.MemberBanAdd, { executorId: BOT }),
    guild,
  );
  log.onAuditLogEntry(
    entry(AuditLogEvent.MemberRoleUpdate, { executorId: BOT }),
    guild,
  );
  assert.equal(sent.length, 1);
  const until = new Date(clock + 3600_000).toISOString();
  log.onAuditLogEntry(
    entry(AuditLogEvent.MemberUpdate, {
      changes: [
        { key: "communication_disabled_until", old: null, new: until },
        { key: "nick", old: "a", new: "b" },
      ],
    }),
    guild,
  );
  assert.equal(sent.length, 3);
  assert.match(sent[1].embed.description, /timeout/);
  assert.match(sent[2].embed.description, /đổi biệt danh/);
  log.onAuditLogEntry(
    entry(AuditLogEvent.MemberRoleUpdate, {
      changes: [
        { key: "$add", new: [{ id: "400000000000000001", name: "VIP" }] },
      ],
    }),
    guild,
  );
  assert.match(sent[3].embed.fields[0].value, /<@&400000000000000001>/);
  // Bot cấp role xác minh thì ghi, bot gắn role vì việc khác thì không.
  const roleBy = (executorId, reason) => {
    const before = sent.length;
    log.onAuditLogEntry(
      entry(AuditLogEvent.MemberRoleUpdate, {
        executorId,
        executor: { id: executorId, username: "x" },
        reason,
        changes: [
          { key: "$add", new: [{ id: "400000000000000001", name: "VIP" }] },
        ],
      }),
      guild,
    );
    return sent
      .splice(before)
      .map((item) => item.embed.fields.map((f) => f.value).join(" | "));
  };
  assert.match(
    roleBy(BOT, "Đã xác minh")[0],
    new RegExp(`<@${BOT}>.*Đã xác minh`),
  );
  assert.match(
    roleBy(BOT, "Xác minh trên admin web bởi 200000000000000001")[0],
    /bởi <@200000000000000001>/,
  );
  assert.equal(roleBy(BOT, "Mốc điểm chat").length, 0);
  assert.equal(roleBy(BOT, null).length, 0);
  const { targetId } = entry(AuditLogEvent.MemberRoleUpdate, {});
  assert.match(roleBy(targetId, null)[0], /Tự chọn ở Onboarding/);
  // Kéo đổi vị trí role không có thay đổi đáng kể: không log.
  log.onAuditLogEntry(
    entry(AuditLogEvent.RoleUpdate, {
      targetId: "400000000000000002",
      changes: [{ key: "position", old: 1, new: 2 }],
    }),
    guild,
  );
  assert.equal(sent.length, 4);
  log.onAuditLogEntry(
    entry(AuditLogEvent.RoleUpdate, {
      targetId: "400000000000000002",
      changes: [
        {
          key: "permissions",
          old: "0",
          new: String(PermissionFlagsBits.BanMembers),
        },
      ],
    }),
    guild,
  );
  assert.match(sent[4].embed.fields[0].value, /＋ BanMembers/);
  log.onAuditLogEntry(
    entry(AuditLogEvent.RoleDelete, {
      targetId: "400000000000000003",
      changes: [{ key: "name", old: "Cũ", new: undefined }],
    }),
    guild,
  );
  assert.match(sent[5].embed.description, /Role bị xóa.*Cũ/);

  log.onModAction({
    guildId: GUILD,
    action: "mute",
    targetId: USER,
    moderatorId: MOD,
    reason: null,
    expiresAt: clock + 60_000,
  });
  assert.match(sent[6].embed.description, /bị mute/);
  assert.ok(sent[6].embed.fields.some((f) => f.name === "Thời hạn"));

  const member = { id: USER, displayName: "Nam", user: user(USER, "nam") };
  const voice = (channelId) => ({ id: USER, guild, channelId, member });
  log.onVoiceState(voice(null), voice(C.voice));
  log.onVoiceState(voice(C.voice), voice(C.voice));
  log.onVoiceState(voice(C.voice), voice(null));
  assert.equal(sent.length, 9);
  assert.match(sent[7].embed.description, /vào kênh thoại/);
  assert.match(sent[8].embed.description, /rời kênh thoại/);
  // Bot vào kênh thoại: bỏ qua.
  log.onVoiceState(
    {
      ...voice(null),
      member: { ...member, user: { ...member.user, bot: true } },
    },
    {
      ...voice(C.voice),
      member: { ...member, user: { ...member.user, bot: true } },
    },
  );
  assert.equal(sent.length, 9);
}

function testChannelAndBulk() {
  const { log, sent, runTimers } = setupLog();
  const guild = {
    id: GUILD,
    roles: { cache: new Map() },
    channels: {
      cache: new Map([[C.general, { id: C.general, name: "chung", type: 0 }]]),
    },
  };
  const entry = (action, extra = {}) => ({
    action,
    executorId: MOD,
    executor: user(MOD, "mod"),
    targetId: C.general,
    reason: null,
    changes: [],
    createdTimestamp: clock,
    ...extra,
  });
  // Audit log đến sau sự kiện xóa hàng loạt.
  const bulk = new Map([["900000000000000050", { id: "900000000000000050" }]]);
  log.onBulkDelete(bulk, { id: C.general, guildId: GUILD });
  log.onAuditLogEntry(
    entry(AuditLogEvent.MessageBulkDelete, { extra: { count: 1 } }),
    guild,
  );
  assert.equal(sent.length, 1);
  assert.match(sent[0].embed.fields[0].value, /<@200000000000000002>/);
  runTimers();
  assert.equal(sent.length, 1);
  // Audit log đến trước.
  log.onAuditLogEntry(entry(AuditLogEvent.MessageBulkDelete), guild);
  log.onBulkDelete(bulk, { id: C.general, guildId: GUILD });
  assert.equal(sent.length, 2);
  assert.match(sent[1].embed.fields[0].value, /mod/);

  // /xoatin: ghi người ra lệnh thật, bỏ bản audit mang tên bot; mod log có một dòng tổng.
  {
    const one = setupLog();
    const purge = {
      guildId: GUILD,
      channelId: C.general,
      moderator: user(MOD, "mod"),
    };
    one.log.beforePurge(purge);
    one.log.onBulkDelete(bulk, { id: C.general, guildId: GUILD });
    assert.equal(one.sent.length, 1);
    assert.ok(one.sent[0].embed.fields[0].value.includes(MOD));
    one.log.onPurge({ ...purge, count: 1 });
    assert.equal(one.sent[1].channelId, C.modlog);
    assert.match(one.sent[1].embed.description, /Xóa tin hàng loạt/);
  }

  // Kênh: đi chung mod log.
  log.onAuditLogEntry(entry(AuditLogEvent.ChannelCreate), guild);
  assert.equal(sent[2].channelId, C.modlog);
  assert.match(sent[2].embed.description, /Kênh được tạo.*#chung/);
  assert.equal(sent[2].embed.fields[0].value, "Kênh chữ");
  log.onAuditLogEntry(
    entry(AuditLogEvent.ChannelUpdate, {
      changes: [{ key: "position", old: 1, new: 2 }],
    }),
    guild,
  );
  assert.equal(sent.length, 3);
  log.onAuditLogEntry(
    entry(AuditLogEvent.ChannelUpdate, {
      changes: [
        { key: "name", old: "chat", new: "chung" },
        { key: "rate_limit_per_user", old: 0, new: 10 },
      ],
    }),
    guild,
  );
  assert.equal(sent[3].embed.fields[0].value, "chat → chung");
  assert.equal(sent[3].embed.fields[1].value, "Tắt → 10 giây");
  log.onAuditLogEntry(
    entry(AuditLogEvent.ChannelDelete, {
      targetId: "300000000000000077",
      target: { id: "300000000000000077", name: "cu", type: 2 },
    }),
    guild,
  );
  assert.match(sent[4].embed.description, /Kênh bị xóa.*#cu/);
  assert.equal(sent[4].embed.fields[0].value, "Kênh thoại");
  log.onAuditLogEntry(
    entry(AuditLogEvent.ChannelOverwriteUpdate, {
      extra: { id: GUILD, name: "@everyone", type: "0" },
      changes: [
        {
          key: "deny",
          old: "0",
          new: String(PermissionFlagsBits.SendMessages),
        },
      ],
    }),
    guild,
  );
  assert.match(sent[5].embed.description, /@everyone/);
  assert.equal(
    sent[5].embed.fields.find((f) => f.name === "⛔ Từ chối").value,
    "＋ SendMessages",
  );
  log.onAuditLogEntry(
    entry(AuditLogEvent.ChannelOverwriteCreate, {
      extra: { id: USER, user: { id: USER } },
      changes: [{ key: "allow", new: String(PermissionFlagsBits.ViewChannel) }],
    }),
    guild,
  );
  assert.match(sent[6].embed.description, /<@200000000000000001>/);
}

function testMediaLog() {
  const { log, store, sent } = setupLog();
  // Ảnh: lưu link CDN, hiện ảnh đầu tiên trong embed; file khác thành link.
  const photo = message("900000000000000070", C.general, "");
  photo.attachments = new Map([
    [
      "1",
      {
        name: "gacha.png",
        url: "https://cdn.discordapp.com/a/gacha.png?ex=1",
        contentType: "image/png",
      },
    ],
    [
      "2",
      {
        name: "ghi-chu.txt",
        url: "https://cdn.discordapp.com/a/ghi-chu.txt",
        contentType: "text/plain",
      },
    ],
  ]);
  photo.stickers = new Map([
    ["1", { id: "800000000000000001", name: "Bú đẫm", format: 1 }],
  ]);
  log.onMessageCreate(photo);
  const saved = store.getMessage(photo.id);
  assert.equal(
    saved.attachments[0].url,
    "https://cdn.discordapp.com/a/gacha.png?ex=1",
  );
  assert.equal(saved.stickers[0].name, "Bú đẫm");
  log.onMessageDelete({
    id: photo.id,
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  const embed = sent.at(-1).embed;
  assert.equal(embed.image.url, "https://cdn.discordapp.com/a/gacha.png?ex=1");
  // Có ảnh thì sticker thành ảnh nhỏ.
  assert.equal(
    embed.thumbnail.url,
    "https://media.discordapp.net/stickers/800000000000000001.png?size=160",
  );
  assert.match(embed.fields[0].value, /\[ghi-chu\.txt\]\(https:\/\/cdn/);
  assert.equal(embed.fields[1].value, "`Bú đẫm`");
  // Không chèn dòng "(không có nội dung chữ)" khi tin chỉ có ảnh.
  assert.doesNotMatch(embed.description, /không có nội dung/);

  // Chỉ có sticker GIF: sticker hiện lớn.
  const gif = message("900000000000000071", C.general, "");
  gif.stickers = new Map([
    ["1", { id: "800000000000000002", name: "mèo", format: 4 }],
  ]);
  log.onMessageCreate(gif);
  log.onMessageDelete({
    id: gif.id,
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  assert.equal(
    sent.at(-1).embed.image.url,
    "https://media.discordapp.net/stickers/800000000000000002.gif?size=160",
  );
  // Sticker Lottie không hiện được ảnh, chỉ ghi tên.
  const lottie = message("900000000000000072", C.general, "");
  lottie.stickers = new Map([
    ["1", { id: "800000000000000003", name: "Wave", format: 3 }],
  ]);
  log.onMessageCreate(lottie);
  log.onMessageDelete({
    id: lottie.id,
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  assert.equal(sent.at(-1).embed.image, undefined);
  assert.equal(sent.at(-1).embed.fields[0].value, "`Wave`");

  // Dữ liệu cũ (chỉ có tên file) vẫn đọc được.
  db.prepare(
    "INSERT INTO server_log_messages(message_id,guild_id,channel_id,author_id,content,attachments,created_at) VALUES(?,?,?,?,?,?,?)",
  ).run(
    "900000000000000073",
    GUILD,
    C.general,
    USER,
    "cũ",
    JSON.stringify(["a.png"]),
    clock,
  );
  log.onMessageDelete({
    id: "900000000000000073",
    guildId: GUILD,
    channelId: C.general,
    partial: true,
  });
  assert.equal(sent.at(-1).embed.image, undefined);
  assert.equal(sent.at(-1).embed.fields[0].value, "📎 a.png");

  // Bảng cũ chưa có cột sticker: tự thêm cột.
  const Database = require("better-sqlite3");
  const old = new Database(":memory:");
  old.exec(`CREATE TABLE game_settings (guild_id TEXT, setting_key TEXT, setting_value TEXT, updated_by TEXT, updated_at INTEGER, PRIMARY KEY (guild_id, setting_key));
    CREATE TABLE server_log_messages (message_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT, author_avatar TEXT, content TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);`);
  const migrated = createServerLogStore(old, { now });
  migrated.saveMessage({
    id: "1",
    guildId: GUILD,
    channelId: C.general,
    authorId: USER,
    stickers: [{ id: "2", name: "x", format: 1 }],
  });
  assert.equal(migrated.getMessage("1").stickers[0].name, "x");
  old.close();
}

function testFormat() {
  // Gạch chân phần đổi giống Dyno, theo cụm ký tự (dấu tiếng Việt không bị tách).
  assert.deepEqual(format.diffMarkup("Test", "Tết"), {
    before: "T__es__t",
    after: "T__ế__t",
  });
  assert.deepEqual(format.diffMarkup("hello world", "hello there world"), {
    before: "hello world",
    after: "hello __there__ world",
  });
  // Markdown của người dùng được escape để không phá dấu gạch chân.
  assert.equal(
    format.diffMarkup("a_b *x*", "a_b *y*").after,
    "a\\_b \\*__y__\\*",
  );
  // Mã emoji và mention giữ nguyên khối, kể cả khi hai mã chỉ khác vài ký tự.
  const clown = "<:_Cheems_Clown:1009716874684137502>";
  assert.deepEqual(format.diffMarkup(`${clown} cchu tu`, `${clown} cchu tus`), {
    before: `${clown} cchu tu`,
    after: `${clown} cchu tu__s__`,
  });
  assert.deepEqual(
    format.diffMarkup("a_b <a:x_1:123456> <@11>", "a_b <a:x_2:123457> <@12>"),
    {
      before: "a\\_b __<a:x_1:123456>__ __<@11>__",
      after: "a\\_b __<a:x_2:123457>__ __<@12>__",
    },
  );
  // Tin dài: chỉ so phần ở giữa; quá 1024 ký tự thì hiện bản thường đã cắt.
  const long = "lorem ipsum ".repeat(300);
  const edited = format.messageEdited(
    {
      row: { id: "1", authorId: USER, channelId: C.general },
      before: long,
      after: long.replace("ipsum", "IPSUM"),
      url: "https://discord.com",
    },
    clock,
  );
  assert.ok(!edited.fields[1].value.includes("__"));
  assert.ok(edited.fields[1].value.length <= 1024);
  const created = Date.UTC(2024, 2, 23);
  assert.equal(
    format.accountAge(created, Date.UTC(2026, 11, 17)),
    "2 năm, 8 tháng, 24 ngày",
  );
  assert.equal(format.accountAge(clock, clock), "0 ngày");
  const joined = format.memberJoined(
    { user: user(USER, "nam"), createdAt: clock - 86400_000, memberCount: 50 },
    clock,
  );
  assert.match(joined.fields[0].value, /tài khoản mới/);
  assert.equal(joined.thumbnail.url, `https://cdn.example/${USER}.png`);
}

async function testAdminBackend() {
  const channel = (id, name, type, extra = {}) => ({
    id,
    name,
    type,
    parentId: null,
    rawPosition: Number(id.slice(-2)),
    permissionsFor: () => ({
      has: (flag) =>
        extra.canSend !== false &&
        !(extra.noEmbed && flag === PermissionFlagsBits.EmbedLinks),
    }),
  });
  const channels = new Map(
    [
      channel(C.log, "log", ChannelType.GuildText),
      channel(C.general, "chung", ChannelType.GuildText),
      channel(C.voice, "thoai", ChannelType.GuildVoice),
      channel(C.quiet, "kin", ChannelType.GuildText, { canSend: false }),
      channel(C.modlog, "modlog", ChannelType.GuildText, { noEmbed: true }),
    ].map((item) => [item.id, item]),
  );
  const guild = {
    id: GUILD,
    name: "Test",
    channels: { cache: channels },
    members: { me: { id: BOT } },
    roles: {
      cache: new Map([
        [GUILD, { id: GUILD, name: "@everyone", position: 0, color: 0 }],
        [
          IGNORED_ROLE,
          { id: IGNORED_ROLE, name: "Staff", position: 2, color: 0xff0000 },
        ],
      ]),
    },
  };
  const backend = createAdminBackend(
    { guilds: { cache: new Map([[GUILD, guild]]) } },
    { db },
  );
  const view = backend.getLogs(GUILD);
  assert.equal(view.channels.find((c) => c.id === C.voice).canLog, false);
  assert.equal(view.channels.find((c) => c.id === C.quiet).canLog, false);
  // Gửi được tin nhưng thiếu Embed Links: log (embed) sẽ bị Discord từ chối 50013.
  const noEmbed = view.channels.find((c) => c.id === C.modlog);
  assert.equal(noEmbed.canLog, false);
  assert.deepEqual(noEmbed.missing, ["Nhúng liên kết (Embed Links)"]);
  assert.throws(
    () =>
      backend.setLogs(
        GUILD,
        { mod: { enabled: true, channelId: C.modlog } },
        MOD,
      ),
    /thiếu quyền ở #modlog: Nhúng liên kết \(Embed Links\)/,
  );
  assert.throws(
    () =>
      backend.setLogs(
        GUILD,
        { voice: { enabled: true, channelId: C.voice } },
        MOD,
      ),
    /kênh chữ/,
  );
  assert.throws(
    () =>
      backend.setLogs(
        GUILD,
        { mod: { enabled: true, channelId: C.quiet } },
        MOD,
      ),
    /thiếu quyền ở #kin/,
  );
  assert.throws(
    () => backend.setLogs(GUILD, { mod: { enabled: true } }, MOD),
    /Chọn kênh nhận log/,
  );
  assert.throws(
    () =>
      backend.setLogs(
        GUILD,
        {
          chat: { enabled: true, channelId: C.log },
          ignoredChannels: ["300000000000000077"],
        },
        MOD,
      ),
    /không thuộc server/,
  );
  assert.throws(
    () => backend.setLogs(GUILD, { ignoredRoles: ["400000000000000077"] }, MOD),
    /role không thuộc server/,
  );
  const saved = backend.setLogs(
    GUILD,
    {
      chat: { enabled: true, channelId: C.log },
      ignoredChannels: [C.general, C.voice],
      ignoredRoles: [IGNORED_ROLE],
    },
    MOD,
  );
  assert.equal(saved.config.chat.enabled, true);
  assert.deepEqual(saved.config.ignoredChannels, [C.general, C.voice].sort());
  assert.deepEqual(saved.config.ignoredRoles, [IGNORED_ROLE]);
  assert.equal(saved.roles[0].name, "Staff");
}

(async () => {
  await testDispatcher();
  testStore();
  testChatLog();
  testAuditAndVoice();
  testIgnore();
  testChannelAndBulk();
  testMediaLog();
  testFormat();
  await testAdminBackend();
  console.log("server log tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
