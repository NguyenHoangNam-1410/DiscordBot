"use strict";

process.env.DB_PATH = ":memory:";
const OWNER = "200000000000000001";
const OUTSIDER = "200000000000000002";
process.env.ADMIN_USER_ID = OWNER;
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { createAdminBackend } = require("../src/webGames/adminBackend");
const { createAdminConsole } = require("../src/webGames/adminConsole");
const { createWebServer } = require("../src/webGames/http");
const oauthApi = require("../src/webGames/discordOAuth");

const G1 = "100000000000000001";
const G2 = "100000000000000002";
const G3 = "100000000000000003";
const guild = (id, name) => ({
  id,
  name,
  iconURL: () => null,
  channels: { cache: new Map() },
  roles: { cache: new Map() },
  members: { me: null, fetch: async () => null },
});
const client = {
  guilds: {
    cache: new Map([
      [G1, guild(G1, "Beta")],
      [G2, guild(G2, "Alpha")],
      [G3, guild(G3, "Gamma")],
    ]),
  },
  users: { fetch: async () => null },
};

// Discord giả: mỗi mã (code) ứng với một người dùng và danh sách server.
const calls = [];
const accounts = {
  "code-owner-1": { id: OWNER, guilds: [G1], scope: "identify guilds" },
  "code-owner-2": {
    id: OWNER,
    guilds: [G1, G2, "999999999999999999"],
    scope: "identify guilds",
  },
  "code-outsider": { id: OUTSIDER, guilds: [G1], scope: "identify guilds" },
  "code-noscope": { id: OWNER, guilds: [G1], scope: "identify" },
};
const fetchImpl = async (url, options = {}) => {
  const path = new URL(url).pathname;
  calls.push({ path, options });
  const ok = (data) => ({ ok: true, status: 200, json: async () => data });
  if (path.endsWith("/oauth2/token/revoke")) return ok({});
  if (path.endsWith("/oauth2/token")) {
    const form = new URLSearchParams(options.body);
    const account = accounts[form.get("code")];
    if (
      !account ||
      !form.get("code_verifier") ||
      form.get("client_secret") !== "secret"
    )
      return { ok: false, status: 400, json: async () => ({}) };
    return ok({
      access_token: "at:" + form.get("code"),
      refresh_token: "rt",
      scope: account.scope,
    });
  }
  const account =
    accounts[String(options.headers.Authorization).replace("Bearer at:", "")];
  if (path.endsWith("/users/@me"))
    return ok({ id: account.id, username: "tester" });
  if (path.endsWith("/users/@me/guilds"))
    return ok(account.guilds.map((id) => ({ id })));
  throw new Error("unexpected " + path);
};

