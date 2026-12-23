"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { createEmojiStatsStore, vnDay } = require("../src/emojiStats/store");
const {
  createEmojiStatsService,
  parseContent,
  reactionItem,
  stickerItem,
  resolveRange,
} = require("../src/emojiStats/service");
const thongke = require("../src/commands/thongke");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");

const GUILD = "100000000000000001";
const ADMIN = "200000000000000001";
const A = "200000000000000002";
const B = "200000000000000003";
const BOT = "200000000000000009";
const E = {
  party: "500000000000000001", // tĩnh, có trong server
  dance: "500000000000000002", // động, có trong server
  unused: "500000000000000003", // của server, chưa ai dùng
  foreign: "500000000000000004", // server khác (Nitro)
};
const S = { hi: "600000000000000001", lottie: "600000000000000002" };
// 2026-12-19 10:00 giờ Việt Nam.
const NOW = Date.UTC(2026, 11, 19, 3, 0);
const DAY = 86_400_000;

function fakeGuild() {
  const emoji = (id, name, animated = false) => [id, { id, name, animated }];
  return {
    id: GUILD,
    name: "Server thử",
    emojis: {
      cache: new Map([
        emoji(E.party, "party"),
        emoji(E.dance, "dance", true),
        emoji(E.unused, "unused"),
      ]),
    },
    stickers: {
      cache: new Map([
        [S.hi, { id: S.hi, name: "Hi", format: 1 }],
        [S.lottie, { id: S.lottie, name: "Wave", format: 3 }],
      ]),
    },
    members: {
      fetch: async (id) => {
        if (![ADMIN, A, B].includes(id)) throw new Error("Unknown member");
        return {
          displayName: "Người " + id.slice(-1),
          permissions: { has: () => id === ADMIN },
          user: {
            id,
            username: "u" + id.slice(-1),
            displayAvatarURL: () => null,
          },
        };
      },
    },
  };
}

function message(content, extra = {}) {
  return {
    id:
      extra.id ||
      String(700000000000000000n + BigInt(Math.floor(Math.random() * 1e9))),
    guildId: GUILD,
    content,
    author: { id: extra.userId || A, bot: false },
    stickers: new Map((extra.stickers || []).map((s) => [s.id, s])),
    ...extra,
  };
}

function testParsing() {
  const items = parseContent(
    "hi 😀😀 ❤️ 👍🏻 🇻🇳 1️⃣ 👨‍👩‍👧 <a:dance:500000000000000002> <:party:500000000000000001> <:party:500000000000000001> © 123",
  );
  assert.deepEqual(
    items.map((item) => item.key),
    [
      "c:" + E.dance,
      "c:" + E.party,
      "u:😀",
      "u:❤",
      "u:👍🏻",
      "u:🇻🇳",
      "u:1⃣",
      "u:👨‍👩‍👧",
    ],
    "mỗi emoji một lần, bỏ ©/số thường",
  );
  assert.equal(items[0].kind, "animated");
  assert.equal(items[1].kind, "static");
  assert.equal(parseContent("không có emoji :) <@123>").length, 0);
  assert.deepEqual(reactionItem({ id: null, name: "❤️" }), {
    key: "u:❤",
    name: "❤️",
    kind: "unicode",
  });
  assert.equal(
    reactionItem({ id: E.dance, name: "dance", animated: true }).kind,
    "animated",
  );
  assert.equal(
    stickerItem({ id: S.lottie, name: "Wave", format: 3 }).kind,
    "animated",
  );
  assert.equal(stickerItem({ id: S.hi, name: "Hi", format: 1 }).kind, "static");
}

