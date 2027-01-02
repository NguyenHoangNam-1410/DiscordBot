"use strict";

// Trang quản trị server trên web. Đăng nhập bằng link một lần do /admin web cấp; mọi request
// đều kiểm tra lại quyền admin trên Discord, nên người bị gỡ quyền sẽ mất quyền ngay.
const fs = require("node:fs");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const { createHash, randomBytes } = require("node:crypto");
const { MAX_BODY: BANNER_BODY, MIME } = require("../announce/banner");
const { MAX_BODY: TRANSFER_BODY } = require("../configTransfer/service");
const oauthApi = require("./discordOAuth");

const TICKET_MS = 5 * 60_000;
const SESSION_MS = 30 * 60_000;
const MAX_BODY = 16 * 1024;
const COOKIE = "web_admin_session";
const OAUTH_COOKIE = "web_admin_oauth";
const PICK_COOKIE = "web_admin_pick";
const OAUTH_MS = 10 * 60_000;
// Mỗi mục có URL riêng, đều trả index.html; app.js đọc URL để mở đúng mục.
const PAGE_PATH =
  /^\/admin(?:\/(?:channels|permissions|commands(?:\/(?:utilities|games|economy|gacha|chatbot))?|moderation|automod|logs|history|transfer|announce|newcomers|tickets|temp-voice|reaction-roles|chat-points(?:\/(?:overview|rules|rewards|members|tatsu))?|booster|health|giveaway(?:\/\d{1,9})?|stats(?:\/(?:activity|members|emoji|chatbot))?)?)?$/;
const SCRIPTS = [
  "icons",
  "app",
  "home",
  "moderation",
  "audit",
  "health",
  "login",
  "compose",
  "announce",
  "reactionrole",
  "newcomers",
  "tickets",
  "tempvoice",
  "transfer",
  "chatpoints",
  "chatpoints-members",
  "chatpoints-tatsu",
  "chatpoints-reset",
  "giveaway",
  "booster",
  "rolecolors",
  "gameconfig",
  "stats-ui",
  "stats",
  "members",
  "activity",
  "chatbot",
];
const token = () => randomBytes(32).toString("base64url");

