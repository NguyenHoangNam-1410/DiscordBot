"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { Constants, MessageType, PermissionFlagsBits } = require("discord.js");
const { db } = require("../src/db");
const {
  createBoosterStore,
  normalizeConfig,
  renderTemplate,
  tierOf,
  levelOf,
  LEVEL_GRACE_MS,
} = require("../src/booster/store");
const { createBoosterService, parseColors } = require("../src/booster/service");
const boosterCommand = require("../src/commands/booster");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const A = "200000000000000002"; // đang boost
const B = "200000000000000003"; // đang boost
const C = "200000000000000004"; // không boost
const CH = { thanks: "300000000000000001", loss: "300000000000000002" };
const R = {
  bot: "400000000000000001",
  anchor: "400000000000000002",
  mod: "400000000000000003",
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 19, 3, 0);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function world({
  features = ["ROLE_ICONS", "ENHANCED_ROLE_COLORS"],
  count = 9,
} = {}) {
  const sent = { channel: [], dm: [] };
  const roles = new Map();
  let nextRole = 500;
  const makeRole = (id, name, position, extra = {}) => {
    const role = {
      id,
      name,
      position,
      managed: false,
      color: 0,
      colors: { primaryColor: 0, secondaryColor: null, tertiaryColor: null },
      permissions: { has: () => false },
      unicodeEmoji: null,
      iconURL: () => null,
      edits: [],
      ...extra,
      async edit(body) {
        role.edits.push(body);
        if (body.name !== undefined) role.name = body.name;
        if (body.colors) role.colors = { ...body.colors };
        if (body.unicodeEmoji !== undefined)
          role.unicodeEmoji = body.unicodeEmoji;
        return role;
      },
      async setPosition(position) {
        role.movedTo = position;
        return role;
      },
      async delete() {
        roles.delete(role.id);
        role.deleted = true;
      },
    };
    roles.set(id, role);
    return role;
  };
  makeRole(GUILD, "@everyone", 0);
  makeRole(R.mod, "Mod", 3);
  makeRole(R.anchor, "Mốc màu", 5);
  const botRole = makeRole(R.bot, "Bot", 8, { managed: true });
  const channel = (id) => ({
    id,
    name: id === CH.thanks ? "cam-on" : "thong-bao",
    type: 0,
    isTextBased: () => true,
    async send(payload) {
      sent.channel.push({ id, ...payload });
    },
  });
  const channels = new Map([CH.thanks, CH.loss].map((id) => [id, channel(id)]));
  const members = new Map();
  const member = (id, since, extra = {}) => {
    const m = {
      id,
      displayName: "Người " + id.slice(-1),
      premiumSince: since ? new Date(since) : null,
      premiumSinceTimestamp: since || null,
      permissions: { has: () => id === ADMIN },
      user: {
        id,
        username: "u" + id.slice(-1),
        tag: "u" + id.slice(-1),
        displayAvatarURL: () => null,
        async send(payload) {
          if (extra.dmBlocked)
            throw Object.assign(new Error("Cannot send"), { code: 50007 });
          sent.dm.push({ id, ...payload });
        },
      },
      displayAvatarURL: () => null,
      roles: {
        cache: new Map(),
        async add(role) {
          m.roles.cache.set(role.id, role);
        },
      },
      ...extra,
    };
    members.set(id, m);
    return m;
  };
  const guild = {
    id: GUILD,
    name: "Server thử",
    features,
    premiumSubscriptionCount: count,
    premiumTier: tierOf(count),
    channels: { cache: channels },
    roles: {
      cache: roles,
      async create(body) {
        const role = makeRole(
          String(400000000000000000n + BigInt(nextRole++)),
          body.name,
          1,
        );
        role.created = body;
        if (body.colors) role.colors = { ...body.colors };
        if (body.unicodeEmoji) role.unicodeEmoji = body.unicodeEmoji;
        return role;
      },
    },
    members: {
      cache: members,
      me: {
        id: "bot",
        roles: { highest: botRole },
        permissions: {
          has: (flag) => flag === PermissionFlagsBits.ManageRoles,
        },
      },
      async fetch(id) {
        if (id === undefined) return members;
        if (id.user)
          return new Map(
            id.user
              .filter((u) => members.has(u))
              .map((u) => [u, members.get(u)]),
          );
        if (!members.has(id)) throw new Error("Unknown member");
        return members.get(id);
      },
    },
  };
  for (const m of [
    member(ADMIN, null),
    member(A, NOW - 40 * DAY),
    member(B, NOW - 3 * DAY),
    member(C, null),
  ])
    m.guild = guild;
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  return { guild, client, sent, members, roles, botRole };
}