function testRanges() {
  assert.equal(vnDay(NOW), "2026-12-19");
  // 23:30 UTC ngày 18 = 06:30 ngày 19 giờ VN.
  assert.equal(vnDay(Date.UTC(2026, 11, 18, 23, 30)), "2026-12-19");
  assert.deepEqual(resolveRange({ range: "today" }, NOW), {
    key: "today",
    from: "2026-12-19",
    to: "2026-12-19",
    label: "Hôm nay",
  });
  assert.equal(resolveRange({ range: "7d" }, NOW).from, "2026-12-13");
  assert.equal(resolveRange({ range: "all" }, NOW).from, null);
  assert.equal(
    resolveRange({ from: "2026-12-01", to: "2026-12-10" }, NOW).label,
    "01/12/2026 → 10/12/2026",
  );
  assert.throws(() => resolveRange({ range: "1y" }, NOW), /không hợp lệ/);
  assert.throws(
    () => resolveRange({ from: "2026-12-10", to: "2026-12-01" }, NOW),
    /trước/,
  );
  assert.throws(() => resolveRange({ from: "12/1/2026" }, NOW), /YYYY-MM-DD/);
}

async function testService() {
  let clock = NOW - 10 * DAY;
  const store = createEmojiStatsStore(db, { now: () => clock });
  const service = createEmojiStatsService({ store, now: () => clock });
  const guild = fakeGuild();

  // 10 ngày trước: A dùng party.
  service.onMessage(message("<:party:500000000000000001> 😀"));
  clock = NOW;
  service.onMessage(
    message("<:party:500000000000000001> <:party:500000000000000001> 😀"),
  );
  service.onMessage(
    message("<a:dance:500000000000000002> <:xx:500000000000000004>", {
      userId: B,
    }),
  );
  service.onMessage(
    message("", { stickers: [{ id: S.hi, name: "Hi", format: 1 }] }),
  );
  // Bỏ qua: bot, webhook, DM.
  assert.equal(
    service.onMessage(message("😀", { author: { id: BOT, bot: true } })),
    0,
  );
  assert.equal(service.onMessage(message("😀", { webhookId: "1" })), 0);
  assert.equal(service.onMessage(message("😀", { guildId: null })), 0);

  // Reaction: tin của người (A) → tính; bấm lại không cộng; tin của bot → bỏ.
  const userMsg = {
    id: "800000000000000001",
    guildId: GUILD,
    author: { id: A, bot: false },
  };
  const reaction = (emoji, msg = userMsg) => ({ emoji, message: msg });
  assert.equal(
    await service.onReactionAdd(
      reaction({ id: E.dance, name: "dance", animated: true }),
      { id: B, bot: false },
    ),
    true,
  );
  assert.equal(
    await service.onReactionAdd(
      reaction({ id: E.dance, name: "dance", animated: true }),
      { id: B, bot: false },
    ),
    false,
    "cùng người, cùng tin, cùng emoji chỉ tính 1 lần",
  );
  await service.onReactionAdd(reaction({ id: null, name: "😀" }), {
    id: B,
    bot: false,
  });
  assert.equal(
    await service.onReactionAdd(reaction({ id: null, name: "😀" }), {
      id: BOT,
      bot: true,
    }),
    false,
    "reaction của bot",
  );
  let fetched = 0;
  const partialBotMsg = {
    id: "800000000000000002",
    guildId: GUILD,
    author: null,
    fetch: async () => {
      fetched++;
      return {
        id: "800000000000000002",
        guildId: GUILD,
        author: { id: BOT, bot: true },
      };
    },
  };
  assert.equal(
    await service.onReactionAdd(
      reaction({ id: null, name: "✅" }, partialBotMsg),
      { id: A, bot: false },
    ),
    false,
    "reaction trên tin của bot (menu role) không tính",
  );
  assert.equal(fetched, 1);
  // Người dùng partial: fetch để biết có phải bot không.
  assert.equal(
    await service.onReactionAdd(reaction({ id: null, name: "🔥" }), {
      id: A,
      partial: true,
      fetch: async () => ({ id: A, bot: false }),
    }),
    true,
  );

  let report = service.report(guild, { range: "30d" });
  const get = (r, key) => r.items.find((item) => item.key === key);
  assert.equal(
    get(report, "c:" + E.party).uses,
    2,
    "2 tin (10 ngày trước + hôm nay)",
  );
  assert.equal(get(report, "c:" + E.party).messages, 2);
  assert.equal(get(report, "c:" + E.dance).uses, 2);
  assert.equal(get(report, "c:" + E.dance).reactions, 1);
  assert.equal(get(report, "c:" + E.dance).kind, "animated");
  assert.equal(get(report, "u:😀").uses, 3);
  assert.equal(
    get(report, "c:" + E.unused).uses,
    0,
    "emoji server chưa dùng có trong danh sách",
  );
  assert.equal(get(report, "c:" + E.unused).server, true);
  assert.equal(get(report, "c:" + E.foreign).server, false);
  assert.equal(report.totals.uses, 2 + 2 + 3 + 1 + 1);
  assert.equal(report.totals.unusedServerAssets, 1);
  assert.equal(report.totals.users, 2);
  assert.equal(report.totals.byKind.animated, 2);
  assert.equal(report.totals.bySource.reaction, 3);
  assert.equal(report.items[0].key, "u:😀", "nhiều nhất đứng đầu");
  assert.equal(report.series.bucket, "day");
  assert.equal(report.series.points.length, 30);
  assert.equal(report.series.points.at(-1).total, 7);
  assert.equal(report.since, vnDay(NOW - 10 * DAY));

  report = service.report(guild, { range: "today", order: "least" });
  assert.equal(
    report.items[0].key,
    "c:" + E.unused,
    "ít nhất: emoji 0 lượt lên đầu",
  );
  assert.equal(get(report, "c:" + E.party).uses, 1);

  report = service.report(guild, { range: "30d", kind: "animated" });
  assert.deepEqual(
    report.items.map((item) => item.key),
    ["c:" + E.dance],
  );
  report = service.report(guild, { range: "30d", source: "reaction" });
  assert.equal(report.totals.uses, 3);
  report = service.report(guild, { range: "30d", userId: B });
  assert.equal(
    report.totals.uses,
    4,
    "B: dance+foreign trong tin, dance+😀 reaction",
  );
  assert.ok(
    !get(report, "c:" + E.unused),
    "xem theo người thì không thêm emoji 0 lượt",
  );
  assert.deepEqual(report.users, []);
  report = service.report(guild, { range: "30d", key: "c:" + E.dance });
  assert.equal(report.detail.uses, 2);
  assert.deepEqual(
    report.users.map((u) => u.userId),
    [B],
  );
  assert.equal(report.series.points.at(-1).total, 2);

  // Sticker.
  report = service.report(guild, { type: "sticker", range: "7d" });
  assert.equal(get(report, "s:" + S.hi).uses, 1);
  assert.equal(get(report, "s:" + S.lottie).url, null, "Lottie không có ảnh");
  assert.equal(report.totals.bySource.sticker, 1);
  assert.throws(
    () => service.report(guild, { type: "sticker", kind: "unicode" }),
    /Unicode/,
  );
  assert.throws(() => service.report(guild, { kind: "big" }), /không hợp lệ/);

  // Gỡ reaction: trừ đúng ngày đã cộng, dù gỡ vào hôm sau.
  clock = NOW + DAY;
  assert.equal(
    service.onReactionRemove(
      reaction({ id: E.dance, name: "dance", animated: true }),
      { id: B },
    ),
    1,
  );
  assert.equal(
    service.onReactionRemove(reaction({ id: E.dance, name: "dance" }), {
      id: B,
    }),
    0,
  );
  report = service.report(guild, { range: "30d", key: "c:" + E.dance });
  assert.equal(report.detail.reactions, 0);
  assert.equal(
    report.series.points.find((p) => p.from === "2026-12-19").total,
    1,
  );
  // Xóa hết reaction của tin.
  assert.equal(service.onRemoveAll(userMsg), 2);
  report = service.report(guild, { range: "30d", source: "reaction" });
  assert.equal(report.totals.uses, 0);
  // Thả lại sau khi gỡ thì tính lại.
  assert.equal(
    await service.onReactionAdd(reaction({ id: null, name: "😀" }), {
      id: B,
      bot: false,
    }),
    true,
  );
  assert.equal(service.onRemoveEmoji(reaction({ id: null, name: "😀" })), 1);
  // Dọn dấu reaction cũ.
  await service.onReactionAdd(reaction({ id: null, name: "🎉" }), {
    id: B,
    bot: false,
  });
  assert.equal(store.prune(clock + 31 * DAY), 1);

  // Hiển thị và nhận emoji gõ trong lệnh.
  assert.equal(
    service.display(get(service.report(guild), "c:" + E.dance)),
    `<a:dance:${E.dance}>`,
  );
  assert.equal(
    service.display(get(service.report(guild), "c:" + E.foreign)),
    ":xx:",
  );
  assert.equal(service.keyFromInput("party", guild), "c:" + E.party);
  assert.equal(service.keyFromInput(":DANCE:", guild), "c:" + E.dance);
  assert.equal(
    service.keyFromInput("<:xx:500000000000000004>", guild),
    "c:" + E.foreign,
  );
  assert.equal(service.keyFromInput("😀", guild), "u:😀");
  assert.equal(service.keyFromInput("😀😀", guild), "u:😀");
  assert.equal(service.keyFromInput("chữ", guild), null);
  assert.equal(service.keyFromInput("wave", guild, "sticker"), "s:" + S.lottie);

  // Khoảng dài: gom theo tuần/tháng.
  clock = NOW;
  report = service.report(guild, { range: "all" });
  assert.equal(report.series.bucket, "day");
  report = service.report(guild, { from: "2025-01-01", to: "2026-12-19" });
  assert.equal(report.series.bucket, "week");
  report = service.report(guild, { from: "2020-01-01" });
  assert.equal(report.series.bucket, "month");
  assert.equal(report.series.points.at(-1).from, "2026-12-01");
  return { service, guild };
}

