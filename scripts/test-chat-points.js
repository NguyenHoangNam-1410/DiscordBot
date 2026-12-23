"use strict";

process.env.DB_PATH = ":memory:";
delete process.env.TATSU_API_KEY;
const assert = require("node:assert/strict");
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { db } = require("../src/db");
const { chatPoints } = require("../src/chatPoints/service");
const command = require("../src/commands/diemchat");
const { progressOf, drawable } = require("../src/chatPoints/boardImage");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const uid = (n) => "2000000000000001" + String(10 + n);
const CAT = "300000000000000001";
const GAME = "300000000000000002"; // trong CAT
const CHAT = "300000000000000003"; // ngoài category
const R = {
  bronze: "400000000000000001",
  gold: "400000000000000002",
  mod: "400000000000000003",
  skip: "400000000000000004",
};

const role = (id, name, position, flags = []) => [
  id,
  {
    id,
    name,
    position,
    color: 0,
    managed: false,
    permissions: {
      has: (flag) => flags.some((key) => PermissionFlagsBits[key] === flag),
    },
  },
];
const members = new Map();
function member(id) {
  const cache = new Map();
  const value = {
    id,
    displayName: "Người_" + id.slice(-2),
    user: { id, username: "u" + id.slice(-2), bot: false },
    roles: {
      cache,
      calls: 0,
      async add(roleId) {
        value.roles.calls++;
        if (value.fail) throw new Error("Missing Permissions");
        cache.set(roleId, {});
      },
      async remove(roleId) {
        cache.delete(roleId);
      },
    },
  };
  members.set(id, value);
  return value;
}
const channels = new Map(
  [
    [CAT, ChannelType.GuildCategory, "Trò chơi", null],
    [GAME, ChannelType.GuildText, "casino", CAT],
    [CHAT, ChannelType.GuildText, "chat", null],
  ].map(([id, type, name, parentId]) => [id, { id, type, name, parentId }]),
);
const guild = {
  id: GUILD,
  name: "Server thử",
  channels: { cache: channels },
  roles: {
    cache: new Map([
      role(R.bronze, "Đồng", 1),
      role(R.gold, "Vàng", 2),
      role(R.mod, "Mod", 3, ["BanMembers"]),
      role(R.skip, "Không tính", 1),
    ]),
  },
  members: {
    me: null,
    async fetch(query) {
      if (typeof query === "object")
        return new Map(
          query.user
            .filter((id) => members.has(id))
            .map((id) => [id, members.get(id)]),
        );
      if (!members.has(query)) throw new Error("Unknown Member");
      return members.get(query);
    },
  },
};
const emojis = new Map([
  [
    "500000000000000001",
    {
      id: "500000000000000001",
      name: "tim",
      available: true,
      toString: () => "<:tim:500000000000000001>",
    },
  ],
]);
emojis.find = (fn) => [...emojis.values()].find(fn);
guild.emojis = { cache: emojis };
guild.members.me = {
  roles: { highest: { position: 10 } },
  permissions: { has: () => true },
};
for (const channel of channels.values())
  channel.permissionsFor = () => ({ has: () => true });

