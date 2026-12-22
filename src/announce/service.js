"use strict";

// Thông báo: admin soạn trên web, bot đăng vào kênh. Người gửi chỉ được ghi ở Mod log,
// không có trên tin đăng.
const { PermissionFlagsBits } = require("discord.js");
const blocks = require("../services/channelBlockService");

const LIMITS = Object.freeze({
  title: 256,
  message: 2000, // tính cả dòng ping
  dialog: 4096,
  roles: 10,
});
const DEFAULT_COLOR = 0x5865f2;
const COOLDOWN_MS = 5000;
const STYLES = ["message", "dialog"];
const PINGS = ["none", "here", "everyone", "roles"];

const fail = (message, httpStatus = 400) =>
  Object.assign(new Error(message), { httpStatus });

// ":ten:" → "<:ten:ID>" nếu server có emoji đó; @everyone/@here gõ trong nội dung không ping
// (chỉ mục Ping mới ping), nên chèn ký tự ẩn để Discord không hiểu là lời gọi.
function prepareText(guild, text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(
      /(<a?:\w{2,32}:\d+>)|:([\w~]{2,32}):/g,
      (all, full, name) =>
        full ||
        String(
          guild.emojis?.cache?.find?.(
            (emoji) => emoji.name === name && emoji.available !== false,
          ) || all,
        ),
    )
    .replace(/@(everyone|here)/g, "@\u200b$1")
    .trim();
}

function createAnnounceService({ db, logger = null, now = Date.now } = {}) {
  let onSentListener = null;
  const recent = new Map(); // guild:user -> lần gửi gần nhất

  // Kiểm tra dữ liệu và dựng tin; lỗi thì báo cho người soạn, chưa gửi gì.
  function build(guild, input) {
    if (!input || typeof input !== "object")
      throw fail("Dữ liệu thông báo không hợp lệ.");
    const style = STYLES.includes(input.style) ? input.style : null;
    const ping = PINGS.includes(input.ping) ? input.ping : null;
    if (!style || !ping) throw fail("Dữ liệu thông báo không hợp lệ.");

    const channel = guild.channels.cache.get(String(input.channelId || ""));
    if (!channel) throw fail("Hãy chọn kênh đăng.");
    const kind = blocks
      .listGuildChannels(guild, db)
      .channels.find((item) => item.id === channel.id)?.kind;
    if (!["text", "announcement"].includes(kind))
      throw fail("Chỉ đăng được vào kênh chat hoặc kênh thông báo.");
    if (blocks.isChannelBlocked(channel, db))
      throw fail("Kênh này đang chặn bot. Bỏ chặn ở mục Kênh chặn bot trước.");

    const permissions = guild.members.me
      ? channel.permissionsFor(guild.members.me)
      : null;
    const can = (flag) => !permissions || permissions.has(flag);
    if (
      !can(PermissionFlagsBits.ViewChannel) ||
      !can(PermissionFlagsBits.SendMessages)
    )
      throw fail("Bot không có quyền gửi tin ở kênh này.");
    if (style === "dialog" && !can(PermissionFlagsBits.EmbedLinks))
      throw fail("Bot thiếu quyền Embed Links ở kênh này.");

    let pingText = "";
    let roles = [];
    if (ping === "roles") {
      roles = [
        ...new Set(
          (Array.isArray(input.pingRoles) ? input.pingRoles : []).map(String),
        ),
      ];
      if (!roles.length) throw fail("Hãy chọn role cần ping.");
      if (roles.length > LIMITS.roles)
        throw fail(`Chỉ ping tối đa ${LIMITS.roles} role.`);
      const found = roles.map((id) =>
        id === guild.id ? null : guild.roles.cache.get(id),
      );
      if (found.some((role) => !role))
        throw fail("Có role không còn trong server.");
      const silent = found.find((role) => !role.mentionable);
      if (silent && !can(PermissionFlagsBits.MentionEveryone))
        throw fail(
          `Bot thiếu quyền "Mention @everyone, @here, and All Roles" để ping role ${silent.name}.`,
        );
      pingText = roles.map((id) => `<@&${id}>`).join(" ");
    } else if (ping !== "none") {
      if (!can(PermissionFlagsBits.MentionEveryone))
        throw fail(
          'Bot thiếu quyền "Mention @everyone, @here, and All Roles" ở kênh này.',
        );
      pingText = "@" + ping;
    }
    const allowedMentions = {
      parse: ping === "everyone" || ping === "here" ? ["everyone"] : [],
      roles,
      users: [],
    };

    const text = prepareText(guild, input.content);
    const title =
      style === "dialog"
        ? prepareText(guild, input.title).replace(/\s*\n\s*/g, " ")
        : "";
    if (!text && !title) throw fail("Hãy nhập nội dung thông báo.");
    let payload;
    if (style === "dialog") {
      if (title.length > LIMITS.title)
        throw fail(`Tiêu đề tối đa ${LIMITS.title} ký tự (kể cả mã emoji).`);
      if (text.length > LIMITS.dialog)
        throw fail(`Nội dung tối đa ${LIMITS.dialog} ký tự (kể cả mã emoji).`);
      const color = input.color == null ? DEFAULT_COLOR : hex(input.color);
      const embed = { color };
      if (title) embed.title = title;
      if (text) embed.description = text;
      payload = { embeds: [embed], allowedMentions };
      if (pingText) payload.content = pingText;
    } else {
      const content = [pingText, text].filter(Boolean).join("\n");
      if (content.length > LIMITS.message)
        throw fail(
          `Tin thường tối đa ${LIMITS.message} ký tự (kể cả ping và mã emoji). Dùng dạng khung để viết dài hơn.`,
        );
      payload = { content, allowedMentions };
    }
    return { channel, style, pingText, title, text, payload };
  }
  function hex(value) {
    const match = /^#([0-9a-f]{6})$/i.exec(String(value));
    if (!match) throw fail("Màu không hợp lệ.");
    return parseInt(match[1], 16);
  }

  async function send(guild, input, userId) {
    const post = build(guild, input);
    // Bấm hai lần hoặc mở hai tab không đăng trùng.
    const key = `${guild.id}:${userId}`;
    if (now() - (recent.get(key) ?? -Infinity) < COOLDOWN_MS)
      throw fail("Bạn vừa gửi thông báo. Chờ vài giây rồi thử lại.", 429);
    recent.set(key, now());
    let message;
    try {
      message = await post.channel.send(post.payload);
    } catch (error) {
      recent.delete(key);
      logger?.warn(
        { guildId: guild.id, channelId: post.channel.id, err: error.message },
        "announcement failed",
      );
      throw fail(`Discord không nhận tin: ${error.message}`, 502);
    }
    let logged = false;
    try {
      logged = Boolean(
        onSentListener?.({
          guildId: guild.id,
          channelId: post.channel.id,
          messageId: message.id,
          userId: String(userId),
          style: post.style,
          ping: post.pingText,
          title: post.title,
          text: post.text,
        }),
      );
    } catch (error) {
      logger?.warn(
        { guildId: guild.id, err: error.message },
        "announcement log failed",
      );
    }
    return {
      url: `https://discord.com/channels/${guild.id}/${post.channel.id}/${message.id}`,
      logged,
    };
  }
  return {
    build,
    send,
    // listener trả về true khi đã đưa vào hàng đợi Mod log.
    onSent(listener) {
      onSentListener = listener;
    },
  };
}

let shared = null;
function announcements(options) {
  return (shared ||= createAnnounceService(options));
}

module.exports = { createAnnounceService, announcements, LIMITS };
