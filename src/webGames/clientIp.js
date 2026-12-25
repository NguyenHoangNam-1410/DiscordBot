"use strict";

const net = require("node:net");

const LOOPBACK = new Set(["127.0.0.1", "::1"]);
const plain = (ip) =>
  String(ip || "")
    .trim()
    .replace(/%.*$/, "")
    .replace(/^::ffff:(?=\d+\.)/i, "");

// Một nhà mạng thường cấp cả dải /64 IPv6 cho một khách, nên tính cả dải là một người.
function network(ip) {
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = new URL(`http://[${ip}]`).hostname
    .slice(1, -1)
    .split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return groups.slice(0, 4).join(":") + "::/64";
}

// IP của khách, dùng làm khóa rate limit. Chỉ tin X-Forwarded-For khi kết nối đến từ proxy cùng
// máy (Tailscale Funnel, Nginx, Caddy), và chỉ lấy địa chỉ cuối: phần proxy tự ghi, các địa chỉ
// phía trước do khách gửi nên giả được.
function clientIp(req) {
  const direct = plain(req.socket.remoteAddress);
  if (!LOOPBACK.has(direct)) return network(direct);
  const last = plain(
    String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .at(-1),
  );
  return network(net.isIP(last) ? last : direct);
}

module.exports = { clientIp };