(async () => {
  let clock = Date.UTC(2026, 11, 22);
  let muted = null;
  let tatsu = [];
  let key = "";
  const service = chatPoints({
    now: () => clock,
    random: (min) => min,
    prefix: "!",
    apiKey: () => key,
    isMuted: (_, id) => id === muted,
    fetchRankings: async () => tatsu,
    syncOptions: { wait: async () => {} },
  });
  const { store } = service;
  const backend = createAdminBackend(
    {
      guilds: { cache: new Map([[GUILD, guild]]) },
      users: { fetch: async () => null },
    },
    { db, chatPoints: service },
  );
  const base = {
    ...store.config(GUILD),
    min: 10,
    max: 10,
    cooldownSeconds: 60,
  };
  const set = (patch) =>
    backend.setChatPoints(GUILD, { ...base, ...patch }, ADMIN);
  const say = (id, { channelId = CHAT, content = "xin chào", ...extra } = {}) =>
    service.onMessage({
      guild,
      channelId,
      channel: channels.get(channelId),
      content,
      author: { id, bot: false },
      member: members.get(id) || member(id),
      ...extra,
    });
  const [A, B, C] = [uid(1), uid(2), uid(3)];

  // Mặc định tắt.
  assert.equal(await say(A), 0);
  set({ mode: "trial" });
  assert.equal(await say(A), 10);
  // Trong thời gian chờ thì không cộng; hết chờ mới cộng tiếp.
  assert.equal(await say(A), 0);
  clock += 60_000;
  assert.equal(await say(A), 10);
  assert.deepEqual(store.get(GUILD, A), {
    total: 20,
    earned: 20,
    voice: 0,
    imported: 0,
    rank: 1,
  });

  // Bot, webhook, lệnh, người bị mute không được tính.
  assert.equal(await say(B, { author: { id: B, bot: true } }), 0);
  assert.equal(await say(B, { webhookId: "1" }), 0);
  assert.equal(await say(B, { content: "!xu" }), 0);
  assert.equal(await say(B, { content: "t!top" }), 0);
  muted = B;
  assert.equal(await say(B), 0);
  muted = null;
  clock += 60_000;
  assert.equal(await say(B, { content: "!!! hay quá" }), 10);

  // Loại trừ category: mọi kênh con và thread bên trong; kênh ngoài vẫn tính.
  const thread = {
    channelId: "300000000000000009",
    channel: {
      isThread: () => true,
      parentId: GAME,
      parent: channels.get(GAME),
    },
  };
  set({ mode: "trial", noChannels: [CAT] });
  assert.equal(await say(C, { channelId: GAME }), 0);
  assert.equal(await say(C, thread), 0);
  assert.equal(await say(C), 10);
  // Chỉ loại trừ một kênh trong category.
  clock += 60_000;
  set({ mode: "trial", noChannels: [GAME] });
  assert.equal(await say(C, { channelId: GAME }), 0);
  assert.equal(await say(C, thread), 0);
  // Role không được tính.
  set({ mode: "trial", noRoles: [R.skip] });
  members.get(C).roles.cache.set(R.skip, {});
  assert.equal(await say(C, { channelId: GAME }), 0);
  members.get(C).roles.cache.delete(R.skip);
  assert.equal(await say(C, { channelId: GAME }), 10);

  assert.equal(set({ emoji: ":tim:" }).emoji, "<:tim:500000000000000001>");

  // Cấu hình sai bị từ chối.
  const bronze = { roleId: R.bronze, points: 30 };
  const gold = { roleId: R.gold, points: 40 };
  for (const [patch, pattern] of [
    [{ min: 20, max: 10 }, /nhỏ hơn/],
    [{ cooldownSeconds: -1 }, /Thời gian chờ/],
    [{ name: " " }, /Tên điểm/],
    [{ emoji: "abc" }, /emoji/],
    [{ rewards: [{ roleId: null, points: 5 }] }, /chưa chọn role/],
    [{ rewards: [bronze, { ...gold, points: 30 }] }, /trùng/],
    [{ rewards: [{ roleId: R.mod, points: 5 }] }, /quyền quản trị/],
    [{ mode: "khac" }, /không hợp lệ/],
  ])
    assert.throws(() => set(patch), pattern);

  // Chạy thử không phát role; mở thì phát khi đủ mốc.
  const roles = (id) => [...members.get(id).roles.cache.keys()].sort();
  set({ mode: "trial", rewards: [gold, bronze] });
  assert.deepEqual(store.config(GUILD).rewards, [bronze, gold]);
  clock += 60_000;
  await say(A); // 30
  assert.deepEqual(roles(A), []);
  set({ mode: "live", rewards: [bronze, gold] });
  const posts = [];
  for (const channel of channels.values())
    channel.send = async (payload) => posts.push([channel.id, payload]);
  clock += 60_000;
  await say(A); // 40: đủ cả hai mốc
  // Mốc Đồng đã đạt từ trước nên chỉ có tin cho mốc Vàng, tại kênh đang chat, không ping role.
  assert.deepEqual(posts, [
    [
      CHAT,
      {
        content: `<@${A}> đã đặt chân đến <@&${R.gold}>`,
        allowedMentions: { users: [A], roles: [], parse: [] },
      },
    ],
  ]);
  assert.deepEqual(roles(A), [R.bronze, R.gold]);
  // Chỉ giữ role cao nhất.
  set({ mode: "live", stack: false, rewards: [bronze, gold] });
  clock += 60_000;
  await say(A);
  assert.deepEqual(roles(A), [R.gold]);
  assert.equal(posts.length, 1, "không nhắc lại mốc cũ");
  // Kênh riêng và {points}; role gắn lỗi hoặc tắt tin thì không gửi.
  const goal = (n, levelUp) =>
    set({
      mode: "live",
      rewards: [{ roleId: R.bronze, points: n }],
      levelUp: {
        enabled: true,
        channelId: null,
        message: "{points}",
        ...levelUp,
      },
    });
  goal(60, { channelId: GAME });
  clock += 60_000;
  await say(A); // 60
  assert.deepEqual([posts[1][0], posts[1][1].content], [GAME, "60"]);
  members.get(A).roles.cache.clear();
  goal(70, { enabled: false });
  clock += 60_000;
  await say(A);
  members.get(A).roles.cache.clear();
  goal(80);
  members.get(A).fail = true;
  clock += 60_000;
  await say(A);
  members.get(A).fail = false;
  assert.equal(posts.length, 2);
  clock += 11 * 60_000;
  assert.throws(() => goal(90, { message: " " }), /nội dung/);
  assert.throws(() => goal(90, { channelId: CAT }), /Chỉ đăng được/);
  set({ mode: "live", stack: false, rewards: [bronze, gold] });

  // Gắn role lỗi: vẫn cộng điểm, không thử lại liên tục.
  members.get(B).fail = true;
  await service.adjust(guild, B, { op: "add", amount: 30 }, ADMIN);
  const { calls } = members.get(B).roles;
  assert.equal(calls, 1);
  clock += 60_000;
  assert.equal(await say(B), 10);
  clock += 60_000;
  await say(B);
  assert.equal(members.get(B).roles.calls, calls);
  clock += 11 * 60_000;
  members.get(B).fail = false;
  await say(B);
  assert.deepEqual(roles(B), [R.gold]);

  // Chỉnh tay: cộng, trừ (không xuống dưới 0), đặt thành; ghi lịch sử kèm lý do.
  const change = (op, amount, extra = {}) =>
    backend.adjustChatPoints(GUILD, { userId: C, op, amount, ...extra }, ADMIN);
  const start0 = store.get(GUILD, C).total;
  assert.deepEqual(await change("set", 500, { note: "  sự   kiện " }), {
    name: members.get(C).displayName,
    before: start0,
    total: 500,
  });
  assert.equal((await change("sub", 9999)).total, 0);
  assert.equal(store.get(GUILD, C).rank, null);
  await assert.rejects(change("sub", 5), /không thay đổi/);
  await assert.rejects(change("add", 1.5), /số nguyên/);
  await assert.rejects(change("add", -5), /số nguyên/);
  await assert.rejects(change("add", ""), /số nguyên/);
  await assert.rejects(change("nhan", 2), /Kiểu điều chỉnh/);
  await assert.rejects(change("add", 1, { note: "a".repeat(201) }), /Lý do/);
  await assert.rejects(
    change("add", 5, { userId: "9".repeat(18) }),
    /Không tìm thấy/,
  );
  const log = store.history(GUILD, { userId: C });
  assert.deepEqual(
    log.map((row) => [row.action, row.delta, row.total, row.note, row.adminId]),
    [
      ["adjust", -500, 0, "", ADMIN],
      ["adjust", 500 - start0, 500, "sự kiện", ADMIN],
    ],
  );

  // Nhập từ Tatsu: đọc → xem trước → nhập đúng bản đã xem.
  const jobs = async () => (await backend.getPointJobs(GUILD)).tatsu;
  const readTatsu = async () => {
    await service.tatsu.read(guild);
    return jobs();
  };
  const importTatsu = async (keep = false) => {
    const { snapshot } = await readTatsu();
    return backend.importTatsuPoints(GUILD, { keep, at: snapshot.at }, ADMIN);
  };
  assert.throws(() => backend.readTatsuPoints(GUILD), /TATSU_API_KEY/);
  key = "khoa";
  assert.match((await readTatsu()).error, /trống/);
  assert.throws(() => backend.importTatsuPoints(GUILD, {}, ADMIN), /hết hạn/);
  assert.ok(store.get(GUILD, A).total > 0, "đọc lỗi thì giữ điểm cũ");
  assert.throws(() => backend.undoTatsuImport(GUILD, ADMIN), /hoàn tác/);
  tatsu = Array.from({ length: 25 }, (_, i) => ({
    userId: uid(i + 1),
    score: i < 2 ? 5000 : 5000 - i * 10,
  }));
  const beforeImport = store.rows(GUILD);
  const extraB = store.extraOf(store.get(GUILD, B)); // admin đã cộng 30
  assert.equal(extraB, 30);
  const first = (await readTatsu()).snapshot;
  assert.equal(first.compare, null, "chưa nhập lần nào thì chưa so được");
  assert.equal(first.preview.plain.lower, 0);
  const rowB = first.preview.rows.find((row) => row.userId === B);
  assert.deepEqual([rowB.plain, rowB.keep], [5000, 5030]);
  assert.equal(rowB.person.name, members.get(B).displayName);
  clock += 16 * 60_000;
  assert.throws(
    () => backend.importTatsuPoints(GUILD, { at: first.at }, ADMIN),
    /hết hạn/,
  );
  assert.equal(await importTatsu(true), 25);
  assert.equal(store.get(GUILD, B).total, 5030);
  assert.equal((await jobs()).snapshot, null);
  assert.ok((await jobs()).undo.at);
  // Hoàn tác trả lại đúng bảng điểm cũ, chỉ được một lần.
  assert.ok(backend.undoTatsuImport(GUILD, ADMIN) > 0);
  assert.deepEqual(store.rows(GUILD), beforeImport);
  assert.equal(store.summary(GUILD).lastImport, null);
  assert.throws(() => backend.undoTatsuImport(GUILD, ADMIN), /hoàn tác/);
  assert.equal(await importTatsu(), 25);
  assert.deepEqual(store.get(GUILD, A), {
    total: 5000,
    earned: 0,
    voice: 0,
    imported: 5000,
    rank: 1,
  });
  assert.equal(store.get(GUILD, B).rank, 1, "bằng điểm thì cùng hạng");
  assert.equal(store.get(GUILD, C).rank, 3);
  clock += 60_000;
  await say(A);
  tatsu[0] = { userId: A, score: 5030 };
  tatsu[1] = { userId: B, score: 4900 };
  const second = (await readTatsu()).snapshot;
  assert.deepEqual(
    (({ tatsu: t, bot, people }) => ({ t, bot, people }))(second.compare),
    { t: 30, bot: 10, people: 1 },
  );
  // Báo trước số người bị giảm điểm.
  assert.deepEqual(
    [second.preview.plain.lower, second.preview.plain.lost],
    [1, 100],
  );
  tatsu[1] = { userId: B, score: 5000 };

  // Dữ liệu trang admin.
  const view = backend.getChatPoints(GUILD);
  const board = await backend.listPointMembers(GUILD, { page: 2 });
  assert.deepEqual([board.page, board.pages, board.rows.length], [2, 2, 5]);
  assert.equal(board.rows[0].rank, 21);
  assert.equal(board.rows[0].person, null);
  // Tìm theo tên (không dấu, khớp giữa tên), ID, mention; thấy cả người chưa có điểm.
  const find = async (query) =>
    (await backend.listPointMembers(GUILD, { query })).rows.map((row) => [
      row.userId,
      row.total,
    ]);
  const fresh = member(uid(80));
  fresh.displayName = "Đặng Thảo";
  guild.members.cache = members;
  guild.members.search = async () => new Map();
  assert.deepEqual(await find("thao"), [[fresh.id, 0]]);
  assert.deepEqual(await find(`<@${A}>`), [[A, 5010]]);
  assert.deepEqual(await find(uid(25)), [[uid(25), 4760]], "đã rời server");
  assert.deepEqual(await find("9".repeat(18)), []);
  assert.deepEqual(await find("không có ai"), []);
  // Discord trả thêm người bot chưa biết.
  guild.members.cache = new Map();
  guild.members.search = async ({ query }) =>
    new Map(query === "Đặng" ? [[fresh.id, fresh]] : []);
  assert.deepEqual(await find("@Đặng"), [[fresh.id, 0]]);
  // Chi tiết một người.
  const detail = await backend.getPointMember(GUILD, B);
  assert.deepEqual(
    [detail.inServer, detail.total, detail.adjusted, detail.imported],
    [true, 5000, 0, 5000],
  );
  assert.deepEqual(
    detail.milestones.map((row) => [row.roleId, row.reached, row.has]),
    [
      [R.bronze, true, false],
      [R.gold, true, true],
    ],
  );
  assert.equal(detail.history[0].action, "adjust");
  const gone = await backend.getPointMember(GUILD, uid(25));
  assert.deepEqual([gone.inServer, gone.person], [false, null]);
  await assert.rejects(
    backend.getPointMember(GUILD, "9".repeat(18)),
    /Không tìm thấy/,
  );
  // Lịch sử cả server, mới nhất trước, có phân trang.
  const history = await backend.getPointHistory(GUILD);
  assert.deepEqual(
    history.rows.slice(0, 3).map((row) => row.action),
    ["import", "undo-import", "import"],
  );
  assert.equal(history.more, false);
  const older = await backend.getPointHistory(GUILD, history.rows[0].id);
  assert.equal(older.rows.length, history.rows.length - 1);
  // Điểm mỗi ngày: một người chỉ đếm một lần trong ngày.
  const today = store.daily(GUILD, 30);
  assert.equal(today.rows.length, 1);
  assert.equal(today.rows[0].people, 3);
  assert.equal(today.rows[0].voice, 0);
  assert.equal(today.rows[0].total, today.rows[0].chat);

  // Đồng bộ role hàng loạt: kiểm tra trước, chạy, dừng.
  const seven = member(uid(7));
  const eight = member(uid(8));
  assert.deepEqual(
    await backend
      .scanPointRoles(GUILD)
      .then((r) => [r.reached, r.people, r.add]),
    [25, 2, 2],
  );
  eight.fail = true;
  await service.roleSync.start(guild, ADMIN);
  const done = service.roleSync.status(GUILD);
  assert.deepEqual([done.running, done.done, done.error], [false, 25, null]);
  assert.deepEqual(roles(seven.id), [R.gold]);
  eight.fail = false;
  await service.roleSync.start(guild, ADMIN);
  assert.deepEqual(roles(eight.id), [R.gold], "bấm chạy lại thì thử lại ngay");
  assert.equal((await backend.scanPointRoles(GUILD)).people, 0);
  eight.roles.cache.clear();
  const stopped = service.roleSync.start(guild, ADMIN);
  backend.stopPointRoles(GUILD);
  await stopped;
  assert.deepEqual(roles(eight.id), []);
  await backend.syncPointMember(GUILD, eight.id);
  assert.deepEqual(roles(eight.id), [R.gold]);
  const { fetch } = guild.members;
  guild.members.fetch = async () => {
    throw new Error("timeout");
  };
  await assert.rejects(backend.scanPointRoles(GUILD), /Discord/);
  guild.members.fetch = fetch;
  set({ mode: "trial", stack: false, rewards: [bronze, gold] });
  assert.throws(() => backend.startPointRoles(GUILD, ADMIN), /Mở/);
  await assert.rejects(backend.syncPointMember(GUILD, A), /Mở/);
  set({ mode: "live", stack: false, rewards: [bronze, gold] });
  assert.deepEqual(
    view.channelGroups.map((group) => [
      group.id,
      group.channels.map((c) => c.id),
    ]),
    [
      [null, [CHAT]],
      [CAT, [GAME]],
    ],
  );
  assert.doesNotMatch(JSON.stringify(view), /khoa/);

  // Lệnh.
  const interaction = (sub, options = {}) => {
    const out = {};
    return Object.assign(out, {
      guild,
      user: { id: A, username: "a" },
      member: members.get(A),
      options: {
        getSubcommand: () => sub,
        getInteger: () => options.page ?? null,
        getUser: () => null,
        getMember: () => null,
      },
      reply: async (payload) => (out.payload = payload),
      deferReply: async () => {},
      deferUpdate: async () => {},
      editReply: async (payload) => (out.payload = payload),
      customId: options.customId,
    });
  };
  const run = async (call, method = "execute") => {
    await command[method](call);
    return call.payload;
  };
  const top = await run(interaction("top"));
  const text = top.embeds[0].data.description;
  assert.match(text, /hạng \*\*#1\*\* · \*\*5\.010\*\* điểm/);
  assert.doesNotMatch(text, /Kém người ngay trên/, "đang đứng đầu");
  // Ảnh PNG kèm mô tả chữ cho trình đọc màn hình.
  const [file] = top.files;
  assert.equal(file.attachment.subarray(1, 4).toString(), "PNG");
  assert.equal(top.embeds[0].data.image.url, "attachment://" + file.name);
  assert.match(file.description, /^#1 Người_11: 5\.010; #2 /);
  assert.match(file.description, /Đã rời server/);
  const buttons = (payload) =>
    payload.components
      .flatMap((line) => line.components)
      .map((item) => item.data);
  const all = buttons(top);
  assert.equal(new Set(all.map((item) => item.custom_id)).size, 3);
  assert.deepEqual(
    all.map((item) => item.label),
    ["‹ Trước", "Trang 1/3", "Sau ›"],
  );
  assert.ok(all.every((item) => !item.disabled));
  assert.equal(top.embeds[0].data.footer, undefined);
  const press = (payload, index) =>
    run(
      interaction("", { customId: buttons(payload)[index].custom_id }),
      "handleButton",
    );
  // Vòng tròn: trước trang 1 là trang cuối và ngược lại.
  assert.equal(buttons(await press(top, 2))[1].label, "Trang 2/3");
  const lastPage = await press(top, 0);
  assert.equal(buttons(lastPage)[1].label, "Trang 3/3");
  assert.deepEqual(lastPage.attachments, [], "bỏ ảnh trang trước");
  assert.equal(buttons(await press(lastPage, 2))[1].label, "Trang 1/3");
  // Nhập số trang.
  const ask = interaction("", { customId: all[1].custom_id });
  let modal = null;
  ask.showModal = async (value) => (modal = value.toJSON());
  await command.handleButton(ask);
  const jump = async (value) => {
    const call = interaction("", { customId: modal.custom_id });
    call.fields = { getTextInputValue: () => value };
    return run(call, "handleButton");
  };
  assert.equal(buttons(await jump(" 2 "))[1].label, "Trang 2/3");
  assert.equal(buttons(await jump("99"))[1].label, "Trang 3/3");
  assert.match((await jump("abc")).content, /từ 1 tới 3/);
  // Tiến độ tính từ mốc trước tới mốc sau; hết mốc thì không còn mốc kế.
  const at = (total) => progressOf(total, [bronze, gold]);
  assert.equal(at(15).ratio, 0.5);
  assert.equal(at(35).ratio, 0.5);
  assert.equal(at(40).next, null);
  assert.equal(progressOf(5, []), null);
  assert.equal(drawable("\u{10fffd}", "user"), "user");
  assert.equal(drawable("𝓛𝓪̃𝓸 𝓣𝓾̛̉", "user"), "Lão Tử");
  assert.equal(drawable("Lão Tử \u{10fffd}", "user"), "Lão Tử");
  const other = await run(
    interaction("", { customId: `diemchat:${B}:next:2` }),
    "handleButton",
  );
  assert.match(other.content, /Chỉ người mở/);
  assert.match(
    (await run(interaction("xem"))).embeds[0].data.description,
    /5\.010.*#1[\s\S]*Mốc đã đạt: <@&400000000000000002>/,
  );
  set({ mode: "trial" });
  assert.match((await run(interaction("top"))).content, /chưa mở/);

  // ---- Voice: gộp vào tổng, lưu riêng ----
  const ROOM = "300000000000000007";
  const room = { id: ROOM, parentId: CAT, sent: [] };
  room.send = async (payload) => room.sent.push(payload.content);
  channels.set(ROOM, room);
  const states = new Map();
  guild.voiceStates = { cache: states };
  const sit = (id, extra = {}) =>
    states.set(id, { id, channelId: ROOM, member: members.get(id), ...extra });
  const voiceClient = { guilds: { cache: new Map([[GUILD, guild]]) } };
  const wait = async (times) => {
    for (let i = 0; i < times; i++) await service.voiceTick(voiceClient);
  };
  const voiceOf = (id) => store.get(GUILD, id).voice;
  const voice = {
    enabled: true,
    points: 5,
    minutes: 2,
    dailyMax: 12,
    countMuted: true,
  };
  await importTatsu();
  set({ mode: "trial", voice });
  sit(A);
  await wait(4);
  assert.equal(voiceOf(A), 0, "ngồi một mình");
  sit(B, { selfDeaf: true });
  await wait(2);
  assert.equal(voiceOf(A), 0, "người tắt loa không được tính là có mặt");
  sit(B, { member: { user: { bot: true } } });
  await wait(2);
  assert.equal(voiceOf(A), 0, "bot không được tính");
  sit(B, { selfMute: true });
  const start = store.get(GUILD, A).total;
  await wait(1);
  assert.equal(voiceOf(A), 0);
  await wait(1);
  assert.deepEqual([voiceOf(A), voiceOf(B)], [5, 5]);
  assert.equal(store.get(GUILD, A).total, start + 5);
  assert.equal(store.get(GUILD, A).earned, 0, "không ảnh hưởng so với Tatsu");
  // Người tắt mic vẫn giúp phòng đủ 2 người dù không được cộng.
  set({ mode: "trial", voice: { ...voice, countMuted: false } });
  await wait(2);
  assert.deepEqual([voiceOf(A), voiceOf(B)], [10, 5]);
  // Trần mỗi ngày, mở lại vào ngày mới.
  await wait(4);
  assert.equal(voiceOf(A), 12);
  clock += 24 * 3_600_000;
  await wait(2);
  assert.equal(voiceOf(A), 17);
  // Kênh AFK, category loại trừ.
  guild.afkChannelId = ROOM;
  await wait(2);
  guild.afkChannelId = null;
  set({ mode: "trial", voice, noChannels: [CAT] });
  await wait(2);
  set({ mode: "trial" });
  await wait(2);
  assert.equal(voiceOf(A), 17);
  // Lên mốc trong voice: chúc mừng ngay tại kênh voice.
  const target = store.get(GUILD, A).total + 5;
  set({ mode: "live", voice, rewards: [{ roleId: R.bronze, points: target }] });
  members.get(A).roles.cache.clear();
  await wait(2);
  assert.deepEqual(roles(A), [R.bronze]);
  assert.deepEqual(room.sent, [`<@${A}> đã đặt chân đến <@&${R.bronze}>`]);
  assert.match(
    (await run(interaction("xem"))).embeds[0].data.description,
    /từ voice: \*\*22\*\*/,
  );
  // Gỡ điểm voice trả tổng về như cũ.
  assert.ok(store.daily(GUILD, 7).rows.some((row) => row.voice > 0));
  assert.equal(backend.clearVoicePoints(GUILD, ADMIN), 2);
  assert.deepEqual([store.get(GUILD, A).total, voiceOf(A)], [start, 0]);
  assert.throws(() => set({ voice: { ...voice, minutes: 0 } }), /phút voice/);

  {
    // ---- Reset và khôi phục ------------------------------------------------------
    const totals = () =>
      Object.fromEntries(
        store
          .rows(GUILD)
          .flatMap((r) => (r.total ? [[r.userId, r.total]] : [])),
      );
    const today = () =>
      store.daily(GUILD, 7).rows.reduce((sum, row) => sum + row.people, 0);
    store.earnVoice(GUILD, A, 5, 12);
    const [full, rowsBefore, imported, people, undoAt] = [
      totals(),
      store.rows(GUILD),
      store.summary(GUILD).lastImport,
      today(),
      store.backupAt(GUILD),
    ];
    const held = roles(A);
    assert.throws(() => backend.resetChatPoints(GUILD, {}, ADMIN), /lý do/);
    assert.throws(
      () => backend.resetChatPoints(GUILD, { note: "x".repeat(201) }, ADMIN),
      /200/,
    );
    assert.deepEqual(totals(), full);
    const done = backend.resetChatPoints(GUILD, { note: " mùa  mới " }, ADMIN);
    assert.deepEqual(totals(), {});
    assert.equal(store.summary(GUILD).lastImport, null);
    assert.deepEqual(roles(A), held, "role đã nhận vẫn giữ");
    assert.throws(() => backend.undoTatsuImport(GUILD, ADMIN), /hoàn tác/);
    assert.throws(
      () => backend.resetChatPoints(GUILD, { note: "lại" }, ADMIN),
      /không có gì để reset/,
    );
    const [entry] = store.history(GUILD, { limit: 1 });
    assert.deepEqual(
      [entry.action, entry.delta, entry.note, entry.adminId],
      ["reset", -done.total, "mùa mới", ADMIN],
    );
    // Trần voice trong ngày không mở lại, người đã cộng hôm nay không bị đếm hai lần.
    const more = store.earnVoice(GUILD, A, 50, 12).gained;
    assert.ok(more < 12);
    store.earn(GUILD, A, 7);
    store.earn(GUILD, "299999999999999999", 9);
    assert.equal(today(), people + 1);
    const { rows: list } = await backend.listPointSnapshots(GUILD);
    assert.deepEqual(
      [list.length, list[0].kind, list[0].note, list[0].total, list[0].canAdd],
      [1, "reset", "mùa mới", done.total, true],
    );
    assert.equal("data" in list[0], false);
    const seen = await backend.getPointSnapshot(GUILD, done.id);
    assert.equal(seen.rows[0].total, Math.max(...Object.values(full)));
    assert.equal(seen.now.total, more + 16);
    await assert.rejects(backend.getPointSnapshot(GUILD, 999), /bản lưu/);
    await assert.rejects(backend.getPointSnapshot("1".repeat(18), done.id));
    const file = await backend.exportPointSnapshot(GUILD, done.id);
    assert.match(file.name, /^diem-chat-\d{4}-\d\d-\d\d-ban-1\.csv$/);
    assert.equal(
      file.data.trim().split("\r\n").length,
      Object.keys(full).length + 1,
    );
    assert.ok(file.data.includes(`"=""${A}"""`));
    // Khôi phục kèm điểm mới có.
    const restore = (id, input) =>
      backend.restoreChatPoints(GUILD, id, input, ADMIN);
    assert.throws(() => restore(done.id, { add: true }), /lý do/);
    restore(done.id, { add: true, note: "reset nhầm" });
    assert.equal(totals()[A], full[A] + more + 7);
    assert.equal(totals()["299999999999999999"], 9);
    assert.equal(totals()[B], full[B]);
    assert.deepEqual(store.summary(GUILD).lastImport, imported);
    assert.equal(store.backupAt(GUILD), undoAt);
    // Cộng gộp lần hai sẽ tính trùng nên bị chặn; trả về nguyên bản thì được.
    assert.throws(
      () => restore(done.id, { add: true, note: "x" }),
      /không cộng gộp/,
    );
    restore(done.id, { note: "đúng bản cũ" });
    assert.deepEqual(totals(), full);
    assert.deepEqual(
      store.rows(GUILD).find((r) => r.userId === B),
      rowsBefore.find((r) => r.userId === B),
    );
    // Khôi phục cũng lưu bản trước đó nên đảo lại được.
    const [latest] = (await backend.listPointSnapshots(GUILD)).rows;
    assert.deepEqual([latest.kind, latest.canAdd], ["restore", false]);
    restore(latest.id, { note: "đổi ý" });
    assert.equal(totals()[A], full[A] + more + 7);
    assert.equal(totals()["299999999999999999"], 9);
  }
  console.log("chat points tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
