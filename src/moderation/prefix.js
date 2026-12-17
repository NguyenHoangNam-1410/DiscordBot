"use strict";

// Lệnh chữ: !ban/!hardban/!softban/!unban <user> [lý do], !kick <user> [lý do],
// !mute/!hardmute <user> [thời gian] [lý do], !unmute <user>.
const permissions = require("../services/permissionService");
const {
  DurationError,
  parseDuration,
  formatDuration,
  looksLikeDuration,
} = require("../utils/duration");
const { ModerationError, DEFAULT_MUTE } = require("./service");

const REASON_MAX = 255;
const COMMANDS = {
  ban: { permission: "mod.ban", usage: "<user> [lý do]" },
  hardban: { permission: "mod.hardban", usage: "<user> [lý do]" },
  softban: { permission: "mod.softban", usage: "<user> [lý do]" },
  unban: { permission: "mod.ban", usage: "<user> [lý do]" },
  kick: { permission: "mod.kick", usage: "<user> [lý do]" },
  mute: {
    permission: "mod.mute",
    usage: "<user> [thời gian, mặc định 2h] [lý do]",
    duration: true,
  },
  hardmute: {
    permission: "mod.hardmute",
    usage: "<user> [thời gian, mặc định 2h] [lý do]",
    duration: true,
  },
  // Quyền của unmute tùy loại mute đang áp dụng.
  unmute: { permission: null, usage: "<user>" },
};
const USER = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

class UsageError extends Error {}

// Tách tham số, giữ nguyên khoảng trắng của lý do.
function parseCommand(content, prefix = process.env.COMMAND_PREFIX || "!") {
  const text = String(content || "");
  if (!text.startsWith(prefix)) return null;
  const body = text.slice(prefix.length);
  const head = /^(\S+)/.exec(body);
  const name = head?.[1].toLowerCase();
  if (!name || !Object.hasOwn(COMMANDS, name)) return null;
  const spec = COMMANDS[name];
  let rest = body.slice(head[0].length).trimStart();
  const take = () => {
    const match = /^(\S+)\s*/.exec(rest);
    if (!match) return null;
    rest = rest.slice(match[0].length);
    return match[1];
  };
  const usage = `Cách dùng: \`${prefix}${name} ${spec.usage}\``;
  const userToken = take();
  const user = userToken && USER.exec(userToken);
  if (!user) return { name, error: usage };
  const targetId = user[1] || user[2];
  let duration = null;
  if (spec.duration) {
    const tokens = [];
    while (rest && looksLikeDuration(/^\S+/.exec(rest)[0])) tokens.push(take());
    if (tokens.length) {
      try {
        duration = parseDuration(tokens.join(" "));
      } catch (error) {
        if (error instanceof DurationError)
          return { name, error: error.message };
        throw error;
      }
    }
  }
  const reason = name === "unmute" ? "" : rest.trim();
  if (reason.length > REASON_MAX)
    return {
      name,
      error: `Lý do tối đa ${REASON_MAX} ký tự (hiện có ${reason.length}).`,
    };
  return { name, targetId, duration, reason: reason || null };
}

const stamp = (ms) =>
  `<t:${Math.floor(ms / 1000)}:f> (<t:${Math.floor(ms / 1000)}:R>)`;

function successText(name, parsed, result) {
  const who = `<@${parsed.targetId}> (\`${parsed.targetId}\`)`;
  const reason = parsed.reason ? `\nLý do: ${parsed.reason}` : "";
  switch (name) {
    case "ban":
      return `🔨 Đã ban ${who}, xóa tin nhắn 7 ngày gần nhất. Role được giữ để trả lại nếu người này được unban và vào lại.${reason}`;
    case "hardban":
      return `🔨 Đã hardban ${who}, xóa tin nhắn 7 ngày gần nhất và bỏ toàn bộ role.${reason}`;
    case "softban":
      return `🔨 Đã softban ${who}, giữ nguyên tin nhắn và role.${reason}`;
    case "unban":
      return `✅ Đã gỡ ban ${who}.${reason}`;
    case "kick":
      return `👢 Đã kick ${who}. Người này có thể vào lại bằng link mời; role được giữ để trả lại.${reason}`;
    case "mute":
    case "hardmute":
      return `🔇 Đã ${name} ${who} trong ${formatDuration(parsed.duration || DEFAULT_MUTE)}, tự gỡ lúc ${stamp(result.expiresAt)}.${
        name === "hardmute"
          ? ` Đã cất ${result.removedRoles} role để trả lại.`
          : ""
      }${reason}`;
    case "unmute":
      return `🔊 Đã gỡ ${result.kind} cho ${who}.${
        result.skipped
          ? ` ${result.skipped} role không trả lại được (đã bị xóa hoặc cao hơn role bot).`
          : ""
      }`;
    default:
      return "Đã xử lý.";
  }
}

function createPrefixHandler({ moderation, store }) {
  async function handle(message) {
    if (!message.guild || message.author?.bot) return false;
    const parsed = parseCommand(message.content);
    if (!parsed) return false;
    const reply = (content) =>
      message
        .reply({
          content,
          allowedMentions: { parse: [], repliedUser: false },
        })
        .catch(() => {});
    const actor = permissions.fromMessage(message);
    let key = COMMANDS[parsed.name].permission;
    if (parsed.name === "unmute" && parsed.targetId) {
      const mute = store.getMute(message.guild.id, parsed.targetId);
      key = mute?.kind === "hardmute" ? "mod.hardmute" : "mod.mute";
    }
    if (!permissions.can(actor, key)) {
      const label =
        permissions.PERMISSIONS.find((item) => item.key === key)?.label || key;
      await reply(`Bạn không có quyền **${label}**.`);
      return true;
    }
    if (parsed.error) {
      await reply(parsed.error);
      return true;
    }
    const moderator =
      message.member ||
      (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!moderator) return true;
    try {
      const result = await moderation.run(parsed.name, {
        guild: message.guild,
        moderator,
        targetId: parsed.targetId,
        reason: parsed.reason,
        duration: parsed.duration,
      });
      await reply(successText(parsed.name, parsed, result));
    } catch (error) {
      if (error instanceof ModerationError) await reply(`❌ ${error.message}`);
      else if (error.code === 10013 || error.code === 10007)
        await reply("❌ Không tìm thấy người dùng này.");
      else if (error.code === 50013)
        await reply(
          "❌ Bot thiếu quyền (Ban Members / Kick Members / Manage Roles) hoặc role bot thấp hơn mục tiêu.",
        );
      else throw error;
    }
    return true;
  }
  return { handle };
}

module.exports = {
  COMMANDS,
  REASON_MAX,
  parseCommand,
  successText,
  createPrefixHandler,
};
