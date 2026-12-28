"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { MessageFlags, PermissionsBitField } = require("discord.js");
const perms = require("../src/services/permissionService");
const {
  createPurge,
  CONFIRM_MS,
  MAX_OLD,
  RUN_MS,
} = require("../src/moderation/purge");
const command = require("../src/commands/xoatin");
const { ROUTES } = require("../src/componentRouter");
const { loadCommands } = require("../src/commandRegistry");

const GUILD = "100000000000000001";
const MOD = "200000000000000001";
const OTHER = "200000000000000002";
const ROLE = "400000000000000001";
const DAY = 86_400_000;
let clock = Date.UTC(2026, 11, 24, 3);
const now = () => clock;
const idAt = (ms, n = 0) =>
  String(((BigInt(ms) - 1_420_070_400_000n) << 22n) + BigInt(n));

// ages: tuổi từng tin (ms); extra(i) để sửa tin thứ i, 0 là mới nhất.
function channelOf(ages, extra = () => ({})) {
  const messages = ages.map((age, i) => ({
    id: idAt(clock - age, ages.length - i),
    author: { id: OTHER },
    content: "tin " + i,
    createdTimestamp: clock - age,
    url: "https://discord.com/channels/1/2/" + i,
    pinned: false,
    deletable: true,
    ...extra(i),
  }));
  const channel = {
    id: "300000000000000001",
    guildId: GUILD,
    deleted: [],
    fetches: 0,
    single: [],
    messages: {
      delete: async (id) => channel.single.push(id),
      fetch: async ({ limit, before }) => {
        channel.fetches++;
        const rows = messages.filter(
          (m) => !before || BigInt(m.id) < BigInt(before),
        );
        return new Map(rows.slice(0, limit).map((m) => [m.id, m]));
      },
    },
    bulkDelete: async (ids) => {
      assert.ok(ids.length <= 100);
      channel.deleted.push(ids);
    },
    all: messages,
  };
  return channel;
}
const minutes = (n) => Array.from({ length: n }, (_, i) => (i + 1) * 60_000);

