"use strict";

// Giveaway: hộp thông báo có nút tham gia, tự kết thúc khi hết giờ, reroll, trao role thưởng.
const { randomInt } = require("node:crypto");
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits: Flags,
} = require("discord.js");
const {
  giveawayStore,
  normalizeInput,
  durationMs,
  MIN_MS,
} = require("./store");
const { runUnblocked } = require("../services/permissionService");

const COLOR_RUNNING = 0xf5a623;
const COLOR_DONE = 0x99aab5;
const TICK_MS = 5_000;
const REFRESH_MS = 5_000;
const MAX_CHECKS = 200;
const PREFIX = "giveaway:";
const SEND_PERMS = [
  [Flags.ViewChannel, "Xem kênh"],
  [Flags.SendMessages, "Gửi tin nhắn"],
  [Flags.EmbedLinks, "Nhúng liên kết"],
];

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { httpStatus: status, code: "GIVEAWAY" });
const mentionRoles = (ids) => ids.map((id) => `<@&${id}>`).join(" ");
const mentionUsers = (ids) => ids.map((id) => `<@${id}>`).join(", ");
const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return [];
  if (Array.isArray(roles)) return roles.map(String);
  if (roles.cache) return [...roles.cache.keys()].map(String);
  return [];
}
// Lý do không được tham gia (null = được).
function ineligible(giveaway, roleIds) {
  const roles = new Set(roleIds);
  const banned = giveaway.bannedRoles.filter((id) => roles.has(id));
  if (banned.length)
    return `Bạn có role ${mentionRoles(banned)} nên không thể tham gia giveaway này.`;
  if (
    giveaway.requiredRoles.length &&
    !giveaway.requiredRoles.some((id) => roles.has(id))
  )
    return `Giveaway này chỉ dành cho ${mentionRoles(giveaway.requiredRoles)}.`;
  return null;
}