async function testCommand({ service, guild }) {
  const replies = [];
  const interaction = (sub, options = {}) => ({
    guild,
    guildId: GUILD,
    user: { id: A },
    options: {
      getSubcommand: () => sub,
      getString: (name) => options[name] ?? null,
      getUser: (name) => options[name] ?? null,
    },
    reply: async (payload) => replies.push(payload),
    deferReply: async () => {},
    editReply: async (payload) => replies.push(payload),
  });
  await thongke.execute(interaction("emoji", { khoang: "30d" }), { service });
  let embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /Emoji dùng nhiều nhất · 30 ngày/);
  assert.match(embed.description, /Tổng \*\*/);
  assert.match(embed.description, /chưa dùng trong khoảng này/);
  assert.ok(embed.description.length <= 4096);
  assert.deepEqual(replies.at(-1).allowedMentions, { parse: [] });
  assert.match(embed.fields[0].value, new RegExp(`<@${B}>`));

  await thongke.execute(
    interaction("emoji", { sapxep: "least", nguoidung: { id: B } }),
    { service },
  );
  embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /ít dùng nhất/);
  assert.match(embed.description, new RegExp(`Của <@${B}>`));

  await thongke.execute(interaction("emoji", { emoji: "dance" }), { service });
  embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /🔎 dance/);
  assert.match(embed.fields[0].name, /Ai dùng/);

  await thongke.execute(interaction("emoji", { emoji: "khongco" }), {
    service,
  });
  assert.match(replies.at(-1).content, /Không nhận ra emoji/);
  await thongke.execute(interaction("emoji", { emoji: "🦄" }), { service });
  assert.match(replies.at(-1).content, /Chưa ai dùng/);

  await thongke.execute(interaction("sticker", { khoang: "all" }), { service });
  embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /Sticker dùng nhiều nhất/);
  assert.equal(embed.image.url, "attachment://xep-hang.png");
  assert.match(replies.at(-1).files[0].description, /#1 Hi: /);
  assert.deepEqual(replies.at(-1).components, []);

  // Nhiều hơn 10 mục: chuyển trang vòng tròn, giữ nguyên bộ lọc.
  for (let i = 0; i < 25; i++)
    guild.emojis.cache.set(String(510000000000000000n + BigInt(i)), {
      id: String(510000000000000000n + BigInt(i)),
      name: `them_${i}`,
      animated: false,
    });
  await thongke.execute(
    interaction("emoji", { khoang: "7d", kieu: "static", nguon: "message" }),
    { service },
  );
  const buttons = () =>
    replies
      .at(-1)
      .components[0].toJSON()
      .components.map((b) => ({
        id: b.custom_id,
        label: b.label,
      }));
  const click = (customId, extra = {}) =>
    thongke.handleButton(
      {
        guild,
        customId,
        user: { id: A },
        reply: async (payload) => replies.push(payload),
        deferUpdate: async () => {},
        editReply: async (payload) => replies.push(payload),
        showModal: async (modal) => replies.push(modal.toJSON()),
        ...extra,
      },
      { service },
    );
  const [prev, jump, next] = buttons();
  assert.match(jump.label, /^Trang 1\/3$/);
  assert.ok([prev, jump, next].every(({ id }) => id.length <= 100));
  await click(prev.id);
  assert.equal(buttons()[1].label, "Trang 3/3");
  embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /7 ngày · Tĩnh · Trong tin nhắn/);
  assert.match(replies.at(-1).files[0].description, /^#21 /);
  assert.deepEqual(replies.at(-1).attachments, []);
  await click(buttons()[2].id);
  assert.equal(buttons()[1].label, "Trang 1/3");
  await click(buttons()[1].id);
  const modal = replies.at(-1).custom_id;
  const typed = (value) => ({ fields: { getTextInputValue: () => value } });
  await click(modal, typed("2"));
  assert.equal(buttons()[1].label, "Trang 2/3");
  await click(modal, typed("abc"));
  assert.match(replies.at(-1).content, /từ 1 tới 3/);
  await click(next.id, { user: { id: B } });
  assert.match(replies.at(-1).content, /Chỉ người mở/);
  // Mã nút dài nhất vẫn trong giới hạn 100 ký tự của Discord.
  await thongke.execute(
    interaction("emoji", {
      khoang: "today",
      sapxep: "least",
      nguoidung: { id: B },
    }),
    { service },
  );
  assert.ok(
    `thongke:${"9".repeat(20)}:jump:100:e:today:u:r:l:${"9".repeat(20)}`
      .length <= 100,
  );
  for (let i = 0; i < 25; i++)
    guild.emojis.cache.delete(String(510000000000000000n + BigInt(i)));

  await thongke.execute({ ...interaction("emoji"), guild: null }, { service });
  assert.match(replies.at(-1).content, /chỉ dùng trong server/);
  const json = thongke.data.toJSON();
  assert.equal(json.name, "thongke");
  assert.deepEqual(
    json.options.map((o) => o.name),
    ["emoji", "thanhvien", "hoatdong", "sticker"],
  );
}

