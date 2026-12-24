"use strict";

// Automod: từ cấm, chống spam nhiều kênh, kênh bẫy bot.
// inspect() chạy đồng bộ trên mỗi tin để quyết định ngay; xóa tin và phạt chạy nền.
const { automodConfig } = require("./config");
const { compileWords, contentKey, createSpamTracker } = require("./engine");
const { parseDuration, addDuration } = require("../utils/duration");
const permissions = require("../services/permissionService");

const COOLDOWN_MS = 10_000;
const SEVERITY = { delete: 0, warn: 1, mute: 2, kick: 3, ban: 4 };
const WARN_TTL_MS = 8_000;
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60_000;
const RULE_TEXT = {
  words: "từ cấm",
  spam: "spam nhiều kênh",
  honeypot: "chat vào kênh bẫy",
};
const WARN_TEXT = {
  words: "⚠️ {user}, tin nhắn bị xóa: tin nhắn chứa từ cấm.",
  spam: "⚠️ {user}, tin nhắn bị xóa: gửi cùng một nội dung ở nhiều kênh.",
  honeypot: "⚠️ {user}, tin nhắn bị xóa: chat vào kênh bẫy.",
};

function createAutomod({
  client,
  moderation,
  store = automodConfig(),
  report = () => {},
  logger = null,
  now = Date.now,
}) {
  const tracker = createSpamTracker({ now });
  const matchers = new WeakMap();
  const cooldowns = new Map();
  const sweepTimer = setInterval(() => {
    tracker.sweep();
    for (const [key, at] of cooldowns)
      if (now() - at > COOLDOWN_MS) cooldowns.delete(key);
  }, 60_000);
  sweepTimer.unref?.();

  const matcherOf = (list) => {
    let match = matchers.get(list);
    if (!match) matchers.set(list, (match = compileWords(list)));
    return match;
  };
  const inChannels = (message, ids) =>
    ids.includes(message.channelId) ||
    Boolean(
      message.channel?.parentId && ids.includes(message.channel.parentId),
    );

  function exempt(message, config) {
    if (!config.exemptRoles.length) return false;
    const roles = message.member?.roles?.cache;
    return Boolean(roles && config.exemptRoles.some((id) => roles.has(id)));
  }

  // Trả về true nếu automod đã xử lý tin này (các bộ xử lý khác nên bỏ qua).
  function inspect(message) {
    if (!message.guildId || message.author?.bot || message.webhookId)
      return false;
    const config = store.config(message.guildId);
    const { wordRules, spam, honeypot } = config;
    const rules = wordRules.filter((rule) => rule.enabled);
    if (!rules.length && !spam.enabled && !honeypot.enabled) return false;
    if (exempt(message, config)) return false;

    if (honeypot.enabled && inChannels(message, [honeypot.channelId])) {
      enforce(message, "honeypot", honeypot, [message]);
      return true;
    }
    // Khớp nhiều luật: áp dụng luật có hình phạt nặng nhất.
    let hit = null;
    for (const rule of rules) {
      const matched = matcherOf(rule.list)(message.content);
      if (
        matched &&
        (!hit || SEVERITY[rule.action] > SEVERITY[hit.rule.action])
      )
        hit = { rule, matched };
    }
    if (hit) {
      enforce(message, "words", hit.rule, [message], {
        matched: hit.matched,
        ruleName: hit.rule.name,
        cooldownKey: `words:${hit.rule.id}`,
      });
      return true;
    }
    if (
      spam.enabled &&
      (!spam.channels.length || inChannels(message, spam.channels))
    ) {
      const hits = tracker.record({
        guildId: message.guildId,
        userId: message.author.id,
        key: contentKey(
          message.content,
          [...(message.attachments?.values?.() || [])].map((file) => file.name),
        ),
        channelId: message.channelId,
        messageId: message.id,
        windowMs: spam.windowSeconds * 1000,
        threshold: spam.threshold,
      });
      if (hits) {
        enforce(message, "spam", spam, hits, { channels: hits.length });
        return true;
      }
    }
    return false;
  }

  function enforce(message, rule, settings, messages, detail = {}) {
    run(message, rule, settings, messages, detail).catch((error) =>
      logger?.warn(
        { err: error.message, rule, guildId: message.guildId },
        "automod enforcement failed",
      ),
    );
  }

  async function removeMessages(messages) {
    let failed = 0;
    await Promise.all(
      messages.map(async (item) => {
        try {
          if (typeof item.delete === "function") await item.delete();
          else {
            const channel = client.channels.cache.get(item.channelId);
            await channel?.messages?.delete(item.messageId);
          }
        } catch (error) {
          // Tin đã bị xóa (10008) thì coi như xong.
          if (error.code !== 10008) failed++;
        }
      }),
    );
    return failed;
  }

  async function punish(message, rule, settings, detail = {}) {
    const guild = message.guild;
    const action = settings.action;
    if (action === "delete") return { ok: true };
    if (action === "warn") {
      const warning = await message.channel
        .send({
          content: (settings.warning || WARN_TEXT[rule]).replaceAll(
            "{user}",
            `<@${message.author.id}>`,
          ),
          allowedMentions: { users: [message.author.id] },
        })
        .catch(() => null);
      if (warning)
        setTimeout(
          () => warning.delete().catch(() => {}),
          WARN_TTL_MS,
        ).unref?.();
      return {
        ok: Boolean(warning),
        error: warning ? null : "Không gửi được cảnh cáo",
      };
    }
    const reason = `Automod: ${RULE_TEXT[rule]}${detail.ruleName ? ` (${detail.ruleName})` : ""}`;
    const ctx = {
      guild,
      moderator: guild.members.me,
      targetId: message.author.id,
      reason,
      deleteDays: 7,
    };
    try {
      if (action === "mute") ctx.duration = parseDuration(settings.duration);
      await moderation.run(action, ctx);
      return { ok: true };
    } catch (error) {
      // Chưa cấu hình role mute: dùng timeout của Discord.
      if (
        action === "mute" &&
        error.code === "NO_MUTE_ROLE" &&
        message.member
      ) {
        const ms = Math.min(
          MAX_TIMEOUT_MS,
          addDuration(now(), ctx.duration) - now(),
        );
        try {
          await message.member.timeout(ms, reason);
          return { ok: true, note: "timeout (chưa có role mute)" };
        } catch (timeoutError) {
          return { ok: false, error: timeoutError.message };
        }
      }
      if (error.code === "ALREADY_MUTED" || error.code === "ALREADY_BANNED")
        return { ok: true, note: "đã bị xử lý trước đó" };
      return { ok: false, error: error.message };
    }
  }

  async function run(message, rule, settings, messages, detail) {
    const failedDeletes = await removeMessages(messages);
    // Một người vi phạm liên tục: xóa mọi tin nhưng chỉ phạt một lần mỗi 10 giây.
    const key = `${message.guildId}:${message.author.id}:${detail.cooldownKey || rule}`;
    let result = { ok: true, note: "đã phạt trong 10 giây trước" };
    if (!cooldowns.has(key) || now() - cooldowns.get(key) > COOLDOWN_MS) {
      cooldowns.set(key, now());
      result = await punish(message, rule, settings, detail);
    }
    report({
      guildId: message.guildId,
      rule,
      action: settings.action,
      duration: settings.action === "mute" ? settings.duration : null,
      user: message.author,
      channelId: message.channelId,
      content: message.content,
      matched: detail.matched || null,
      ruleName: detail.ruleName || null,
      channels: detail.channels || null,
      deleted: messages.length - failedDeletes,
      result,
    });
  }

  function stop() {
    clearInterval(sweepTimer);
  }
  return { inspect, stop, tracker };
}

module.exports = { createAutomod, WARN_TEXT };