function testStore() {
  assert.equal(tierOf(0), 0);
  assert.equal(tierOf(2), 1);
  assert.equal(tierOf(13), 2);
  assert.equal(tierOf(18), 3);
  assert.equal(
    renderTemplate("{user} {server} {count} {level} {name} {x}", {
      user: "<@1>",
      server: "S",
      count: 3,
      level: 1,
      name: "N",
    }),
    "<@1> S 3 1 N {x}",
  );
  const config = normalizeConfig({
    thanks: { enabled: true, channelId: CH.thanks, message: "  ", dm: true },
    roles: { enabled: true, graceHours: 48 },
  });
  assert.match(config.thanks.message, /\{user\}/, "mẫu trống dùng mặc định");
  assert.equal(config.roles.graceHours, 48);
  assert.equal(config.roles.cooldownSeconds, 60);
  assert.throws(
    () => normalizeConfig({ thanks: { enabled: true } }, { strict: true }),
    /Chọn kênh/,
  );
  assert.throws(
    () => normalizeConfig({ roles: { graceHours: 9999 } }, { strict: true }),
    /Thời gian ân hạn/,
  );
  assert.throws(
    () => normalizeConfig({ lossChannelId: "abc" }, { strict: true }),
    /Mã kênh/,
  );
  assert.deepEqual(parseColors("holographic").colors, {
    primaryColor: Constants.HolographicStyle.Primary,
    secondaryColor: Constants.HolographicStyle.Secondary,
    tertiaryColor: Constants.HolographicStyle.Tertiary,
  });
  assert.deepEqual(parseColors("gradient", "#ff0000", "00ff00").colors, {
    primaryColor: 0xff0000,
    secondaryColor: 0x00ff00,
    tertiaryColor: null,
  });
  assert.equal(parseColors("solid", "#123456").colors.secondaryColor, null);
  assert.throws(() => parseColors("solid", "red"), /mã hex/);
  assert.throws(() => parseColors("gradient", "#ffffff"), /màu phụ/);
}

