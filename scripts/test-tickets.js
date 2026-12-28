"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  ChannelType,
  Collection,
  Events,
  PermissionFlagsBits: P,
  PermissionsBitField,
} = require("discord.js");
const { db } = require("../src/db");
const { createTickets } = require("../src/tickets/service");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminAudit } = require("../src/adminAudit");
const command = require("../src/commands/phieu");

const G = "100000000000000001";
const BOT = "900000000000000001";
const ADMIN = "200000000000000001";
const STAFF = "200000000000000002";
const [AN, BINH] = ["200000000000000011", "200000000000000012"];
const R = { staff: "400000000000000001", other: "400000000000000002" };
const CH = {
  panel: "300000000000000001",
  panel2: "300000000000000002",
  log: "300000000000000005",
  open: "300000000000000003",
  closed: "300000000000000004",
};
const DAY = 86_400_000;
const err = (code) => Object.assign(new Error("Discord " + code), { code });
let time = Date.parse("2026-06-01T00:00:00Z");
let serial = 0;
let missing = new Set();
const newId = () => String(500000000000000000n + BigInt(++serial));
const channels = new Collection();
const client = new EventEmitter();
const failing = { create: null, edit: null, delete: null };

const bits = (value) => new PermissionsBitField(value || []);
function makeChannel(id, name, type, { parentId = null, rules = [] } = {}) {
  const channel = {
    id,
    name,
    type,
    parentId,
    guildId: G,
    guild,
    rawPosition: serial,
    sent: [],
    permissionOverwrites: { cache: new Collection() },
    permissionsFor: () => ({ has: () => true }),
    setRules(list) {
      channel.permissionOverwrites.cache = new Collection(
        list.map((item) => [
          item.id,
          {
            id: item.id,
            type: item.type,
            allow: bits(item.allow),
            deny: bits(item.deny),
          },
        ]),
      );
    },
    async send(payload) {
      const message = { id: newId(), payload };
      channel.sent.push(message);
      return message;
    },
    messages: {
      async edit(messageId, payload) {
        const found = channel.sent.find((item) => item.id === messageId);
        if (!found) throw err(10008);
        found.payload = payload;
      },
      async delete(messageId) {
        const index = channel.sent.findIndex((item) => item.id === messageId);
        if (index < 0) throw err(10008);
        channel.sent.splice(index, 1);
      },
    },
    async edit(options) {
      if (failing.edit) throw err(failing.edit);
      assert.equal(
        options.lockPermissions,
        false,
        "không đồng bộ quyền danh mục",
      );
      channel.parentId = options.parent;
      channel.setRules(options.permissionOverwrites);
    },
    async setName(next) {
      const old = { ...channel };
      channel.name = next;
      client.emit(Events.ChannelUpdate, old, channel);
    },
    async delete() {
      if (failing.delete) throw err(failing.delete);
      channels.delete(id);
      client.emit(Events.ChannelDelete, channel);
    },
  };
  channel.setRules(rules);
  return channel;
}
const role = (id, name, position) => [
  id,
  {
    id,
    name,
    position,
    color: 0,
    managed: false,
    permissions: { has: () => false },
  },
];
const guild = {
  id: G,
  name: "Server thử",
  available: true,
  emojis: { cache: new Collection() },
  roles: {
    everyone: { id: G },
    cache: new Collection([
      role(G, "@everyone", 0),
      role(R.staff, "Hỗ trợ", 3),
      role(R.other, "Khác", 1),
    ]),
  },
  members: {
    cache: new Collection(),
    me: {
      id: BOT,
      permissions: { has: (flag) => !missing.has(flag) },
      roles: { highest: { position: 50 } },
    },
    fetch: async () => null,
  },
  channels: {
    cache: channels,
    async create(options) {
      await new Promise((resolve) => setImmediate(resolve));
      if (failing.create) throw err(failing.create);
      const channel = makeChannel(newId(), options.name, options.type, {
        parentId: options.parent,
        rules: options.permissionOverwrites,
      });
      channel.topic = options.topic;
      channels.set(channel.id, channel);
      return channel;
    },
  },
};
client.guilds = { cache: new Collection([[G, guild]]) };
client.users = { fetch: async () => null };
for (const [id, name, type] of [
  [CH.panel, "ho-tro", ChannelType.GuildText],
  [CH.panel2, "ho-tro-2", ChannelType.GuildText],
  [CH.log, "log-phieu", ChannelType.GuildText],
  [CH.open, "PHIẾU", ChannelType.GuildCategory],
  [CH.closed, "ĐÃ ĐÓNG", ChannelType.GuildCategory],
])
  channels.set(id, makeChannel(id, name, type));

