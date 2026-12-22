"use strict";

process.env.DB_PATH = ":memory:";
process.env.ADMIN_USER_ID = "200000000000000099";
const assert = require("node:assert/strict");
const {
  PermissionFlagsBits: Flags,
  PermissionsBitField,
} = require("discord.js");
const {
  createGiveawayStore,
  normalizeInput,
  parseTiming,
  parseVietnamTime,
} = require("../src/giveaway/store");
const {
  createGiveawayService,
  ineligible,
} = require("../src/giveaway/service");
const { db } = require("../src/db");
const perms = require("../src/services/permissionService");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const CHANNEL = "300000000000000001";
const OTHER_CHANNEL = "300000000000000002";
const OWNER = "200000000000000099";
const ADMIN = "200000000000000001";
const HOST = "200000000000000002";
const R = {
  vip: "400000000000000001",
  banned: "400000000000000002",
  ping: "400000000000000003",
  reward: "400000000000000004",
  host: "400000000000000005",
  bot: "400000000000000009",
};
const users = Array.from(
  { length: 8 },
  (_, i) => `2000000000000001${String(i).padStart(2, "0")}`,
);
const flush = () => new Promise((resolve) => setImmediate(resolve));

function world() {
  const sent = [];
  const edits = [];
  const roleAdds = [];
  const memberRoles = new Map([
    [ADMIN, [R.vip]],
    [HOST, [R.host]],
    [users[0], [R.vip]],
    [users[1], [R.vip, R.banned]],
    [users[2], []],
    [users[3], [R.vip]],
    [users[4], [R.vip]],
  ]);
  const role = (id, name, position, extra = {}) => ({
    id,
    name,
    position,
    color: 0,
    managed: false,
    permissions: new PermissionsBitField(extra.perms || []),
    ...extra,
  });
  const roles = new Map(
    [
      role(GUILD, "@everyone", 0),
      role(R.vip, "VIP", 2),
      role(R.banned, "Cấm", 3),
      role(R.ping, "PingGA", 1),
      role(R.reward, "Người thắng", 4),
      role(R.host, "Tổ chức", 5),
      role(R.bot, "Bot", 10, { managed: true }),
    ].map((item) => [item.id, item]),
  );
  const messages = new Map();
  const makeChannel = (id, name, granted = true) => ({
    id,
    name,
    type: 0,
    guildId: GUILD,
    parentId: null,
    rawPosition: 1,
    isThread: () => false,
    permissionsFor: () => ({
      has: (flag) =>
        granted === true ||
        (Array.isArray(granted) && granted.includes(flag)) ||
        flag === Flags.ViewChannel,
    }),
    send: async (payload) => {
      const message = {
        id: `5000000000000000${String(sent.length).padStart(2, "0")}`,
        channelId: id,
        payload,
        edit: async (next) => {
          edits.push({ id: message.id, payload: next });
          message.payload = next;
        },
      };
      sent.push(message);
      messages.set(message.id, message);
      return message;
    },
    messages: {
      fetch: async (messageId) => {
        if (!messages.has(messageId)) throw new Error("Unknown Message");
        return messages.get(messageId);
      },
    },
  });
  const channels = new Map([
    [CHANNEL, makeChannel(CHANNEL, "giveaway")],
    [OTHER_CHANNEL, makeChannel(OTHER_CHANNEL, "kin", [Flags.SendMessages])],
  ]);
  const member = (id) => {
    if (!memberRoles.has(id)) return null;
    const ids = memberRoles.get(id);
    return {
      id,
      displayName: `user-${id.slice(-2)}`,
      user: {
        id,
        username: `user${id.slice(-2)}`,
        displayAvatarURL: () => null,
      },
      permissions: new PermissionsBitField(
        id === ADMIN ? [Flags.Administrator] : [],
      ),
      guild: null,
      roles: {
        cache: new Map(ids.map((rid) => [rid, roles.get(rid)])),
        add: async (roleId) => roleAdds.push([id, roleId]),
      },
    };
  };
  const guild = {
    id: GUILD,
    name: "Server thử",
    roles: { cache: roles },
    channels: { cache: channels },
    emojis: {
      cache: new Map([
        [
          "700000000000000001",
          { id: "700000000000000001", name: "qua", animated: false },
        ],
      ]),
    },
    members: {
      me: {
        id: "200000000000000098",
        permissions: new PermissionsBitField([Flags.ManageRoles]),
        roles: { highest: { position: 10 } },
      },
      fetch: async (id) => {
        const found = member(String(id));
        if (!found) throw new Error("Unknown Member");
        found.guild = guild;
        return found;
      },
    },
  };
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  return { client, guild, sent, edits, roleAdds, memberRoles, messages };
}

