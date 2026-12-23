"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { db } = require("../src/db");
const { createAnnounceService } = require("../src/announce/service");
const { serverLogStore } = require("../src/serverLog/store");
const { createServerLog } = require("../src/serverLog");
const blocks = require("../src/services/channelBlockService");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const { MAX_BYTES } = require("../src/announce/banner");
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const CH = {
  text: "300000000000000001",
  voice: "300000000000000002",
  log: "300000000000000003",
  blocked: "300000000000000004",
};
const R = { open: "400000000000000001", silent: "400000000000000002" };

function world() {
  const sent = [];
  const denied = new Set();
  const channel = (id, name, type) => [
    id,
    {
      id,
      name,
      type,
      guildId: GUILD,
      parentId: null,
      rawPosition: 0,
      permissionsFor: () => ({ has: (flag) => !denied.has(flag) }),
      async send(payload) {
        if (sent.error) throw sent.error;
        sent.push({ channelId: id, payload });
        return { id: "500000000000000001" };
      },
    },
  ];
  const role = (id, name, mentionable) => [
    id,
    { id, name, mentionable, managed: false, color: 0, position: 1 },
  ];
  const emojis = [
    {
      id: "600000000000000001",
      name: "tim",
      toString: () => "<:tim:600000000000000001>",
    },
  ];
  const guild = {
    id: GUILD,
    name: "Server thử",
    channels: {
      cache: new Map([
        channel(CH.text, "thong-bao", ChannelType.GuildText),
        channel(CH.voice, "voice", ChannelType.GuildVoice),
        channel(CH.log, "log", ChannelType.GuildText),
        channel(CH.blocked, "chan", ChannelType.GuildText),
      ]),
    },
    roles: {
      cache: new Map([role(R.open, "Mở", true), role(R.silent, "Kín", false)]),
    },
    emojis: {
      cache: { find: (fn) => emojis.find(fn), values: () => emojis.values() },
    },
    members: { me: { id: "1" }, cache: new Map(), fetch: async () => null },
  };
  return { guild, sent, denied };
}
const base = {
  channelId: CH.text,
  style: "message",
  content: "Xin chào",
  ping: "none",
};

async function testService() {
  const { guild, sent, denied } = world();
  let time = 1_000_000;
  const service = createAnnounceService({ db, now: () => time });
  const events = [];
  service.onSent((event) => events.push(event));
  const go = (extra) => {
    time += 10_000;
    return service.send(guild, { ...base, ...extra }, ADMIN);
  };

  let result = await go({
    content: "Hi :tim: :khongco: @everyone <#300000000000000002>",
  });
  assert.equal(
    sent[0].payload.content,
    "Hi <:tim:600000000000000001> :khongco: @\u200beveryone <#300000000000000002>",
  );
  assert.deepEqual(sent[0].payload.allowedMentions, {
    parse: [],
    roles: [],
    users: [],
  });
  assert.ok(result.url.endsWith(`${CH.text}/500000000000000001`));
  assert.equal(result.logged, true);
  assert.equal(events[0].userId, ADMIN);
  assert.ok(!JSON.stringify(sent[0].payload).includes(ADMIN), "ẩn người gửi");

  await go({
    style: "dialog",
    title: "Tiêu\nđề",
    color: "#ff0000",
    ping: "roles",
    pingRoles: [R.open, R.open],
    content: `Mời <@&${R.silent}>`,
  });
  const dialog = sent[1].payload;
  assert.equal(dialog.content, `<@&${R.open}>`);
  assert.deepEqual(dialog.allowedMentions.roles, [R.open]);
  assert.deepEqual(dialog.embeds, [
    { color: 0xff0000, title: "Tiêu đề", description: `Mời <@&${R.silent}>` },
  ]);
  assert.ok(!JSON.stringify(dialog).includes(ADMIN), "ẩn người gửi");

  await go({ ping: "here" });
  assert.equal(sent[2].payload.content, "@here\nXin chào");
  assert.deepEqual(sent[2].payload.allowedMentions.parse, ["everyone"]);

  // Banner: nằm trong khung hoặc là ảnh đính kèm; gửi chỉ có ảnh cũng được.
  await go({ style: "dialog", content: "", banner: PNG });
  let withImage = sent.at(-1).payload;
  assert.deepEqual(withImage.embeds[0].image, {
    url: "attachment://banner.png",
  });
  assert.equal(withImage.files[0].name, "banner.png");
  assert.ok(withImage.files[0].attachment.equals(Buffer.from(PNG, "base64")));
  assert.equal(events.at(-1).banner, true);
  await go({ content: "", banner: PNG });
  withImage = sent.at(-1).payload;
  assert.equal(withImage.embeds, undefined);
  assert.equal(withImage.files.length, 1);

  const count = sent.length;
  const rejects = (extra, pattern) => assert.rejects(go(extra), pattern);
  await rejects({ content: "  " }, /nhập nội dung/);
  await rejects({ content: "a".repeat(2001) }, /tối đa 2000/);
  await rejects({ style: "dialog", content: "a".repeat(4097) }, /tối đa 4096/);
  await rejects({ style: "dialog", color: "red" }, /Màu/);
  await rejects({ channelId: CH.voice }, /kênh chat/);
  await rejects({ channelId: "1" }, /chọn kênh/);
  await rejects({ ping: "roles", pingRoles: [] }, /chọn role/);
  await rejects({ ping: "roles", pingRoles: [GUILD] }, /không còn/);
  await rejects({ ping: "all" }, /không hợp lệ/);
  await rejects({ banner: "không phải base64" }, /không hợp lệ/);
  await rejects(
    { banner: Buffer.from("<svg onload=x>").toString("base64") },
    /PNG, JPG/,
  );
  await rejects(
    { banner: Buffer.alloc(MAX_BYTES + 1).toString("base64") },
    /tối đa 3 MB/,
  );
  denied.add(PermissionFlagsBits.AttachFiles);
  await rejects({ banner: PNG }, /Attach Files/);
  denied.add(PermissionFlagsBits.MentionEveryone);
  await rejects({ ping: "everyone" }, /thiếu quyền/);
  await rejects({ ping: "roles", pingRoles: [R.silent] }, /Kín/);
  denied.add(PermissionFlagsBits.EmbedLinks);
  await rejects({ style: "dialog" }, /Embed Links/);
  denied.add(PermissionFlagsBits.SendMessages);
  await rejects({}, /không có quyền gửi/);
  denied.clear();
  assert.equal(sent.length, count, "lỗi thì không gửi gì");
  assert.equal(events.length, count);

  // Gửi hai lần liền nhau bị chặn; gửi lỗi thì thử lại được ngay.
  await go({});
  await assert.rejects(service.send(guild, base, ADMIN), {
    httpStatus: 429,
  });
  sent.error = new Error("Missing Access");
  await assert.rejects(go({}), /Missing Access/);
  sent.error = null;
  await service.send(guild, base, ADMIN);

  // Kênh chặn bot chỉ chặn lệnh chữ của thành viên; admin vẫn đăng được vào đó.
  blocks.setBlockedChannels(GUILD, [CH.blocked], ADMIN, db);
  await go({ channelId: CH.blocked, content: "Vào kênh chặn" });
  assert.equal(sent.at(-1).payload.content, "Vào kênh chặn");
}

