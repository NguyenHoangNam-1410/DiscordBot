"use strict";

// Dò quyền kênh cho phần xác minh, dùng Guild thật của discord.js để đối chiếu cách tính quyền.
process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const {
  ChannelType,
  Client,
  GatewayIntentBits,
  PermissionFlagsBits: P,
} = require("discord.js");
const { db } = require("../src/db");
const { createMemberGate } = require("../src/memberGate/service");
const { moderationStore } = require("../src/moderation/store");
const { createAdminBackend } = require("../src/webGames/adminBackend");

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const G = "100000000000000001";
const BOT = "900000000000000001";
const id = (n) => String(400000000000000000n + BigInt(n));
const R = {
  verified: id(1),
  game: id(2),
  mute: id(3),
  staff: id(4),
  bot: id(5),
};
const CH = { verify: id(11), game: id(12), voice: id(13), news: id(14) };
const bits = (...flags) => String(flags.reduce((sum, f) => sum | P[f], 0n));
const over = (role, allow = [], deny = []) => ({
  id: role,
  type: 0,
  allow: bits(...allow),
  deny: bits(...deny),
});
const CHAT = ["SendMessages", "SendMessagesInThreads", "Connect"];

let serial = 0;
function makeGuild(roles, channels) {
  // Xóa cache để kênh và role của lần trước không còn.
  client.guilds.cache.clear();
  client.channels.cache.clear();
  serial++;
  const role = ([roleId, permissions, extra], position) => ({
    id: roleId,
    name:
      { [R.verified]: "Verified", [R.game]: "Game", [R.mute]: "Muted" }[
        roleId
      ] || roleId,
    position,
    permissions: bits(...permissions),
    color: 0,
    colors: { primary_color: 0 },
    hoist: false,
    managed: false,
    mentionable: false,
    flags: 0,
    ...extra,
  });
  return client.guilds._add({
    id: G,
    name: "Server " + serial,
    owner_id: "1",
    roles: roles.map(role),
    channels: channels.map(([channelId, type, overwrites], position) => ({
      id: channelId,
      type,
      name: "k" + channelId.slice(-2),
      position,
      permission_overwrites: overwrites,
    })),
    emojis: [],
    stickers: [],
  });
}
const gate = createMemberGate({ db, memberEvents: true });
moderationStore().setMuteRole(G, R.mute, "1");
gate.store.setConfig(G, "verify", {
  ...gate.store.config(G, "verify"),
  roleId: R.verified,
  channelId: CH.verify,
});
const short = (rows) =>
  rows.map((row) => [row.title, row.channels.map((c) => c.id)]);

const verifyChannel = [
  CH.verify,
  ChannelType.GuildText,
  [
    over(
      G,
      ["ViewChannel", "ReadMessageHistory"],
      ["SendMessages", "SendMessagesInThreads"],
    ),
    over(R.mute, [], CHAT),
  ],
];

// ---- Cách đặt đúng: chat ở cấp server của Verified, xem ở role game ----
{
  const gated = [
    over(G, [], ["ViewChannel"]),
    over(R.game, ["ViewChannel"]),
    over(R.mute, [], CHAT),
  ];
  const guild = makeGuild(
    [
      [G, []],
      [R.game, []],
      [R.verified, CHAT],
      [R.mute, []],
      [R.staff, [...CHAT, "KickMembers"]],
      [R.bot, CHAT, { managed: true, tags: { bot_id: BOT } }],
    ],
    [
      verifyChannel,
      [CH.game, ChannelType.GuildText, gated],
      [CH.voice, ChannelType.GuildVoice, gated],
    ],
  );
  const result = gate.access(guild);
  assert.deepEqual([result.setup, result.open, result.mute], [[], [], []]);
  assert.deepEqual([result.checked, result.hasMute], [3, true]);
}
// ---- Đặt ✓ chat cho Verified ở danh mục: !mute mất tác dụng ----
{
  const guild = makeGuild(
    [
      [G, ["SendMessages"]],
      [R.game, []],
      [R.verified, []],
      [R.mute, []],
    ],
    [
      verifyChannel,
      [
        CH.game,
        ChannelType.GuildText,
        [
          over(G, [], ["ViewChannel", "SendMessages"]),
          over(R.game, ["ViewChannel"]),
          over(R.verified, ["SendMessages"]),
          over(R.mute, [], CHAT),
        ],
      ],
    ],
  );
  const result = gate.access(guild);
  assert.deepEqual(result.open, []);
  assert.deepEqual(short(result.mute), [
    ["Role Verified đang bật Gửi tin nhắn trong quyền của kênh", [CH.game]],
  ]);
}
// ---- Các chỗ lọt: cấp server, quyền riêng, role này cho xem còn role kia cho chat ----
{
  const other = id(6);
  const guild = makeGuild(
    [
      [G, ["ViewChannel"]],
      [R.game, ["SendMessages"]],
      [other, []],
      [R.verified, []],
      [R.mute, []],
    ],
    [
      [
        CH.verify,
        ChannelType.GuildText,
        [over(G, [], ["ReadMessageHistory", "SendMessages"])],
      ],
      [
        CH.game,
        ChannelType.GuildText,
        [over(G, [], ["ViewChannel"]), over(other, ["ViewChannel"])],
      ],
      [CH.voice, ChannelType.GuildVoice, [over(R.game, ["Connect"])]],
      // Không role thường nào xem được thì không tính.
      [
        CH.news,
        ChannelType.GuildText,
        [over(G, ["SendMessages"], ["ViewChannel"])],
      ],
    ],
  );
  const result = gate.access(guild);
  assert.deepEqual(short(result.setup), [
    ["Kênh xác minh: @everyone thiếu quyền Đọc lịch sử tin nhắn", [CH.verify]],
    ["Role Verified chưa bật Gửi tin nhắn", []],
  ]);
  assert.deepEqual(short(result.open), [
    ["Role Game đang bật Gửi tin nhắn", [CH.game]],
    ["Role Game đang bật Kết nối kênh thoại trong quyền của kênh", [CH.voice]],
  ]);
  assert.deepEqual(short(result.mute), [
    ["Role Muted chưa bị chặn Gửi tin nhắn", [CH.game]],
  ]);
  const view = createAdminBackend(
    { guilds: { cache: new Map([[G, guild]]) } },
    { db, memberGate: gate },
  ).getNewcomerAccess(G);
  assert.equal(view.ready, true);
  assert.equal(view.open[1].channels[0].type, "voice");
}