async function testPurge() {
  const events = [];
  const purge = createPurge({ now });
  purge.observe({
    before: () => events.push("trước"),
    after: ({ count, moderator }) => events.push([count, moderator.id]),
  });
  // 250 tin: đọc 3 trang, xóa 3 đợt, đúng những tin đã chọn.
  let channel = channelOf(minutes(400));
  let found = await purge.prepare({ channel, userId: MOD, count: 250 });
  assert.equal(found.messages.length, 250);
  assert.equal(channel.fetches, 3);
  channel.all.unshift({ ...channel.all[0], id: idAt(clock + 5000) });
  assert.equal(
    purge.take(found.token, OTHER),
    null,
    "người khác không dùng được",
  );
  const job = purge.take(found.token, MOD);
  assert.equal(purge.take(found.token, MOD), null, "chỉ dùng một lần");
  assert.deepEqual(await purge.execute(job, { id: MOD }), {
    done: 250,
    total: 250,
    failure: null,
    stopped: null,
  });
  assert.deepEqual(
    channel.deleted.map((ids) => ids.length),
    [100, 100, 50],
  );
  assert.deepEqual(
    channel.deleted.flat(),
    channel.all.slice(1, 251).map((m) => m.id),
    "tin mới gửi sau khi xem trước không bị xóa",
  );
  assert.deepEqual(events, ["trước", "trước", "trước", [250, MOD]]);

  // Tin ghim và tin hệ thống được giữ, đếm bù sang tin cũ hơn.
  channel = channelOf(minutes(6), (i) =>
    i === 0 ? { pinned: true } : i === 1 ? { deletable: false } : {},
  );
  found = await purge.prepare({ channel, userId: MOD, count: 3 });
  assert.deepEqual(
    found.messages.map((m) => m.content),
    ["tin 2", "tin 3", "tin 4"],
  );
  assert.equal(found.pinned, 1);
  assert.equal(found.locked, 1);

  // Tin quá 14 ngày xóa từng tin, sau phần xóa hàng loạt.
  channel = channelOf([DAY, 2 * DAY, 15 * DAY, 400 * DAY]);
  found = await purge.prepare({ channel, userId: MOD, count: 4 });
  assert.deepEqual([found.messages.length, found.old], [4, 2]);
  events.length = 0;
  let outcome = await purge.execute(purge.take(found.token, MOD), { id: MOD });
  assert.equal(outcome.done, 4);
  const allIds = channel.all.map((m) => m.id);
  assert.deepEqual(channel.deleted, [allIds.slice(0, 2)]);
  assert.deepEqual(channel.single, allIds.slice(2));
  assert.deepEqual(events, ["trước", [4, MOD]], "một dòng nhật ký cho cả đợt");
  // Sát mốc 14 ngày: không bao giờ đưa tin có thể quá hạn vào lệnh xóa hàng loạt.
  channel = channelOf([14 * DAY - 9 * 60_000, 14 * DAY - 11 * 60_000]);
  found = await purge.prepare({ channel, userId: MOD, count: 2 });
  assert.equal(found.old, 2 - 1);
  clock += CONFIRM_MS - 1;
  await purge.execute(purge.take(found.token, MOD), { id: MOD });
  for (const id of channel.deleted.flat())
    assert.ok(clock - Number(BigInt(id) >> 22n) - 1_420_070_400_000 < 14 * DAY);
  assert.equal(channel.deleted.flat().length + channel.single.length, 2);
  // Trần tin cũ mỗi lần.
  const oldOnes = (n) =>
    Array.from({ length: n }, (_, i) => 20 * DAY + i * 1000);
  channel = channelOf([DAY, ...oldOnes(150)]);
  found = await purge.prepare({ channel, userId: MOD, count: 500 });
  assert.deepEqual(
    [found.messages.length, found.old, found.oldCapped],
    [MAX_OLD + 1, MAX_OLD, true],
  );
  // Dừng giữa chừng: chỉ người ra lệnh dừng được. Tiến độ có số đã xóa.
  const job2 = purge.take(found.token, MOD);
  const progress = [];
  channel.messages.delete = async (id) => {
    clock += 3000;
    channel.single.push(id);
    assert.ok(purge.isRunning(channel.id));
    if (channel.single.length === 10) {
      assert.equal(purge.stop(job2.token, OTHER), false);
      assert.equal(purge.stop(job2.token, MOD), true);
    }
  };
  outcome = await purge.execute(job2, { id: MOD }, (p) => progress.push(p));
  assert.deepEqual([outcome.done, outcome.stopped], [11, "user"]);
  assert.equal(channel.single.length, 10);
  assert.deepEqual(
    progress.map((p) => p.done),
    [1, 3, 5, 7, 9],
  );
  assert.equal(progress[1].leftMs, 98 * 3000);
  assert.equal(purge.isRunning(channel.id), false);
  assert.equal(purge.stop(job2.token, MOD), false);
  // Discord làm chậm: tự dừng trước khi tương tác hết hạn. Tin đã mất thì bỏ qua.
  channel = channelOf(oldOnes(50));
  found = await purge.prepare({ channel, userId: MOD, count: 50 });
  let tries = 0;
  channel.messages.delete = async () => {
    clock += 60_000;
    if (++tries === 1) throw Object.assign(new Error("x"), { code: 10008 });
  };
  const began = clock;
  outcome = await purge.execute(purge.take(found.token, MOD), { id: MOD });
  assert.deepEqual([outcome.done, outcome.stopped], [tries - 1, "time"]);
  assert.ok(clock - began <= RUN_MS + 60_000);

  // Hết hạn xác nhận.
  found = await purge.prepare({
    channel: channelOf(minutes(1)),
    userId: MOD,
    count: 1,
  });
  clock += CONFIRM_MS;
  assert.equal(purge.take(found.token, MOD), null);

  // Lỗi giữa chừng: báo đúng số đã xóa. Tin duy nhất đã bị xóa trước: không coi là lỗi.
  channel = channelOf(minutes(150));
  found = await purge.prepare({ channel, userId: MOD, count: 150 });
  let calls = 0;
  channel.bulkDelete = async () => {
    if (++calls === 2) throw Object.assign(new Error("x"), { code: 50013 });
  };
  let result = await purge.execute(purge.take(found.token, MOD), { id: MOD });
  assert.equal(result.done, 100);
  assert.equal(result.failure.code, 50013);
  channel = channelOf(minutes(1));
  found = await purge.prepare({ channel, userId: MOD, count: 1 });
  channel.bulkDelete = async () => {
    throw Object.assign(new Error("x"), { code: 10008 });
  };
  result = await purge.execute(purge.take(found.token, MOD), { id: MOD });
  assert.deepEqual(result, {
    done: 0,
    total: 1,
    failure: null,
    stopped: null,
  });
}