function testParsing() {
  const now = Date.UTC(2026, 11, 18, 1, 0); // 08:00 giờ VN
  assert.equal(
    parseVietnamTime("20/12/2026 20:00"),
    Date.UTC(2026, 11, 20, 13, 0),
  );
  assert.equal(
    parseVietnamTime("2026-12-20T20:00"),
    Date.UTC(2026, 11, 20, 13, 0),
  );
  assert.equal(parseVietnamTime("31/02/2026 10:00"), null);
  assert.deepEqual(parseTiming("1d2h", now), {
    duration: "1d2h",
    endsAt: null,
  });
  assert.deepEqual(parseTiming("20/12/2026 20:00", now), {
    duration: null,
    endsAt: Date.UTC(2026, 11, 20, 13, 0),
  });
  assert.throws(() => parseTiming("5s", now), /10 giây/);
  assert.throws(() => parseTiming("61d", now), /60 ngày/);
  assert.throws(() => parseTiming("abc", now), /20\/12\/2026/);
  // Giới hạn độ dài và role trùng.
  assert.throws(
    () => normalizeInput({ title: "x".repeat(256) }),
    /Tiêu đề tối đa 255/,
  );
  assert.throws(() => normalizeInput({ content: "x".repeat(701) }), /700/);
  assert.throws(() => normalizeInput({ prize: "x".repeat(51) }), /50/);
  assert.throws(() => normalizeInput({ winners: 21 }), /1 tới 20/);
  assert.throws(
    () => normalizeInput({ requiredRoles: [R.vip], bannedRoles: [R.vip] }),
    /không được trùng/,
  );
  assert.throws(
    () =>
      normalizeInput({
        requiredRoles: Array.from(
          { length: 11 },
          (_, i) => `4000000000000001${String(i).padStart(2, "0")}`,
        ),
      }),
    /tối đa 10/,
  );
  assert.equal(normalizeInput({ emoji: "🎊" }).emoji, "🎊");
  assert.equal(
    normalizeInput({ emoji: "<:qua:700000000000000001>" }).emoji,
    "<:qua:700000000000000001>",
  );
  assert.throws(() => normalizeInput({ emoji: "hello" }), /Emoji/);
  assert.throws(
    () => normalizeInput({ endsAt: now + 5000 }, { now }),
    /10 giây/,
  );
}

