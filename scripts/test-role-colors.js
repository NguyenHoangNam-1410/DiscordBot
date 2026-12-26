"use strict";

process.env.DB_PATH = ":memory:";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Collection, Events } = require("discord.js");
const { db } = require("../src/db");
const { createRoleColors } = require("../src/roleColors/service");
const { KEEP } = require("../src/roleColors/store");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminAudit } = require("../src/adminAudit");

const G = "100000000000000001";
const ADMIN = "200000000000000001";
const FEATURE = "ENHANCED_ROLE_COLORS";
const HOLO = [11127295, 16759788, 16761760];
const id = (n) => "40000000000000000" + n;
const MINUTE = 60_000;
let time = Date.parse("2026-12-01T00:00:00Z");
const edits = [];
const notes = [];
const broken = new Set();

const shape = ([
  primaryColor,
  secondaryColor = null,
  tertiaryColor = null,
]) => ({
  primaryColor,
  secondaryColor,
  tertiaryColor,
});
const guild = {
  id: G,
  name: "Server thử",
  features: [FEATURE],
  members: {
    me: {
      permissions: { has: () => true },
      roles: { highest: { position: 50 } },
    },
    fetch: async () => {
      throw new Error("no");
    },
  },
  roles: { cache: new Collection() },
};
const role = (n, name, colors, position = n) => {
  const item = {
    id: id(n),
    name,
    position,
    guild,
    colors: shape(colors),
    async edit({ colors: next, reason }) {
      if (broken.has(item.id))
        throw Object.assign(new Error("Missing"), { code: 50013 });
      if (next.secondaryColor != null) assert.ok(guild.features.length);
      edits.push([item.name, reason]);
      item.colors = next;
    },
  };
  guild.roles.cache.set(item.id, item);
  return item;
};
const red = role(1, "Đỏ", [0xff0000]);
const sun = role(2, "Hoàng hôn", [0xff0000, 0xffaa00]);
const holo = role(3, "Cầu vồng", HOLO);
const high = role(4, "Chủ", [1, 2], 90);
const edited = role(5, "Sửa tay", [3, 4]);
const mine = (item) => Object.values(item.colors);

const gate = createRoleColors({
  db,
  now: () => time,
  notify: async (_guild, text) => notes.push(text),
});
const { store } = gate;
const list = () => store.list(G);
// Discord đổi màu role: gửi sự kiện như thật.
function paint(item, colors) {
  const before = { colors: item.colors };
  item.colors = shape(colors);
  gate.onRoleUpdate(before, item);
}
async function lose() {
  // Role bị hạ màu trước, sau đó Discord mới báo mất ưu đãi.
  for (const item of [sun, holo, edited]) paint(item, [mine(item)[0]]);
  await gate.check(guild);
  guild.features = [];
  await gate.check(guild);
}