const service = createTickets({ db, now: () => time });
const { store } = service;
const roleIds = {
  [STAFF]: [R.staff],
  [ADMIN]: [],
  [AN]: [R.other],
  [BINH]: [],
};
// Bấm nút hoặc gọi lệnh, trả về nội dung bot trả lời riêng.
async function act(userId, channel, action, viaCommand = false) {
  let reply = null;
  const interaction = {
    guild,
    guildId: G,
    channel,
    channelId: channel.id,
    customId: `ticket:${action}`,
    user: { id: userId, username: "u" + userId.slice(-2) },
    member: { roles: roleIds[userId] },
    memberPermissions: new PermissionsBitField(
      userId === ADMIN ? ["Administrator"] : [],
    ),
    options: { getSubcommand: () => action },
    deferReply: async () => {},
    editReply: async (payload) => (reply = payload),
  };
  if (viaCommand) await command.execute(interaction, { service });
  else await service.handleButton(interaction);
  return typeof reply === "string" ? reply : reply.content;
}
const ticketChannel = (name) =>
  channels.find((channel) => channel.name === name);
// Quyền hiệu lực theo overwrite của một người trong kênh.
const can = (channel, id, flag) => {
  const rule = channel.permissionOverwrites.cache.get(id);
  return rule?.deny.has(P[flag])
    ? false
    : rule?.allow.has(P[flag])
      ? true
      : null;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function main() {
  const panel = channels.get(CH.panel);
  const audit = createAdminAudit(db);
  const backend = createAdminBackend(client, { db, tickets: service, audit });
  const input = () => {
    const { messageId, ...config } = backend.getTickets(G).config;
    return config;
  };
  const ready = {
    enabled: true,
    channelId: CH.panel,
    roleIds: [R.staff],
    openCategoryId: CH.open,
    closedCategoryId: CH.closed,
  };
  const save = (more) => backend.setTickets(G, { ...input(), ...more }, ADMIN);

  // ---- Cấu hình ----
  assert.equal(input().enabled, false, "mặc định tắt");
  assert.match(await act(AN, panel, "new"), /đang tắt/);
  for (const [wrong, message] of [
    [{ roleIds: [] }, /role phụ trách/],
    [{ roleIds: [G] }, /role phụ trách/],
    [{ openCategoryId: null }, /danh mục phiếu/],
    [{ closedCategoryId: CH.open }, /khác nhau/],
    [{ closedCategoryId: CH.panel }, /không còn/],
    [{ channelId: null }, /chọn kênh/],
    [{ channelId: CH.open }, /kênh chat/],
    [{ maxOpen: 9 }, /từ 1 đến 5/],
    [{ deleteAfter: "10m2h" }, /Tự xóa/],
    [{ deleteAfter: "5m" }, /10 phút/],
    [{ deleteAfter: "3Y" }, /1 năm/],
    [{ title: " " }, /Tiêu đề/],
  ])
    await assert.rejects(save({ ...ready, ...wrong }), message);
  missing = new Set([P.ManageRoles, P.SendMessagesInThreads]);
  await assert.rejects(save(ready), /Quản lý role, Gửi tin trong luồng/);
  missing = new Set();
  assert.equal(panel.sent.length, 0);
  await save({ ...ready, deleteAfter: "2d 12h" });
  assert.equal(input().deleteAfter, "2d12h");
  assert.equal(panel.sent.length, 1);
  await save({ title: "Đổi tên" });
  assert.equal(panel.sent.length, 1, "sửa tin cũ, không đăng thêm");
  await save({ channelId: CH.panel2 });
  assert.deepEqual(
    [panel.sent.length, channels.get(CH.panel2).sent.length],
    [0, 1],
  );
  await save({ channelId: CH.panel });
  const edits = audit.list(G, { section: "tickets" });
  assert.equal((Array.isArray(edits) ? edits : edits.rows).length, 4);

  // ---- Tạo ----
  service.attach(client);
  await settle();
  // Bấm hai lần cùng lúc chỉ ra một kênh.
  const replies = await Promise.all([
    act(AN, panel, "new"),
    act(AN, panel, "new"),
  ]);
  assert.match(replies[0], /Đã tạo phiếu: <#\d+>/);
  assert.match(replies[1], /Đang mở kênh/);
  const first = ticketChannel("phieu-0001");
  assert.equal(first.parentId, CH.open);
  assert.equal(can(first, G, "ViewChannel"), false);
  for (const id of [AN, R.staff, BOT])
    for (const flag of ["ViewChannel", "SendMessages", "ReadMessageHistory"])
      assert.equal(can(first, id, flag), true, `${id} ${flag}`);
  assert.equal(
    first.permissionOverwrites.cache.size,
    4,
    "không ai khác được thêm",
  );
  assert.deepEqual(first.sent[0].payload.allowedMentions, {
    users: [AN],
    roles: [R.staff],
  });
  assert.match(
    await act(AN, panel, "new"),
    new RegExp(`chưa đóng: <#${first.id}>`),
  );
  await act(BINH, panel, "new");
  assert.ok(ticketChannel("phieu-0002"));

  // ---- Kênh ghi log: chưa chọn thì không ghi ----
  const logs = () =>
    channels
      .get(CH.log)
      .sent.splice(0)
      .map(({ payload }) => {
        assert.deepEqual(payload.allowedMentions, { parse: [] });
        const { title, description } = payload.embeds[0].data;
        return title + " | " + description.split("\n").at(-1);
      });
  assert.deepEqual(logs(), []);
  await assert.rejects(save({ logChannelId: CH.open }), /Kênh ghi log: /);
  await save({ logChannelId: CH.log });

  // ---- Tên cố định ----
  await first.setName("ten-khac");
  await settle();
  assert.equal(first.name, "phieu-0001");

  // ---- Chỉ role phụ trách và nhóm admin ----
  for (const action of ["close", "delete", "delete-yes"])
    assert.match(await act(AN, first, action), /Chỉ role phụ trách/);
  assert.match(await act(STAFF, panel, "dong", true), /trong kênh phiếu/);

  // ---- Đóng: tắt chat của người tạo, giữ người được thêm tay ----
  const extra = "200000000000000099";
  first.permissionOverwrites.cache.set(extra, {
    id: extra,
    type: 1,
    allow: bits(["ViewChannel"]),
    deny: bits(),
  });
  failing.edit = 50013;
  assert.match(await act(STAFF, first, "dong", true), /Bot thiếu quyền/);
  assert.equal(
    store.byChannel(first.id).status,
    "open",
    "Discord từ chối thì chưa đóng",
  );
  failing.edit = null;
  assert.equal(await act(STAFF, first, "dong", true), "Đã đóng phiếu.");
  assert.equal(first.parentId, CH.closed);
  assert.equal(can(first, AN, "ViewChannel"), true);
  for (const flag of [
    "SendMessages",
    "SendMessagesInThreads",
    "CreatePublicThreads",
    "AddReactions",
  ])
    assert.equal(can(first, AN, flag), false, flag);
  assert.equal(can(first, R.staff, "SendMessages"), true);
  assert.equal(can(first, extra, "ViewChannel"), true);
  assert.equal(store.byChannel(first.id).delete_at, time + 2.5 * DAY);
  assert.match(await act(STAFF, first, "close"), /đã đóng rồi/);
  // Đóng xong thì tạo được phiếu khác.
  await act(AN, panel, "new");
  assert.ok(ticketChannel("phieu-0003"));

  // ---- Mở lại: hủy giờ tự xóa ----
  assert.equal(await act(ADMIN, first, "molai", true), "Đã mở lại phiếu.");
  assert.equal(first.parentId, CH.open);
  assert.equal(can(first, AN, "SendMessages"), true);
  assert.equal(store.byChannel(first.id).delete_at, null);
  assert.match(await act(STAFF, first, "reopen"), /đang mở/);
  time += 10 * DAY;
  await service.sweep();
  assert.ok(channels.has(first.id), "phiếu mở lại không bị tự xóa");

  const lines = logs();
  assert.match(lines[0], new RegExp(`#0001 · Đã đóng \\| \\*\\*Tự xóa`));
  assert.match(lines[1], /#0003 · Đã tạo/);
  assert.match(lines[2], new RegExp(`#0001 · Đã mở lại .*<@${ADMIN}>`));
  assert.equal(lines.length, 3, "thao tác bị từ chối không ghi log");

  // ---- Xóa tay phải xác nhận; số không dùng lại ----
  const third = ticketChannel("phieu-0003");
  assert.match(await act(STAFF, third, "xoa", true), /Xóa \*\*phieu-0003\*\*/);
  assert.ok(channels.has(third.id));
  assert.equal(await act(STAFF, third, "delete-yes"), "Đã xóa phiếu.");
  assert.ok(!channels.has(third.id));
  const [gone] = store.list(G, { status: "deleted" });
  assert.deepEqual([gone.seq, gone.deleted_by], [3, STAFF]);

  // ---- Tự xóa; lỗi thì thử lại sau ----
  await act(STAFF, first, "close");
  time += 2.5 * DAY - 1;
  await service.sweep();
  assert.ok(channels.has(first.id), "chưa tới giờ");
  time += 1;
  failing.delete = 50013;
  await service.sweep();
  assert.equal(store.byChannel(first.id).status, "closed");
  failing.delete = null;
  await service.sweep();
  assert.ok(channels.has(first.id), "chờ một giờ mới thử lại");
  time += 3_600_000;
  await service.sweep();
  assert.ok(!channels.has(first.id));

  // ---- Lỗi khi tạo không làm mất số; xóa kênh tay vẫn ghi nhận ----
  await ticketChannel("phieu-0002").delete();
  await settle();
  assert.equal(store.openOf(G, BINH).length, 0);
  for (const [code, message] of [
    [30013, /500 kênh/],
    [50013, /thiếu quyền/],
    [1, /Thử lại sau/],
  ]) {
    failing.create = code;
    assert.match(await act(BINH, panel, "new"), message);
  }
  failing.create = null;
  await act(BINH, panel, "new");
  assert.ok(ticketChannel("phieu-0004"));
  // Danh mục đầy.
  for (let i = 0; i < 49; i++) {
    const id = newId();
    channels.set(
      id,
      makeChannel(id, "k" + i, ChannelType.GuildText, { parentId: CH.open }),
    );
  }
  assert.match(await act(AN, panel, "new"), /đủ 50 kênh/);

  // ---- Bot tắt trong lúc kênh bị xóa hoặc đổi tên ----
  const fourth = ticketChannel("phieu-0004");
  fourth.name = "bi-doi";
  await service.reconcile();
  assert.equal(fourth.name, "phieu-0004");
  channels.delete(fourth.id);
  await service.reconcile();
  assert.equal(store.byChannel(fourth.id).status, "deleted");

  // Mỗi lần xóa đúng một dòng log, phân biệt được cách xóa.
  const removed = logs().filter((line) => line.includes("Đã xóa"));
  assert.equal(removed.length, 4);
  assert.match(removed[0], new RegExp(`#0003.*<@${STAFF}>`));
  assert.match(removed[1], /#0001.*Tự xóa theo/);
  assert.match(removed[2], /#0002.*thẳng trên Discord/);
  assert.match(removed[3], /#0004.*thẳng trên Discord/);
  // Kênh log hỏng hoặc bị xóa không chặn việc tạo phiếu.
  for (const id of [...channels.keys()])
    if (channels.get(id).name.startsWith("k")) channels.delete(id);
  channels.get(CH.log).send = async () => {
    throw err(50013);
  };
  assert.match(await act(BINH, panel, "new"), /Đã tạo phiếu/);
  await ticketChannel("phieu-0005").delete();
  channels.delete(CH.log);
  assert.match(await act(BINH, panel, "new"), /Đã tạo phiếu/);
  await ticketChannel("phieu-0006").delete();
  await settle();
  await save({ logChannelId: null });

  // ---- Admin web và nhóm admin bot ----
  const list = await backend.listTickets(G, { status: "deleted" });
  assert.deepEqual(
    list.rows.map((item) => item.name),
    [
      "phieu-0006",
      "phieu-0005",
      "phieu-0004",
      "phieu-0003",
      "phieu-0002",
      "phieu-0001",
    ],
  );
  assert.equal(list.rows[0].channelId, null);
  assert.deepEqual(
    backend.getTickets(G).categories.map((item) => item.name),
    ["PHIẾU", "ĐÃ ĐÓNG"],
  );
  client.emit(Events.MessageDelete, {
    guildId: G,
    id: store.config(G).messageId,
  });
  await settle();
  assert.equal(store.config(G).messageId, null, "tin tạo phiếu bị xóa");
  await save({});
  assert.equal(panel.sent.length > 0, true, "đăng lại");
  await save({ enabled: false });
  assert.equal(store.config(G).messageId, null);
  service.stop();
  assert.ok(command.data.toJSON().options.length === 3);
  console.log("tickets ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  service.stop();
});
