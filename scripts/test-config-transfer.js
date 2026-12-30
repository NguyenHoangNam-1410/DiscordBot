"use strict";

process.env.DB_PATH = ":memory:";
process.env.OPENAI_API_KEY = "khoa-bi-mat";
const assert = require("node:assert/strict");
const { ChannelType, Collection } = require("discord.js");
const { db } = require("../src/db");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");
const { SECTIONS } = require("../src/configTransfer/service");
const describe = require("../src/adminAudit/describe");

const ADMIN = "200000000000000001";
const HELPER = "200000000000000002"; // vào được admin web nhưng không có Administrator
const sent = [];

// Hai server cùng tên role/kênh nhưng khác ID. n: chữ số phân biệt server.
function makeGuild(n, name) {
  const id = (group, k) => `${n}${group}000000000000000${k}`.padEnd(18, "0");
  const G = id(1, 0);
  const guild = { id: G, name, available: true, iconURL: () => null };
  const role = (k, label, more = {}) => ({
    id: id(4, k),
    name: label,
    position: k,
    color: 0,
    managed: false,
    permissions: { has: () => false },
    ...more,
  });
  const roles = [
    role(1, "Hỗ trợ"),
    role(2, "Thành viên"),
    role(3, "Chat nhiều"),
    role(4, "Đang mute"),
    role(5, "Quản lý"),
  ];
  const channel = (k, label, type, parentId = null) => {
    const item = {
      id: id(3, k),
      name: label,
      type,
      parentId,
      guildId: G,
      rawPosition: k,
      permissionsFor: () => ({ has: () => true }),
      send: async (payload) => {
        sent.push([item.id, payload]);
        return { id: `7${String(sent.length).padStart(17, "0")}` };
      },
      messages: {
        edit: async (message) => sent.push([item.id, "edit", message]),
        delete: async (message) => sent.push([item.id, "delete", message]),
      },
    };
    return item;
  };
  const { GuildCategory, GuildText, GuildVoice } = ChannelType;
  const channels = [
    channel(1, "CHUNG", GuildCategory),
    channel(2, "PHIẾU", GuildCategory),
    channel(3, "ĐÃ ĐÓNG", GuildCategory),
    channel(4, "chat", GuildText, id(3, 1)),
    channel(5, "casino", GuildText, id(3, 1)),
    channel(6, "log", GuildText, id(3, 2)),
    channel(7, "Tạo phòng", GuildVoice, id(3, 1)),
    channel(8, "bẫy", GuildText),
  ];
  const member = (userId, admin) => ({
    id: userId,
    displayName: admin ? "Nam" : "Linh",
    permissions: { has: () => admin },
    roles: { cache: new Map(admin ? [] : [[id(4, 5), {}]]) },
    user: { id: userId, username: "u", displayAvatarURL: () => null },
  });
  const members = new Map([
    [ADMIN, member(ADMIN, true)],
    [HELPER, member(HELPER, false)],
  ]);
  const emoji = {
    id: id(6, 1),
    name: "tim",
    available: true,
    toString: () => `<:tim:${id(6, 1)}>`,
  };
  Object.assign(guild, {
    roles: {
      everyone: { id: G },
      cache: new Collection(roles.map((item) => [item.id, item])),
    },
    channels: {
      cache: new Collection(channels.map((item) => [item.id, item])),
    },
    emojis: { cache: new Collection([[emoji.id, emoji]]) },
    members: {
      cache: members,
      me: {
        id: "900000000000000001",
        permissions: { has: () => true },
        roles: { highest: { position: 50 } },
      },
      fetch: async (query) =>
        query?.user
          ? new Map(query.user.map((key) => [key, members.get(key)]))
          : members.get(query),
    },
  });
  return { guild, id, role: (k) => id(4, k), channel: (k) => id(3, k), emoji };
}
const A = makeGuild(1, "Server Gốc");
const B = makeGuild(2, "Server Mới");
const client = {
  guilds: {
    cache: new Collection([
      [A.guild.id, A.guild],
      [B.guild.id, B.guild],
    ]),
  },
  users: { fetch: async () => null },
};
const backend = createAdminBackend(client, { db });
const keys = SECTIONS.map((section) => section.key);
const exportOf = async (side, list = keys, user = ADMIN) =>
  JSON.parse((await backend.exportConfig(side.guild.id, list, user)).data);
