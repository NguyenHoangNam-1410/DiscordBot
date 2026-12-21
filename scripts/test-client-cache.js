"use strict";

const assert = require("node:assert/strict");
const { Client, GatewayIntentBits, Collection } = require("discord.js");
const {
  DEFAULTS,
  cacheSettings,
  clientCacheOptions,
} = require("../src/clientCache");

assert.deepEqual(cacheSettings({}), DEFAULTS);
assert.equal(cacheSettings({ MESSAGE_CACHE_MAX: "10" }).maxPerChannel, 10);
assert.equal(cacheSettings({ MESSAGE_CACHE_MAX: "0" }).maxPerChannel, 0);
for (const bad of ["abc", "-5", "999999", ""])
  assert.equal(
    cacheSettings({ MESSAGE_CACHE_MAX: bad }).maxPerChannel,
    DEFAULTS.maxPerChannel,
    `MESSAGE_CACHE_MAX=${bad}`,
  );
assert.equal(
  cacheSettings({ MESSAGE_CACHE_LIFETIME_SECONDS: "5" }).lifetimeSeconds,
  DEFAULTS.lifetimeSeconds,
  "lifetime dưới 30s bị bỏ qua",
);

const options = clientCacheOptions({
  MESSAGE_CACHE_MAX: "3",
  MESSAGE_CACHE_LIFETIME_SECONDS: "60",
  MESSAGE_CACHE_SWEEP_SECONDS: "30",
});
assert.deepEqual(options.sweepers.messages, { interval: 30, lifetime: 60 });
assert.ok(options.sweepers.threads, "giữ sweeper mặc định khác");

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  ...options,
});
try {
  // Cache tin của mỗi kênh bị giới hạn: tin cũ nhất bị loại khi vượt mức.
  const { MessageManager } = require("discord.js");
  const manager = client.options.makeCache(MessageManager, [], MessageManager);
  assert.ok(manager instanceof Collection);
  for (let i = 0; i < 10; i += 1) manager.set(String(i), { id: String(i) });
  assert.equal(manager.size, 3);
  assert.deepEqual([...manager.keys()], ["7", "8", "9"]);
  assert.ok(client.sweepers.intervals.messages, "sweeper tin nhắn đã bật");
} finally {
  client.destroy();
}
console.log("client cache tests passed");