async function main() {
  // Tự lưu khi còn ưu đãi; không lưu lại bản giống hệt; chờ màu đứng yên 10 phút.
  await gate.check(guild);
  await gate.check(guild);
  assert.equal(list().length, 1);
  paint(red, [0x00ff00]);
  await gate.check(guild);
  assert.equal(list().length, 1, "vừa đổi thì chưa lưu");
  time += 11 * MINUTE;
  await gate.check(guild);
  assert.equal(list().length, 2);
  const good = list()[0].id;

  // Mất ưu đãi: không lưu nhầm màu đã bị hạ.
  time += 60 * MINUTE;
  await lose();
  assert.equal(list()[0].id, good);
  assert.equal(store.state(G).snapshotId, good);
  assert.match(notes.at(-1), /\*\*4\*\* role/);
  assert.throws(() => gate.remove(guild, good), /chưa xóa được/);
  assert.equal(
    gate.diff(guild, good).rows.find((row) => row.id === sun.id).problem,
    "Cần ưu đãi màu nâng cao",
  );
  assert.throws(() => gate.restore(guild, good, [sun.id], ADMIN), /Không có/);
  time += 11 * MINUTE;
  await gate.check(guild);
  assert.ok(store.state(G).after);
  // Trong lúc mất ưu đãi có người sửa tay một role.
  paint(edited, [0x123456]);
  time += 20 * MINUTE;
  await gate.check(guild);
  assert.equal(list().length, 2, "không tự lưu khi không có ưu đãi");
  assert.equal(gate.pending(guild), 2);

  // Có lại ưu đãi: áp lại đúng role, giữ role sửa tay.
  guild.features = [FEATURE];
  await gate.check(guild);
  assert.deepEqual(mine(sun), [0xff0000, 0xffaa00, null]);
  assert.deepEqual(mine(holo), HOLO);
  assert.deepEqual(mine(edited), [0x123456, null, null]);
  assert.equal(edits.length, 2);
  assert.match(notes.at(-1), /\*\*2\*\* role \(1 role đã sửa tay/);
  assert.equal(store.state(G).lostAt, null);
  await gate.check(guild);
  assert.equal(edits.length, 2, "không áp lần nữa");

  // Tắt tự áp lại: chỉ báo, không sửa.
  gate.setAuto(guild, false);
  time += 11 * MINUTE;
  await gate.check(guild);
  await lose();
  const count = edits.length;
  guild.features = [FEATURE];
  await gate.check(guild);
  assert.equal(edits.length, count);
  assert.match(notes.at(-1), /đang chờ bạn/);
  gate.setAuto(guild, true);

  // Bot tắt lúc ưu đãi mất và có lại: so với trạng thái đã lưu.
  const other = createRoleColors({ db, now: () => time });
  assert.equal(other.store.state(G).enhanced, true);

  // Áp bằng tay: chỉ role được chọn, lưu màu hiện tại trước, role lỗi không chặn role khác.
  time += 11 * MINUTE;
  broken.add(sun.id);
  const versions = list().length;
  const run = gate.restore(guild, good, [sun.id, holo.id, high.id], ADMIN);
  assert.equal(run.rows.length, 2);
  assert.deepEqual(gate.view(guild).job, { done: 0, total: 2 });
  assert.throws(() => gate.restore(guild, good, [sun.id], ADMIN), /Đang áp/);
  assert.deepEqual(await run.task, { applied: 1, failed: 1 });
  assert.equal(list().length, versions + 1);
  assert.equal(list()[0].kind, "before");
  assert.deepEqual(mine(holo), HOLO);
  assert.deepEqual(mine(edited), [0x123456, null, null], "không chọn thì giữ");
  broken.clear();

  // Role bị xóa thì bỏ qua.
  guild.roles.cache.delete(red.id);
  assert.equal(gate.diff(guild, good).missing, 1);

  // Admin web và lịch sử chỉnh sửa.
  {
    const audit = createAdminAudit(db);
    const client = new EventEmitter();
    client.guilds = { cache: new Collection([[G, guild]]) };
    client.users = { fetch: async () => null };
    const backend = createAdminBackend(client, { db, roleColors: gate, audit });
    backend.roleColorAction(G, { action: "save", note: " Tết " }, ADMIN);
    const view = await backend.getRoleColors(G);
    assert.equal(view.versions[0].note, "Tết");
    assert.equal(view.versions[0].changed, 0);
    assert.ok(view.versions[0].by.includes(ADMIN));
    assert.throws(
      () => backend.roleColorAction(G, { action: "x" }, ADMIN),
      /không hợp lệ/,
    );
    assert.throws(
      () =>
        backend.roleColorAction(
          G,
          { action: "save", note: "x".repeat(101) },
          ADMIN,
        ),
      /tối đa/,
    );
    backend.roleColorAction(
      G,
      { action: "delete", id: view.versions[0].id },
      ADMIN,
    );
    assert.throws(
      () => backend.getRoleColorDiff(G, view.versions[0].id),
      /còn/,
    );
    const log = audit.list(G, { section: "booster" });
    assert.equal((log.rows || log).length, 2);
  }

  // Giữ số bản có hạn, xóa bản tự lưu cũ trước bản lưu tay.
  gate.save(guild, "giữ lại", ADMIN);
  for (let i = 0; i < KEEP + 5; i++)
    store.add(G, { at: time, kind: "auto", roles: [] });
  assert.equal(list().length, KEEP);
  assert.ok(list().some((version) => version.note === "giữ lại"));

  // Gắn sự kiện.
  const client = new EventEmitter();
  client.guilds = { cache: new Collection([[G, guild]]) };
  gate.attach(client);
  assert.equal(client.listenerCount(Events.GuildRoleUpdate), 1);
  client.emit(Events.GuildUpdate, { features: [] }, guild);
  gate.stop();
  console.log("role colors ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