const stamps = (view, only = null) =>
  Object.fromEntries(
    view.sections
      .filter(
        (item) =>
          item.changes.length &&
          !item.error &&
          (!only || only.includes(item.key)),
      )
      .map((item) => [item.key, item.stamp]),
  );
const find = (view, key) => view.sections.find((item) => item.key === key);

async function fill() {
  const g = A.guild.id;
  backend.setBlocked(g, [A.channel(4)], ADMIN);
  await backend.setModeration(
    g,
    { muteRoleId: A.role(4), defaults: { mute: "3h", banDays: 1 } },
    ADMIN,
  );
  const automod = backend.getAutomod(g).config;
  backend.setAutomod(
    g,
    {
      ...automod,
      wordRules: [{ id: "1", name: "Cấm", enabled: true, list: ["xấu"] }],
      honeypot: {
        ...automod.honeypot,
        enabled: true,
        channelId: A.channel(8),
      },
      exemptRoles: [A.role(1)],
    },
    ADMIN,
  );
  const logs = backend.getLogs(g).config;
  backend.setLogs(
    g,
    { ...logs, mod: { enabled: true, channelId: A.channel(6) } },
    ADMIN,
  );
  backend.setCommands(
    g,
    {
      embed: {
        ...backend.getCommands(g).embed,
        auto: true,
        scope: "only",
        channels: [A.channel(1)],
      },
    },
    ADMIN,
  );
  backend.setGameConfigs(
    g,
    {
      changes: [
        { key: "CHANNELS_baucua", value: A.channel(5) },
        { key: "MAX_BET_baucua", value: "777" },
        { key: "CHATBOT_DAILY_LIMIT", value: "9" },
      ],
    },
    ADMIN,
  );
  const ticket = backend.getTickets(g).config;
  await backend.setTickets(
    g,
    {
      ...ticket,
      enabled: true,
      title: "Hỏi ở đây",
      channelId: A.channel(4),
      openCategoryId: A.channel(2),
      closedCategoryId: A.channel(3),
      roleIds: [A.role(1)],
      welcome: `Xem <#${A.channel(4)}> hoặc hỏi <@&${A.role(1)}> ${A.emoji}`,
    },
    ADMIN,
  );
  const gate = backend.getNewcomers(g).config;
  await backend.setNewcomers(
    g,
    {
      ...gate,
      verify: {
        ...gate.verify,
        channelId: A.channel(4),
        roleId: A.role(2),
        attempts: 5,
      },
    },
    ADMIN,
  );
  await backend.setTempVoice(
    g,
    {
      enabled: true,
      hubs: [
        {
          hubId: A.channel(7),
          categoryId: A.channel(1),
          name: "Phòng {user}",
          userLimit: 3,
        },
      ],
    },
    ADMIN,
  );
  backend.setChatPoints(
    g,
    {
      ...backend.getChatPoints(g).config,
      rewards: [{ roleId: A.role(3), points: 100 }],
      noChannels: [A.channel(5)],
    },
    ADMIN,
  );
  backend.setBooster(
    g,
    { thanks: { enabled: true, channelId: A.channel(4) }, roles: {} },
    ADMIN,
  );
  backend.setGiveawayConfig(
    g,
    { pingRoleId: A.role(2), announce: "Vào chơi!" },
    ADMIN,
  );
  await backend.saveReactionRole(
    g,
    null,
    {
      title: "Chọn game",
      description: "",
      mode: "multi",
      channelId: A.channel(4),
      items: [
        { emoji: String(A.emoji), roleId: A.role(2) },
        { emoji: "🎮", roleId: A.role(3) },
      ],
    },
    ADMIN,
  );
  await backend.setPermissions(
    g,
    {
      admin: { roles: [A.role(5)], above: false },
      "mod.mute": { roles: [A.role(1)], above: true },
    },
    ADMIN,
  );
}

