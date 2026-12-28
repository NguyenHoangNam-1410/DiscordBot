"use strict";

process.env.DB_PATH = ":memory:";
// Dùng Guild và quyền thật của discord.js, chỉ giả phần gọi mạng.
const assert = require("node:assert/strict");
const {
  AuditLogEvent,
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits: P,
  PermissionsBitField,
} = require("discord.js");
const { db } = require("../src/db");
const { createTempVoice, HUB } = require("../src/tempVoice/service");
const { createServerLog } = require("../src/serverLog");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminAudit } = require("../src/adminAudit");
const { ROUTES } = require("../src/componentRouter");

const G = "100000000000000001";
const BOT = "900000000000000001";
const R = {
  bot: "400000000000000001",
  game: "400000000000000002",
  mod: "400000000000000003",
  mute: "400000000000000004",
  verified: "400000000000000005",
};
const CH = {
  category: "300000000000000001",
  hub: "300000000000000002",
  other: "300000000000000003",
};
const U = {
  an: "200000000000000001",
  binh: "200000000000000002",
  mod: "200000000000000003",
  muted: "200000000000000004",
  fresh: "200000000000000005",
};
const bits = (...flags) => String(PermissionsBitField.resolve(flags));
const err = (code) => Object.assign(new Error("Discord " + code), { code });

