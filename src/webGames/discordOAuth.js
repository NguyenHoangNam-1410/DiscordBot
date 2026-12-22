"use strict";

// Đăng nhập trang quản trị bằng Discord OAuth2 (Authorization Code + PKCE).
// Chỉ xin scope identify + guilds; token chỉ dùng trong lúc xử lý callback rồi bị thu hồi, không lưu lại.
const { createHash, randomBytes } = require("node:crypto");

const API = "https://discord.com/api/v10";
const AUTHORIZE = "https://discord.com/oauth2/authorize";
const SCOPE = "identify guilds";
const TIMEOUT_MS = 8000;

const base64url = (buffer) => Buffer.from(buffer).toString("base64url");
const newVerifier = () => base64url(randomBytes(48));
const challengeOf = (verifier) =>
  base64url(createHash("sha256").update(verifier).digest());

function authorizeUrl({ clientId, redirectUri, state, verifier }) {
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: "S256",
    prompt: "none",
  }).toString();
  return url.toString();
}

async function call(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok)
    throw Object.assign(new Error(`Discord trả về ${response.status}.`), {
      discordStatus: response.status,
    });
  return response.json();
}

// Trả về { id, name, avatar, guildIds } của người đăng nhập; luôn thu hồi token sau khi đọc xong.
async function identify({
  clientId,
  clientSecret,
  redirectUri,
  code,
  verifier,
  fetchImpl = fetch,
}) {
  const form = (data) => new URLSearchParams(data).toString();
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  const tokens = await call(fetchImpl, `${API}/oauth2/token`, {
    method: "POST",
    headers,
    body: form({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  const access = String(tokens.access_token || "");
  if (!access) throw new Error("Discord không trả về token.");
  const auth = { Authorization: `Bearer ${access}` };
  try {
    const granted = String(tokens.scope || "").split(/\s+/);
    if (!SCOPE.split(" ").every((scope) => granted.includes(scope)))
      throw new Error("Thiếu quyền truy cập cần thiết.");
    const [user, guilds] = await Promise.all([
      call(fetchImpl, `${API}/users/@me`, { headers: auth }),
      call(fetchImpl, `${API}/users/@me/guilds`, { headers: auth }),
    ]);
    if (!/^\d{17,20}$/.test(String(user?.id || "")))
      throw new Error("Không đọc được tài khoản Discord.");
    return {
      id: String(user.id),
      name: String(user.global_name || user.username || user.id).slice(0, 80),
      guildIds: new Set(
        (Array.isArray(guilds) ? guilds : []).map((guild) => String(guild.id)),
      ),
    };
  } finally {
    // Best effort: token không còn cần nên thu hồi ngay.
    for (const key of ["access_token", "refresh_token"]) {
      if (!tokens[key]) continue;
      call(fetchImpl, `${API}/oauth2/token/revoke`, {
        method: "POST",
        headers,
        body: form({
          client_id: clientId,
          client_secret: clientSecret,
          token: tokens[key],
          token_type_hint: key,
        }),
      }).catch(() => {});
    }
  }
}

module.exports = { authorizeUrl, identify, newVerifier, SCOPE };