async function testOtherGuild(file) {
  const b = B.guild.id;
  const before = await exportOf(B);
  const posted = sent.length;
  let view = await backend.previewConfig(b, { file }, ADMIN);
  assert.equal(view.sameGuild, false);
  assert.equal(view.name, "Server Gốc");
  assert.equal(view.sections.length, keys.length);
  assert.deepEqual(
    view.sections.filter((item) => item.error),
    [],
  );
  for (const ref of Object.values(view.refs))
    assert.equal(ref.status, "name", JSON.stringify(ref));
  assert.equal(find(view, "perms").careful, true);
  assert.match(find(view, "tickets").notes.join(), /trạng thái tắt/);
  assert.deepEqual(
    await exportOf(B).then((now) => now.sections),
    before.sections,
    "xem trước không ghi gì",
  );

  const { results, snapshotId } = await backend.applyConfig(
    b,
    { file, sections: stamps(view) },
    ADMIN,
  );
  assert.deepEqual(
    results.filter((item) => item.error),
    [],
  );
  assert.equal(sent.length, posted, "nhập cấu hình không đăng tin nào");
  assert.deepEqual(
    [...backend.listChannels(b).channels]
      .filter((item) => item.blocked)
      .map((item) => item.id),
    [B.channel(4)],
  );
  const mod = await backend.getModeration(b, ADMIN);
  assert.equal(mod.muteRoleId, B.role(4));
  assert.deepEqual(mod.defaults, { mute: "3h", banDays: 1 });
  assert.equal(backend.getAutomod(b).config.honeypot.channelId, B.channel(8));
  assert.deepEqual(backend.getLogs(b).config.mod, {
    enabled: true,
    channelId: B.channel(6),
  });
  const { values } = require("../src/webGames/gameConfigAdmin");
  assert.equal(values(b).CHANNELS_baucua, B.channel(5));
  assert.equal(Number(values(b).MAX_BET_baucua), 777);
  assert.equal(Number(values(b).CHATBOT_DAILY_LIMIT), 9);
  const ticket = backend.getTickets(b).config;
  assert.equal(ticket.enabled, false, "phiếu nhập ở trạng thái tắt");
  assert.equal(ticket.openCategoryId, B.channel(2));
  assert.equal(
    ticket.welcome,
    `Xem <#${B.channel(4)}> hoặc hỏi <@&${B.role(1)}> ${B.emoji}`,
  );
  assert.equal(backend.getNewcomers(b).config.verify.roleId, B.role(2));
  assert.equal(backend.getTempVoice(b).config.hubs[0].hubId, B.channel(7));
  assert.deepEqual(backend.getChatPoints(b).config.rewards, [
    { roleId: B.role(3), points: 100 },
  ]);
  const [panel] = backend.getReactionRoles(b).panels;
  assert.equal(panel.draft, true);
  assert.deepEqual(panel.items, [
    { emoji: String(B.emoji), roleId: B.role(2) },
    { emoji: "🎮", roleId: B.role(3) },
  ]);
  const granted = await backend.listPermissions(b, ADMIN);
  assert.deepEqual(granted.grants["mod.mute"], [B.role(1)]);
  assert.deepEqual(granted.above, ["mod.mute"]);

  // Nhập lại lần nữa: không còn gì để đổi, không sinh thêm nháp.
  view = await backend.previewConfig(b, { file }, ADMIN);
  assert.deepEqual(stamps(view), {});
  await assert.rejects(
    backend.applyConfig(
      b,
      { file, sections: { rr: find(view, "rr").stamp } },
      ADMIN,
    ),
    /không có gì thay đổi/,
  );

  // Khôi phục: về đúng như trước khi nhập, nháp vừa tạo bị xóa.
  view = await backend.previewConfig(b, { snapshotId }, ADMIN);
  assert.equal(view.restoring, true);
  const undone = await backend.applyConfig(
    b,
    { snapshotId, sections: stamps(view) },
    ADMIN,
  );
  assert.deepEqual(
    undone.results.filter((item) => item.error),
    [],
  );
  assert.deepEqual((await exportOf(B)).sections, before.sections);
  // Khôi phục cũng khôi phục ngược lại được.
  view = await backend.previewConfig(
    b,
    { snapshotId: undone.snapshotId },
    ADMIN,
  );
  assert.equal(find(view, "rr").changes[0].added.length, 1);
  const { snapshots } = await backend.getTransfer(b);
  assert.equal(snapshots.length, 2);
  assert.match(snapshots[1].source, /Nhập từ Server Gốc/);
  assert.equal(snapshots[0].person.name, "Nam");
  const history = await backend.getAudit(b, { section: "transfer" });
  assert.equal(history.rows.length, 2);
  assert.equal(history.rows[0].action, "khôi phục cấu hình");
  // Server khác không đọc được bản sao lưu này.
  await assert.rejects(
    backend.previewConfig(A.guild.id, { snapshotId }, ADMIN),
    { httpStatus: 404 },
  );
}