async function testEvents() {
  let clock = NOW;
  const store = createBoosterStore(db, { now: () => clock });
  const w = world();
  const service = createBoosterService({
    store,
    now: () => clock,
    memberEvents: true,
  });
  store.setConfig(
    GUILD,
    {
      thanks: { enabled: true, channelId: CH.thanks, dm: true },
      lossChannelId: CH.loss,
      roles: { enabled: true },
    },
    ADMIN,
  );
  // Tin hệ thống boost → thư cảm ơn ở kênh + DM.
  const boostMessage = (userId) => ({
    guildId: GUILD,
    guild: w.guild,
    type: MessageType.GuildBoost,
    author: { id: userId },
    member: w.members.get(userId),
  });
  w.guild.premiumTier = 1; // Discord cập nhật Level sau tin boost
  await service.onMemberUpdate(
    { premiumSince: null, partial: false },
    { ...w.members.get(A), guild: w.guild },
  );
  assert.equal(await service.onSystemBoost(boostMessage(A)), true);
  await service.onSystemBoost({ ...boostMessage(A), content: "2" });
  assert.equal(w.sent.channel.length, 0, "chờ hết loạt boost");
  w.guild.premiumTier = 2;
  await service.flushAllThanks();
  assert.match(w.sent.channel[0].embeds[0].toJSON().description, /Level 2/);
  assert.equal(
    w.sent.channel[0].embeds[0].toJSON().footer.text,
    "Vừa boost 3 lượt",
  );
  const boostRows = () => store.events(GUILD, { types: ["boost"] });
  assert.deepEqual(
    boostRows().map((row) => [row.userId, row.source, row.boosts]),
    [[A, "system", 3]],
    "gộp loạt boost, bỏ dòng trùng của cập nhật thành viên",
  );
  assert.equal(w.sent.channel.length, 1);
  assert.equal(w.sent.channel[0].id, CH.thanks);
  assert.deepEqual(w.sent.channel[0].allowedMentions, { users: [A] });
  assert.match(w.sent.channel[0].embeds[0].toJSON().description, /Server thử/);
  assert.equal(w.sent.dm.length, 1);
  // Cùng người boost thêm (hoặc cập nhật thành viên tới sau): không cảm ơn lại trong 10 phút.
  await service.onSystemBoost(boostMessage(A));
  await service.onMemberUpdate(
    { premiumSince: null, partial: false },
    { ...w.members.get(A), guild: w.guild },
  );
  await service.flushAllThanks();
  assert.equal(w.sent.channel.length, 1, "không gửi trùng");
  assert.equal(
    store.boostCounts(GUILD).get(A).boosts,
    4,
    "đếm 4 lượt boost từ tin hệ thống",
  );
  // Tin thường không phải boost.
  assert.equal(
    await service.onSystemBoost({
      ...boostMessage(A),
      type: MessageType.Default,
    }),
    false,
  );
  // Người chặn DM: vẫn gửi ở kênh, không lỗi.
  w.members.get(B).user.send = async () => {
    throw Object.assign(new Error("blocked"), { code: 50007 });
  };
  await service.onSystemBoost(boostMessage(B));
  await service.flushAllThanks();
  assert.deepEqual(
    boostRows().map((row) => [row.userId, row.boosts]),
    [
      [B, 1],
      [A, 4],
    ],
  );
  assert.equal(w.sent.channel.length, 2);

  // Số boost giảm → báo mất boost, có cảnh báo tụt level.
  store.snapshot(GUILD, 9);
  clock += HOUR;
  const lost = await service.onGuildUpdate(
    { premiumSubscriptionCount: 9, premiumTier: 2 },
    { ...w.guild, premiumSubscriptionCount: 6, premiumTier: 2 },
  );
  assert.equal(lost, 3);
  const notice = w.sent.channel.at(-1);
  assert.equal(notice.id, CH.loss);
  assert.match(notice.content, /mất \*\*3\*\* boost/);
  assert.match(notice.content, /Cần thêm \*\*1\*\* boost để giữ Level 2/);
  assert.doesNotMatch(notice.content, /đã tụt/, "Discord còn giữ Level cũ");
  // Hết ân hạn: Discord hạ Level mà số boost không đổi.
  const before = w.sent.channel.length;
  await service.onGuildUpdate(
    { premiumSubscriptionCount: 6, premiumTier: 2 },
    { ...w.guild, premiumSubscriptionCount: 6, premiumTier: 1 },
  );
  assert.equal(w.sent.channel.length, before + 1);
  assert.match(
    w.sent.channel.at(-1).content,
    /đã tụt từ Level 2 xuống Level 1/,
  );
  assert.deepEqual(notice.allowedMentions, { parse: [] });
  assert.equal(
    await service.onGuildUpdate(
      { premiumSubscriptionCount: 6 },
      { ...w.guild, premiumSubscriptionCount: 7 },
    ),
    null,
    "tăng boost không báo",
  );
  assert.deepEqual(
    store.snapshots(GUILD).map((s) => s.count),
    [9, 6, 7],
  );
  // Ngừng boost (cần Server Members Intent).
  assert.equal(
    await service.onMemberUpdate(
      { premiumSince: new Date(NOW), partial: false },
      { ...w.members.get(B), premiumSince: null, guild: w.guild },
    ),
    "unboost",
  );
  const [ended] = store.events(GUILD, { types: ["unboost"] });
  assert.equal(ended.sinceAt, NOW, "ghi lúc bắt đầu boost");
  assert.match(w.sent.channel.at(-1).content, /đã ngừng boost/);
  assert.equal(
    await service.onMemberUpdate(
      { partial: true },
      { ...w.members.get(B), guild: w.guild },
    ),
    null,
    "thành viên cũ partial: bỏ qua",
  );
  // Gửi thử từ trang quản trị dù đang tắt thư cảm ơn.
  store.setConfig(
    GUILD,
    { thanks: { enabled: false, channelId: CH.thanks } },
    ADMIN,
  );
  const test = await service.sendThanks(w.guild, w.members.get(ADMIN), {
    test: true,
  });
  assert.equal(test.channel, true);
  assert.match(w.sent.channel.at(-1).embeds[0].toJSON().footer.text, /thử/);
  // Emoji server: ":tên:" đổi thành <:tên:ID>; emoji sẵn dạng <:tên:ID> và tên lạ giữ nguyên.
  w.guild.emojis = {
    cache: new Map([
      [
        "900000000000000001",
        {
          id: "900000000000000001",
          name: "sao",
          available: true,
          toString: () => "<:sao:900000000000000001>",
        },
      ],
    ]),
  };
  w.guild.emojis.cache.find = (fn) =>
    [...w.guild.emojis.cache.values()].find(fn);
  store.setConfig(
    GUILD,
    {
      thanks: {
        enabled: false,
        channelId: CH.thanks,
        message: "Cảm ơn :sao: <:cu:1> :la: {name}",
      },
    },
    ADMIN,
  );
  await service.sendThanks(w.guild, w.members.get(ADMIN), { test: true });
  assert.equal(
    w.sent.channel.at(-1).embeds[0].toJSON().description,
    `Cảm ơn <:sao:900000000000000001> <:cu:1> :la: ${w.members.get(ADMIN).displayName}`,
  );
}