async function testWebAndLog() {
  const { guild, sent } = world();
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    channels: { cache: guild.channels.cache },
    users: {
      cache: new Map([[ADMIN, { id: ADMIN, username: "sep" }]]),
      fetch: async () => null,
    },
  };
  const queued = [];
  const log = createServerLog({
    client,
    dispatcher: { enqueue: (id, item) => queued.push([id, item]) > 0 },
  });
  const service = createAnnounceService({ db });
  service.onSent(log.onAnnouncement);
  const backend = createAdminBackend(client, { db, announce: service });
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({
    config,
    backend: { ...backend, isAdmin: async (g, u) => u === ADMIN },
  });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (config.origin = `http://127.0.0.1:${web.server.address().port}`);
  const url = origin + "/api/admin/announce";
  try {
    assert.equal((await fetch(origin + "/admin/announce.js")).status, 200);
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
    const post = (extra) =>
      fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...base, ...extra }),
      });
    let view = await (await fetch(url, { headers })).json();
    assert.equal(view.modLog, false);
    assert.equal(view.channels.find((c) => c.id === CH.voice).postable, false);
    assert.equal(view.emojis[0].name, "tim");

    assert.equal((await post({ content: "" })).status, 400);
    serverLogStore().setConfig(
      GUILD,
      { mod: { enabled: true, channelId: CH.log } },
      ADMIN,
    );
    view = await (await fetch(url, { headers })).json();
    assert.equal(view.modLog, true);
    // Nội dung dài nhất bằng tiếng Việt vẫn lọt giới hạn request.
    const response = await post({ style: "dialog", content: "ề".repeat(4096) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).logged, true);
    assert.equal(sent.length, 1);
    const [channelId, { embed }] = queued[0];
    assert.equal(channelId, CH.log);
    assert.match(embed.fields[0].value, new RegExp(ADMIN));
    assert.match(JSON.stringify(embed), /500000000000000001/);
    assert.ok(!JSON.stringify(embed).includes("Banner"));
    // Ảnh nặng gần giới hạn vẫn lọt; quá giới hạn thì báo lỗi rõ. Vừa đăng nên chỉ bị chặn vì gửi dồn.
    const big = Buffer.alloc(MAX_BYTES);
    Buffer.from(PNG, "base64").copy(big);
    assert.equal(
      (
        await post({
          content: "ề".repeat(2000),
          banner: big.toString("base64"),
        })
      ).status,
      429,
    );
  } finally {
    await web.stop?.();
    web.server.close();
  }
}

(async () => {
  await testService();
  await testWebAndLog();
  console.log("announce tests passed");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