function createGiveawayService({
  client = null,
  store = giveawayStore(),
  logger = null,
  now = Date.now,
  random = randomInt,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  tickMs = TICK_MS,
} = {}) {
  let tickTimer = null;
  const refreshTimers = new Map();
  const ending = new Set();

  const guildOf = (guildId) => client?.guilds?.cache?.get(String(guildId));
  const label = (giveaway) =>
    `#${giveaway.seq}${giveaway.title ? ` · ${giveaway.title}` : ""}`;
  // Role đề cập khi bắt đầu: tự chọn > role chỉ định > role ping chung.
  function effectiveMentions(giveaway) {
    if (Array.isArray(giveaway.mentionRoles)) return giveaway.mentionRoles;
    if (giveaway.requiredRoles.length) return giveaway.requiredRoles;
    const ping = store.config(giveaway.guildId).pingRoleId;
    return ping ? [ping] : [];
  }

  function render(giveaway, count = store.count(giveaway.id)) {
    const done = giveaway.status !== "running";
    const embed = new EmbedBuilder()
      .setColor(done ? COLOR_DONE : COLOR_RUNNING)
      .setTitle((giveaway.title || "Giveaway").toUpperCase().slice(0, 256));
    if (giveaway.content) embed.setDescription(giveaway.content);
    // Tối đa 2 cột: ô nhỏ xếp theo cặp, ô trống thứ ba giữ chỗ để Discord không xếp 3 cột.
    const cells = [];
    const wide = [];
    if (giveaway.prize) cells.push(["Phần thưởng", giveaway.prize]);
    if (giveaway.status === "ended") {
      cells.push(["Tham gia", `${count} người`]);
      wide.push([
        "Người thắng",
        giveaway.winnerIds.length
          ? mentionUsers(giveaway.winnerIds).slice(0, 1024)
          : "Không có ai đủ điều kiện",
      ]);
    } else {
      cells.push(["Số người thắng", String(giveaway.winners)]);
      if (giveaway.status === "running")
        cells.push([
          "Kết thúc",
          `${ts(giveaway.endsAt, "f")}\n${ts(giveaway.endsAt)}`,
        ]);
    }
    if (giveaway.sponsorId)
      cells.push(["Tài trợ bởi", `<@${giveaway.sponsorId}>`]);
    if (giveaway.rewardRoleId)
      cells.push(["Role thưởng", `<@&${giveaway.rewardRoleId}>`]);
    const rules = [];
    if (giveaway.requiredRoles.length)
      rules.push(`Chỉ dành cho ${mentionRoles(giveaway.requiredRoles)}`);
    if (giveaway.bannedRoles.length)
      rules.push(`Không dành cho ${mentionRoles(giveaway.bannedRoles)}`);
    if (rules.length && !done) wide.push(["Điều kiện", rules.join("\n")]);
    const fields = [];
    for (let i = 0; i < cells.length; i += 2) {
      const pair = cells.slice(i, i + 2);
      for (const [name, value] of pair)
        fields.push({ name, value, inline: true });
      if (pair.length === 2)
        fields.push({ name: "\u200b", value: "\u200b", inline: true });
    }
    for (const [name, value] of wide) fields.push({ name, value });
    embed.addFields(fields);
    const state =
      giveaway.status === "ended"
        ? "Đã kết thúc"
        : giveaway.status === "cancelled"
          ? "Đã hủy"
          : "Kết thúc";
    embed.setFooter({ text: `Giveaway #${giveaway.seq} · ${state}` });
    const at =
      giveaway.status === "running" ? giveaway.endsAt : giveaway.endedAt;
    if (at) embed.setTimestamp(at);
    const button = new ButtonBuilder()
      .setCustomId(`${PREFIX}join:${giveaway.id}`)
      .setEmoji(giveaway.emoji);
    if (giveaway.status === "running")
      button.setStyle(ButtonStyle.Primary).setLabel(`Tham gia (${count})`);
    else
      button
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
        .setLabel(
          giveaway.status === "cancelled"
            ? "Đã hủy"
            : `Đã kết thúc · ${count} người tham gia`,
        );
    return {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(button)],
    };
  }

  function channelOf(giveaway) {
    const guild = guildOf(giveaway.guildId);
    const channel = guild?.channels?.cache?.get(giveaway.channelId);
    return { guild, channel };
  }
  function missingSendPerms(channel, guild) {
    const perms = channel?.permissionsFor?.(guild?.members?.me);
    if (!perms) return SEND_PERMS.map(([, name]) => name);
    const send = channel.isThread?.()
      ? Flags.SendMessagesInThreads
      : Flags.SendMessages;
    return [
      [Flags.ViewChannel, "Xem kênh"],
      [send, "Gửi tin nhắn"],
      ...SEND_PERMS.slice(2),
    ]
      .filter(([flag]) => !perms.has(flag))
      .map(([, name]) => name);
  }
  async function fetchMessage(giveaway) {
    const { channel } = channelOf(giveaway);
    if (!channel?.messages || !giveaway.messageId) return null;
    return channel.messages.fetch(giveaway.messageId).catch(() => null);
  }
  async function refreshMessage(giveaway) {
    const message = await fetchMessage(giveaway);
    if (!message) return false;
    await runUnblocked(() => message.edit(render(giveaway))).catch((error) =>
      logger?.warn(
        { err: error.message, giveaway: giveaway.id },
        "could not update giveaway message",
      ),
    );
    return true;
  }
  // Gom cập nhật số người tham gia để không sửa tin mỗi lần bấm.
  function scheduleRefresh(id) {
    if (refreshTimers.has(id)) return;
    const timer = setTimer(() => {
      refreshTimers.delete(id);
      const giveaway = store.get(id);
      if (giveaway?.status === "running") refreshMessage(giveaway);
    }, REFRESH_MS);
    timer?.unref?.();
    refreshTimers.set(id, timer);
  }

  function requireGiveaway(guildId, ref) {
    const giveaway = store.find(guildId, ref);
    if (!giveaway) throw fail(`Không tìm thấy giveaway \`${ref}\`.`, 404);
    return giveaway;
  }

  function create(guildId, hostId, input = {}) {
    const fields = normalizeInput(input, { now: now() });
    if (!("winners" in fields)) fields.winners = 1;
    return store.create(guildId, hostId, fields);
  }

  async function edit(guildId, ref, input) {
    const giveaway = requireGiveaway(guildId, ref);
    if (giveaway.status === "ended" || giveaway.status === "cancelled")
      throw fail("Giveaway đã kết thúc, không sửa được nữa.");
    const fields = normalizeInput(input, { now: now() });
    if (giveaway.status === "running") {
      if (fields.channelId && fields.channelId !== giveaway.channelId)
        throw fail("Giveaway đang chạy, không đổi kênh được.");
      delete fields.channelId;
      // Đang chạy: thời lượng tính lại từ bây giờ.
      if (fields.duration)
        fields.endsAt = now() + durationMs(fields.duration, now());
      if ("endsAt" in fields && !fields.endsAt)
        throw fail("Giveaway đang chạy phải có thời gian kết thúc.");
    }
    const updated = store.update(giveaway.id, fields);
    if (updated.status === "running") await refreshMessage(updated);
    return updated;
  }

  async function start(guildId, ref) {
    const giveaway = requireGiveaway(guildId, ref);
    if (giveaway.status !== "draft") throw fail("Giveaway này đã bắt đầu rồi.");
    if (!giveaway.channelId) throw fail("Chưa chọn kênh cho giveaway.");
    if (!giveaway.title) throw fail("Chưa nhập tiêu đề.");
    if (!giveaway.prize) throw fail("Chưa nhập phần thưởng.");
    let endsAt = giveaway.endsAt;
    if (giveaway.duration)
      endsAt = now() + durationMs(giveaway.duration, now());
    if (!endsAt) throw fail("Chưa đặt thời gian kết thúc.");
    if (endsAt - now() < MIN_MS)
      throw fail(
        "Thời điểm kết thúc đã qua hoặc còn dưới 10 giây. Hãy chọn lại.",
      );
    const { guild, channel } = channelOf(giveaway);
    if (!channel?.send)
      throw fail("Kênh giveaway không còn tồn tại hoặc bot không thấy kênh.");
    const missing = missingSendPerms(channel, guild);
    if (missing.length)
      throw fail(`Bot thiếu quyền ở #${channel.name}: ${missing.join(", ")}.`);
    const running = { ...giveaway, status: "running", endsAt };
    const roles = effectiveMentions(giveaway);
    const announce = store
      .config(guildId)
      .announce.replaceAll("{ping}", mentionRoles(roles))
      .replaceAll("{title}", giveaway.title)
      .replaceAll("{prize}", giveaway.prize)
      .trim();
    const message = await runUnblocked(() =>
      channel.send({
        ...(announce ? { content: announce } : {}),
        ...render(running, 0),
        allowedMentions: { parse: [], roles },
      }),
    );
    return store.update(giveaway.id, {
      status: "running",
      endsAt,
      messageId: message.id,
      startedAt: now(),
    });
  }

  async function pickWinners(giveaway, count, exclude = new Set()) {
    const pool = store.entries(giveaway.id).filter((id) => !exclude.has(id));
    // Fisher–Yates bằng crypto.randomInt.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const guild = guildOf(giveaway.guildId);
    const winners = [];
    let checks = 0;
    for (const userId of pool) {
      if (winners.length >= count || checks >= MAX_CHECKS) break;
      checks++;
      // Người đã rời server hoặc đổi role không còn đủ điều kiện thì bỏ qua.
      const member = guild
        ? await guild.members.fetch(userId).catch(() => null)
        : null;
      if (!member || ineligible(giveaway, memberRoleIds(member))) continue;
      winners.push(userId);
    }
    return winners;
  }
  async function grantReward(giveaway, winners) {
    if (!giveaway.rewardRoleId || !winners.length) return null;
    const guild = guildOf(giveaway.guildId);
    const role = guild?.roles?.cache?.get(giveaway.rewardRoleId);
    const me = guild?.members?.me;
    if (
      !role ||
      !me?.permissions?.has?.(Flags.ManageRoles) ||
      (me.roles?.highest?.position ?? 0) <= role.position
    )
      return "⚠️ Không trao được role thưởng: bot cần quyền Quản lý role và role bot phải cao hơn role thưởng.";
    let failed = 0;
    for (const userId of winners) {
      const member = await guild.members.fetch(userId).catch(() => null);
      try {
        await member.roles.add(role.id, `Giveaway #${giveaway.seq}`);
      } catch {
        failed++;
      }
    }
    return failed
      ? `⚠️ Không trao được role thưởng cho ${failed} người.`
      : `🎖️ Đã trao role <@&${role.id}>.`;
  }
  async function announce(giveaway, winners, { reroll = false } = {}) {
    const { channel } = channelOf(giveaway);
    if (!channel?.send) return;
    const reward = await grantReward(giveaway, winners);
    const lines = winners.length
      ? [
          `${reroll ? "🔁 Reroll" : "🎉"} Chúc mừng ${mentionUsers(winners)}! Bạn đã thắng **${giveaway.prize}** trong giveaway **${label(giveaway)}**.`,
        ]
      : [
          reroll
            ? `🔁 Reroll giveaway **${label(giveaway)}**: không còn ai đủ điều kiện để chọn thêm.`
            : `😢 Giveaway **${label(giveaway)}** kết thúc mà không có ai đủ điều kiện.`,
        ];
    if (reward) lines.push(reward);
    await runUnblocked(() =>
      channel.send({
        content: lines.join("\n"),
        allowedMentions: { parse: [], users: winners, roles: [] },
        ...(giveaway.messageId
          ? {
              reply: {
                messageReference: giveaway.messageId,
                failIfNotExists: false,
              },
            }
          : {}),
      }),
    ).catch((error) =>
      logger?.warn(
        { err: error.message, giveaway: giveaway.id },
        "could not announce giveaway result",
      ),
    );
  }

  async function finish(guildId, ref) {
    const giveaway = requireGiveaway(guildId, ref);
    if (giveaway.status !== "running")
      throw fail(
        giveaway.status === "draft"
          ? "Giveaway chưa bắt đầu."
          : "Giveaway đã kết thúc rồi. Dùng reroll để chọn lại người thắng.",
      );
    return end(giveaway);
  }
  async function end(giveaway) {
    if (ending.has(giveaway.id)) return giveaway;
    ending.add(giveaway.id);
    try {
      const winners = await pickWinners(giveaway, giveaway.winners);
      const ended = store.update(giveaway.id, {
        status: "ended",
        endedAt: now(),
        winnerIds: winners,
      });
      clearTimer(refreshTimers.get(giveaway.id));
      refreshTimers.delete(giveaway.id);
      await refreshMessage(ended);
      await announce(ended, winners);
      return ended;
    } finally {
      ending.delete(giveaway.id);
    }
  }
  async function reroll(guildId, ref, count = null) {
    const giveaway = requireGiveaway(guildId, ref);
    if (giveaway.status !== "ended")
      throw fail(
        giveaway.status === "running"
          ? "Giveaway chưa kết thúc. Dùng /giveaway ketthuc để trả kết quả ngay."
          : "Chỉ reroll được giveaway đã kết thúc.",
      );
    const wanted = count ?? giveaway.winners;
    if (!Number.isInteger(wanted) || wanted < 1 || wanted > 20)
      throw fail("Số người reroll phải từ 1 tới 20.");
    // Người đã thắng trước đó không được chọn lại.
    const winners = await pickWinners(
      giveaway,
      wanted,
      new Set(giveaway.winnerIds),
    );
    const updated = store.update(giveaway.id, {
      winnerIds: [...giveaway.winnerIds, ...winners],
    });
    await refreshMessage(updated);
    await announce(updated, winners, { reroll: true });
    return { giveaway: updated, winners };
  }
  async function cancel(guildId, ref) {
    const giveaway = requireGiveaway(guildId, ref);
    if (giveaway.status === "draft") {
      store.remove(giveaway.id);
      return null;
    }
    if (giveaway.status !== "running")
      throw fail("Chỉ hủy được giveaway nháp hoặc đang chạy.");
    const cancelled = store.update(giveaway.id, {
      status: "cancelled",
      endedAt: now(),
    });
    await refreshMessage(cancelled);
    return cancelled;
  }

  async function tick() {
    for (const giveaway of store.due(now()))
      await end(giveaway).catch((error) =>
        logger?.error(
          { err: error.message, giveaway: giveaway.id },
          "giveaway end failed",
        ),
      );
  }

  // Nút trên hộp giveaway và nút "Rời" trong tin xác nhận.
  async function handleButton(interaction) {
    const [, action, rawId] = interaction.customId.split(":");
    const giveaway = store.get(Number(rawId));
    const reply = (content, extra = {}) =>
      interaction.reply({ content, flags: MessageFlags.Ephemeral, ...extra });
    if (!giveaway || giveaway.guildId !== interaction.guildId)
      return reply("Không tìm thấy giveaway này.");
    if (giveaway.status !== "running" || giveaway.endsAt <= now())
      return reply(`Giveaway **${label(giveaway)}** đã kết thúc.`);
    const userId = interaction.user.id;
    const leaveRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PREFIX}leave:${giveaway.id}`)
        .setStyle(ButtonStyle.Secondary)
        .setLabel("Rời giveaway"),
    );
    if (action === "leave") {
      const left = store.leave(giveaway.id, userId);
      if (left) scheduleRefresh(giveaway.id);
      return interaction.update({
        content: left
          ? `Bạn đã rời giveaway **${label(giveaway)}**.`
          : `Bạn chưa tham gia giveaway **${label(giveaway)}**.`,
        components: [],
      });
    }
    if (store.joined(giveaway.id, userId))
      return reply(
        `Bạn đã tham gia giveaway **${label(giveaway)}** rồi. Kết quả ${ts(giveaway.endsAt)}.`,
        { components: [leaveRow] },
      );
    const reason = ineligible(giveaway, memberRoleIds(interaction.member));
    if (reason) return reply(reason, { allowedMentions: { parse: [] } });
    store.join(giveaway.id, userId);
    scheduleRefresh(giveaway.id);
    return reply(
      `✅ Đã ghi danh giveaway **${label(giveaway)}**. Kết quả công bố ${ts(giveaway.endsAt)} tại kênh này.`,
      { components: [leaveRow] },
    );
  }

  function startLoop() {
    if (tickTimer) return;
    tickTimer = setInterval(() => {
      tick().catch(() => {});
    }, tickMs);
    tickTimer.unref?.();
    tick().catch(() => {});
  }
  function stop() {
    clearInterval(tickTimer);
    tickTimer = null;
    for (const timer of refreshTimers.values()) clearTimer(timer);
    refreshTimers.clear();
  }

  return {
    store,
    render,
    create,
    edit,
    start,
    finish,
    reroll,
    cancel,
    tick,
    handleButton,
    effectiveMentions,
    attach(nextClient) {
      client = nextClient;
      startLoop();
    },
    stop,
  };
}

let shared = null;
function giveaways(options) {
  if (!shared) shared = createGiveawayService(options);
  return shared;
}

module.exports = {
  PREFIX,
  createGiveawayService,
  giveaways,
  ineligible,
};