// ---- Đối chiếu với discord.js trên cấu hình ngẫu nhiên ----
{
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (list, chance) => list.filter(() => random() < chance);
  const flags = ["ViewChannel", ...CHAT];
  const extra = [id(6), id(7)];
  let leaks = 0;
  for (let round = 0; round < 400; round++) {
    const ids = [G, R.game, ...extra, R.verified, R.mute];
    const type =
      random() < 0.3 ? ChannelType.GuildVoice : ChannelType.GuildText;
    const guild = makeGuild(
      ids.map((roleId) => [roleId, pick(flags, 0.3)]),
      [
        [
          CH.game,
          type,
          ids
            .filter(() => random() < 0.6)
            .map((roleId) => {
              const allow = pick(flags, 0.3);
              return over(
                roleId,
                allow,
                pick(
                  flags.filter((f) => !allow.includes(f)),
                  0.4,
                ),
              );
            }),
        ],
      ],
    );
    const channel = guild.channels.cache.get(CH.game);
    // Thử mọi tổ hợp role thường bằng cách tính quyền của discord.js.
    const loose = [R.game, ...extra];
    const works = (held, wanted) => {
      for (let mask = 0; mask < 8; mask++) {
        const list = [...held, ...loose.filter((_, i) => mask & (1 << i))];
        const member = guild.members._add(
          {
            user: {
              id: "800000000000000001",
              username: "u",
              discriminator: "0",
            },
            roles: list,
            flags: 0,
          },
          false,
        );
        const has = channel.permissionsFor(member);
        if (has.has(P.ViewChannel) && wanted.some((f) => has.has(P[f])))
          return true;
      }
      return false;
    };
    const voice = type === ChannelType.GuildVoice;
    const wanted = voice
      ? ["Connect"]
      : ["SendMessages", "SendMessagesInThreads"];
    const result = gate.access(guild);
    const leaked = works([], wanted);
    leaks += leaked;
    assert.equal(
      result.open.length > 0,
      leaked,
      `chưa xác minh, lượt ${round}`,
    );
    if (!voice)
      assert.equal(
        result.mute.length > 0,
        works([R.verified, R.mute], wanted),
        `mute, lượt ${round}`,
      );
  }
  assert.ok(leaks > 40 && leaks < 390, "có cả trường hợp lọt và không lọt");
}
// ---- Chưa chọn role; server lớn vẫn nhanh ----
{
  const many = Array.from({ length: 150 }, (_, i) => [
    id(100 + i),
    ["ViewChannel", ...CHAT],
  ]);
  const guild = makeGuild(
    [[G, ["ViewChannel"]], ...many, [R.verified, []], [R.mute, []]],
    Array.from({ length: 300 }, (_, i) => [
      id(1000 + i),
      ChannelType.GuildText,
      [over(G, [], ["ViewChannel"])],
    ]),
  );
  const start = performance.now();
  gate.access(guild);
  const took = performance.now() - start;
  console.log(`150 role, 300 kênh: ${Math.round(took)}ms`);
  assert.ok(took < 3000);
  gate.store.setConfig(G, "verify", {
    ...gate.store.config(G, "verify"),
    roleId: null,
  });
  assert.equal(gate.access(guild), null);
}
console.log("member gate access ok");
process.exit(0);
