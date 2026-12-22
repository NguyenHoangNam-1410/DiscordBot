"use strict";

const assert = require("node:assert/strict");
const { fetchRankings } = require("../src/chatPoints/tatsu");

const id = (n) => "2000000000000" + String(10000 + n);
const people = Array.from({ length: 250 }, (_, i) => ({
  rank: i + 1,
  user_id: id(i),
  score: 1000 - i,
}));
const reply = (status, body = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

(async () => {
  const waits = [];
  const wait = async (ms) => waits.push(ms);
  const base = { key: "khoa", guildId: "100000000000000001", wait };
  const seen = [];
  const replies = [
    // Bị giới hạn rồi lỗi máy chủ: chờ và thử lại đúng trang đó.
    () =>
      reply(429, {}, { "x-ratelimit-reset": String(Date.now() / 1000 + 30) }),
    () => reply(502),
  ];
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.Authorization, "khoa");
    assert.equal(options.method, undefined, "chỉ đọc");
    const offset = Number(new URL(url).searchParams.get("offset"));
    seen.push(offset);
    if (offset === 100 && replies.length) return replies.shift()();
    return reply(200, { rankings: people.slice(offset, offset + 100) });
  };
  const rows = await fetchRankings({ ...base, fetchImpl });
  assert.equal(rows.length, 250);
  assert.deepEqual(rows[0], { userId: id(0), score: 1000 });
  assert.deepEqual(seen, [0, 100, 100, 100, 200, 250]);
  assert.ok(waits.some((ms) => ms > 25_000 && ms <= 65_000));

  // API bỏ qua offset: dừng thay vì lặp mãi.
  let calls = 0;
  const same = async () => (
    calls++,
    reply(200, { rankings: people.slice(0, 9) })
  );
  assert.equal((await fetchRankings({ ...base, fetchImpl: same })).length, 9);
  assert.equal(calls, 2);

  for (const [response, pattern] of [
    [() => reply(401), /Khóa Tatsu không đúng/],
    [() => reply(200, { khac: 1 }), /định dạng/],
    [() => reply(200, { rankings: [{ user_id: "x", score: 1 }] }), /định dạng/],
    [
      () => {
        throw new Error("mất mạng");
      },
      /Không kết nối được/,
    ],
  ])
    await assert.rejects(
      fetchRankings({ ...base, fetchImpl: async () => response() }),
      pattern,
    );
  console.log("tatsu rankings tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