async function testRoles() {
  let clock = NOW;
  db.exec(
    "DELETE FROM booster_roles; DELETE FROM booster_events; DELETE FROM booster_snapshots",
  );
  const store = createBoosterStore(db, { now: () => clock });
  store.clearCache();
  const w = world();
  const downloads = [];
  const service = createBoosterService({
    store,
    now: () => clock,
    download: async (url) => {
      downloads.push(url);
      return PNG;
    },
    bannedWord: (guildId, text) => /cấm/.test(text),
  });
  service.attach({ ...w.client, on() {} });
  service.stop();
  const a = w.members.get(A);
  const c = w.members.get(C);
  store.setConfig(GUILD, { roles: { enabled: false } }, ADMIN);
  await assert.rejects(
    () => service.editRole(a, { name: "Hoa" }),
    /chưa bật role riêng/,
  );
  store.setConfig(
    GUILD,
    { roles: { enabled: true, anchorRoleId: R.anchor, cooldownSeconds: 60 } },
    ADMIN,
  );
  await assert.rejects(
    () => service.editRole(c, { name: "Hoa" }),
    /đang boost/,
  );
  await assert.rejects(() => service.editRole(a, { name: "từ cấm" }), /từ cấm/);
  await assert.rejects(() => service.editRole(a, { name: "mod" }), /trùng tên/);
  await assert.rejects(
    () => service.editRole(a, { name: "@everyone" }),
    /mention/,
  );

  // Tạo role: không quyền, đặt ngay dưới role mốc, gắn cho người boost.
  const created = await service.editRole(a, { name: "Hoa Anh Đào" });
  assert.equal(created.created, true);
  const role = created.role;
  assert.deepEqual(role.created.permissions, []);
  assert.equal(role.created.mentionable, false);
  assert.equal(role.movedTo, 4, "ngay dưới role mốc (vị trí 5)");
  assert.ok(a.roles.cache.has(role.id));
  assert.equal(store.customRole(GUILD, A).roleId, role.id);

  // Thời gian chờ giữa 2 lần sửa.
  await assert.rejects(
    () =>
      service.editRole(a, { colors: { mode: "solid", primary: "#ff66cc" } }),
    /Thử lại sau 60 giây/,
  );
  clock += 61_000;
  await service.editRole(a, {
    colors: { mode: "gradient", primary: "#ff66cc", secondary: "#6600ff" },
  });
  assert.deepEqual(role.colors, {
    primaryColor: 0xff66cc,
    secondaryColor: 0x6600ff,
    tertiaryColor: null,
  });
  clock += 61_000;
  await service.editRole(a, { colors: { mode: "holographic" } });
  assert.equal(role.colors.tertiaryColor, Constants.HolographicStyle.Tertiary);
  clock += 61_000;
  await service.editRole(a, { icon: { emoji: "🌸" } });
  assert.equal(role.unicodeEmoji, "🌸");
  clock += 61_000;
  await assert.rejects(
    () => service.editRole(a, { icon: { emoji: "hoa" } }),
    /1 emoji/,
  );
  await assert.rejects(
    () =>
      service.editRole(a, {
        icon: { attachment: { contentType: "image/gif", size: 10, url: "x" } },
      }),
    /PNG, JPG hoặc WebP/,
  );
  await assert.rejects(
    () =>
      service.editRole(a, {
        icon: {
          attachment: { contentType: "image/png", size: 300 * 1024, url: "x" },
        },
      }),
    /256 KB/,
  );
  await service.editRole(a, {
    icon: {
      attachment: {
        contentType: "image/png",
        size: PNG.length,
        url: "https://cdn/x.png",
      },
    },
  });
  assert.match(role.edits.at(-1).icon, /^data:image\/png;base64,/);
  assert.equal(role.edits.at(-1).unicodeEmoji, null);

  // Duyệt icon: lưu chờ, admin duyệt mới áp dụng.
  store.setConfig(
    GUILD,
    {
      roles: {
        enabled: true,
        anchorRoleId: R.anchor,
        cooldownSeconds: 0,
        approveIcons: true,
      },
    },
    ADMIN,
  );
  const edits = role.edits.length;
  const pending = await service.editRole(a, {
    icon: {
      attachment: {
        contentType: "image/png",
        size: PNG.length,
        url: "https://cdn/y.png",
      },
    },
  });
  assert.equal(pending.pendingIcon, true);
  assert.equal(role.edits.length, edits, "chưa sửa icon trước khi duyệt");
  assert.deepEqual(store.pendingIcon(GUILD, A).data, PNG);
  await service.reviewIcon(w.guild, A, true);
  assert.match(role.edits.at(-1).icon, /^data:image\/png/);
  assert.equal(store.pendingIcon(GUILD, A), null);
  await assert.rejects(
    () => service.reviewIcon(w.guild, A, false),
    /Không có icon/,
  );

  // Server chưa có tính năng màu nâng cao / icon.
  const plain = world({ features: [], count: 1 });
  const plainService = createBoosterService({ store, now: () => clock });
  const pa = plain.members.get(B);
  await assert.rejects(
    () =>
      plainService.editRole(pa, {
        colors: { mode: "gradient", primary: "#111111", secondary: "#222222" },
      }),
    /màu role nâng cao/,
  );
  await assert.rejects(
    () => plainService.editRole(pa, { icon: { emoji: "🌸" } }),
    /Level 2/,
  );
  // Bot không có Manage Roles.
  plain.guild.members.me.permissions.has = () => false;
  await assert.rejects(
    () => plainService.editRole(pa, { name: "abc" }),
    /Manage Roles/,
  );

  // Ngừng boost: đánh dấu, hết ân hạn thì xóa role.
  store.setConfig(GUILD, { roles: { enabled: true, graceHours: 24 } }, ADMIN);
  a.premiumSince = null;
  a.premiumSinceTimestamp = null;
  await service.sweep();
  assert.equal(store.customRole(GUILD, A).lostAt, clock);
  const report = await service.report(w.guild);
  const lostRow = report.boosters.find((b) => b.id === A);
  assert.equal(lostRow.boosting, false);
  assert.equal(lostRow.roleRemovalAt, clock + DAY);
  clock += 23 * HOUR;
  await service.sweep();
  assert.ok(!role.deleted, "còn trong ân hạn");
  // Boost lại trong ân hạn → giữ role.
  a.premiumSince = new Date(clock);
  await service.sweep();
  assert.equal(store.customRole(GUILD, A).lostAt, null);
  a.premiumSince = null;
  await service.sweep();
  clock += 25 * HOUR;
  assert.equal((await service.sweep()).removed, 1);
  assert.ok(role.deleted);
  assert.equal(store.customRole(GUILD, A), null);

  // Tự xóa role riêng.
  const b = w.members.get(B);
  store.setConfig(
    GUILD,
    { roles: { enabled: true, cooldownSeconds: 0 } },
    ADMIN,
  );
  const own = await service.editRole(b, { name: "Bầu trời" });
  assert.equal(
    own.role.movedTo,
    7,
    "không có role mốc: ngay dưới role của bot (vị trí 8)",
  );
  await service.deleteOwnRole(b);
  assert.ok(own.role.deleted);
  await assert.rejects(() => service.deleteOwnRole(b), /chưa có role/);
  return { service, w, store, setClock: (v) => (clock = v) };
}