async function main() {
  // Hàm thuần.
  const verifier = oauthApi.newVerifier();
  const authorize = new URL(
    oauthApi.authorizeUrl({
      clientId: "42",
      redirectUri: "https://x/cb",
      state: "s",
      verifier,
    }),
  );
  assert.equal(authorize.searchParams.get("scope"), "identify guilds");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.notEqual(authorize.searchParams.get("code_challenge"), verifier);

  const backend = createAdminBackend(client, { db });
  const access = await backend.discordAccess(OWNER, new Set([G1, G2]));
  assert.deepEqual(
    access.map((x) => x.name),
    ["Alpha", "Beta"],
    "chỉ server có cả hai, xếp theo tên",
  );
  assert.equal(access[0].scope, "full");
  assert.deepEqual(
    await backend.discordAccess(OUTSIDER, new Set([G1, G2])),
    [],
  );

  const config = { origin: "", secure: false };
  const make = (oauth) => {
    const admin = createAdminConsole({ config, backend, oauth });
    return createWebServer({ games: [], config, admin });
  };
  let web = make({ clientId: "42", clientSecret: "secret", fetchImpl });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  const origin = config.origin;
  const get = (path, headers = {}) =>
    fetch(origin + path, { redirect: "manual", headers });
  const cookieOf = (response, name) =>
    response.headers
      .getSetCookie()
      .find((c) => c.startsWith(name + "="))
      ?.split(";")[0];
  // Đi hết vòng: start → callback với mã cho trước, trả về response của callback.
  async function loginWith(
    code,
    { stateOverride, dropCookie, extra = "" } = {},
  ) {
    const start = await get("/api/admin/oauth/start");
    assert.equal(start.status, 302);
    const target = new URL(start.headers.get("location"));
    assert.equal(
      target.origin + target.pathname,
      "https://discord.com/oauth2/authorize",
    );
    assert.equal(
      target.searchParams.get("redirect_uri"),
      origin + "/api/admin/oauth/callback",
    );
    const state = target.searchParams.get("state");
    const stateCookie = cookieOf(start, "web_admin_oauth");
    assert.equal(stateCookie, "web_admin_oauth=" + state);
    assert.match(start.headers.getSetCookie().join(";"), /SameSite=Lax/);
    return get(
      `/api/admin/oauth/callback?code=${code}&state=${stateOverride || state}${extra}`,
      {
        "sec-fetch-site": "cross-site",
        ...(dropCookie ? {} : { Cookie: stateCookie }),
      },
    );
  }

  try {
    assert.deepEqual(await (await get("/api/admin/oauth/config")).json(), {
      enabled: true,
    });
    assert.equal((await fetch(origin + "/admin/login.js")).status, 200);

    // Một server: vào thẳng, có phiên.
    calls.length = 0;
    let response = await loginWith("code-owner-1");
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/admin/");
    const session = cookieOf(response, "web_admin_session");
    assert.ok(session, "có cookie phiên");
    assert.match(
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith("web_admin_session")),
      /HttpOnly; SameSite=Strict/,
    );
    const me = await (
      await get("/api/admin/session", { Cookie: session })
    ).json();
    assert.equal(me.userId, OWNER);
    assert.ok(
      calls.some((c) => c.path.endsWith("/oauth2/token/revoke")),
      "token bị thu hồi",
    );

    // Nhiều server: chọn server.
    response = await loginWith("code-owner-2");
    assert.equal(response.headers.get("location"), "/admin/#pick");
    assert.equal(
      cookieOf(response, "web_admin_session"),
      undefined,
      "chưa có phiên trước khi chọn",
    );
    const pick = cookieOf(response, "web_admin_pick");
    const list = await (
      await get("/api/admin/oauth/guilds", { Cookie: pick })
    ).json();
    assert.deepEqual(
      list.guilds.map((g) => g.name),
      ["Alpha", "Beta"],
    );
    const post = (path, body, cookie) =>
      fetch(origin + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: cookie,
        },
        body: JSON.stringify(body),
      });
    assert.equal(
      (await post("/api/admin/oauth/select", { guildId: G3 }, pick)).status,
      400,
      "server ngoài danh sách",
    );
    assert.equal(
      (await post("/api/admin/oauth/select", { guildId: G2 }, "")).status,
      401,
      "thiếu cookie chọn",
    );
    response = await post("/api/admin/oauth/select", { guildId: G2 }, pick);
    assert.equal(response.status, 200);
    const chosen = cookieOf(response, "web_admin_session");
    assert.equal(
      (await get("/api/admin/channels", { Cookie: chosen })).status,
      200,
    );
    assert.equal(
      (await post("/api/admin/oauth/select", { guildId: G2 }, pick)).status,
      401,
      "cookie chọn dùng một lần",
    );

    // Đang đăng nhập thì đổi server được, không cần đăng nhập lại.
    const { guilds } = await (
      await get("/api/admin/guilds", { Cookie: chosen })
    ).json();
    assert.deepEqual(
      guilds.map((g) => g.name),
      ["Alpha", "Beta", "Gamma"],
    );
    const before = await (
      await get("/api/admin/session", { Cookie: chosen })
    ).json();
    assert.equal(before.guildId, G2);
    assert.equal((await get("/api/admin/guilds")).status, 401);
    assert.equal(
      (await post("/api/admin/guilds/switch", { guildId: "9" }, chosen)).status,
      403,
      "server không có bot",
    );
    response = await post("/api/admin/guilds/switch", { guildId: G1 }, chosen);
    assert.equal(response.status, 200);
    const switched = cookieOf(response, "web_admin_session");
    const after = await (
      await get("/api/admin/session", { Cookie: switched })
    ).json();
    assert.equal(after.guildId, G1);
    assert.equal(after.expiresAt, before.expiresAt, "không gia hạn phiên");
    assert.equal(
      (await get("/api/admin/channels", { Cookie: chosen })).status,
      401,
      "phiên cũ bị hủy",
    );
    // Tab khác còn mở server cũ: không đọc/ghi nhầm sang server mới.
    for (const [opened, status] of [
      [G2, 409],
      [G1, 200],
    ])
      assert.equal(
        (
          await get("/api/admin/channels", {
            Cookie: switched,
            "X-Admin-Guild": opened,
          })
        ).status,
        status,
      );
    // Người dùng thường: chỉ thấy và chỉ đổi được sang server mình có quyền.
    const allowedIn = new Map([
      [G1, true],
      [G2, true],
    ]);
    const memberOf = (id) => ({
      id: OUTSIDER,
      user: { id: OUTSIDER },
      guild: client.guilds.cache.get(id),
      permissions: { has: () => allowedIn.get(id) },
      roles: { cache: new Map() },
    });
    for (const id of [G1, G2])
      client.guilds.cache.get(id).members.fetch = async (user) =>
        String(user) === OUTSIDER ? memberOf(id) : null;
    const link = web.issueAdminTicket(G1, OUTSIDER).split("#ticket=")[1];
    const member = cookieOf(
      await post("/api/admin/login", { ticket: link }, ""),
      "web_admin_session",
    );
    assert.deepEqual(
      (
        await (await get("/api/admin/guilds", { Cookie: member })).json()
      ).guilds.map((g) => g.guildId),
      [G2, G1],
    );
    assert.equal(
      (await post("/api/admin/guilds/switch", { guildId: G3 }, member)).status,
      403,
    );
    allowedIn.set(G2, false);
    assert.equal(
      (await post("/api/admin/guilds/switch", { guildId: G2 }, member)).status,
      403,
      "vừa bị gỡ quyền",
    );
    for (const id of [G1, G2])
      client.guilds.cache.get(id).members.fetch = async () => null;

    // Từ chối đúng cách.
    response = await loginWith("code-owner-1", { stateOverride: "forged" });
    assert.equal(response.headers.get("location"), "/admin/#error=oauth-state");
    response = await loginWith("code-owner-1", { dropCookie: true });
    assert.equal(
      response.headers.get("location"),
      "/admin/#error=oauth-state",
      "thiếu cookie state",
    );
    response = await loginWith("code-outsider");
    assert.equal(response.headers.get("location"), "/admin/#error=noaccess");
    assert.equal(cookieOf(response, "web_admin_session"), undefined);
    response = await loginWith("code-noscope");
    assert.equal(
      response.headers.get("location"),
      "/admin/#error=oauth-failed",
      "thiếu scope",
    );
    response = await loginWith("code-bad");
    assert.equal(
      response.headers.get("location"),
      "/admin/#error=oauth-failed",
    );
    const start = await get("/api/admin/oauth/start");
    const state = new URL(start.headers.get("location")).searchParams.get(
      "state",
    );
    response = await get(
      `/api/admin/oauth/callback?error=access_denied&state=${state}`,
      { Cookie: cookieOf(start, "web_admin_oauth") },
    );
    assert.equal(
      response.headers.get("location"),
      "/admin/#error=oauth-denied",
    );
    // state chỉ dùng được một lần.
    response = await get(
      `/api/admin/oauth/callback?code=code-owner-1&state=${state}`,
      { Cookie: cookieOf(start, "web_admin_oauth") },
    );
    assert.equal(response.headers.get("location"), "/admin/#error=oauth-state");

    // Không có phiên thì không vào được; link /admin web vẫn dùng bình thường.
    assert.equal((await get("/api/admin/channels")).status, 401);
    const ticket = web.issueAdminTicket(G1, OWNER).split("#ticket=")[1];
    response = await post("/api/admin/login", { ticket }, "");
    assert.equal(response.status, 200);
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }

  // Chưa cấu hình secret: tắt đăng nhập Discord.
  web = make({ clientId: "42" });
  await new Promise((resolve) => web.server.listen(0, "127.0.0.1", resolve));
  config.origin = `http://127.0.0.1:${web.server.address().port}`;
  try {
    assert.deepEqual(
      await (await fetch(config.origin + "/api/admin/oauth/config")).json(),
      { enabled: false },
    );
    const response = await fetch(config.origin + "/api/admin/oauth/start", {
      redirect: "manual",
    });
    assert.equal(response.headers.get("location"), "/admin/#error=oauth-off");
  } finally {
    await new Promise((resolve) => web.server.close(resolve));
  }
  console.log("admin oauth tests passed");
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