function createAdminConsole({
  config,
  backend,
  logger = null,
  now = Date.now,
  // { clientId, clientSecret, fetchImpl }: thiếu một trong hai thì tắt đăng nhập bằng Discord.
  oauth = {},
}) {
  const tickets = new Map(),
    sessions = new Map(),
    oauthStates = new Map(),
    picks = new Map();
  const oauthEnabled = Boolean(oauth.clientId && oauth.clientSecret);
  const redirectUri = () => `${config.origin}/api/admin/oauth/callback`;
  const dir = path.join(__dirname, "public/admin");
  // Nén sẵn một lần lúc khởi động; trình duyệt giữ bản cũ và chỉ hỏi lại xem có đổi không.
  const asset = (file, type) => {
    const data = fs.readFileSync(path.join(dir, file));
    return {
      type: `${type}; charset=utf-8`,
      data,
      gzip: gzipSync(data),
      etag: `W/"${createHash("sha256").update(data).digest("base64url").slice(0, 22)}"`,
    };
  };
  const page = asset("index.html", "text/html");
  const assets = new Map([
    ["/admin/style.css", asset("style.css", "text/css")],
    ["/admin/fonts.css", asset("fonts.css", "text/css")],
    ...SCRIPTS.map((name) => [
      `/admin/${name}.js`,
      asset(`${name}.js`, "text/javascript"),
    ]),
  ]);
  // Font đã nén sẵn (woff2) và không đổi nội dung nên trình duyệt giữ luôn, không hỏi lại.
  const fonts = new Map(
    fs
      .readdirSync(path.join(dir, "fonts"))
      .filter((name) => name.endsWith(".woff2"))
      .map((name) => [
        `/admin/fonts/${name}`,
        fs.readFileSync(path.join(dir, "fonts", name)),
      ]),
  );
  function sendAsset(req, res, { type, data, gzip, etag }) {
    const headers = {
      "Cache-Control": "no-cache",
      ETag: etag,
      Vary: "Accept-Encoding",
    };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const zipped = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    if (zipped) headers["Content-Encoding"] = "gzip";
    res.writeHead(200, { ...headers, "Content-Type": type });
    res.end(zipped ? gzip : data);
  }
  function prune() {
    for (const map of [tickets, sessions, oauthStates, picks])
      for (const [key, value] of map)
        if (value.expires <= now()) map.delete(key);
  }
  // options.path: trang mở sẵn sau khi đăng nhập, ví dụ "giveaway/12".
  function issueTicket(guildId, userId, options = {}) {
    prune();
    for (const [key, value] of tickets)
      if (value.guildId === guildId && value.userId === userId)
        tickets.delete(key);
    if (tickets.size >= 1000)
      throw new Error("Quá nhiều link quản trị đang chờ. Hãy thử lại sau.");
    const ticket = token();
    tickets.set(ticket, {
      guildId: String(guildId),
      userId: String(userId),
      expires: now() + TICKET_MS,
    });
    // Mã nằm sau dấu # nên không đi vào request HTTP, log proxy hay Referer.
    const page = /^giveaway(?:\/\d{1,9})?$/.test(options.path || "")
      ? options.path
      : "";
    return `${config.origin}/admin/${page}#ticket=${ticket}`;
  }
  function fail(status, message) {
    return Object.assign(new Error(message), { httpStatus: status });
  }
  async function requireAdmin(guildId, userId) {
    let ok = false;
    try {
      ok = await backend.isAdmin(guildId, userId);
    } catch {}
    if (!ok)
      throw fail(
        403,
        "Bạn không còn quyền admin trong server này hoặc bot đã rời server.",
      );
  }
  // Người chỉ có quyền "giveaway" (không phải admin) chỉ vào được mục Giveaway.
  async function hasGiveaway(guildId, userId) {
    try {
      if (await backend.isAdmin(guildId, userId)) return true;
      return Boolean(await backend.canGiveaway?.(guildId, userId));
    } catch {
      return false;
    }
  }
  async function requireAccess(guildId, userId, scope) {
    if (scope !== "giveaway") return requireAdmin(guildId, userId);
    if (!(await hasGiveaway(guildId, userId)))
      throw fail(
        403,
        "Bạn không còn quyền quản lý giveaway trong server này hoặc bot đã rời server.",
      );
  }
  const cookieAttrs = (
    maxAge,
    sameSite = "Strict",
    cookiePath = "/api/admin",
  ) =>
    `HttpOnly; SameSite=${sameSite}; Path=${cookiePath}; Max-Age=${maxAge}${config.secure ? "; Secure" : ""}`;
  function setCookies(res, cookies) {
    res.setHeader("Set-Cookie", cookies);
  }
  // Tạo phiên đăng nhập; dùng chung cho link /admin web và đăng nhập Discord.
  function startSession(
    res,
    guildId,
    userId,
    extraCookies = [],
    expires = now() + SESSION_MS,
  ) {
    prune();
    if (sessions.size >= 1000) throw fail(503, "Máy chủ đang bận.");
    const sid = token();
    sessions.set(sid, {
      guildId: String(guildId),
      userId: String(userId),
      expires,
    });
    setCookies(res, [
      `${COOKIE}=${sid}; ${cookieAttrs(Math.ceil((expires - now()) / 1000))}`,
      ...extraCookies,
    ]);
  }
  const redirect = (res, location, cookies = []) => {
    if (cookies.length) setCookies(res, cookies);
    res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
    res.end();
    return true;
  };
  // Đăng nhập bằng Discord: start → Discord → callback → (chọn server) → phiên.
  async function handleOauth(
    req,
    res,
    url,
    route,
    { json, body, cookieValue },
  ) {
    const clearOauth = `${OAUTH_COOKIE}=; ${cookieAttrs(0, "Lax", "/api/admin/oauth")}`;
    if (req.method === "GET" && route === "/oauth/config") {
      json(res, 200, { enabled: oauthEnabled });
      return true;
    }
    if (req.method === "GET" && route === "/oauth/start") {
      if (!oauthEnabled) return redirect(res, "/admin/#error=oauth-off");
      prune();
      if (oauthStates.size >= 500) return redirect(res, "/admin/#error=busy");
      const state = token();
      const verifier = oauthApi.newVerifier();
      oauthStates.set(state, { verifier, expires: now() + OAUTH_MS });
      return redirect(
        res,
        oauthApi.authorizeUrl({
          clientId: oauth.clientId,
          redirectUri: redirectUri(),
          state,
          verifier,
        }),
        // Lax: callback là điều hướng từ discord.com nên cookie Strict sẽ không được gửi kèm.
        [
          `${OAUTH_COOKIE}=${state}; ${cookieAttrs(OAUTH_MS / 1000, "Lax", "/api/admin/oauth")}`,
        ],
      );
    }
    if (req.method === "GET" && route === "/oauth/callback") {
      const state = url.searchParams.get("state") || "";
      const code = url.searchParams.get("code") || "";
      const pending = oauthStates.get(state);
      oauthStates.delete(state);
      // state phải khớp cả cookie của đúng trình duyệt đã bấm đăng nhập lẫn bản ghi trên máy chủ.
      if (
        !state ||
        cookieValue(req, OAUTH_COOKIE) !== state ||
        !pending ||
        pending.expires <= now()
      )
        return redirect(res, "/admin/#error=oauth-state", [clearOauth]);
      if (url.searchParams.get("error") || !code)
        return redirect(res, "/admin/#error=oauth-denied", [clearOauth]);
      let identity;
      try {
        identity = await oauthApi.identify({
          clientId: oauth.clientId,
          clientSecret: oauth.clientSecret,
          redirectUri: redirectUri(),
          code,
          verifier: pending.verifier,
          fetchImpl: oauth.fetchImpl,
        });
      } catch (error) {
        logger?.warn(
          { status: error.discordStatus },
          "admin discord login failed",
        );
        return redirect(res, "/admin/#error=oauth-failed", [clearOauth]);
      }
      let guilds = [];
      try {
        guilds = await backend.discordAccess(identity.id, identity.guildIds);
      } catch {}
      if (!guilds.length)
        return redirect(res, "/admin/#error=noaccess", [clearOauth]);
      logger?.info(
        { userId: identity.id, guilds: guilds.length },
        "admin discord login",
      );
      if (guilds.length === 1) {
        startSession(res, guilds[0].guildId, identity.id, [clearOauth]);
        return redirect(res, "/admin/");
      }
      const pick = token();
      picks.set(pick, {
        userId: identity.id,
        name: identity.name,
        guilds,
        expires: now() + OAUTH_MS,
      });
      return redirect(res, "/admin/#pick", [
        clearOauth,
        `${PICK_COOKIE}=${pick}; ${cookieAttrs(OAUTH_MS / 1000)}`,
      ]);
    }
    const pickValue = () => {
      const id = cookieValue(req, PICK_COOKIE);
      const value = id && picks.get(id);
      if (!value || value.expires <= now())
        throw fail(
          401,
          "Phiên chọn server đã hết hạn. Hãy đăng nhập bằng Discord lại.",
        );
      return { id, value };
    };
    if (req.method === "GET" && route === "/oauth/guilds") {
      const { value } = pickValue();
      json(res, 200, {
        name: value.name,
        guilds: value.guilds.map(({ guildId, name, icon, scope }) => ({
          guildId,
          name,
          icon,
          scope,
        })),
      });
      return true;
    }
    if (req.method === "POST" && route === "/oauth/select") {
      const { id, value } = pickValue();
      const input = await body(req, MAX_BODY);
      const chosen = value.guilds.find(
        (guild) => guild.guildId === String(input?.guildId || ""),
      );
      if (!chosen) throw fail(400, "Server không hợp lệ.");
      // Kiểm tra lại quyền tại thời điểm chọn, phòng khi vừa bị gỡ role.
      await requireAccess(chosen.guildId, value.userId, "giveaway");
      picks.delete(id);
      startSession(res, chosen.guildId, value.userId, [
        `${PICK_COOKIE}=; ${cookieAttrs(0)}`,
      ]);
      json(res, 200, { ok: true, expiresInMs: SESSION_MS });
      return true;
    }
    return false;
  }
  async function session(req, cookieValue, scope = "full") {
    const sid = cookieValue(req, COOKIE);
    const value = sid && sessions.get(sid);
    if (!value || value.expires <= now()) {
      if (sid) sessions.delete(sid);
      throw fail(
        401,
        "Phiên quản trị đã hết hạn. Đăng nhập bằng Discord hoặc dùng lệnh /admin web để lấy link mới.",
      );
    }
    // Các tab dùng chung cookie: tab còn mở server cũ không được đọc/ghi nhầm sang server mới.
    const opened = req.headers["x-admin-guild"];
    if (opened && opened !== value.guildId)
      throw fail(
        409,
        "Bạn đã đổi sang server khác ở tab khác. Hãy tải lại trang.",
      );
    await requireAccess(value.guildId, value.userId, scope);
    return { sid, ...value };
  }
  // Trả về true nếu request thuộc trang quản trị.
  async function handle(
    req,
    res,
    url,
    { json, body, allowed, cookieValue, ip },
  ) {
    const font = req.method === "GET" && fonts.get(url.pathname);
    if (font) {
      res.writeHead(200, {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Type": "font/woff2",
        "Content-Length": font.length,
      });
      res.end(font);
      return true;
    }
    const file = PAGE_PATH.test(url.pathname) ? page : assets.get(url.pathname);
    if (req.method === "GET" && file) {
      sendAsset(req, res, file);
      return true;
    }
    if (!url.pathname.startsWith("/api/admin/")) return false;
    // Đã đăng nhập thì tính theo phiên: nhiều người có thể chung một IP (cùng mạng nhà, 4G).
    const sid = cookieValue(req, COOKIE);
    const [limitKey, limit] =
      sessions.get(sid)?.expires > now()
        ? [`admin-session:${sid}`, 180]
        : [`admin:${ip}`, 90];
    if (!allowed(limitKey, limit, 60_000)) {
      json(res, 429, { error: "Hãy đợi một phút rồi thử lại." });
      return true;
    }
    const route = url.pathname.slice("/api/admin".length);
    if (req.method === "POST" && route === "/login") {
      const { ticket } = await body(req, MAX_BODY);
      const access = typeof ticket === "string" ? tickets.get(ticket) : null;
      if (!access || access.expires <= now())
        throw fail(
          401,
          "Link đã dùng hoặc hết hạn. Dùng lệnh /admin web trong Discord để lấy link mới.",
        );
      tickets.delete(ticket);
      await requireAccess(access.guildId, access.userId, "giveaway");
      startSession(res, access.guildId, access.userId);
      json(res, 200, { ok: true, expiresInMs: SESSION_MS });
      return true;
    }
    if (route.startsWith("/oauth/") || route === "/oauth")
      return handleOauth(req, res, url, route, { json, body, cookieValue });
    if (req.method === "POST" && route === "/logout") {
      const sid = cookieValue(req, COOKIE);
      if (sid) sessions.delete(sid);
      res.setHeader(
        "Set-Cookie",
        `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=0${config.secure ? "; Secure" : ""}`,
      );
      json(res, 200, { ok: true });
      return true;
    }
    if (req.method === "GET" && route === "/session") {
      const current = await session(req, cookieValue, "giveaway");
      let full = false;
      try {
        full = await backend.isAdmin(current.guildId, current.userId);
      } catch {}
      json(res, 200, {
        scope: full ? "full" : "giveaway",
        userId: current.userId,
        guildId: current.guildId,
        // Chỉ để hiện tên và avatar: không lấy được thì vẫn vào trang bình thường.
        user:
          (await backend
            .resolveUser?.(current.guildId, current.userId)
            .catch(() => null)) || null,
        guild: backend.guildInfo?.(current.guildId),
        expiresAt: current.expires,
      });
      return true;
    }
    // Danh sách server để đổi nhanh khi đang đăng nhập.
    if (route === "/guilds" && req.method === "GET") {
      const { userId } = await session(req, cookieValue, "giveaway");
      json(res, 200, { guilds: await backend.discordAccess(userId) });
      return true;
    }
    if (route === "/guilds/switch" && req.method === "POST") {
      const current = await session(req, cookieValue, "giveaway");
      const input = await body(req, MAX_BODY);
      const guildId = String(input?.guildId || "");
      await requireAccess(guildId, current.userId, "giveaway");
      // Phiên mới thay vì sửa phiên cũ: request đang chạy vẫn thuộc đúng server cũ.
      // Giữ nguyên hạn, đổi server không gia hạn đăng nhập.
      startSession(res, guildId, current.userId, [], current.expires);
      sessions.delete(current.sid);
      logger?.info(
        { from: current.guildId, to: guildId, userId: current.userId },
        "admin switched guild",
      );
      json(res, 200, { ok: true });
      return true;
    }
    if (route === "/health" && req.method === "GET") {
      await session(req, cookieValue);
      json(res, 200, await backend.getHealth(url.searchParams.get("range")));
      return true;
    }
    if (route === "/audit" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      const query = Object.fromEntries(
        ["user", "section", "range", "before"].map((name) => [
          name,
          url.searchParams.get(name),
        ]),
      );
      json(res, 200, await backend.getAudit(guildId, query));
      return true;
    }
    if (route === "/overview" && req.method === "GET") {
      const current = await session(req, cookieValue);
      const view = await backend.getOverview(current.guildId);
      if (view.failed.length)
        logger?.warn(
          { guildId: current.guildId, failed: view.failed },
          "admin overview incomplete",
        );
      json(res, 200, {
        ...view,
        failed: view.failed.map(({ name }) => ({ name })),
      });
      return true;
    }
    const giveawayRoute = route.match(
      /^\/giveaways(?:\/(new|\d{1,9})(?:\/(start|end|cancel|reroll))?)?$/,
    );
    if (giveawayRoute) {
      const current = await session(req, cookieValue, "giveaway");
      const [, ref, action] = giveawayRoute;
      const log = (what) =>
        logger?.info(
          { guildId: current.guildId, userId: current.userId, ref, what },
          "admin giveaway action",
        );
      if (!ref && req.method === "GET") {
        json(
          res,
          200,
          await backend.listGiveaways(current.guildId, current.userId),
        );
        return true;
      }
      if (ref && ref !== "new" && !action && req.method === "GET") {
        json(res, 200, await backend.getGiveaway(current.guildId, ref));
        return true;
      }
      if (ref && req.method === "POST") {
        const input = await body(req, 32 * 1024);
        let result;
        if (action) {
          if (ref === "new") throw fail(400, "Hãy lưu giveaway trước.");
          result = await backend.giveawayAction(
            current.guildId,
            ref,
            action,
            input,
            current.userId,
          );
        } else
          result = await backend.saveGiveaway(
            current.guildId,
            ref === "new" ? null : ref,
            input.giveaway,
            current.userId,
          );
        log(action || (ref === "new" ? "create" : "save"));
        json(res, 200, result);
        return true;
      }
    }
    if (route === "/giveaway-config" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const { config: input } = await body(req, MAX_BODY);
      const saved = await backend.setGiveawayConfig(
        current.guildId,
        input,
        current.userId,
      );
      logger?.info(
        { guildId: current.guildId, userId: current.userId },
        "admin updated giveaway config",
      );
      json(res, 200, saved);
      return true;
    }
    const userRoute = route.match(/^\/users\/(\d{17,20})$/);
    if (userRoute && req.method === "GET") {
      const current = await session(req, cookieValue, "giveaway");
      const user = await backend.resolveUser(current.guildId, userRoute[1]);
      if (!user) throw fail(404, "Không tìm thấy người dùng.");
      json(res, 200, user);
      return true;
    }
    if (route === "/booster" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const { config: input } = await body(req, MAX_BODY);
        await backend.setBooster(current.guildId, input, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated booster settings",
        );
      }
      json(
        res,
        200,
        await backend.getBooster(
          current.guildId,
          url.searchParams.get("days") ?? 90,
        ),
      );
      return true;
    }
    if (route === "/announce" && req.method === "GET") {
      const current = await session(req, cookieValue);
      json(res, 200, backend.getAnnounce(current.guildId));
      return true;
    }
    if (route === "/announce" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const input = await body(req, BANNER_BODY);
      json(
        res,
        200,
        await backend.sendAnnounce(current.guildId, input, current.userId),
      );
      return true;
    }
    const snapshotRoute = route.match(
      /^\/chat-points\/snapshots(?:\/(\d{1,9})(?:\/(csv|restore))?)?$/,
    );
    if (snapshotRoute) {
      const [, id, action] = snapshotRoute;
      if (req.method === "GET" && action !== "restore") {
        const { guildId } = await session(req, cookieValue);
        if (action === "csv") {
          const file = await backend.exportPointSnapshot(guildId, id);
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${file.name}"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(file.data);
          return true;
        }
        json(
          res,
          200,
          id
            ? await backend.getPointSnapshot(guildId, id)
            : await backend.listPointSnapshots(guildId),
        );
        return true;
      }
      if (req.method === "POST" && action === "restore") {
        const { guildId, userId } = await session(req, cookieValue);
        const input = await body(req, MAX_BODY);
        const result = backend.restoreChatPoints(guildId, id, input, userId);
        logger?.info(
          { guildId, userId, snapshotId: Number(id) },
          "admin restored chat points",
        );
        json(res, 200, { result });
        return true;
      }
    }
    const pointsView = route.match(
      /^\/chat-points(?:\/(members|history|stats|jobs)(?:\/(\d{17,20}))?)?$/,
    );
    if (pointsView && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      const [, name, userId] = pointsView;
      const param = (key) => url.searchParams.get(key);
      if (userId && name !== "members") throw fail(404, "Không tìm thấy.");
      const view = userId
        ? await backend.getPointMember(guildId, userId)
        : name === "members"
          ? await backend.listPointMembers(guildId, {
              page: param("page"),
              query: param("q"),
            })
          : name === "history"
            ? await backend.getPointHistory(guildId, param("before"))
            : name === "stats"
              ? backend.getPointStats(guildId, param("days"))
              : name === "jobs"
                ? await backend.getPointJobs(guildId)
                : await backend.getChatPoints(guildId);
      json(res, 200, view);
      return true;
    }
    const pointsRoute = route.match(
      /^\/chat-points(?:\/(adjust|reset|clear-voice|tatsu\/(?:read|import|undo)|roles\/(?:scan|start|stop|(\d{17,20}))))?$/,
    );
    if (pointsRoute && req.method === "POST") {
      const { guildId, userId } = await session(req, cookieValue);
      const [, path = "config", memberId] = pointsRoute;
      const action = memberId ? "roles/member" : path;
      const input = await body(req, MAX_BODY);
      const result = await {
        config: () => backend.setChatPoints(guildId, input, userId),
        adjust: () => backend.adjustChatPoints(guildId, input, userId),
        reset: () => backend.resetChatPoints(guildId, input, userId),
        "clear-voice": () => backend.clearVoicePoints(guildId, userId),
        "tatsu/read": () => backend.readTatsuPoints(guildId),
        "tatsu/import": () => backend.importTatsuPoints(guildId, input, userId),
        "tatsu/undo": () => backend.undoTatsuImport(guildId, userId),
        "roles/scan": () => backend.scanPointRoles(guildId),
        "roles/start": () => backend.startPointRoles(guildId, userId),
        "roles/stop": () => backend.stopPointRoles(guildId, userId),
        "roles/member": () =>
          backend.syncPointMember(guildId, memberId, userId),
      }[action]();
      if (action !== "roles/scan")
        logger?.info(
          {
            guildId,
            userId,
            action,
            ...(action === "adjust"
              ? { targetId: input.userId, op: input.op, amount: input.amount }
              : memberId
                ? { targetId: memberId }
                : {}),
          },
          "admin updated chat points",
        );
      json(
        res,
        200,
        action === "config"
          ? await backend.getChatPoints(guildId)
          : { result: result ?? null },
      );
      return true;
    }
    if (route === "/bot-permissions" && req.method === "GET") {
      const page = url.searchParams.get("page");
      // Người chỉ có quyền Giveaway xem được phần của trang Giveaway.
      const { guildId } = await session(
        req,
        cookieValue,
        page === "giveaway" ? "giveaway" : "full",
      );
      json(res, 200, backend.getBotPermissions(guildId, page));
      return true;
    }
    if (route === "/transfer" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(res, 200, await backend.getTransfer(guildId));
      return true;
    }
    if (route === "/transfer/export" && req.method === "GET") {
      const { guildId, userId } = await session(req, cookieValue);
      const file = await backend.exportConfig(
        guildId,
        (url.searchParams.get("sections") || "").split(","),
        userId,
      );
      logger?.info({ guildId, userId }, "admin exported config");
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.name}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(file.data);
      return true;
    }
    const transferRoute = route.match(/^\/transfer\/(preview|apply)$/);
    if (transferRoute && req.method === "POST") {
      const { guildId, userId } = await session(req, cookieValue);
      const input = await body(req, TRANSFER_BODY);
      const applying = transferRoute[1] === "apply";
      const result = applying
        ? await backend.applyConfig(guildId, input, userId)
        : await backend.previewConfig(guildId, input, userId);
      if (applying)
        logger?.info(
          {
            guildId,
            userId,
            sections: result.results.map((item) => item.key),
            failed: result.results.filter((item) => item.error).length,
          },
          "admin imported config",
        );
      json(res, 200, result);
      return true;
    }
    if (route === "/temp-voice" && ["GET", "POST"].includes(req.method)) {
      const { guildId, userId } = await session(req, cookieValue);
      let result;
      if (req.method === "POST") {
        const input = await body(req, MAX_BODY);
        result = await backend.setTempVoice(guildId, input, userId);
        logger?.info({ guildId, userId }, "admin updated temp voice settings");
      } else result = backend.getTempVoice(guildId);
      json(res, 200, result);
      return true;
    }
    if (route === "/tickets" && ["GET", "POST"].includes(req.method)) {
      const { guildId, userId } = await session(req, cookieValue);
      let result;
      if (req.method === "POST") {
        const input = await body(req, MAX_BODY);
        result = await backend.setTickets(guildId, input, userId);
        logger?.info({ guildId, userId }, "admin updated ticket settings");
      } else result = backend.getTickets(guildId);
      json(res, 200, result);
      return true;
    }
    if (route === "/tickets/list" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(
        res,
        200,
        await backend.listTickets(guildId, {
          status: url.searchParams.get("status"),
          before: url.searchParams.get("before"),
        }),
      );
      return true;
    }
    if (route === "/newcomers" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      let result;
      if (req.method === "POST") {
        const input = await body(req, MAX_BODY);
        result = await backend.setNewcomers(
          current.guildId,
          input,
          current.userId,
        );
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated newcomer settings",
        );
      } else result = backend.getNewcomers(current.guildId);
      json(res, 200, result);
      return true;
    }
    if (route === "/newcomers/members" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(
        res,
        200,
        await backend.listNewcomers(guildId, {
          q: url.searchParams.get("q"),
          offset: url.searchParams.get("offset"),
        }),
      );
      return true;
    }
    if (route === "/newcomers/access" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(res, 200, backend.getNewcomerAccess(guildId));
      return true;
    }
    if (route === "/newcomers/log" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(
        res,
        200,
        await backend.getNewcomerLog(guildId, {
          result: url.searchParams.get("result"),
          before: url.searchParams.get("before"),
        }),
      );
      return true;
    }
    if (route === "/newcomers/dm-test" && req.method === "POST") {
      const { guildId, userId } = await session(req, cookieValue);
      const { message } = await body(req, MAX_BODY);
      await backend.testNewcomerDm(guildId, userId, message);
      json(res, 200, { ok: true });
      return true;
    }
    if (route === "/newcomers/action" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const { userId, action } = await body(req, MAX_BODY);
      await backend.newcomerAction(
        current.guildId,
        userId,
        action,
        current.userId,
      );
      logger?.info(
        {
          guildId: current.guildId,
          userId: current.userId,
          target: userId,
          action,
        },
        "admin reviewed newcomer",
      );
      json(res, 200, { ok: true });
      return true;
    }
    if (route === "/reaction-roles" && req.method === "GET") {
      const current = await session(req, cookieValue);
      json(res, 200, backend.getReactionRoles(current.guildId));
      return true;
    }
    const bannerRoute = route.match(/^\/reaction-roles\/(\d{1,9})\/banner$/);
    if (bannerRoute && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      const banner = backend.reactionRoleBanner(guildId, bannerRoute[1]);
      if (!banner) throw fail(404, "Bảng này không có ảnh.");
      res.writeHead(200, {
        "Content-Type": MIME[banner.type],
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(banner.data);
      return true;
    }
    const panelRoute = route.match(
      /^\/reaction-roles(?:\/(\d{1,9})(\/delete)?)?$/,
    );
    if (panelRoute && req.method === "POST") {
      const current = await session(req, cookieValue);
      const [, id = null, removing] = panelRoute;
      const input = await body(req, BANNER_BODY);
      const result = removing
        ? await backend.removeReactionRole(current.guildId, id, current.userId)
        : await backend.saveReactionRole(
            current.guildId,
            id,
            input,
            current.userId,
          );
      logger?.info(
        {
          guildId: current.guildId,
          userId: current.userId,
          panelId: id ?? result.savedId,
          action: removing ? "delete" : id ? "update" : "create",
          draft: input?.asDraft === true,
        },
        "admin updated reaction roles",
      );
      json(res, 200, result);
      return true;
    }
    if (route === "/booster/colors" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const input = await body(req, MAX_BODY);
        await backend.roleColorAction(current.guildId, input, current.userId);
        logger?.info(
          {
            guildId: current.guildId,
            userId: current.userId,
            action: input?.action,
          },
          "admin role color action",
        );
      }
      json(res, 200, await backend.getRoleColors(current.guildId));
      return true;
    }
    const versionRoute = route.match(/^\/booster\/colors\/(\d{1,12})$/);
    if (versionRoute && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(res, 200, backend.getRoleColorDiff(guildId, versionRoute[1]));
      return true;
    }
    if (route === "/booster/events" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      json(
        res,
        200,
        await backend.getBoosterEvents(guildId, {
          type: url.searchParams.get("type"),
          before: url.searchParams.get("before"),
        }),
      );
      return true;
    }
    if (route === "/booster/test" && req.method === "POST") {
      const current = await session(req, cookieValue);
      json(
        res,
        200,
        await backend.testBooster(current.guildId, current.userId),
      );
      return true;
    }
    const boosterRoute = route.match(
      /^\/booster\/(icons|roles)\/(\d{17,20})(?:\/(approve|reject|remove))?$/,
    );
    if (boosterRoute) {
      const current = await session(req, cookieValue);
      const [, kind, userId, action] = boosterRoute;
      if (kind === "icons" && !action && req.method === "GET") {
        const icon = backend.boosterIcon(current.guildId, userId);
        if (!icon) throw fail(404, "Không có icon chờ duyệt.");
        res.writeHead(200, {
          "Content-Type": icon.type,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(icon.data);
        return true;
      }
      if (
        req.method === "POST" &&
        ((kind === "icons" && ["approve", "reject"].includes(action)) ||
          (kind === "roles" && action === "remove"))
      ) {
        await body(req, 1024);
        const result = await backend.boosterAction(
          current.guildId,
          userId,
          action,
          current.userId,
        );
        logger?.info(
          {
            guildId: current.guildId,
            userId: current.userId,
            target: userId,
            action,
          },
          "admin booster action",
        );
        json(res, 200, result);
        return true;
      }
    }
    if (route === "/stats/activity" && req.method === "GET") {
      const current = await session(req, cookieValue);
      const query = {};
      for (const name of ["range", "metric", "channel"]) {
        const value = url.searchParams.get(name);
        if (value) query[name] = value.slice(0, 30);
      }
      json(res, 200, await backend.getActivityStats(current.guildId, query));
      return true;
    }
    if (route === "/stats/activity/history" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const result = await backend.fetchPastMessages(current.guildId);
      logger?.info(
        { guildId: current.guildId, userId: current.userId },
        "admin fetched past messages",
      );
      json(res, 200, result);
      return true;
    }
    if (route === "/stats/chatbot" && req.method === "GET") {
      const current = await session(req, cookieValue);
      const query = {};
      for (const name of ["range", "model", "user"]) {
        const value = url.searchParams.get(name);
        if (value) query[name] = value.slice(0, 200);
      }
      json(res, 200, await backend.getChatbotStats(current.guildId, query));
      return true;
    }
    if (route === "/stats/members" && req.method === "GET") {
      const current = await session(req, cookieValue);
      json(
        res,
        200,
        backend.getMemberStats(
          current.guildId,
          (url.searchParams.get("range") || "").slice(0, 10) || undefined,
        ),
      );
      return true;
    }
    if (route === "/stats/emoji" && req.method === "GET") {
      const current = await session(req, cookieValue);
      const query = {};
      for (const name of [
        "type",
        "range",
        "from",
        "to",
        "kind",
        "source",
        "order",
        "user",
        "key",
      ]) {
        const value = url.searchParams.get(name);
        if (value) query[name] = value.slice(0, 80);
      }
      json(res, 200, await backend.getEmojiStats(current.guildId, query));
      return true;
    }
    if (route === "/channels" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const { blocked } = await body(req, MAX_BODY);
        const saved = await backend.setBlocked(
          current.guildId,
          blocked,
          current.userId,
        );
        logger?.info(
          {
            guildId: current.guildId,
            userId: current.userId,
            blocked: saved.length,
          },
          "admin updated bot-blocked channels",
        );
      }
      json(res, 200, {
        ...(await backend.listChannels(current.guildId)),
        session: {
          userId: current.userId,
          expiresAt: current.expires,
        },
      });
      return true;
    }
    if (route === "/moderation/mutes" && req.method === "GET") {
      const current = await session(req, cookieValue);
      json(res, 200, await backend.getMutes(current.guildId, current.userId));
      return true;
    }
    if (route === "/moderation/unmute" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const { userId } = await body(req, MAX_BODY);
      await backend.unmute(current.guildId, userId, current.userId);
      logger?.info(
        { guildId: current.guildId, userId: current.userId, target: userId },
        "admin unmuted member",
      );
      json(res, 200, { ok: true });
      return true;
    }
    if (route === "/moderation/history" && req.method === "GET") {
      const { guildId } = await session(req, cookieValue);
      const query = Object.fromEntries(
        ["user", "by", "action", "range", "before"].map((name) => [
          name,
          url.searchParams.get(name),
        ]),
      );
      json(res, 200, await backend.getModerationHistory(guildId, query));
      return true;
    }
    if (route === "/moderation" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const input = await body(req, MAX_BODY);
        await backend.setModeration(current.guildId, input, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated moderation settings",
        );
      }
      json(
        res,
        200,
        await backend.getModeration(current.guildId, current.userId),
      );
      return true;
    }
    if (route === "/game-config" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const input = await body(req, 32 * 1024);
        await backend.setGameConfigs(current.guildId, input, current.userId);
        logger?.info(
          {
            guildId: current.guildId,
            userId: current.userId,
            changes: Array.isArray(input?.changes) ? input.changes.length : 0,
          },
          "admin updated game config",
        );
      }
      json(
        res,
        200,
        await backend.getGameConfigs(current.guildId, current.userId),
      );
      return true;
    }
    if (route === "/chatbot-access" && req.method === "POST") {
      const current = await session(req, cookieValue);
      const input = await body(req, MAX_BODY);
      const result = backend.setChatbotAccess(input, current.userId);
      logger?.info(
        { guildId: String(input.guildId), userId: current.userId },
        "owner updated chatbot access",
      );
      json(res, 200, result);
      return true;
    }
    if (route === "/game-config/test-ai" && req.method === "POST") {
      const current = await session(req, cookieValue);
      await body(req, MAX_BODY);
      json(res, 200, await backend.testChatbot(current.guildId));
      return true;
    }
    if (route === "/commands" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const input = await body(req, 32 * 1024);
        await backend.setCommands(current.guildId, input, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated command settings",
        );
      }
      json(res, 200, await backend.getCommands(current.guildId));
      return true;
    }
    if (route === "/automod" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        // Danh sách từ cấm có thể dài (tổng 1000 từ × 64 ký tự, có thể có dấu).
        const { config: input } = await body(req, 192 * 1024);
        await backend.setAutomod(current.guildId, input, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated automod settings",
        );
      }
      json(res, 200, await backend.getAutomod(current.guildId));
      return true;
    }
    if (route === "/logs" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const { config: input } = await body(req, MAX_BODY);
        await backend.setLogs(current.guildId, input, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated server log settings",
        );
      }
      json(res, 200, await backend.getLogs(current.guildId));
      return true;
    }
    if (route === "/permissions" && ["GET", "POST"].includes(req.method)) {
      const current = await session(req, cookieValue);
      if (req.method === "POST") {
        const { grants } = await body(req, 128 * 1024);
        await backend.setPermissions(current.guildId, grants, current.userId);
        logger?.info(
          { guildId: current.guildId, userId: current.userId },
          "admin updated command permissions",
        );
      }
      json(
        res,
        200,
        await backend.listPermissions(current.guildId, current.userId),
      );
      return true;
    }
    json(res, 404, { error: "Không tìm thấy chức năng." });
    return true;
  }
  return { issueTicket, handle, prune };
}

module.exports = { createAdminConsole, TICKET_MS, SESSION_MS };