async function testMatching(file) {
  const b = B.guild.id;
  const { cache } = B.guild.roles;
  const helper = cache.get(B.role(1));
  // Không còn role cùng tên: giữ như đang dùng, không mở quyền cho mọi người.
  helper.name = "Tên khác";
  await backend.setPermissions(b, { "mod.mute": [B.role(5)] }, ADMIN);
  let view = await backend.previewConfig(b, { file }, ADMIN);
  assert.equal(view.refs[A.role(1)].status, "none");
  assert.match(find(view, "perms").notes.join(), /giữ như đang dùng/);
  await backend.applyConfig(
    b,
    { file, sections: stamps(view, ["perms"]) },
    ADMIN,
  );
  assert.deepEqual(
    (await backend.listPermissions(b, ADMIN)).grants["mod.mute"],
    [B.role(5)],
  );
  // Người dùng tự ghép.
  const choices = { [A.role(1)]: helper.id };
  view = await backend.previewConfig(b, { file, choices }, ADMIN);
  assert.equal(view.refs[A.role(1)].status, "manual");
  assert.deepEqual(find(view, "perms").changes[0].added, ["@Tên khác"]);
  // Bỏ qua, hoặc ghép bậy với ID không thuộc server.
  view = await backend.previewConfig(
    b,
    { file, choices: { [A.role(2)]: "", [A.role(1)]: "123" } },
    ADMIN,
  );
  assert.equal(view.refs[A.role(2)].status, "skip");
  assert.equal(view.refs[A.role(1)].status, "none");
  // Trùng tên: không tự đoán.
  cache.get(B.role(5)).name = "Hỗ trợ";
  helper.name = "Hỗ trợ";
  view = await backend.previewConfig(b, { file }, ADMIN);
  assert.equal(view.refs[A.role(1)].status, "many");
  cache.get(B.role(5)).name = "Quản lý";
  // Kênh trùng tên thì ưu tiên kênh cùng danh mục.
  const chat = B.guild.channels.cache.get(B.channel(5));
  chat.name = "chat";
  chat.parentId = null;
  view = await backend.previewConfig(b, { file }, ADMIN);
  assert.equal(view.refs[A.channel(4)].match, B.channel(4));
  chat.name = "casino";
  chat.parentId = B.channel(1);

  // Cấu hình đổi sau khi xem trước: bắt xem lại.
  view = await backend.previewConfig(b, { file }, ADMIN);
  const sections = stamps(view, ["channels"]);
  assert.ok(sections.channels);
  backend.setBlocked(b, [B.channel(6)], ADMIN);
  await assert.rejects(backend.applyConfig(b, { file, sections }, ADMIN), {
    httpStatus: 409,
  });
  // Role thưởng có quyền quản trị thì bỏ mốc đó và nói lý do.
  cache.get(B.role(3)).permissions = { has: () => true };
  view = await backend.previewConfig(b, { file }, ADMIN);
  assert.match(find(view, "points").notes.join(), /Bỏ mốc 100 điểm/);
  cache.get(B.role(3)).permissions = { has: () => false };
}

// Tính năng đang chạy: vẫn chạy ở kênh cũ, chỉ sửa tin đang có.
async function testLive(file) {
  const a = A.guild.id;
  const edited = structuredClone(file);
  Object.assign(edited.sections.tickets, {
    enabled: false,
    channelId: A.channel(6),
    title: "Tiêu đề mới",
  });
  const view = await backend.previewConfig(a, { file: edited }, ADMIN);
  assert.equal(view.sameGuild, true);
  assert.deepEqual(
    find(view, "tickets").changes.map((change) => change.label),
    ["Tiêu đề"],
  );
  const from = sent.length;
  await backend.applyConfig(
    a,
    { file: edited, sections: stamps(view, ["tickets"]) },
    ADMIN,
  );
  assert.deepEqual(
    sent.slice(from).map((row) => [row[0], row[1]]),
    [[A.channel(4), "edit"]],
  );
  assert.equal(backend.getTickets(a).config.enabled, true);
}