let time = Date.parse("2026-06-01T00:00:00Z");
let serial = 0;
const newId = () => String(600000000000000000n + BigInt(++serial));
const timers = [];
const runTimers = async () => {
  for (const work of timers.splice(0)) work();
  await settle();
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.user = client.users._add({ id: BOT, username: "bot", bot: true });
const calls = [];
const refuse = {}; // "post /guilds/…/channels" → mã lỗi
let onCreate = null;
const messageOf = (channelId, id = newId()) => ({
  id,
  channel_id: channelId,
  author: { id: BOT, username: "bot" },
  content: "",
  embeds: [],
  attachments: [],
  components: [],
  mentions: [],
  mention_roles: [],
  timestamp: new Date().toISOString(),
  type: 0,
});
const role = (id, position, permissions) => ({
  id,
  name: "role" + position,
  position,
  permissions,
  color: 0,
  colors: { primary_color: 0 },
  hoist: false,
  managed: false,
  mentionable: false,
  flags: 0,
});
const NEED = [
  "ManageChannels",
  "ManageRoles",
  "MoveMembers",
  "ViewChannel",
  "Connect",
  "Speak",
  "SendMessages",
  "EmbedLinks",
];
const memberData = (id, roles, bot = false) => ({
  user: { id, username: "u" + id.slice(-1), bot },
  nick: id === U.an ? "An" : null,
  roles,
  flags: 0,
  joined_at: new Date().toISOString(),
});
const guild = client.guilds._add({
  id: G,
  name: "Server thử",
  owner_id: "1",
  roles: [
    role(G, 0, bits("Connect", "Speak", "SendMessages")),
    role(R.verified, 1, "0"),
    role(R.game, 2, "0"),
    role(R.mute, 3, "0"),
    role(R.mod, 4, bits("KickMembers")),
    role(R.bot, 9, bits(...NEED)),
  ],
  channels: [
    {
      id: CH.category,
      type: 4,
      name: "VOICE",
      permission_overwrites: [
        { id: G, type: 0, allow: "0", deny: bits("ViewChannel") },
        {
          id: R.game,
          type: 0,
          allow: bits("ViewChannel", "Connect", "Stream"),
          deny: "0",
        },
        { id: R.mod, type: 0, allow: bits("ViewChannel"), deny: "0" },
        { id: R.bot, type: 0, allow: bits("ViewChannel"), deny: "0" },
      ],
    },
    {
      id: CH.hub,
      type: 2,
      name: "Tạo phòng",
      parent_id: CH.category,
      permission_overwrites: [],
    },
    { id: CH.other, type: 2, name: "Chung", permission_overwrites: [] },
  ],
  members: [
    memberData(BOT, [R.bot], true),
    memberData(U.an, [R.game, R.verified]),
    memberData(U.binh, [R.game, R.verified]),
    memberData(U.mod, [R.game, R.mod, R.verified]),
    memberData(U.muted, [R.game, R.mute, R.verified]),
    memberData(U.fresh, [R.game]),
  ],
  emojis: [],
  stickers: [],
});
const request = (method) => async (route, options) => {
  const { body } = options || {};
  calls.push([method, route, body]);
  for (const [key, code] of Object.entries(refuse))
    if (`${method} ${route}`.startsWith(key)) throw err(code);
  if (method === "post" && route === `/guilds/${G}/channels`) {
    const data = { ...body, id: newId(), guild_id: G };
    client.channels._add(data, guild);
    await onCreate?.();
    return data;
  }
  if (method === "patch" && route.startsWith(`/guilds/${G}/members/`)) {
    move(route.split("/").at(-1), body.channel_id);
    return memberData(route.split("/").at(-1), []);
  }
  const channelId = route.match(/^\/channels\/(\d+)$/)?.[1];
  if (channelId && method === "patch") {
    const channel = guild.channels.cache.get(channelId);
    const data = {
      id: channelId,
      type: channel.type,
      name: channel.name,
      parent_id: channel.parentId,
      user_limit: channel.userLimit,
      permission_overwrites: channel.permissionOverwrites.cache.map((item) => ({
        id: item.id,
        type: item.type,
        allow: String(item.allow.bitfield),
        deny: String(item.deny.bitfield),
      })),
      ...JSON.parse(JSON.stringify(body)),
    };
    channel._patch(data);
    return data;
  }
  if (channelId && method === "delete") {
    const channel = guild.channels.cache.get(channelId);
    guild.channels.cache.delete(channelId);
    client.channels.cache.delete(channelId);
    client.emit(Events.ChannelDelete, channel);
    return {};
  }
  if (route.includes("/messages"))
    return messageOf(route.split("/")[2], route.split("/")[4]);
  return {};
};
for (const method of ["get", "post", "put", "patch", "delete"])
  client.rest[method] = request(method);

const service = createTempVoice({
  db,
  now: () => time,
  setTimer: (work) => {
    timers.push(work);
    return {};
  },
  logger: { warn: (...args) => process.env.DEBUG && console.log(...args) },
  moderation: () => ({
    getMute: (_guildId, id) =>
      id === U.muted ? { expires_at: time + 1e9 } : null,
    muteRole: () => R.mute,
  }),
  verifyConfig: () => ({ enabled: true, roleId: R.verified }),
  wordRules: () => [{ enabled: true, list: ["bậy"] }],
});
const { store } = service;
// Một người đổi kênh thoại (null = ngắt kết nối).
function move(id, channelId) {
  const old = guild.voiceStates.cache.get(id);
  const before = { channelId: old?.channelId || null, guild, id };
  const after = guild.voiceStates._add({ user_id: id, channel_id: channelId });
  if (!channelId) guild.voiceStates.cache.delete(id);
  client.emit(Events.VoiceStateUpdate, before, after);
}
async function go(id, channelId) {
  move(id, channelId);
  await settle();
}
const roomOf = (id) =>
  store.list(G).find((room) => room.ownerId === id) || null;
const channelOf = (id) => guild.channels.cache.get(roomOf(id)?.id);
const allowed = (channel, id, ...flags) =>
  channel.permissionsFor(guild.members.cache.get(id)).has(flags);
async function act(userId, channel, action, { ids, value } = {}) {
  const out = { modal: null };
  const member = guild.members.cache.get(userId);
  const answer = async (payload) => (out.reply = payload);
  await service.handleInteraction({
    customId: `tv:${action}`,
    guild,
    guildId: G,
    channel,
    channelId: channel.id,
    user: member.user,
    member,
    memberPermissions: member.permissions,
    values: ids,
    fields: { getTextInputValue: () => value },
    isButton: () => !ids && value === undefined,
    isUserSelectMenu: () => Boolean(ids),
    showModal: async (modal) => (out.modal = modal),
    reply: answer,
    editReply: answer,
    deferReply: async () => {},
    deferUpdate: async () => {},
  });
  out.text = out.reply?.content;
  return out;
}
const created = () =>
  calls.filter(([m, r]) => m === "post" && r.endsWith("/channels")).length;

async function main() {
  const audit = createAdminAudit(db);
  const backend = createAdminBackend(client, { db, tempVoice: service, audit });
  const { config } = backend.getTempVoice(G);
  const hubOf = (more) => ({ ...HUB, hubId: CH.hub, ...more });
  const ready = { enabled: true, hubs: [hubOf()] };
  assert.equal(config.enabled, false, "mặc định tắt");
  service.attach(client);
  await go(U.an, CH.hub);
  assert.equal(created(), 0);
  await go(U.an, null);

  // ---- Cấu hình ----
  for (const [wrong, message] of [
    [{ hubId: null }, /chọn kênh tạo phòng/],
    [{ hubId: CH.category }, /kênh thoại/],
    [{ categoryId: CH.other }, /Danh mục/],
    [{ name: " " }, /tên phòng/],
    [{ userLimit: 100 }, /từ 0 đến 99/],
    [[], /ít nhất một/],
    [[{}, {}], /một lần/],
    [Array(11).fill({}), /Tối đa 10/],
  ])
    await assert.rejects(
      backend.setTempVoice(
        G,
        { enabled: true, hubs: [].concat(wrong).map(hubOf) },
        ADMIN(),
      ),
      message,
    );
  await backend.setTempVoice(G, ready, ADMIN());
  const entries = audit.list(G, { section: "tempVoice" });
  assert.equal((Array.isArray(entries) ? entries : entries.rows).length, 1);

  // ---- Tạo phòng ----
  await go(U.an, CH.other);
  assert.equal(created(), 0, "kênh khác không tạo phòng");
  await go(U.an, CH.hub);
  let room = channelOf(U.an);
  assert.equal(room.name, "Phòng của An");
  assert.equal(room.parentId, CH.category);
  assert.equal(guild.voiceStates.cache.get(U.an).channelId, room.id);
  assert.ok(roomOf(U.an).messageId, "đã đăng bảng nút");
  const panel = calls.findLast(
    ([m, r]) => m === "post" && r.endsWith("/messages"),
  )[2];
  const buttons = panel.components.flatMap((item) => item.components);
  assert.equal(buttons.length, 8);
  // Quyền theo danh mục; chủ phòng không có quyền quản lý hay nói riêng.
  assert.ok(allowed(room, U.binh, P.ViewChannel, P.Connect));
  const mine = room.permissionOverwrites.cache.get(U.an);
  assert.deepEqual(mine.allow.toArray(), ["ViewChannel", "Connect"]);
  assert.ok(!allowed(room, U.muted, P.Speak));
  assert.ok(!allowed(room, U.muted, P.SendMessages));
  // Quyền bot không có (Stream) thì bỏ, nếu không Discord từ chối cả lệnh.
  assert.ok(!room.permissionOverwrites.cache.get(R.game).allow.has(P.Stream));

  // ---- Khóa, ẩn ----
  assert.match((await act(U.binh, room, "lock")).text, /Chỉ chủ phòng/);
  assert.match((await act(U.an, room, "lock")).text, /Đã khóa/);
  assert.ok(
    !allowed(room, U.binh, P.Connect),
    "role có ✓ Kết nối cũng bị khóa",
  );
  assert.ok(allowed(room, U.binh, P.ViewChannel));
  assert.ok(allowed(room, U.an, P.Connect));
  assert.ok(allowed(room, U.mod, P.Connect), "kiểm duyệt vẫn vào được");
  assert.match((await act(U.an, room, "hide")).text, /Đã ẩn/);
  assert.ok(!allowed(room, U.binh, P.ViewChannel));
  assert.ok(allowed(room, U.mod, P.ViewChannel));
  assert.ok(allowed(room, BOT, P.ViewChannel, P.Connect, P.ManageChannels));

  // ---- Cho phép, chặn ----
  const permit = await act(U.an, room, "permit", {
    ids: [U.binh, U.fresh, U.muted],
  });
  assert.match(permit.text, new RegExp(`Đã cho phép <@${U.binh}>\\.`));
  assert.match(permit.text, new RegExp(`Bỏ qua <@${U.fresh}> <@${U.muted}>`));
  assert.ok(allowed(room, U.binh, P.ViewChannel, P.Connect));
  await go(U.binh, room.id);
  assert.match(
    (await act(U.an, room, "block", { ids: [U.binh, U.mod, U.an] })).text,
    /Đã chặn.*\n.*Không chặn được/,
  );
  assert.equal(
    guild.voiceStates.cache.get(U.binh)?.channelId ?? null,
    null,
    "bị đưa ra",
  );
  assert.ok(!allowed(room, U.binh, P.ViewChannel));
  assert.ok(allowed(room, U.mod, P.Connect));
  await act(U.an, room, "lock");
  await act(U.an, room, "hide");
  assert.ok(
    !allowed(room, U.binh, P.Connect),
    "mở khóa thì người bị chặn vẫn bị chặn",
  );
  await act(U.an, room, "permit", { ids: [U.binh] });
  assert.ok(allowed(room, U.binh, P.Connect));
  assert.deepEqual(roomOf(U.an).blocked, []);

  // ---- Giới hạn, đổi tên ----
  assert.ok((await act(U.an, room, "limit")).modal);
  await act(U.an, room, "limit", { value: "5" });
  assert.equal(room.userLimit, 5);
  assert.match(
    (await act(U.an, room, "limit", { value: "abc" })).text,
    /từ 0 đến 99/,
  );
  assert.match(
    (await act(U.an, room, "rename", { value: "nói bậy" })).text,
    /từ bị cấm/,
  );
  await act(U.an, room, "rename", { value: "Một" });
  await act(U.an, room, "rename", { value: "Hai" });
  assert.match(
    (await act(U.an, room, "rename", { value: "Ba" })).text,
    /2 lần mỗi 10 phút/,
  );
  assert.equal(room.name, "Hai");
  // Bấm hai nút cùng lúc: không ghi đè nhau.
  await Promise.all([act(U.an, room, "lock"), act(U.an, room, "hide")]);
  assert.deepEqual([roomOf(U.an).locked, roomOf(U.an).hidden], [true, true]);
  // Discord từ chối thì không lưu trạng thái sai.
  refuse[`patch /channels/${room.id}`] = 50013;
  assert.match((await act(U.an, room, "lock")).text, /Bot thiếu quyền/);
  assert.equal(roomOf(U.an).locked, true);
  delete refuse[`patch /channels/${room.id}`];

  // ---- Đổi chủ ----
  await go(U.binh, room.id);
  assert.match(
    (await act(U.binh, room, "claim")).text,
    /vẫn đang ở trong phòng/,
  );
  assert.match(
    (await act(U.an, room, "transfer", { ids: [U.mod] })).text,
    /đang ở trong phòng/,
  );
  await act(U.an, room, "transfer", { ids: [U.binh] });
  assert.equal(roomOf(U.binh).id, room.id);
  assert.match((await act(U.an, room, "lock")).text, /Chỉ chủ phòng/);
  await go(U.binh, null);
  assert.match((await act(U.an, room, "claim")).text, /Bạn đã là chủ phòng/);

  // ---- Đang có phòng thì về phòng cũ, không tạo thêm ----
  const before = created();
  await go(U.binh, room.id);
  await go(U.an, CH.hub);
  assert.equal(guild.voiceStates.cache.get(U.an).channelId, room.id);
  assert.equal(created(), before);

  // ---- Hết người thì xóa, rớt mạng vào lại kịp thì giữ ----
  await go(U.binh, null);
  await go(U.an, null);
  await go(U.an, room.id);
  await runTimers();
  assert.ok(guild.channels.cache.has(room.id));
  await go(U.an, null);
  await runTimers();
  assert.ok(!guild.channels.cache.has(room.id));
  assert.equal(store.list(G).length, 0);

  // ---- Bị mute, tạo liên tục, rời giữa chừng, lỗi Discord ----
  const said = () =>
    calls.findLast(
      ([m, r]) => m === "post" && r === `/channels/${CH.hub}/messages`,
    )[2].content;
  await go(U.muted, CH.hub);
  assert.match(said(), /đang bị mute/);
  await go(U.muted, null);
  onCreate = () => move(U.mod, null);
  await go(U.mod, CH.hub);
  onCreate = null;
  await settle();
  assert.equal(store.list(G).length, 0, "rời trước khi có phòng thì xóa phòng");
  refuse[`post /guilds/${G}/channels`] = 30013;
  await go(U.mod, CH.hub);
  assert.match(said(), /500 kênh/);
  delete refuse[`post /guilds/${G}/channels`];
  await go(U.mod, null);
  await go(U.mod, CH.hub);
  await go(U.mod, null);
  await runTimers();
  await go(U.mod, CH.hub);
  assert.match(said(), /liên tục/);
  await go(U.mod, null);

  // ---- Bot khởi động lại: dọn phòng trống, giữ phòng còn người ----
  time += 3_600_000;
  await go(U.an, CH.hub);
  await go(U.binh, CH.hub);
  const [kept, empty] = [channelOf(U.an), channelOf(U.binh)];
  guild.voiceStates.cache.delete(U.binh);
  await service.sweep();
  assert.ok(guild.channels.cache.has(empty.id), "phòng vừa tạo chưa dọn");
  time += 60_000;
  await service.sweep();
  assert.ok(!guild.channels.cache.has(empty.id));
  assert.ok(guild.channels.cache.has(kept.id));
  // Người chưa có trong bộ nhớ vẫn giữ được phòng.
  guild.members.cache.delete(U.an);
  await service.sweep();
  assert.ok(guild.channels.cache.has(kept.id));

  // ---- Nhiều kênh tạo phòng, đánh số ----
  guild.members._add(memberData(U.an, [R.game, R.verified]));
  await go(U.an, null);
  await runTimers();
  time += 3_600_000;
  await backend.setTempVoice(
    G,
    {
      enabled: true,
      hubs: [
        hubOf(),
        hubOf({ hubId: CH.other, name: "Co-op {number}", userLimit: 4 }),
      ],
    },
    ADMIN(),
  );
  // Vào cùng lúc: không trùng số.
  move(U.binh, CH.other);
  move(U.mod, CH.other);
  move(U.an, CH.hub);
  await settle();
  assert.deepEqual(
    [channelOf(U.binh), channelOf(U.mod)].map((item) => item.name).sort(),
    ["Co-op 1", "Co-op 2"],
  );
  assert.equal(channelOf(U.binh).userLimit, 4);
  assert.equal(channelOf(U.an).name, "Phòng của An");
  assert.equal(channelOf(U.an).userLimit, 0);
  // Số được dùng lại khi phòng đã xóa.
  const first = store
    .list(G)
    .find((item) => item.number === 1 && item.hubId === CH.other);
  const freed = first.ownerId;
  await go(freed, null);
  await runTimers();
  await go(freed, CH.other);
  assert.equal(channelOf(freed).name, "Co-op 1");
  // Phòng cũ đã trống, sang kênh khác: đổi sang kiểu phòng mới. Còn người thì về phòng cũ.
  const oldId = channelOf(U.an).id;
  await go(U.an, CH.other);
  assert.equal(channelOf(U.an).name, "Co-op 3");
  assert.ok(!guild.channels.cache.has(oldId));
  await go(U.fresh, channelOf(U.an).id);
  await go(U.an, CH.hub);
  assert.equal(channelOf(U.an).name, "Co-op 3");
  assert.equal(guild.voiceStates.cache.get(U.an).channelId, channelOf(U.an).id);
  await runTimers();
  // Cấu hình một kênh của bản trước vẫn dùng được.
  const current = store.config(G);
  store.setConfig(G, {
    enabled: true,
    hubId: CH.hub,
    categoryId: null,
    name: "Cũ",
    userLimit: 2,
  });
  assert.deepEqual(store.config(G), {
    enabled: true,
    hubs: [{ hubId: CH.hub, categoryId: null, name: "Cũ", userLimit: 2 }],
  });
  store.setConfig(G, current);

  // ---- Nhật ký: bỏ qua việc của bot với phòng tạm, ghi tên phòng ----
  const sent = [];
  const on = { enabled: true, channelId: "1" };
  const log = createServerLog({
    client,
    store: {
      config: () => ({
        voice: on,
        mod: on,
        ignoredChannels: [],
        ignoredRoles: [],
      }),
    },
    dispatcher: { enqueue: (_id, { embed }) => sent.push(embed) },
    tempRoom: (id) => store.get(id)?.name,
  });
  const auditDelete = (reason) =>
    log.onAuditLogEntry(
      {
        action: AuditLogEvent.ChannelDelete,
        executorId: BOT,
        targetId: channelOf(U.an).id,
        reason,
        changes: [],
      },
      guild,
    );
  auditDelete("Phòng thoại tạm: hết người");
  assert.equal(sent.length, 0);
  auditDelete("việc khác");
  assert.equal(sent.length, 1);
  log.onVoiceState(
    { channelId: CH.hub, guild, id: U.binh },
    { channelId: channelOf(U.an).id, guild, id: U.binh },
  );
  assert.match(sent[1].description, /<#\d+> → `Co-op 3`/);

  // ---- Admin web ----
  const view = backend.getTempVoice(G);
  assert.equal(view.open, 3);
  assert.deepEqual(view.channels.map((item) => item.name).sort(), [
    "Chung",
    "Tạo phòng",
  ]);
  for (const kind of ["button", "modal", "select"])
    assert.ok(
      ROUTES.some((item) => item.kind === kind && item.prefix === "tv:"),
    );
  service.stop();
  console.log("temp voice ok");
}
function ADMIN() {
  return U.mod;
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