async function testService() {
  let clock = Date.UTC(2026, 11, 18, 1, 0);
  const now = () => clock;
  const store = createGiveawayStore(db, { now });
  const w = world();
  const timers = [];
  const service = createGiveawayService({
    client: w.client,
    store,
    now,
    random: () => 0,
    setTimer: (fn) => {
      timers.push(fn);
      return { unref() {} };
    },
    clearTimer: () => {},
  });
  // Số thứ tự riêng mỗi server.
  const first = service.create(GUILD, HOST, { channelId: CHANNEL });
  assert.equal(first.seq, 1);
  assert.equal(first.status, "draft");
  assert.equal(service.create("100000000000000002", HOST, {}).seq, 1);
  await assert.rejects(service.start(GUILD, 1), /tiêu đề/);
  await service.edit(GUILD, 1, {
    title: "Quà Giáng sinh",
    content: "Bấm nút để tham gia nhé",
    prize: "Nitro 1 tháng",
    winners: 2,
    duration: "1h",
    requiredRoles: [R.vip],
    bannedRoles: [R.banned],
    rewardRoleId: R.reward,
    sponsorId: HOST,
  });
  // Kênh thiếu quyền nhúng link: từ chối kèm tên quyền.
  await service.edit(GUILD, 1, { channelId: OTHER_CHANNEL });
  await assert.rejects(service.start(GUILD, 1), /Nhúng liên kết/);
  await service.edit(GUILD, 1, { channelId: CHANNEL });

  store.setConfig(
    GUILD,
    { pingRoleId: R.ping, announce: "{ping} Có giveaway được bắt đầu!" },
    ADMIN,
  );
  const running = await service.start(GUILD, "#1");
  assert.equal(running.status, "running");
  assert.equal(running.endsAt, clock + 3_600_000);
  const post = w.sent[0].payload;
  // Có role chỉ định: role đề cập mặc định là role chỉ định.
  assert.equal(post.content, `<@&${R.vip}> Có giveaway được bắt đầu!`);
  assert.deepEqual(post.allowedMentions, { parse: [], roles: [R.vip] });
  const embed = post.embeds[0].toJSON();
  assert.equal(embed.title, "QUÀ GIÁNG SINH");
  assert.equal(embed.description, "Bấm nút để tham gia nhé");
  assert.equal(embed.footer.text, "Giveaway #1 · Kết thúc");
  const names = embed.fields.map((field) => field.name);
  assert.deepEqual(names, [
    "Phần thưởng",
    "Số người thắng",
    "\u200b",
    "Kết thúc",
    "Tài trợ bởi",
    "\u200b",
    "Role thưởng",
    "Điều kiện",
  ]);
  assert.match(embed.fields[7].value, /Chỉ dành cho <@&400000000000000001>/);
  // Tối đa 2 ô cạnh nhau, ô thứ ba là ô trống giữ chỗ.
  assert.deepEqual(
    embed.fields.map((field) => Boolean(field.inline)),
    [true, true, true, true, true, true, true, false],
  );
  const button = post.components[0].toJSON().components[0];
  assert.equal(button.custom_id, `giveaway:join:${running.id}`);
  assert.equal(button.label, "Tham gia (0)");
  await assert.rejects(service.start(GUILD, 1), /đã bắt đầu/);
  assert.equal(store.find(GUILD, w.sent[0].id).seq, 1, "find by message id");
  assert.equal(
    store.find(
      GUILD,
      `https://discord.com/channels/${GUILD}/${CHANNEL}/${w.sent[0].id}`,
    ).seq,
    1,
  );

  // Nút tham gia.
  const replies = [];
  const click = (userId, action = "join") => ({
    customId: `giveaway:${action}:${running.id}`,
    guildId: GUILD,
    user: { id: userId },
    member: { roles: w.memberRoles.get(userId) || [] },
    reply: async (payload) => replies.push(payload),
    update: async (payload) => replies.push({ update: true, ...payload }),
  });
  await service.handleButton(click(users[0]));
  assert.match(
    replies.at(-1).content,
    /Đã ghi danh giveaway \*\*#1 · Quà Giáng sinh\*\*/,
  );
  assert.equal(replies.at(-1).flags, 64);
  await service.handleButton(click(users[0]));
  assert.match(replies.at(-1).content, /đã tham gia/);
  await service.handleButton(click(users[1]));
  assert.match(
    replies.at(-1).content,
    /role <@&400000000000000002> nên không thể/,
  );
  await service.handleButton(click(users[2]));
  assert.match(replies.at(-1).content, /chỉ dành cho/);
  for (const id of [users[3], users[4], ADMIN])
    await service.handleButton(click(id));
  await service.handleButton(click(ADMIN, "leave"));
  assert.equal(replies.at(-1).update, true);
  assert.equal(store.count(running.id), 3);
  // Cập nhật số người tham gia được gom lại.
  assert.equal(timers.length, 1);
  await timers[0]();
  await flush();
  assert.equal(
    w.edits.at(-1).payload.components[0].toJSON().components[0].label,
    "Tham gia (3)",
  );

  // Sửa khi đang chạy: không đổi kênh; thời lượng tính lại từ bây giờ.
  await assert.rejects(
    service.edit(GUILD, 1, { channelId: OTHER_CHANNEL }),
    /không đổi kênh/,
  );
  clock += 60_000;
  const edited = await service.edit(GUILD, 1, {
    duration: "2h",
    title: "Quà Tết",
  });
  assert.equal(edited.endsAt, clock + 7_200_000);
  assert.equal(w.edits.at(-1).payload.embeds[0].toJSON().title, "QUÀ TẾT");

  // Một người rời server trước khi quay: bị bỏ qua.
  w.memberRoles.delete(users[3]);
  clock = edited.endsAt + 1;
  await service.tick();
  const ended = store.find(GUILD, 1);
  assert.equal(ended.status, "ended");
  assert.deepEqual(ended.winnerIds.sort(), [users[0], users[4]].sort());
  const result = w.sent.at(-1).payload;
  assert.match(
    result.content,
    /^🎉 Chúc mừng <@\d+>, <@\d+>! Bạn đã thắng \*\*Nitro 1 tháng\*\* trong giveaway \*\*#1 · Quà Tết\*\*/,
  );
  assert.match(result.content, /Đã trao role <@&400000000000000004>/);
  assert.deepEqual(result.allowedMentions.users.sort(), ended.winnerIds.sort());
  assert.equal(result.reply.messageReference, w.sent[0].id);
  assert.equal(w.roleAdds.length, 2);
  const endedEmbed = w.edits.at(-1).payload.embeds[0].toJSON();
  assert.equal(endedEmbed.footer.text, "Giveaway #1 · Đã kết thúc");
  assert.deepEqual(
    endedEmbed.fields.map((field) => field.name),
    [
      "Phần thưởng",
      "Tham gia",
      "\u200b",
      "Tài trợ bởi",
      "Role thưởng",
      "\u200b",
      "Người thắng",
    ],
  );
  const endedButton = w.edits.at(-1).payload.components[0].toJSON()
    .components[0];
  assert.equal(endedButton.disabled, true);
  assert.equal(endedButton.label, "Đã kết thúc · 3 người tham gia");
  // Bấm nút sau khi kết thúc.
  await service.handleButton(click(users[4]));
  assert.match(replies.at(-1).content, /đã kết thúc/);
  await assert.rejects(service.finish(GUILD, 1), /reroll/);

  // Reroll: không chọn lại người đã thắng; hết người thì báo.
  w.memberRoles.set(users[3], [R.vip]);
  const again = await service.reroll(GUILD, 1, 1);
  assert.deepEqual(again.winners, [users[3]]);
  assert.match(
    w.sent.at(-1).payload.content,
    /^🔁 Reroll Chúc mừng <@200000000000000103>/,
  );
  const none = await service.reroll(GUILD, 1, 1);
  assert.deepEqual(none.winners, []);
  assert.match(w.sent.at(-1).payload.content, /không còn ai đủ điều kiện/);
  await assert.rejects(service.reroll(GUILD, 1, 25), /1 tới 20/);

  // Không ai tham gia + kết thúc sớm bằng lệnh.
  const empty = service.create(GUILD, HOST, {
    channelId: CHANNEL,
    title: "Trống",
    prize: "Quà",
    duration: "1d",
  });
  await service.start(GUILD, empty.seq);
  // Không có role chỉ định: ping role chung.
  assert.equal(
    w.sent.at(-1).payload.content,
    `<@&${R.ping}> Có giveaway được bắt đầu!`,
  );
  await service.finish(GUILD, empty.seq);
  assert.match(w.sent.at(-1).payload.content, /không có ai đủ điều kiện/);
  await assert.rejects(service.reroll(GUILD, 99), /Không tìm thấy/);

  // Hủy: nháp bị xóa, đang chạy chuyển Đã hủy.
  const draft = service.create(GUILD, HOST, {});
  assert.equal(await service.cancel(GUILD, draft.seq), null);
  assert.equal(store.find(GUILD, draft.seq), null);
  const live = service.create(GUILD, HOST, {
    channelId: CHANNEL,
    title: "A",
    prize: "B",
    duration: "1h",
  });
  await service.start(GUILD, live.seq);
  const cancelled = await service.cancel(GUILD, live.seq);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(
    w.edits.at(-1).payload.components[0].toJSON().components[0].label,
    "Đã hủy",
  );
  // Đặt thời điểm cụ thể.
  const at = service.create(GUILD, HOST, {
    channelId: CHANNEL,
    title: "Hẹn giờ",
    prize: "X",
    endsAt: clock + 3 * 3_600_000,
  });
  const startedAt = await service.start(GUILD, at.seq);
  assert.equal(startedAt.endsAt, clock + 3 * 3_600_000);
  service.stop();
  assert.equal(ineligible({ requiredRoles: [], bannedRoles: [] }, []), null);
  return { store, w, service };
}