async function testWeb({ service, guild }) {
  const client = {
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { fetch: async () => null },
  };
  const backend = createAdminBackend(client, { db, emojiStats: service });
  const data = await backend.getEmojiStats(GUILD, { range: "30d" });
  assert.equal(data.guild.name, "Server thử");
  assert.equal(data.people[B].name, "Người 3");
  await assert.rejects(
    () => backend.getEmojiStats(GUILD, { user: "abc" }),
    /không hợp lệ/,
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
    assert.equal((await fetch(origin + "/admin/stats-ui.js")).status, 200);
    let response = await fetch(origin + "/admin/stats.js");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /javascript/);
    assert.match(
      await (await fetch(origin + "/admin/")).text(),
      /data-stats-view="emoji"/,
    );
    response = await fetch(origin + "/api/admin/stats/emoji");
    assert.equal(response.status, 401, "cần phiên quản trị");
    const ticket = web.issueAdminTicket(GUILD, ADMIN).split("#ticket=")[1];
    response = await fetch(origin + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ticket }),
    });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    response = await fetch(
      origin +
        "/api/admin/stats/emoji?range=7d&kind=animated&key=" +
        encodeURIComponent("c:" + E.dance),
      { headers: { Cookie: cookie } },
    );
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.detail.key, "c:" + E.dance);
    assert.equal(view.range.key, "7d");
    response = await fetch(origin + "/api/admin/stats/emoji?range=nam", {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
}

(async () => {
  testParsing();
  testRanges();
  const context = await testService();
  await testCommand(context);
  await testWeb(context);
  console.log("emoji stats tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