async function testReport() {
  let clock = NOW;
  db.exec(
    "DELETE FROM booster_roles; DELETE FROM booster_events; DELETE FROM booster_snapshots",
  );
  const store = createBoosterStore(db, { now: () => clock });
  const w = world({ count: 16 });
  const service = createBoosterService({
    store,
    now: () => clock,
    memberEvents: true,
  });
  store.snapshot(GUILD, 15, { at: NOW - 5 * DAY });
  store.snapshot(GUILD, 16, { at: NOW - 2 * DAY });
  const report = await service.report(w.guild, { days: 30 });
  assert.equal(report.count, 16);
  assert.equal(report.tier, 3);
  assert.equal(report.margin, 2, "dư 2 so với mốc 14");
  assert.equal(report.toNext, null);
  assert.equal(report.boosterCount, 2);
  assert.equal(report.complete, true);
  assert.deepEqual(
    report.boosters.map((b) => b.id),
    [A, B],
    "boost lâu nhất trước",
  );
  const points = report.series.points;
  assert.equal(points.length, 30);
  assert.equal(points.at(-1).count, 16);
  assert.equal(points.at(-1).estimated, false);
  assert.equal(points.at(-4).count, 15);
  // Trước ảnh chụp đầu tiên: ước tính bằng số người đang boost (A boost từ 40 ngày trước).
  assert.equal(points[0].estimated, true);
  assert.equal(points[0].count, 1);
  // Còn 12 boost mà Discord vẫn giữ Level 3: báo thiếu 2, không ra số âm.
  store.snapshot(GUILD, 12, { at: NOW - HOUR });
  const held = service.status(
    { ...w.guild, premiumSubscriptionCount: 12, premiumTier: 3 },
    null,
  );
  assert.equal(held.margin, null);
  assert.equal(held.short, 2);
  assert.equal(held.earned, 2);
  assert.equal(held.dropAt, NOW - HOUR + LEVEL_GRACE_MS);
  assert.deepEqual(levelOf(7, 1), {
    count: 7,
    tier: 2,
    earned: 2,
    short: 0,
    margin: 0,
    toNext: 7,
  });
  assert.equal(levelOf(0, 0).toNext, 2);
  store.snapshot(GUILD, 16, { at: NOW });
  const all = await service.report(w.guild, { days: null });
  assert.ok(all.series.points.length >= 40);
  const status = service.status(w.guild, w.members.get(A));
  assert.equal(status.margin, 2);
  assert.equal(status.since, NOW - 40 * DAY);
  // Không có Server Members Intent: danh sách chỉ từ cache, đánh dấu chưa đủ.
  const partial = createBoosterService({
    store,
    now: () => clock,
    memberEvents: false,
  });
  assert.equal((await partial.report(w.guild)).complete, false);
}

