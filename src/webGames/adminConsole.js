"use strict";

// Trang quản trị server trên web. Đăng nhập bằng link một lần do /admin web cấp; mọi request
// đều kiểm tra lại quyền admin trên Discord, nên người bị gỡ quyền sẽ mất quyền ngay.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const TICKET_MS = 5 * 60_000;
const SESSION_MS = 30 * 60_000;
const MAX_BODY = 16 * 1024;
const COOKIE = "web_admin_session";
const token = () => randomBytes(32).toString("base64url");

function createAdminConsole({
  config,
  backend,
  logger = null,
  now = Date.now,
}) {
  const tickets = new Map(),
    sessions = new Map();
  const dir = path.join(__dirname, "public/admin");
  const page = {
    type: "text/html; charset=utf-8",
    data: fs.readFileSync(path.join(dir, "index.html")),
  };
  const assets = new Map([
    ["/admin", page],
    ["/admin/", page],
    [
      "/admin/app.js",
      {
        type: "text/javascript; charset=utf-8",
        data: fs.readFileSync(path.join(dir, "app.js")),
      },
    ],
    [
      "/admin/style.css",
      {
        type: "text/css; charset=utf-8",
        data: fs.readFileSync(path.join(dir, "style.css")),
      },
    ],
  ]);
  function prune() {
    for (const map of [tickets, sessions])
      for (const [key, value] of map)
        if (value.expires <= now()) map.delete(key);
  }
  function issueTicket(guildId, userId) {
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
    return `${config.origin}/admin/#ticket=${ticket}`;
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
  async function session(req, cookieValue) {
    const sid = cookieValue(req, COOKIE);
    const value = sid && sessions.get(sid);
    if (!value || value.expires <= now()) {
      if (sid) sessions.delete(sid);
      throw fail(
        401,
        "Phiên quản trị đã hết hạn. Dùng lệnh /admin web trong Discord để lấy link mới.",
      );
    }
    await requireAdmin(value.guildId, value.userId);
    return { sid, ...value };
  }
  // Trả về true nếu request thuộc trang quản trị.
  async function handle(req, res, url, { json, body, allowed, cookieValue }) {
    if (req.method === "GET" && assets.has(url.pathname)) {
      const asset = assets.get(url.pathname);
      res.writeHead(200, { "Content-Type": asset.type });
      res.end(asset.data);
      return true;
    }
    if (!url.pathname.startsWith("/api/admin/")) return false;
    if (!allowed(`admin:${req.socket.remoteAddress}`, 90, 60_000)) {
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
      await requireAdmin(access.guildId, access.userId);
      prune();
      if (sessions.size >= 1000) throw fail(503, "Máy chủ đang bận.");
      const sid = token();
      sessions.set(sid, {
        guildId: access.guildId,
        userId: access.userId,
        expires: now() + SESSION_MS,
      });
      res.setHeader(
        "Set-Cookie",
        `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${SESSION_MS / 1000}${config.secure ? "; Secure" : ""}`,
      );
      json(res, 200, { ok: true, expiresInMs: SESSION_MS });
      return true;
    }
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
