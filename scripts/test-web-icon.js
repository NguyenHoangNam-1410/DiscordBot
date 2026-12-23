"use strict";

const assert = require("node:assert/strict");
const { Client, ClientApplication } = require("discord.js");
const { createBotIcon } = require("../src/webGames/botIcon");
const { createWebServer } = require("../src/webGames/http");

async function main() {
  // Dùng đúng lớp của discord.js, chỉ giả phần gọi mạng.
  const client = new Client({ intents: [] });
  const APP = "100000000000000001";
  client.user = { displayAvatarURL: () => "https://cdn.discordapp.com/avatar" };
  client.application = new ClientApplication(client, { id: APP, flags: 0 });
  let calls = 0;
  let time = 1;
  let reply = { id: APP, icon: "abc" };
  client.rest.get = async () => {
    calls++;
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const icon = createBotIcon(client, { now: () => time });
  const expected = `https://cdn.discordapp.com/app-icons/${APP}/abc.png?size=128`;
  assert.deepEqual(await Promise.all([icon(), icon()]), [expected, expected]);
  await icon();
  assert.equal(calls, 1, "nhớ lại, không hỏi Discord mỗi lần");
  time += 61 * 60_000;
  reply = { id: APP, icon: null };
  assert.equal(await icon(), "https://cdn.discordapp.com/avatar");
  time += 61 * 60_000;
  reply = new Error("offline");
  assert.equal(await icon(), "https://cdn.discordapp.com/avatar");
  assert.equal(await createBotIcon({})(), null, "bot chưa sẵn sàng");
  await client.destroy();

  let target = expected;
  const web = createWebServer({
    games: [],
    config: { origin: "", secure: false },
    icon: async () => target,
  });
  try {
    await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${web.server.address().port}/favicon.ico`;
    const response = await fetch(url, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), expected);
    assert.match(response.headers.get("cache-control"), /max-age=3600/);
    target = null;
    assert.equal((await fetch(url)).status, 404);
  } finally {
    await web.stop();
  }
  console.log("web icon tests passed");
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
