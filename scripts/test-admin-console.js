"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const blocks = require("../src/services/channelBlockService");
const { createWebServer } = require("../src/webGames/http");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const PLAYER = "200000000000000002";
const id = (n) => String(300000000000000000n + BigInt(n));
const CATEGORY = id(1),
  GENERAL = id(2),
  GAMES = id(3),
  VOICE = id(4),
  FORUM = id(5),
  THREAD = id(6),
  HIDDEN = id(7);

function fakeGuild() {
  const channel = (cid, name, type, extra = {}) => ({
    id: cid,
    name,
    type,
    guildId: GUILD,
    parentId: null,
    rawPosition: Number(BigInt(cid) % 100n),
    permissionsFor: () => ({
      has: (flag) => cid !== HIDDEN || flag !== PermissionFlagsBits.ViewChannel,
    }),
    ...extra,
  });
  const channels = new Map(
    [
      channel(CATEGORY, "Trò chuyện", ChannelType.GuildCategory),
      channel(GENERAL, "chung", ChannelType.GuildText, { parentId: CATEGORY }),
      channel(GAMES, "game", ChannelType.GuildText),
      channel(VOICE, "Phòng nói", ChannelType.GuildVoice, {
        parentId: CATEGORY,
      }),
      channel(FORUM, "hỏi-đáp", ChannelType.GuildForum),
      channel(THREAD, "luồng", ChannelType.PublicThread, {
        parentId: GENERAL,
      }),
      channel(HIDDEN, "riêng-tư", ChannelType.GuildText),
    ].map((c) => [c.id, c]),
  );
  const members = new Map([
    [ADMIN, { permissions: { has: () => true } }],
    [PLAYER, { permissions: { has: () => false } }],
  ]);
  return {
    id: GUILD,
    name: "Server thử",
    channels: { cache: channels },
    members: {
      me: { id: "bot" },
      fetch: async (uid) => {
        if (!members.has(uid)) throw new Error("Unknown member");
        return members.get(uid);
      },
    },
  };
}

function testService() {
  blocks.clearCache();
  assert.equal(blocks.blockedChannels(GUILD).size, 0);
  blocks.setBlockedChannels(GUILD, [GENERAL, GENERAL, FORUM], ADMIN);
  assert.deepEqual(
    [...blocks.blockedChannels(GUILD)].sort(),
    [GENERAL, FORUM].sort(),
  );
  // Đọc lại từ database sau khi xóa cache.
  blocks.clearCache();
  assert.ok(blocks.blockedChannels(GUILD).has(GENERAL));
  assert.equal(blocks.blockInfo(GUILD).updatedBy, ADMIN);
  assert.ok(blocks.isChannelBlocked({ id: GENERAL, guildId: GUILD }));
  assert.ok(
    blocks.isChannelBlocked({ id: THREAD, guildId: GUILD, parentId: GENERAL }),
    "thread follows its parent channel",
  );
  assert.ok(!blocks.isChannelBlocked({ id: GAMES, guildId: GUILD }));
  assert.ok(!blocks.isChannelBlocked({ id: GENERAL }), "DMs are never blocked");
  assert.ok(
    !blocks.isChannelBlocked({ id: GENERAL, guildId: "999999999999999999" }),
  );
  assert.throws(
    () => blocks.setBlockedChannels(GUILD, ["abc"], ADMIN),
    /không hợp lệ/,
  );
  assert.throws(
    () => blocks.setBlockedChannels(GUILD, "x", ADMIN),
    /không hợp lệ/,
  );
  assert.throws(() =>
    blocks.setBlockedChannels(
      GUILD,
      Array.from({ length: blocks.MAX_BLOCKED + 1 }, (_, i) => id(1000 + i)),
      ADMIN,
    ),
  );
  blocks.setBlockedChannels(GUILD, [], ADMIN);
  assert.equal(blocks.blockedChannels(GUILD).size, 0);
}

function testBackend(backend) {
  const view = backend.listChannels(GUILD);
  assert.equal(view.guild.name, "Server thử");
  assert.deepEqual(
    view.categories.map((c) => c.id),
    [CATEGORY],
  );
  const ids = view.channels.map((c) => c.id);
  assert.ok(!ids.includes(THREAD), "threads are not listed");
  assert.ok(!ids.includes(CATEGORY));
  assert.deepEqual(
    new Set(ids),
    new Set([GENERAL, GAMES, VOICE, FORUM, HIDDEN]),
  );
  assert.equal(view.channels.find((c) => c.id === VOICE).kind, "voice");
  assert.equal(view.channels.find((c) => c.id === FORUM).kind, "forum");
  assert.equal(view.channels.find((c) => c.id === HIDDEN).botCanView, false);
  assert.deepEqual(view.channels.find((c) => c.id === GAMES).games, [
    "Bầu cua",
  ]);
  assert.throws(
    () => backend.setBlocked(GUILD, [THREAD], ADMIN),
    /không thuộc server/,
  );
  assert.throws(
    () => backend.setBlocked("999999999999999999", [], ADMIN),
    /không còn ở/,
  );
}

