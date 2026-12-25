"use strict";

const assert = require("node:assert/strict");
const { clientIp } = require("../src/webGames/clientIp");
const { createWebServer } = require("../src/webGames/http");
const { createAdminConsole } = require("../src/webGames/adminConsole");

const ipOf = (remoteAddress, forwarded) =>
  clientIp({
    socket: { remoteAddress },
    headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded },
  });

// Qua proxy cùng máy: lấy địa chỉ cuối; các địa chỉ trước do khách gửi.
assert.equal(ipOf("127.0.0.1", "203.0.113.5"), "203.0.113.5");
assert.equal(ipOf("::ffff:127.0.0.1", "203.0.113.5"), "203.0.113.5");
assert.equal(ipOf("::1", "1.1.1.1, 203.0.113.5"), "203.0.113.5");
assert.equal(ipOf("127.0.0.1", "::ffff:203.0.113.5"), "203.0.113.5");
// Không có header hoặc header sai: dùng IP kết nối.
assert.equal(ipOf("127.0.0.1"), "127.0.0.1");
assert.equal(ipOf("127.0.0.1", "không phải ip"), "127.0.0.1");
assert.equal(ipOf("127.0.0.1", "203.0.113.5, "), "127.0.0.1");
assert.equal(ipOf(undefined), "");
// Kết nối thẳng từ ngoài: không tin header.
assert.equal(ipOf("198.51.100.7", "203.0.113.5"), "198.51.100.7");
// IPv6: tính theo dải /64.
assert.equal(ipOf("127.0.0.1", "2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
assert.equal(ipOf("127.0.0.1", "2001:db8:1:2::9"), "2001:db8:1:2::/64");
assert.equal(ipOf("127.0.0.1", "2001:db8::1"), "2001:db8:0:0::/64");
assert.equal(ipOf("fe80::1%eth0"), "fe80:0:0:0::/64");

async function testServer() {
  const config = { origin: "http://127.0.0.1", secure: false };
  const admin = createAdminConsole({ config, backend: {} });
  const web = createWebServer({ games: [], config, admin });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  const origin =
    (config.origin = `http://127.0.0.1:${web.server.address().port}`);
  const hit = async (forwarded) => {
    const response = await fetch(origin + "/api/admin/session", {
      headers: { "X-Forwarded-For": forwarded },
    });
    await response.arrayBuffer();
    return response.status;
  };
  try {
    for (let i = 0; i < 90; i++)
      assert.equal(await hit(`10.0.0.${i}, 203.0.113.5`), 401);
    assert.equal(await hit("9.9.9.9, 203.0.113.5"), 429, "giả IP không thoát");
    assert.equal(await hit("203.0.113.6"), 401, "khách khác không bị vạ lây");
  } finally {
    await web.stop();
  }
}
testServer().then(() => console.log("web client ip tests passed"));