async function testCommand() {
  db.exec("DELETE FROM booster_roles");
  const store = createBoosterStore(db);
  const w = world();
  const service = createBoosterService({ store });
  store.setConfig(
    GUILD,
    { roles: { enabled: true, cooldownSeconds: 0 } },
    ADMIN,
  );
  const replies = [];
  const interaction = (userId, group, sub, options = {}) => ({
    guild: w.guild,
    guildId: GUILD,
    user: { id: userId },
    member: w.members.get(userId),
    deferred: false,
    replied: false,
    options: {
      getSubcommandGroup: () => group,
      getSubcommand: () => sub,
      getString: (name) => options[name] ?? null,
      getAttachment: (name) => options[name] ?? null,
      getBoolean: (name) => options[name] ?? null,
    },
    async reply(payload) {
      this.replied = true;
      replies.push(payload);
    },
    async deferReply() {
      this.deferred = true;
    },
    async editReply(payload) {
      replies.push(payload);
    },
  });
  await boosterCommand.execute(interaction(A, null, "thongtin"), { service });
  const embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.description, /\*\*9\*\* boost · \*\*Level 2\*\*/);
  assert.match(embed.description, /Dư \*\*2\*\*/);
  assert.match(embed.fields[0].value, /Đang boost từ <t:/);
  await boosterCommand.execute(interaction(A, "role", "ten", { ten: "Mây" }), {
    service,
  });
  assert.match(replies.at(-1).content, /Đã tạo role riêng/);
  await boosterCommand.execute(
    interaction(A, "role", "mau", { kieu: "solid" }),
    { service },
  );
  assert.match(replies.at(-1).content, /màu chính/);
  await boosterCommand.execute(
    interaction(A, "role", "mau", {
      kieu: "gradient",
      mau1: "#ff0000",
      mau2: "#0000ff",
    }),
    { service },
  );
  assert.match(replies.at(-1).content, /Đã cập nhật/);
  await boosterCommand.execute(interaction(A, "role", "icon", {}), { service });
  assert.match(replies.at(-1).content, /đúng 1 trong 3/);
  await boosterCommand.execute(
    interaction(C, "role", "ten", { ten: "Không" }),
    { service },
  );
  assert.match(replies.at(-1).content, /đang boost/);
  await boosterCommand.execute(interaction(A, "role", "xem"), { service });
  assert.match(replies.at(-1).content, /Gradient #ff0000 → #0000ff/);
  await boosterCommand.execute(interaction(A, "role", "xoa"), { service });
  assert.match(replies.at(-1).content, /Đã xóa/);
  const json = boosterCommand.data.toJSON();
  assert.equal(json.name, "booster");
}