async function testWeb(backend) {
  const config = { origin: "", secure: false };
  const admin = createAdminConsole({ config, backend });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config.origin;
  const post = (path, body, headers = {}) =>
    fetch(origin + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  try {
    for (const path of [
      "/admin",
      "/admin/",
      "/admin/app.js",
      "/admin/style.css",
    ]) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      assert.match(
        response.headers.get("content-security-policy"),
        /script-src 'self'/,
      );
    }
    const html = await (await fetch(origin + "/admin/")).text();
    // Mỗi mục có URL riêng, cùng trả về index.html; trang chỉ nạp sẵn bộ icon và app.js.
    assert.deepEqual(
      [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]),
      ["/admin/icons.js", "/admin/app.js"],
    );
    const links = [...html.matchAll(/href="(\/admin\/[^".]*)"/g)].map(
      (match) => match[1],
    );
    assert.equal(links.length, 16);
    for (const path of [
      ...links,
      "/admin/stats/members",
      "/admin/giveaway/12",
      "/admin/chat-points/members",
      "/admin/stats/emoji?type=sticker&q=a",
    ])
      assert.equal(await (await fetch(origin + path)).text(), html, path);
    for (const path of [
      "/admin/khong-co",
      "/admin/stats/khac",
      "/admin/chat-points/khac",
      "/admin/logs/1",
      "/admin/index.html",
      "/administrator",
    ])
      assert.equal((await fetch(origin + path)).status, 404, path);
    // Mọi font khai báo trong fonts.css phải tải được và CSP cho phép; tệp khác trong thư mục thì không.
    const fontCss = await fetch(origin + "/admin/fonts.css");
    assert.match(
      fontCss.headers.get("content-security-policy"),
      /font-src 'self'/,
    );
    const fonts = [...(await fontCss.text()).matchAll(/url\("([^"]+)"\)/g)].map(
      (match) => match[1],
    );
    assert.equal(fonts.length, 16);
    for (const path of fonts) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get("content-type"), "font/woff2");
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.toString("latin1", 0, 4), "wOF2", path);
    }
    assert.equal(
      (await fetch(origin + "/admin/fonts/OFL-inter.txt")).status,
      404,
    );
    // Hỏi lại bằng hộp thoại của trang (ask), không dùng hộp thoại của trình duyệt.
    const adminDir = `${__dirname}/../src/webGames/public/admin`;
    for (const name of require("node:fs").readdirSync(adminDir))
      if (name.endsWith(".js"))
        assert.doesNotMatch(
          require("node:fs").readFileSync(`${adminDir}/${name}`, "utf8"),
          /\b(?:confirm|alert|prompt)\(/,
          name,
        );
    // Tệp app.js yêu cầu phải được phục vụ, có nén và trả 304 khi chưa đổi.
    const appJs = await fetch(origin + "/admin/app.js");
    assert.equal(appJs.headers.get("content-encoding"), "gzip");
    const names = new Set(
      [...(await appJs.text()).matchAll(/^    \w+: \[\s*\[([^\]]+)\],/gm)]
        .flatMap((match) => match[1].split(","))
        .map((name) => name.trim().replaceAll('"', ""))
        .filter(Boolean),
    );
    assert.equal(names.size, 22);
    for (const name of names)
      assert.equal((await fetch(`${origin}/admin/${name}.js`)).status, 200);
    const etag = appJs.headers.get("etag");
    const again = await fetch(origin + "/admin/app.js", {
      headers: { "If-None-Match": etag },
    });
    assert.equal(again.status, 304);
    assert.equal((await fetch(origin + "/api/admin/overview")).status, 401);
    assert.doesNotMatch(
      html,
      /<script>|style="/,
      "CSP forbids inline script/style",
    );

    // Không có phiên.
    let response = await fetch(origin + "/api/admin/channels");
    assert.equal(response.status, 401);

    const url = web.issueAdminTicket(GUILD, ADMIN);
    assert.match(
      url,
      /^http:\/\/127\.0\.0\.1:\d+\/admin\/#ticket=[A-Za-z0-9_-]{43}$/,
    );
    const ticket = url.split("#ticket=")[1];

    // Sai origin bị chặn trước khi dùng mã.
    response = await post(
      "/api/admin/login",
      { ticket },
      { Origin: "https://evil.example" },
    );
    assert.equal(response.status, 403);

    response = await post("/api/admin/login", { ticket });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie");
    assert.match(
      cookie,
      /^web_admin_session=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/api\/admin; Max-Age=1800$/,
    );
    const session = cookie.split(";")[0];

    // Mã chỉ dùng một lần.
    response = await post("/api/admin/login", { ticket });
    assert.equal(response.status, 401);

    response = await fetch(origin + "/api/admin/channels", {
      headers: { Cookie: session },
    });
    assert.equal(response.status, 200);
    let view = await response.json();
    assert.equal(view.channels.length, 5);
    assert.ok(view.channels.every((c) => !c.blocked));

    response = await post(
      "/api/admin/channels",
      { blocked: [GENERAL, FORUM] },
      { Cookie: session },
    );
    assert.equal(response.status, 200);
    view = await response.json();
    assert.deepEqual(
      view.channels
        .filter((c) => c.blocked)
        .map((c) => c.id)
        .sort(),
      [GENERAL, FORUM].sort(),
    );
    assert.ok(
      blocks.isChannelBlocked({
        id: THREAD,
        guildId: GUILD,
        parentId: GENERAL,
      }),
    );

    response = await post(
      "/api/admin/channels",
      { blocked: [THREAD] },
      { Cookie: session },
    );
    assert.equal(response.status, 400);
    response = await post(
      "/api/admin/channels",
      { blocked: "nope" },
      { Cookie: session },
    );
    assert.equal(response.status, 400);
    // Danh sách lớn hơn giới hạn JSON 2 KB của game vẫn lưu được.
    response = await post(
      "/api/admin/channels",
      { blocked: [GENERAL], pad: "x".repeat(4000) },
      { Cookie: session },
    );
    assert.equal(response.status, 200);
    response = await post("/api/admin/channels", "x".repeat(20000), {
      Cookie: session,
    });
    assert.equal(response.status, 413);

    // Người chơi thường không đăng nhập được dù có link.
    const playerTicket = web
      .issueAdminTicket(GUILD, PLAYER)
      .split("#ticket=")[1];
    response = await post("/api/admin/login", { ticket: playerTicket });
    assert.equal(response.status, 403);

    // Bị gỡ quyền admin giữa chừng thì phiên mất quyền ngay.
    backend.revoked = true;
    response = await fetch(origin + "/api/admin/channels", {
      headers: { Cookie: session },
    });
    assert.equal(response.status, 403);
    backend.revoked = false;

    response = await post("/api/admin/logout", {}, { Cookie: session });
    assert.equal(response.status, 200);
    response = await fetch(origin + "/api/admin/channels", {
      headers: { Cookie: session },
    });
    assert.equal(response.status, 401);

    // Trang game không có admin console thì không có route /admin.
    const plain = createWebServer({ games: [], config });
    assert.equal(plain.issueAdminTicket, null);
  } finally {
    await web.stop();
  }
}