async function testCommand() {
  const purge = createPurge({ now });
  const channel = channelOf(minutes(10), (i) =>
    i === 0 ? { content: "x".repeat(2000) } : {},
  );
  const make = (extra = {}) => {
    const out = [];
    return {
      out,
      guildId: GUILD,
      guild: { id: GUILD, roles: { cache: new Map() } },
      user: { id: MOD },
      member: { roles: { cache: new Map([[ROLE, { id: ROLE }]]) } },
      memberPermissions: new PermissionsBitField(),
      appPermissions: new PermissionsBitField([
        "ViewChannel",
        "ReadMessageHistory",
        "ManageMessages",
      ]),
      channel,
      options: { getInteger: () => 5 },
      reply: async (payload) => out.push(payload),
      deferReply: async (payload) => out.push(payload),
      editReply: async (payload) => out.push(payload),
      update: async (payload) => out.push(payload),
      ...extra,
    };
  };
  let run = make();
  await command.execute(run, { purge });
  assert.match(run.out[0].content, /không có quyền \*\*Xóa tin hàng loạt/);
  assert.equal(run.out[0].flags, MessageFlags.Ephemeral);
  perms.setGrants(GUILD, { "mod.purge": [ROLE] }, MOD);
  run = make({ appPermissions: new PermissionsBitField(["ViewChannel"]) });
  await command.execute(run, { purge });
  assert.match(run.out[0].content, /Đọc lịch sử tin nhắn, Quản lý tin nhắn/);

  run = make();
  await command.execute(run, { purge });
  assert.equal(run.out[0].flags, MessageFlags.Ephemeral);
  assert.equal(channel.deleted.length, 0, "chưa xác nhận thì chưa xóa");
  const embed = run.out[1].embeds[0].toJSON();
  assert.equal(embed.title, "Xóa 5 tin nhắn?");
  assert.match(embed.fields[0].name, /cũ nhất/);
  assert.match(embed.fields[0].value, /tin 4/);
  assert.match(embed.fields[1].name, /mới nhất/);
  assert.ok(embed.fields[1].value.length <= 1024);
  const [ok, cancel] = run.out[1].components[0]
    .toJSON()
    .components.map((button) => button.custom_id);

  // Bị gỡ quyền trong lúc chờ: không xóa.
  perms.setGrants(GUILD, {}, MOD);
  let press = make({ customId: ok });
  await command.handleButton(press, { purge });
  assert.match(press.out[0].content, /không có quyền/);
  assert.equal(channel.deleted.length, 0);
  perms.setGrants(GUILD, { "mod.purge": [ROLE] }, MOD);

  press = make({ customId: cancel });
  await command.handleButton(press, { purge });
  assert.match(press.out[0].content, /Đã hủy/);
  press = make({ customId: ok });
  await command.handleButton(press, { purge });
  assert.match(press.out[0].content, /hết hạn/);
  assert.equal(channel.deleted.length, 0);

  run = make();
  await command.execute(run, { purge });
  const id = run.out[1].components[0].toJSON().components[0].custom_id;
  press = make({ customId: id });
  await command.handleButton(press, { purge });
  assert.equal(channel.deleted[0].length, 5);
  assert.equal(press.out.at(-1).content, "Đã xóa 5 tin.");
  assert.deepEqual(press.out.at(-1).components, []);

  // Tin cũ: có báo trước, tiến độ, nút Dừng; kênh đang chạy thì không nhận đợt mới.
  const aged = channelOf([DAY, 20 * DAY, 21 * DAY, 22 * DAY]);
  run = make({ channel: aged });
  await command.execute(run, { purge });
  assert.match(
    run.out[1].embeds[0].data.description,
    /3 tin quá 14 ngày phải xóa từng tin, ước tính khoảng 1 phút/,
  );
  const okId = run.out[1].components[0].toJSON().components[0].custom_id;
  const second = make({ channel: aged });
  await command.execute(second, { purge });
  let release;
  aged.messages.delete = (messageId) =>
    new Promise((resolve) => {
      aged.single.push(messageId);
      release = resolve;
    });
  press = make({ channel: aged, customId: okId });
  const finished = command.handleButton(press, { purge });
  await new Promise(setImmediate);
  assert.match(press.out[0].content, /Đang xóa 4 tin/);
  assert.match(press.out[1].content, /Đã xóa 1\/4 tin, còn khoảng 1 phút/);
  const stopId = press.out[1].components[0].toJSON().components[0].custom_id;
  assert.match(stopId, /^xoatin:dung:/);
  const blocked = make({
    channel: aged,
    customId: second.out[1].components[0].toJSON().components[0].custom_id,
  });
  await command.handleButton(blocked, { purge });
  assert.match(blocked.out[0].content, /đang có một đợt xóa/);
  const again = make({ channel: aged });
  await command.execute(again, { purge });
  assert.match(again.out[0].content, /đang có một đợt xóa/);
  const halt = make({ channel: aged, customId: stopId });
  await command.handleButton(halt, { purge });
  assert.deepEqual(
    halt.out.map((item) => item.content),
    ["Đang dừng…"],
  );
  release();
  await finished;
  assert.equal(press.out.at(-1).content, "Đã dừng, xóa được 2/4 tin.");
  assert.deepEqual(press.out.at(-1).components, []);
  const late = make({ channel: aged, customId: stopId });
  await command.handleButton(late, { purge });
  assert.match(late.out.at(-1).content, /không còn chạy/);

  assert.ok(ROUTES.some((r) => r.kind === "button" && id.startsWith(r.prefix)));
  assert.ok(loadCommands().includes(command));
}

(async () => {
  await testPurge();
  await testCommand();
  console.log("purge tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