async function testWeb() {
  db.exec("DELETE FROM booster_roles");
  const store = createBoosterStore(db);
  const w = world();
  const service = createBoosterService({ store, memberEvents: true });
  store.setConfig(
    GUILD,
    { roles: { enabled: true, cooldownSeconds: 0, approveIcons: true } },
    ADMIN,
  );
  await service.editRole(w.members.get(B), { name: "Sao" });
  store.setPendingIcon(GUILD, B, PNG, "image/png");
  w.guild.channels.cache.forEach((channel) => {
    channel.guildId = GUILD;
    channel.parentId = null;
    channel.rawPosition = 1;
    channel.permissionsFor = () => ({ has: () => true });
  });
  const backend = createAdminBackend(w.client, { db, booster: service });
  const view = await backend.getBooster(GUILD, 30);
  assert.equal(view.days, 30);
  assert.ok(view.channels.some((channel) => channel.id === CH.thanks));
  assert.ok(view.roles.find((role) => role.id === R.anchor).belowBot);
  assert.throws(
    () =>
      backend.setBooster(GUILD, { lossChannelId: "300000000000000099" }, ADMIN),
    /Kênh không thuộc/,
  );
  assert.throws(
    () => backend.setBooster(GUILD, { roles: { anchorRoleId: R.bot } }, ADMIN),
    /không hợp lệ|dưới role/,
  );

  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config.origin;
  try {
    assert.equal((await fetch(origin + "/admin/booster.js")).status, 200);
    assert.match(
      await (await fetch(origin + "/admin/")).text(),
      /data-tab="booster"/,
    );
    assert.equal((await fetch(origin + "/api/admin/booster")).status, 401);
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    const login = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const post = (path, body) =>
      fetch(origin + "/api/admin" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: cookie,
        },
        body: JSON.stringify(body),
      });
    let response = await fetch(origin + "/api/admin/booster?days=365", {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.days, 365);
    assert.equal(data.boosters.find((b) => b.id === B).role.pendingIcon, true);
    // Nhật ký: lọc theo loại, có tên thành viên, phân trang theo id.
    // Cách nhau 11 phút để không bị gộp thành một loạt.
    const start = Date.now() - 22 * 11 * 60_000;
    for (let i = 0; i < 22; i++)
      store.addEvent(GUILD, B, "boost", "system", start + i * 11 * 60_000);
    const eventsOf = async (query) =>
      (
        await fetch(origin + "/api/admin/booster/events" + query, {
          headers: { Cookie: cookie },
        })
      ).json();
    const first = await eventsOf("?type=boost");
    assert.equal(first.rows.length, 10);
    assert.equal(first.more, true);
    assert.equal(first.rows[0].person.name, w.members.get(B).displayName);
    const second = await eventsOf("?type=boost&before=" + first.rows.at(-1).id);
    assert.ok(second.rows.length >= 2);
    assert.ok(second.rows.every((row) => row.id < first.rows.at(-1).id));
    const roleEvents = (await eventsOf("?type=role")).rows;
    assert.ok(roleEvents.length);
    assert.ok(roleEvents.every((row) => row.type.startsWith("role_")));
    assert.equal(
      (await fetch(origin + "/api/admin/booster/events")).status,
      401,
    );
    response = await post("/booster", {
      config: {
        thanks: { enabled: true, channelId: CH.thanks },
        roles: { enabled: true, anchorRoleId: R.anchor },
      },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).config.roles.anchorRoleId, R.anchor);
    response = await post("/booster", {
      config: { thanks: { enabled: true } },
    });
    assert.equal(response.status, 400);
    response = await fetch(origin + `/api/admin/booster/icons/${B}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
    response = await post(`/booster/icons/${B}/approve`, {});
    assert.equal(response.status, 200);
    response = await post(`/booster/roles/${B}/remove`, {});
    assert.equal(response.status, 200);
    assert.equal(store.customRole(GUILD, B), null);
    response = await post("/booster/test", {});
    assert.equal(response.status, 200);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
}

// Database cũ chưa có cột since_at: tự thêm, dòng cũ suy ra từ lần bắt đầu boost bot đã thấy.
{
  const old = new (require("better-sqlite3"))(":memory:");
  old.exec(`CREATE TABLE game_settings (guild_id TEXT, setting_key TEXT, setting_value TEXT,
      updated_by TEXT, updated_at INTEGER, PRIMARY KEY (guild_id, setting_key));
    CREATE TABLE booster_events (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL,
      user_id TEXT, type TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL);
    INSERT INTO booster_events (guild_id,user_id,type,source,at) VALUES
      ('g','a','boost','member',100),('g','a','boost','system',150),('g','a','unboost','member',900),
      ('g','b','boost','system',200),('g','b','unboost','member',950);`);
  createBoosterStore(old);
  const store = createBoosterStore(old);
  assert.deepEqual(
    store
      .events("g", { types: ["unboost"] })
      .map((row) => [row.userId, row.sinceAt]),
    [
      ["b", null],
      ["a", 100],
    ],
  );
  assert.equal(store.events("g", { types: ["boost"] })[0].sinceAt, null);
  old.close();
}

(async () => {
  testStore();
  await testEvents();
  await testRoles();
  await testReport();
  await testCommand();
  await testWeb();
  console.log("booster tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
