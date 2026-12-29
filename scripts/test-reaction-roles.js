"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { ChannelType, Events, PermissionFlagsBits } = require("discord.js");
const { db } = require("../src/db");
const permissions = require("../src/services/permissionService");
const { createReactionRoles } = require("../src/reactionRoles/service");
const { createReactionRoleStore } = require("../src/reactionRoles/store");
const { emojiKey } = require("../src/utils/emoji");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const U1 = "200000000000000011";
const U2 = "200000000000000012";
const CH = { a: "300000000000000001", b: "300000000000000002" };
const R = {
  red: "400000000000000001",
  blue: "400000000000000002",
  green: "400000000000000003",
  mod: "400000000000000004",
  staff: "400000000000000005",
  high: "400000000000000006",
};
const TIM = "600000000000000001";
const unknown = (code) => Object.assign(new Error("Unknown"), { code });

function world() {
  const calls = [];
  const denied = new Set();
  const muted = new Set();
  const role = (id, name, position, flags = []) => [
    id,
    {
      id,
      name,
      position,
      managed: false,
      color: 0,
      permissions: {
        has: (flag) => flags.some((f) => PermissionFlagsBits[f] === flag),
      },
    },
  ];
  const messages = new Map();
  let next = 0;
  const channel = (id, name) => [
    id,
    {
      id,
      name,
      type: ChannelType.GuildText,
      guildId: GUILD,
      parentId: null,
      rawPosition: 0,
      permissionsFor: () => ({ has: (flag) => !denied.has(flag) }),
      async send(payload) {
        const message = {
          id: "50000000000000000" + ++next,
          payload,
          reactions: { cache: new Map() },
          async react(emoji) {
            if (emoji === "💥") throw unknown(10014);
            calls.push(["react", emoji]);
            const key = emojiKey(emoji);
            message.reactions.cache.set(key, {
              me: true,
              emoji: /^\d+$/.test(key) ? { id: key } : { id: null, name: key },
            });
          },
        };
        messages.set(message.id, message);
        calls.push(["send", id]);
        return message;
      },
      messages: {
        async edit(messageId, payload) {
          const message = messages.get(messageId);
          if (!message) throw unknown(10008);
          message.payload = payload;
          calls.push(["edit", messageId]);
          return message;
        },
        async delete(messageId) {
          if (!messages.delete(messageId)) throw unknown(10008);
          calls.push(["delete", messageId]);
        },
      },
    },
  ];
  const emoji = {
    id: TIM,
    name: "tim",
    available: true,
    toString: () => `<:tim:${TIM}>`,
  };
  const emojiCache = new Map([[TIM, emoji]]);
  emojiCache.find = (fn) => [...emojiCache.values()].find(fn);
  const members = new Map();
  const member = (id) => {
    const cache = new Map();
    const value = {
      id,
      user: { id, bot: false },
      roles: {
        cache,
        async add(roleId) {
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
  };
  member(U1);
  member(U2);
  const guild = {
    id: GUILD,
    name: "Server thử",
    channels: { cache: new Map([channel(CH.a, "a"), channel(CH.b, "b")]) },
    roles: {
      cache: new Map([
        role(R.red, "Đỏ", 1),
        role(R.blue, "Xanh", 2),
        role(R.green, "Lục", 3),
        role(R.mod, "Mod", 5, ["BanMembers"]),
        role(R.staff, "Trực", 4),
        role(R.high, "Cao", 50),
      ]),
    },
    emojis: { cache: emojiCache },
    members: {
      me: {
        id: "1",
        permissions: { has: (flag) => !denied.has(flag) },
        roles: { highest: { position: 10 } },
      },
      cache: members,
      fetch: async (input) => {
        const found = members.get(input?.user || input);
        if (!found) throw unknown(10007);
        return found;
      },
    },
  };
  const client = Object.assign(new EventEmitter(), {
    user: { id: "1" },
    guilds: { cache: new Map([[GUILD, guild]]) },
    channels: { cache: guild.channels.cache },
    users: { cache: new Map(), fetch: async () => null },
    rest: {
      async delete(route) {
        calls.push(["rest", decodeURIComponent(route)]);
        if (denied.has("rest")) throw new Error("Missing Permissions");
      },
    },
  });
  const service = createReactionRoles({
    db,
    isMuted: (_, userId) => muted.has(userId),
  });
  service.attach(client);
  const react = (messageId, userId, value, added = true) =>
    service.onReaction(
      {
        message: { id: messageId, guildId: GUILD },
        emoji: value === TIM ? { id: TIM, name: "tim" } : { name: value },
      },
      { id: userId },
      added,
    );
  const roles = (id) => [...members.get(id).roles.cache.keys()].sort();
  return {
    guild,
    client,
    service,
    calls,
    denied,
    muted,
    messages,
    members,
    react,
    roles,
  };
}
const base = {
  channelId: CH.a,
  title: "Chọn màu",
  description: "Bấm @everyone :tim:",
  color: "#ff0000",
  mode: "multi",
  items: [
    { emoji: "❤️", roleId: R.red },
    { emoji: ":tim:", roleId: R.blue },
  ],
};

async function testManage(w) {
  const { guild, service, calls, denied, messages } = w;
  const reject = (extra, pattern) =>
    assert.rejects(service.save(guild, { ...base, ...extra }), pattern);
  const one = (emoji, roleId) => ({ items: [{ emoji, roleId }] });
  await reject({ title: " " }, /tiêu đề/);
  await reject({ items: [] }, /ít nhất 1/);
  await reject({ mode: "x" }, /không hợp lệ/);
  await reject(one("chữ", R.red), /không phải 1 emoji/);
  await reject(one("", R.red), /chưa chọn emoji/);
  await reject(one("<:la:600000000000000009>", R.red), /không thuộc server/);
  await reject(one("❤️", null), /chưa chọn role/);
  await reject(one("❤️", R.mod), /quyền quản trị/);
  await reject(one("❤️", R.high), /cao hơn bot/);
  // Role được cấp quyền trong bot, hoặc cao hơn role đó khi bật "mọi role cao hơn".
  permissions.setGrants(GUILD, { "mod.ban": [R.green] }, ADMIN, db);
  await reject(one("❤️", R.green), /quyền trong bot/);
  permissions.setGrants(
    GUILD,
    { "mod.ban": { roles: [R.green], above: true } },
    ADMIN,
    db,
  );
  await reject(one("❤️", R.staff), /quyền trong bot/);
  permissions.setGrants(GUILD, {}, ADMIN, db);
  const twice = (a, b) => ({ items: [a, b] });
  await reject(
    twice({ emoji: "❤️", roleId: R.red }, { emoji: "❤", roleId: R.blue }),
    /dùng 2 lần/,
  );
  await reject(
    twice({ emoji: "❤️", roleId: R.red }, { emoji: "💙", roleId: R.red }),
    /dùng 2 lần/,
  );
  denied.add(PermissionFlagsBits.AddReactions);
  await reject({}, /Add Reactions/);
  denied.clear();
  assert.equal(calls.length, 0, "lỗi thì không gửi gì");

  const { panel, warnings } = await service.save(guild, base);
  assert.deepEqual(warnings, []);
  assert.deepEqual(calls, [
    ["send", CH.a],
    ["react", "❤️"],
    ["react", `<:tim:${TIM}>`],
  ]);
  const { payload } = messages.get(panel.messageId);
  assert.equal(
    payload.embeds[0].description,
    `Bấm @\u200beveryone <:tim:${TIM}>\n\n❤️ → <@&${R.red}>\n<:tim:${TIM}> → <@&${R.blue}>`,
  );
  assert.deepEqual(payload.allowedMentions, { parse: [] });

  // Sửa: cùng tin, chỉ gắn emoji mới và gỡ emoji bỏ đi.
  calls.length = 0;
  const items = [
    { emoji: "❤️", roleId: R.red },
    { emoji: "💚", roleId: R.green },
  ];
  const edited = await service.save(guild, { ...base, items }, panel.id);
  assert.equal(edited.panel.messageId, panel.messageId);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["edit", "rest", "react"],
  );
  assert.match(calls[1][1], new RegExp(`reactions/tim:${TIM}$`));
  assert.equal(calls[2][1], "💚");

  // Banner: thêm, giữ nguyên khi sửa mục khác, thay hết ảnh cũ trên tin, rồi gỡ.
  assert.equal(edited.panel.banner, null);
  const image = Buffer.from(PNG, "base64");
  const put = async (extra) =>
    (await service.save(guild, { ...base, items, ...extra }, panel.id)).panel;
  const shown = () => messages.get(panel.messageId).payload;
  let withBanner = await put({ banner: PNG });
  assert.equal(withBanner.banner.type, "png");
  assert.ok(service.store.banner(panel.id).data.equals(image));
  assert.equal(shown().embeds[0].image.url, "attachment://banner.png");
  assert.deepEqual(shown().attachments, []);
  const { hash } = withBanner.banner;
  withBanner = await put({ title: "Tên mới" });
  assert.equal(withBanner.banner.hash, hash);
  assert.ok(shown().files[0].attachment.equals(image));
  assert.equal(
    createReactionRoleStore(db).byMessage(panel.messageId).banner.hash,
    hash,
  );
  await assert.rejects(put({ banner: "AAAA" }), /PNG, JPG/);
  assert.equal((await put({ banner: null })).banner, null);
  assert.equal(service.store.banner(panel.id), null);
  assert.equal(shown().files, undefined);
  assert.equal(shown().embeds[0].image, undefined);

  // Emoji Discord không nhận: vẫn lưu, báo cảnh báo.
  const broken = await service.save(
    guild,
    { ...base, items: [{ emoji: "💥", roleId: R.red }] },
    panel.id,
  );
  assert.match(broken.warnings[0], /💥/);

  // Khởi động lại bot vẫn nhớ bảng; tin bị xóa trên Discord thì đăng lại được.
  assert.ok(createReactionRoleStore(db).byMessage(panel.messageId));
  messages.delete(panel.messageId);
  w.client.emit(Events.MessageDelete, { id: panel.messageId });
  assert.equal(service.store.get(GUILD, panel.id).messageId, null);
  const again = await service.save(
    guild,
    { ...base, channelId: CH.b },
    panel.id,
  );
  assert.equal(again.panel.id, panel.id);
  assert.equal(again.panel.channelId, CH.b);
  // Tin mất lúc bot tắt: phát hiện khi sửa và đăng lại.
  messages.delete(again.panel.messageId);
  const third = await service.save(guild, base, panel.id);
  assert.notEqual(third.panel.messageId, again.panel.messageId);

  await assert.rejects(service.save(guild, base, 999), { httpStatus: 404 });
  const both = await Promise.allSettled([
    service.save(guild, base, panel.id),
    service.save(guild, base, panel.id),
  ]);
  assert.equal(both.filter((r) => r.status === "rejected").length, 1);
  await service.remove(guild, panel.id);
  assert.equal(messages.has(third.panel.messageId), false);
  assert.equal(service.store.list(GUILD).length, 0);
}

async function testDraft(w) {
  const { guild, service, calls, messages } = w;
  const before = calls.length;
  const empty = { mode: "multi", items: [{ emoji: "", roleId: null }] };
  let { panel } = await service.saveDraft(guild, empty);
  assert.equal(panel.draft, true);
  assert.equal(panel.channelId, "");
  // Sửa tiếp nháp: giữ chữ đang gõ dở, giữ ảnh khi không gửi mục banner.
  const half = {
    ...base,
    title: "Đang soạn ",
    items: [{ emoji: ":tim:", roleId: null }],
  };
  await service.saveDraft(guild, { ...half, banner: PNG }, panel.id);
  panel = (await service.saveDraft(guild, half, panel.id)).panel;
  assert.equal(panel.title, "Đang soạn ");
  assert.deepEqual(panel.items, [{ emoji: ":tim:", roleId: null }]);
  assert.ok(panel.banner);
  assert.equal(service.store.list(GUILD).length, 1);
  assert.equal(calls.length, before, "lưu nháp không gọi Discord");
  await assert.rejects(
    service.saveDraft(guild, { ...base, title: "a".repeat(257) }),
    /Tiêu đề tối đa/,
  );
  await assert.rejects(service.saveDraft(guild, base, 999), {
    httpStatus: 404,
  });
  // Thiếu role thì không đăng được, nháp vẫn còn nguyên.
  await assert.rejects(service.save(guild, half, panel.id), /chưa chọn role/);
  assert.equal(service.store.get(GUILD, panel.id).draft, true);
  // Đăng: cùng bảng, hết là nháp, không lưu nháp đè lên bảng đang dùng.
  const live = (await service.save(guild, base, panel.id)).panel;
  assert.equal(live.id, panel.id);
  assert.equal(live.draft, false);
  assert.ok(messages.has(live.messageId));
  await assert.rejects(service.saveDraft(guild, base, live.id), /đang dùng/);
  await service.remove(guild, live.id);
  // Xóa nháp không gọi Discord.
  const other = (await service.saveDraft(guild, empty)).panel;
  const count = calls.length;
  await service.remove(guild, other.id);
  assert.equal(calls.length, count);
  assert.equal(service.store.list(GUILD).length, 0);
}

async function testReactions(w) {
  const { guild, service, calls, react, roles, muted, members, denied } = w;
  const multi = (await service.save(guild, base)).panel.messageId;
  await react(multi, U1, "❤"); // Discord có thể bỏ ký tự biến thể FE0F
  await react(multi, U1, TIM);
  assert.deepEqual(roles(U1), [R.red, R.blue]);
  await react(multi, U1, "❤️", false);
  assert.deepEqual(roles(U1), [R.blue]);
  await react(multi, U1, "🎉");
  assert.equal(react("999", U1, "❤️"), null, "tin khác bỏ qua");
  assert.equal(react(multi, "1", "❤️"), null, "emoji của chính bot");
  await react(multi, U1, TIM, false);

  const items = [...base.items, { emoji: "💚", roleId: R.green }];
  const single = (await service.save(guild, { ...base, mode: "single", items }))
    .panel.messageId;
  calls.length = 0;
  // Bấm nhanh 3 emoji: chỉ giữ role cuối.
  await Promise.all([
    react(single, U1, "❤️"),
    react(single, U1, TIM),
    react(single, U1, "💚"),
  ]);
  assert.deepEqual(roles(U1), [R.green]);
  assert.deepEqual(
    calls.map(([, route]) => route.split("/reactions/")[1]),
    [`❤️/${U1}`, `tim:${TIM}/${U1}`],
  );
  // Sự kiện gỡ do chính bot gây ra không làm gì; người dùng tự bỏ thì trả role.
  assert.equal(react(single, U1, "❤️", false), null);
  await react(single, U1, "💚", false);
  assert.deepEqual(roles(U1), []);
  await react(single, U1, "❤️");
  await react(single, U1, "❤️", false);
  assert.deepEqual(roles(U1), []);

  // Đang mute: không nhận role, emoji bị gỡ.
  muted.add(U2);
  calls.length = 0;
  await react(multi, U2, "❤️");
  assert.deepEqual(roles(U2), []);
  assert.equal(calls.length, 1);
  muted.clear();
  // Role được thêm quyền quản trị sau khi tạo bảng: ngừng cấp.
  const red = guild.roles.cache.get(R.red);
  const before = red.permissions;
  red.permissions = { has: () => true };
  await react(multi, U2, "❤️");
  assert.deepEqual(roles(U2), []);
  red.permissions = before;
  // Lỗi Discord không làm hỏng lần sau.
  members.get(U2).fail = true;
  denied.add("rest");
  await react(multi, U2, "❤️");
  members.get(U2).fail = false;
  denied.clear();
  await react(multi, U2, "❤️");
  assert.deepEqual(roles(U2), [R.red]);

  w.client.emit(Events.ChannelDelete, { id: CH.a });
  assert.equal(react(multi, U2, TIM), null);
}

async function testWeb(w) {
  const { client, service } = w;
  const backend = createAdminBackend(client, { db, reactionRole: service });
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (config.origin = `http://127.0.0.1:${web.server.address().port}`);
  const url = origin + "/api/admin/reaction-roles";
  try {
    for (const file of ["compose", "reactionrole"])
      assert.equal((await fetch(`${origin}/admin/${file}.js`)).status, 200);
    assert.equal((await fetch(url)).status, 401);
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    const login = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const headers = {
      Cookie: login.headers.get("set-cookie").split(";")[0],
      "Content-Type": "application/json",
      Origin: origin,
    };
    const post = async (path, input = {}) => {
      const response = await fetch(url + path, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
      return [response.status, await response.json()];
    };
    let view = await (await fetch(url, { headers })).json();
    assert.equal(view.panels.length, 2);
    assert.equal(view.panels[0].live, false);
    assert.match(view.roles.find((r) => r.id === R.mod).problem, /quản trị/);
    assert.equal(view.roles.find((r) => r.id === R.red).problem, null);
    let status;
    [status, view] = await post("", { ...base, title: "", asDraft: true });
    assert.equal(status, 200);
    assert.equal(view.panels[0].draft, true);
    assert.equal(view.panels[0].live, false);
    [status] = await post(`/${view.savedId}/delete`);
    assert.equal(status, 200);
    [status, view] = await post("", base);
    assert.equal(status, 200);
    const saved = view.panels.find((panel) => panel.id === view.savedId);
    assert.equal(saved.live, true);
    assert.equal(saved.color, "#ff0000");
    // Dữ liệu trả về lưu lại được nguyên trạng.
    [status] = await post("/" + saved.id, { ...saved, title: "Mới" });
    assert.equal(status, 200);
    [status] = await post("/" + saved.id, { ...saved, title: "" });
    assert.equal(status, 400);
    [status, view] = await post(`/${saved.id}/delete`);
    assert.equal(status, 200);
    assert.equal(view.panels.length, 2);
    [status] = await post(`/${saved.id}/delete`);
    assert.equal(status, 404);
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  await testManage(world());
  await testDraft(world());
  const shared = world();
  await testReactions(shared);
  await testWeb(shared);
  console.log("reaction role tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