async function testWeb({ w, service }) {
  // HOST chỉ có quyền giveaway (role Tổ chức), không phải admin.
  perms.setGrants(GUILD, { giveaway: [R.host] }, OWNER);
  const backend = createAdminBackend(w.client, { giveaways: service });
  assert.equal(await backend.isAdmin(GUILD, HOST), false);
  assert.equal(await backend.canGiveaway(GUILD, HOST), true);
  assert.equal(await backend.canGiveaway(GUILD, users[0]), false);
  const config = { origin: "", secure: false };
  const web = createWebServer({
    games: [],
    config,
    admin: createAdminConsole({ config, backend }),
  });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const request = (path, { body, cookie } = {}) =>
    fetch(config.origin + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...(body
          ? { "Content-Type": "application/json", Origin: config.origin }
          : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const login = async (userId, path) => {
    const url = web.issueAdminTicket(GUILD, userId, { path });
    const ticket = url.split("#ticket=")[1];
    const response = await request("/api/admin/login", { body: { ticket } });
    return {
      url,
      status: response.status,
      cookie: response.headers.get("set-cookie")?.split(";")[0],
    };
  };
  try {
    const host = await login(HOST, "giveaway/1");
    assert.match(host.url, /\/admin\/giveaway\/1#ticket=/);
    assert.equal(host.status, 200);
    // Trang /admin/giveaway/1 trả index.html.
    let response = await request("/admin/giveaway/1");
    assert.equal(response.status, 200);
    assert.match(await response.text(), /app\.js/);
    response = await request("/admin/giveaway.js");
    assert.equal(response.status, 200);
    response = await request("/api/admin/session", { cookie: host.cookie });
    const account = await response.json();
    assert.equal(account.scope, "giveaway");
    // Góc phải trang quản trị hiện tên và avatar của người đang đăng nhập.
    assert.equal(account.user.id, account.userId);
    assert.ok(account.user.name);
    // Phạm vi giveaway không vào được các mục khác.
    response = await request("/api/admin/channels", { cookie: host.cookie });
    assert.equal(response.status, 403);
    response = await request("/api/admin/giveaway-config", {
      body: { config: {} },
      cookie: host.cookie,
    });
    assert.equal(response.status, 403);
    response = await request("/api/admin/giveaways", { cookie: host.cookie });
    const list = await response.json();
    assert.equal(list.canConfigure, false);
    assert.ok(list.giveaways.length >= 3);
    assert.deepEqual(
      list.channels.map((c) => c.id).sort(),
      [CHANNEL, OTHER_CHANNEL].sort(),
    );
    response = await request("/api/admin/giveaways/1", { cookie: host.cookie });
    const detail = await response.json();
    assert.equal(detail.status, "ended");
    assert.equal(detail.sponsor.id, HOST);
    assert.equal(detail.winnerUsers.length, 3);
    assert.equal(detail.winners, 2);
    // Tạo mới, sửa, bắt đầu qua web.
    response = await request("/api/admin/giveaways/new", {
      body: {
        giveaway: {
          channelId: CHANNEL,
          title: "Web",
          prize: "Quà web",
          winners: 1,
          duration: "30m",
          emoji: "<:qua:700000000000000001>",
          mentionRoles: [R.vip],
        },
      },
      cookie: host.cookie,
    });
    assert.equal(response.status, 200);
    const created = await response.json();
    assert.equal(created.status, "draft");
    assert.equal(created.emoji, "<:qua:700000000000000001>");
    response = await request(`/api/admin/giveaways/${created.seq}`, {
      body: { giveaway: { emoji: "<:la:700000000000000002>" } },
      cookie: host.cookie,
    });
    assert.equal(response.status, 400, "emoji of another server");
    response = await request(`/api/admin/giveaways/${created.seq}`, {
      body: { giveaway: { sponsorId: "200000000000000077" } },
      cookie: host.cookie,
    });
    assert.equal(response.status, 400, "unknown sponsor");
    response = await request(`/api/admin/giveaways/${created.seq}`, {
      body: { giveaway: { rewardRoleId: R.bot } },
      cookie: host.cookie,
    });
    assert.equal(response.status, 400, "bot role");
    response = await request(`/api/admin/giveaways/${created.seq}/start`, {
      body: {},
      cookie: host.cookie,
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "running");
    assert.equal(
      w.sent.at(-1).payload.content,
      `<@&${R.vip}> Có giveaway được bắt đầu!`,
    );
    response = await request(`/api/admin/giveaways/${created.seq}/end`, {
      body: {},
      cookie: host.cookie,
    });
    assert.equal((await response.json()).status, "ended");
    response = await request("/api/admin/users/200000000000000002", {
      cookie: host.cookie,
    });
    assert.equal((await response.json()).name, "user-02");
    // Admin đổi cấu hình chung.
    const admin = await login(ADMIN);
    response = await request("/api/admin/session", { cookie: admin.cookie });
    assert.equal((await response.json()).scope, "full");
    response = await request("/api/admin/giveaway-config", {
      body: {
        config: {
          pingRoleId: R.ping,
          announce: "{ping} Giveaway mới: {title}",
        },
      },
      cookie: admin.cookie,
    });
    assert.equal(
      (await response.json()).announce,
      "{ping} Giveaway mới: {title}",
    );
    // Mất quyền: phiên giveaway bị chặn ngay.
    perms.setGrants(GUILD, {}, OWNER);
    response = await request("/api/admin/giveaways", { cookie: host.cookie });
    assert.equal(response.status, 403);
    // Người không có quyền không đăng nhập được.
    assert.equal((await login(users[0])).status, 403);
  } finally {
    await web.stop();
  }
}

async function testCommand() {
  const command = require("../src/commands/giveaway");
  const json = command.data.toJSON();
  assert.deepEqual(
    json.options.map((option) => option.name),
    ["tao", "reroll", "ketthuc"],
  );
  assert.deepEqual(
    json.options[0].options.map((option) => option.name),
    ["kenh", "tieude", "noidung", "thoigian", "phanthuong", "soluong"],
  );
  // /giveaway tao: tạo nháp với giá trị đã nhập, trả link (web tắt thì báo lỗi rõ).
  const replies = [];
  const options = {
    tieude: "Từ lệnh",
    thoigian: "2h",
    phanthuong: "Quà",
  };
  const interaction = (sub, extra = {}) => ({
    guildId: GUILD,
    channelId: CHANNEL,
    channel: { id: CHANNEL, type: 0 },
    user: { id: OWNER },
    member: { roles: [] },
    memberPermissions: null,
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => sub,
      getChannel: () => null,
      getString: (name) => extra[name] ?? options[name] ?? null,
      getInteger: (name) => (name === "soluong" ? 3 : null),
    },
    reply: async (payload) => replies.push(payload),
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async (payload) => replies.push(payload),
  });
  await command.execute(interaction("tao"));
  assert.match(replies.at(-1).content, /Đã tạo nháp giveaway \*\*#\d+\*\*/);
  const seq = Number(replies.at(-1).content.match(/#(\d+)/)[1]);
  const made = require("../src/giveaway/store")
    .giveawayStore()
    .find(GUILD, seq);
  assert.equal(made.title, "Từ lệnh");
  assert.equal(made.duration, "2h");
  assert.equal(made.winners, 3);
  assert.equal(made.channelId, CHANNEL);
  await command.execute(interaction("tao", { thoigian: "abc" }));
  assert.match(replies.at(-1).content, /Thời gian không hợp lệ/);
  await command.execute(interaction("ketthuc", { id: "#999" }));
  assert.match(replies.at(-1).content, /Không tìm thấy giveaway/);
}

async function main() {
  testParsing();
  const state = await testService();
  await testWeb(state);
  await testCommand();
  console.log("giveaway tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