async function testBroken(file) {
  const b = B.guild.id;
  for (const bad of [null, {}, { format: "x" }, { ...file, version: 2 }])
    await assert.rejects(backend.previewConfig(b, { file: bad }, ADMIN), {
      httpStatus: 400,
    });
  // Dữ liệu bị sửa tay lung tung: không được ném lỗi hệ thống hay ghi gì.
  const junk = [null, 5, "x", [], {}, { a: 1 }, [null, 1, { b: [] }]];
  const spoil = (value, item) =>
    Array.isArray(value)
      ? item
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value).map((key) => [key, item]))
        : item;
  const before = (await exportOf(B)).sections;
  for (const item of junk) {
    const sections = Object.fromEntries(
      keys.map((key) => [key, spoil(file.sections[key], item)]),
    );
    const deep = Object.fromEntries(
      keys.map((key) => [
        key,
        Object.fromEntries(
          Object.entries(file.sections[key]).map(([name, value]) => [
            name,
            spoil(value, item),
          ]),
        ),
      ]),
    );
    for (const content of [sections, deep]) {
      const view = await backend.previewConfig(
        b,
        { file: { ...file, sections: content, refs: item } },
        ADMIN,
      );
      assert.equal(view.sections.length, keys.length);
      // Thiếu dữ liệu thì không được xóa quyền đang có.
      if (!item || typeof item !== "object")
        assert.deepEqual(find(view, "perms").changes, []);
    }
  }
  assert.deepEqual((await exportOf(B)).sections, before);
}

async function testWeb(file) {
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async () => true },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (config.origin = `http://127.0.0.1:${web.server.address().port}`);
  const url = origin + "/api/admin/transfer";
  const login = async (userId) => {
    const ticket = web
      .issueAdminTicket(B.guild.id, userId)
      .split("#ticket=")[1];
    const response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    return {
      Cookie: response.headers.get("set-cookie").split(";")[0],
      "Content-Type": "application/json",
      Origin: origin,
    };
  };
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url + "/export?sections=mod")).status, 401);
    const headers = await login(ADMIN);
    const list = await (await fetch(url, { headers })).json();
    assert.equal(list.sections.length, keys.length);
    const got = await fetch(url + "/export?sections=mod,logs,sai", { headers });
    assert.match(
      got.headers.get("content-disposition"),
      /filename="cau-hinh-server-moi-\d{4}-\d\d-\d\d\.json"/,
    );
    assert.deepEqual(Object.keys((await got.json()).sections), ["mod", "logs"]);
    assert.equal((await fetch(url + "/export", { headers })).status, 400);
    const post = async (path, input, as = headers) => {
      const response = await fetch(url + path, {
        method: "POST",
        headers: as,
        body: JSON.stringify(input),
      });
      return [response.status, await response.json()];
    };
    // Không có Administrator: xem được nhưng không nhập được phân quyền và role mute.
    const helper = await login(HELPER);
    let [status, view] = await post("/preview", { file }, helper);
    assert.equal(status, 200);
    for (const key of ["perms", "mod"])
      assert.match(find(view, key).error, /Administrator/);
    [status] = await post("/apply", { file, sections: { perms: "x" } }, helper);
    assert.equal(status, 400);
    [status] = await post("/preview", { file: { pad: "x".repeat(1100000) } });
    assert.equal(status, 413);
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  await fill();
  const file = await exportOf(A);
  assert.deepEqual(Object.keys(file.sections).sort(), [...keys].sort());
  const text = JSON.stringify(file);
  assert.equal(text.includes("khoa-bi-mat"), false);
  assert.deepEqual(file.refs[A.channel(4)], {
    kind: "text",
    name: "chat",
    parent: "CHUNG",
  });
  for (const key of keys)
    if (!["games", "chatbot"].includes(key))
      assert.ok(describe.SECTIONS[key], key);
  await testOtherGuild(file);
  await testMatching(file);
  await testLive(file);
  await testBroken(file);
  await testWeb(file);
  console.log("config transfer tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