async function main() {
  testService();
  const guild = fakeGuild();
  require("../src/services/gameChannelService").addGameChannel(
    GUILD,
    "baucua",
    GAMES,
  );
  const client = { guilds: { cache: new Map([[GUILD, guild]]) } };
  const real = createAdminBackend(client);
  testBackend(real);
  // Cấu hình lệnh: embed tự đổi link.
  let view = real.getCommands(GUILD);
  assert.deepEqual(view.platforms, [
    "facebook",
    "instagram",
    "tiktok",
    "douyin",
  ]);
  assert.equal(view.embed.auto, true);
  assert.ok(view.categories.some((category) => category.id === CATEGORY));
  view = real.setCommands(
    GUILD,
    {
      embed: {
        auto: true,
        platforms: { tiktok: false },
        scope: "only",
        channels: [CATEGORY, GENERAL],
      },
    },
    ADMIN,
  );
  assert.equal(view.embed.scope, "only");
  assert.equal(view.embed.platforms.tiktok, false);
  assert.deepEqual(view.embed.channels, [CATEGORY, GENERAL].sort());
  assert.throws(
    () =>
      real.setCommands(
        GUILD,
        { embed: { auto: true, channels: ["399999999999999999"] } },
        ADMIN,
      ),
    /không thuộc server/,
  );
  assert.throws(() => real.setCommands(GUILD, {}, ADMIN), /không hợp lệ/);
  real.setCommands(
    GUILD,
    { embed: { auto: true, scope: "all", channels: [] } },
    ADMIN,
  );
  const backend = {
    revoked: false,
    isAdmin: async (g, u) => !backend.revoked && (await real.isAdmin(g, u)),
    listChannels: real.listChannels,
    setBlocked: real.setBlocked,
  };
  assert.equal(await real.isAdmin(GUILD, ADMIN), true);
  assert.equal(await real.isAdmin(GUILD, PLAYER), false);
  assert.equal(await real.isAdmin(GUILD, "200000000000000009"), false);
  assert.equal(await real.isAdmin("999999999999999999", ADMIN), false);
  await testWeb(backend);
  console.log("admin console tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
