"use strict";

// Phiếu hỗ trợ: bấm nút thì bot mở một kênh riêng cho người bấm và role phụ trách.
// Đóng phiếu chuyển kênh sang danh mục đóng và tắt quyền chat của người tạo; mở lại, xóa tay
// hoặc tự xóa sau thời gian đã đặt. Cấu hình ở trang Phiếu của admin web.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
} = require("discord.js");
const {
  fail,
  prepareText,
  parseColor,
  postChannel,
} = require("../announce/post");
const permissions = require("../services/permissionService");
const { parseDuration, addDuration } = require("../utils/duration");
const { createTicketStore } = require("./store");

const MINUTE = 60_000;
const SWEEP_LIMIT = 10;
const RETRY_MS = 60 * MINUTE;
const CATEGORY_MAX = 50; // giới hạn của Discord
const LIMITS = Object.freeze({
  title: 200,
  description: 1500,
  button: 40,
  welcome: 1500,
  roles: 5,
  maxOpen: [1, 5],
  deleteAfterMs: [10 * MINUTE, 366 * 86_400_000],
});
const STATUS = Object.freeze({
  open: "Đang mở",
  closed: "Đã đóng",
  deleted: "Đã xóa",
});
const LOG = Object.freeze({
  created: ["Đã tạo", 0x57f287],
  closed: ["Đã đóng", 0xfaa61a],
  reopened: ["Đã mở lại", 0x5865f2],
  deleted: ["Đã xóa", 0xed4245],
});
const GONE = [10003, 10008]; // kênh, tin không còn
const NEEDS = [
  ["ManageChannels", "Quản lý kênh"],
  ["ManageRoles", "Quản lý role"],
  ["ViewChannel", "Xem kênh"],
  ["ReadMessageHistory", "Đọc lịch sử tin nhắn"],
  ["SendMessages", "Gửi tin nhắn"],
  // Bot không có quyền này thì cũng không tắt được nó cho người tạo khi đóng phiếu.
  ["SendMessagesInThreads", "Gửi tin trong luồng"],
  ["EmbedLinks", "Embed Links"],
];
const READ = ["ViewChannel", "ReadMessageHistory"];
const WRITE = [
  "SendMessages",
  "SendMessagesInThreads",
  "EmbedLinks",
  "AttachFiles",
];
// Người tạo không chat được dưới mọi hình thức khi phiếu đã đóng.
const MUTED = [
  "SendMessages",
  "SendMessagesInThreads",
  "CreatePublicThreads",
  "CreatePrivateThreads",
  "AddReactions",
];

const nameOf = (ticket) => `phieu-${String(ticket.seq).padStart(4, "0")}`;
const titleOf = (ticket) => `Phiếu #${String(ticket.seq).padStart(4, "0")}`;
const time = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const button = (id, label, style) =>
  new ButtonBuilder()
    .setCustomId(`ticket:${id}`)
    .setLabel(label)
    .setStyle(style);
const row = (...buttons) => new ActionRowBuilder().addComponents(...buttons);

function panelPayload(config) {
  return {
    embeds: [
      new EmbedBuilder()
        .setTitle(config.title)
        .setDescription(config.description || null)
        .setColor(config.color),
    ],
    components: [row(button("new", config.button, ButtonStyle.Primary))],
  };
}

function createTickets({ db, logger = null, now = Date.now }) {
  const store = createTicketStore(db);
  let client = null;
  let timer = null;
  const creating = new Set(); // guild:user đang được mở kênh
  const busy = new Set(); // phiếu đang đóng, mở lại hoặc xóa
  const saving = new Set();
  const warn = (what, error, more = {}) =>
    logger?.warn({ code: error.code, err: error.message, ...more }, what);

  // ---- Quyền ---------------------------------------------------------------------
  const isStaff = (interaction) =>
    permissions.isAdminGroup(permissions.fromInteraction(interaction), db) ||
    permissions
      .memberRoleIds(interaction.member)
      .some((id) => store.config(interaction.guildId).roleIds.includes(id));
  // Bot chỉ cấp được quyền mà chính nó có.
  const grantable = (guild, flags) =>
    flags.filter(
      (flag) =>
        guild.members.me?.permissions?.has?.(PermissionFlagsBits[flag]) !==
        false,
    );
  const creatorRule = (guild, userId, open) => ({
    id: userId,
    type: OverwriteType.Member,
    allow: grantable(guild, open ? [...READ, ...WRITE] : READ),
    deny: open ? [] : grantable(guild, MUTED),
  });
  // Giữ nguyên quyền khác của kênh (ví dụ người được thêm tay), chỉ đổi của người tạo.
  const rulesWith = (channel, rule) => [
    ...[...channel.permissionOverwrites.cache.values()]
      .filter((item) => item.id !== rule.id)
      .map(({ id, type, allow, deny }) => ({ id, type, allow, deny })),
    rule,
  ];
  function category(guild, id, label) {
    const found = guild.channels.cache.get(String(id || ""));
    if (found?.type !== ChannelType.GuildCategory)
      throw fail(`${label} không còn. Chọn lại ở trang Phiếu của admin web.`);
    const used = [...guild.channels.cache.values()].filter(
      (channel) => channel.parentId === found.id,
    ).length;
    if (used >= CATEGORY_MAX)
      throw fail(
        `${label} đã đủ ${CATEGORY_MAX} kênh (giới hạn của Discord). Xóa bớt phiếu rồi thử lại.`,
      );
    return found;
  }
  // Lỗi của Discord → câu người dùng hiểu được; lỗi do mình báo thì giữ nguyên.
  function explain(error, what) {
    if (error.httpStatus) return error;
    warn("ticket " + what, error);
    if (error.code === 30013)
      return fail("Server đã đủ 500 kênh (giới hạn của Discord).");
    if (error.code === 50013 || error.code === 50001)
      return fail(
        "Bot thiếu quyền Quản lý kênh hoặc Quản lý role ở danh mục này.",
      );
    return fail("Discord chưa nhận thao tác này. Thử lại sau.", 502);
  }

  // ---- Tạo phiếu -----------------------------------------------------------------
  async function create(guild, user) {
    const config = store.config(guild.id);
    if (!config.enabled) throw fail("Tạo phiếu đang tắt.");
    const key = `${guild.id}:${user.id}`;
    if (creating.has(key)) throw fail("Đang mở kênh cho bạn, chờ vài giây.");
    const mine = store
      .openOf(guild.id, user.id)
      .filter((ticket) => guild.channels.cache.has(ticket.channel_id));
    if (mine.length >= config.maxOpen)
      throw fail(
        `Bạn đang có phiếu chưa đóng: ${mine.map((ticket) => `<#${ticket.channel_id}>`).join(", ")}.`,
      );
    const roles = config.roleIds.filter((id) => guild.roles.cache.has(id));
    if (!roles.length)
      throw fail("Role phụ trách phiếu không còn. Hãy báo quản trị viên.");
    creating.add(key);
    let ticket = null;
    try {
      const parent = category(guild, config.openCategoryId, "Danh mục phiếu");
      ticket = store.add(guild.id, user.id, now());
      const talk = grantable(guild, [...READ, ...WRITE]);
      const channel = await guild.channels.create({
        name: nameOf(ticket),
        type: ChannelType.GuildText,
        parent: parent.id,
        topic: `${titleOf(ticket)} của ${user.username} (${user.id})`,
        permissionOverwrites: [
          {
            id: guild.id,
            type: OverwriteType.Role,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: guild.members.me.id,
            type: OverwriteType.Member,
            allow: grantable(guild, [...READ, ...WRITE, "ManageChannels"]),
          },
          ...roles.map((id) => ({
            id,
            type: OverwriteType.Role,
            allow: talk,
          })),
          creatorRule(guild, user.id, true),
        ],
        reason: `${titleOf(ticket)} do ${user.username} tạo`,
      });
      store.setChannel(ticket.id, channel.id);
      await channel
        .send({
          content: [
            `<@${user.id}>`,
            ...(config.ping ? roles.map((id) => `<@&${id}>`) : []),
          ].join(" "),
          embeds: [
            new EmbedBuilder()
              .setTitle(titleOf(ticket))
              .setDescription(config.welcome || null)
              .setColor(config.color),
          ],
          components: [
            row(button("close", "Đóng phiếu", ButtonStyle.Secondary)),
          ],
          allowedMentions: {
            users: [user.id],
            roles: config.ping ? roles : [],
          },
        })
        .catch((error) => warn("ticket welcome message", error));
      log(guild, store.get(ticket.id), LOG.created);
      return channel;
    } catch (error) {
      // Chưa có kênh thì trả lại số; đã có kênh thì drop() không làm gì.
      if (ticket) store.drop(ticket.id);
      throw explain(error, "create");
    } finally {
      creating.delete(key);
    }
  }

  // ---- Đóng, mở lại, xóa -----------------------------------------------------------
  async function change(ticket, work) {
    if (busy.has(ticket.id))
      throw fail("Phiếu đang được xử lý, chờ vài giây.", 409);
    busy.add(ticket.id);
    try {
      return await work();
    } catch (error) {
      throw explain(error, "change");
    } finally {
      busy.delete(ticket.id);
    }
  }
  // Ghi vào kênh log. Lỗi ở đây không được làm hỏng thao tác với phiếu.
  function log(guild, ticket, [what, color], more = []) {
    const config = store.config(guild.id);
    const target = guild.channels.cache.get(String(config.logChannelId || ""));
    if (!target) return;
    const alive = guild.channels.cache.has(ticket.channel_id);
    const lines = [
      `**Người tạo:** <@${ticket.user_id}>`,
      ...(alive ? [`**Kênh:** <#${ticket.channel_id}>`] : []),
      `**Tạo lúc:** ${time(ticket.created_at, "f")}`,
      ...more,
    ];
    target
      .send({
        embeds: [
          new EmbedBuilder()
            .setTitle(`${titleOf(ticket)} · ${what}`)
            .setDescription(lines.join("\n"))
            .setColor(color)
            .setTimestamp(now()),
        ],
        allowedMentions: { parse: [] },
      })
      .catch((error) => warn("ticket log", error, { guildId: guild.id }));
  }
  const doneBy = (id) => `**Người thực hiện:** <@${id}>`;
  // Kênh bị xóa không qua bot: Discord không báo ai xóa trong sự kiện này.
  function lost(guild, ticket) {
    store.remove(ticket.id, null, now());
    if (guild)
      log(guild, ticket, LOG.deleted, ["Kênh bị xóa thẳng trên Discord."]);
  }
  const say = (channel, payload) =>
    channel
      .send({ allowedMentions: { parse: [] }, ...payload })
      .catch((error) => warn("ticket message", error));

  const close = (channel, ticket, byId) =>
    change(ticket, async () => {
      if (store.get(ticket.id).status !== "open")
        throw fail("Phiếu này đã đóng rồi.");
      const { guild } = channel;
      const config = store.config(guild.id);
      const parent = category(
        guild,
        config.closedCategoryId,
        "Danh mục phiếu đã đóng",
      );
      await channel.edit({
        parent: parent.id,
        lockPermissions: false,
        permissionOverwrites: rulesWith(
          channel,
          creatorRule(guild, ticket.user_id, false),
        ),
        reason: `Đóng ${titleOf(ticket)}`,
      });
      const at = now();
      const deleteAt = config.deleteAfter
        ? addDuration(at, parseDuration(config.deleteAfter))
        : null;
      store.close(ticket.id, byId, at, deleteAt);
      log(guild, ticket, LOG.closed, [
        doneBy(byId),
        ...(deleteAt ? [`**Tự xóa:** ${time(deleteAt, "f")}`] : []),
      ]);
      await say(channel, {
        content: `<@${byId}> đã đóng phiếu.${deleteAt ? ` Kênh tự xóa ${time(deleteAt, "R")}.` : ""}`,
        components: [
          row(
            button("reopen", "Mở lại", ButtonStyle.Secondary),
            button("delete", "Xóa phiếu", ButtonStyle.Danger),
          ),
        ],
      });
    });
  const reopen = (channel, ticket, byId) =>
    change(ticket, async () => {
      if (store.get(ticket.id).status !== "closed")
        throw fail("Phiếu này đang mở.");
      const { guild } = channel;
      const parent = category(
        guild,
        store.config(guild.id).openCategoryId,
        "Danh mục phiếu",
      );
      await channel.edit({
        parent: parent.id,
        lockPermissions: false,
        permissionOverwrites: rulesWith(
          channel,
          creatorRule(guild, ticket.user_id, true),
        ),
        reason: `Mở lại ${titleOf(ticket)}`,
      });
      store.reopen(ticket.id);
      log(guild, ticket, LOG.reopened, [doneBy(byId)]);
      await say(channel, {
        content: `<@${ticket.user_id}> phiếu đã được <@${byId}> mở lại.`,
        allowedMentions: { users: [ticket.user_id] },
        components: [row(button("close", "Đóng phiếu", ButtonStyle.Secondary))],
      });
    });
  const remove = (channel, ticket, byId, reason) =>
    change(ticket, async () => {
      const { guild } = channel;
      try {
        await channel.delete(reason);
      } catch (error) {
        if (!GONE.includes(error.code)) throw error;
      }
      store.remove(ticket.id, byId, now());
      log(guild, ticket, LOG.deleted, [
        byId ? doneBy(byId) : "Tự xóa theo thời gian đã đặt.",
      ]);
    });

  // ---- Nút và lệnh -----------------------------------------------------------------
  // Phiếu của kênh đang đứng; ném lỗi nếu không phải kênh phiếu hoặc không có quyền.
  function ticketHere(interaction) {
    const ticket = store.byChannel(interaction.channelId);
    if (!ticket) throw fail("Lệnh này chỉ dùng trong kênh phiếu.");
    if (!isStaff(interaction))
      throw fail("Chỉ role phụ trách phiếu dùng được mục này.");
    return ticket;
  }
  // action: close | reopen | delete (hỏi lại) | delete-yes
  async function handle(interaction, action) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      if (action === "new") {
        const channel = await create(interaction.guild, interaction.user);
        return await interaction.editReply(`Đã tạo phiếu: <#${channel.id}>`);
      }
      const ticket = ticketHere(interaction);
      const { channel, user } = interaction;
      if (action === "close") {
        await close(channel, ticket, user.id);
        return await interaction.editReply("Đã đóng phiếu.");
      }
      if (action === "reopen") {
        await reopen(channel, ticket, user.id);
        return await interaction.editReply("Đã mở lại phiếu.");
      }
      if (action === "delete")
        return await interaction.editReply({
          content: `Xóa **${nameOf(ticket)}**? Toàn bộ tin nhắn trong kênh mất hẳn, không khôi phục được.`,
          components: [row(button("delete-yes", "Xóa", ButtonStyle.Danger))],
        });
      if (action === "delete-yes") {
        await remove(
          channel,
          ticket,
          user.id,
          `${user.username} xóa ${titleOf(ticket)}`,
        );
        // Kênh đã mất nên tin trả lời riêng cũng có thể mất theo.
        return await interaction.editReply("Đã xóa phiếu.").catch(() => {});
      }
    } catch (error) {
      if (!error.httpStatus) throw error;
      return interaction.editReply({ content: error.message, components: [] });
    }
  }
  const handleButton = (interaction) => {
    if (!interaction.guild) return;
    return handle(interaction, interaction.customId.split(":")[1]);
  };

  // ---- Lưu cấu hình ------------------------------------------------------------------
  function text(guild, value, max, label, required = true) {
    const result = prepareText(guild, value);
    if (required && !result) throw fail(`Hãy nhập ${label}.`);
    if (result.length > max) throw fail(`${label} tối đa ${max} ký tự.`);
    return result;
  }
  function durationText(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    let ms;
    try {
      ms = addDuration(now(), parseDuration(raw)) - now();
    } catch (error) {
      throw fail("Tự xóa: " + error.message.replaceAll("`", ""));
    }
    const [min, max] = LIMITS.deleteAfterMs;
    if (ms < min || ms > max)
      throw fail("Thời gian tự xóa phải từ 10 phút đến 1 năm.");
    return raw.replace(/\s+/g, "");
  }
  function configFrom(guild, input, old) {
    const maxOpen = Number(input.maxOpen);
    if (
      !Number.isInteger(maxOpen) ||
      maxOpen < LIMITS.maxOpen[0] ||
      maxOpen > LIMITS.maxOpen[1]
    )
      throw fail("Số phiếu mở cùng lúc phải từ 1 đến 5.");
    const next = {
      enabled: input.enabled === true,
      channelId: input.channelId ? String(input.channelId) : null,
      messageId: old.messageId,
      title: text(guild, input.title, LIMITS.title, "Tiêu đề"),
      description: text(
        guild,
        input.description,
        LIMITS.description,
        "Nội dung",
        false,
      ),
      color: parseColor(input.color, old.color),
      button: text(guild, input.button, LIMITS.button, "Chữ trên nút"),
      welcome: text(
        guild,
        input.welcome,
        LIMITS.welcome,
        "Lời nhắn trong phiếu",
        false,
      ),
      roleIds: [
        ...new Set(
          (Array.isArray(input.roleIds) ? input.roleIds : []).map(String),
        ),
      ].filter((id) => id !== guild.id && guild.roles.cache.has(id)),
      openCategoryId: input.openCategoryId
        ? String(input.openCategoryId)
        : null,
      closedCategoryId: input.closedCategoryId
        ? String(input.closedCategoryId)
        : null,
      logChannelId: input.logChannelId ? String(input.logChannelId) : null,
      ping: input.ping === true,
      maxOpen,
      deleteAfter: durationText(input.deleteAfter),
    };
    if (next.roleIds.length > LIMITS.roles)
      throw fail(`Tối đa ${LIMITS.roles} role phụ trách.`);
    if (!next.enabled) return next;
    if (!next.roleIds.length) throw fail("Hãy chọn role phụ trách.");
    const missing = NEEDS.filter(
      ([flag]) =>
        !guild.members.me?.permissions?.has?.(PermissionFlagsBits[flag]),
    ).map(([, label]) => label);
    if (missing.length) throw fail(`Bot thiếu quyền ${missing.join(", ")}.`);
    if (next.logChannelId)
      try {
        postChannel(guild, next.logChannelId, { db, embed: true });
      } catch (error) {
        throw fail(`Kênh ghi log: ${error.message}`);
      }
    if (!next.openCategoryId) throw fail("Hãy chọn danh mục phiếu.");
    if (!next.closedCategoryId) throw fail("Hãy chọn danh mục phiếu đã đóng.");
    if (next.openCategoryId === next.closedCategoryId)
      throw fail("Danh mục phiếu và danh mục phiếu đã đóng phải khác nhau.");
    for (const [id, label] of [
      [next.openCategoryId, "Danh mục phiếu"],
      [next.closedCategoryId, "Danh mục phiếu đã đóng"],
    ]) {
      const found = guild.channels.cache.get(id);
      if (found?.type !== ChannelType.GuildCategory)
        throw fail(`${label} không còn, hãy chọn lại.`);
      const rights = found.permissionsFor(guild.members.me);
      if (
        rights &&
        !["ViewChannel", "ManageChannels"].every((flag) =>
          rights.has(PermissionFlagsBits[flag]),
        )
      )
        throw fail(`Bot thiếu quyền Xem kênh hoặc Quản lý kênh ở ${label}.`);
    }
    return next;
  }
  async function dropPanel(guild, config, warnings) {
    if (!config.messageId) return;
    try {
      await guild.channels.cache
        .get(config.channelId)
        ?.messages.delete(config.messageId);
    } catch (error) {
      if (!GONE.includes(error.code))
        warnings.push("Chưa xóa được tin có nút cũ, hãy xóa tay.");
    }
  }
  // Đăng tin mới hoặc sửa tin đang có.
  async function publish(guild, next, old, warnings) {
    const { channel } = postChannel(guild, next.channelId, { db, embed: true });
    const payload = panelPayload(next);
    try {
      if (old.messageId && old.channelId === next.channelId)
        try {
          await channel.messages.edit(old.messageId, payload);
          return old.messageId;
        } catch (error) {
          if (!GONE.includes(error.code)) throw error;
        }
      const message = await channel.send(payload);
      if (old.channelId !== next.channelId)
        await dropPanel(guild, old, warnings);
      return message.id;
    } catch (error) {
      throw fail(`Discord không nhận tin tạo phiếu: ${error.message}`, 502);
    }
  }
  async function save(guild, input) {
    if (saving.has(guild.id))
      throw fail("Đang lưu. Chờ vài giây rồi thử lại.", 409);
    saving.add(guild.id);
    try {
      const old = store.config(guild.id);
      const next = configFrom(guild, input || {}, old);
      const warnings = [];
      if (next.enabled)
        next.messageId = await publish(guild, next, old, warnings);
      else {
        await dropPanel(guild, old, warnings);
        next.messageId = null;
      }
      store.setConfig(guild.id, next);
      return { warnings };
    } finally {
      saving.delete(guild.id);
    }
  }

  // ---- Sự kiện và việc định kỳ ---------------------------------------------------------
  function forget(guildId, matches) {
    if (!guildId) return;
    const config = store.config(guildId);
    if (config.messageId && matches(config))
      store.setConfig(guildId, { ...config, messageId: null });
  }
  function onChannelDelete(channel) {
    const ticket = store.byChannel(channel.id);
    // Đang ở trong busy là chính bot vừa xóa, remove() tự ghi.
    if (ticket && ticket.status !== "deleted" && !busy.has(ticket.id))
      lost(channel.guild, ticket);
    forget(channel.guildId, (config) => config.channelId === channel.id);
  }
  // Tên phiếu cố định: ai đổi tên kênh thì bot đổi lại.
  async function keepName(channel) {
    const ticket = store.byChannel(channel.id);
    if (!ticket || ticket.status === "deleted") return;
    if (channel.name !== nameOf(ticket))
      await channel.setName(nameOf(ticket), "Tên phiếu là cố định");
  }
  // Bot vừa chạy lại: bù cho việc xảy ra lúc bot tắt.
  async function reconcile() {
    store.dropUnfinished();
    for (const guild of client.guilds.cache.values()) {
      if (guild.available === false) continue;
      for (const ticket of store.live(guild.id)) {
        const channel = guild.channels.cache.get(ticket.channel_id);
        if (!channel) lost(guild, ticket);
        else
          await keepName(channel).catch((error) =>
            warn("ticket rename", error, { guildId: guild.id }),
          );
      }
    }
  }
  async function sweep() {
    for (const ticket of store.due(now(), SWEEP_LIMIT)) {
      const guild = client?.guilds.cache.get(ticket.guild_id);
      const channel =
        guild?.available !== false &&
        guild?.channels.cache.get(ticket.channel_id);
      try {
        if (!channel) throw fail("Không thấy kênh.");
        await remove(
          channel,
          ticket,
          null,
          `Tự xóa ${titleOf(ticket)} đã đóng`,
        );
      } catch (error) {
        // Thử lại sau, không chặn các phiếu khác.
        store.delay(ticket.id, now() + RETRY_MS);
        warn("ticket auto delete", error, { guildId: ticket.guild_id });
      }
    }
  }
  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) => warn("ticket " + name, error));
      });
    safe(Events.ChannelDelete, onChannelDelete);
    safe(Events.ChannelUpdate, (old, channel) => {
      if (old.name !== channel.name) return keepName(channel);
    });
    safe(Events.MessageDelete, (message) =>
      forget(message.guildId, (config) => config.messageId === message.id),
    );
    safe(Events.MessageBulkDelete, (messages, channel) =>
      forget(channel.guildId, (config) => messages.has(config.messageId)),
    );
    let running = false;
    const run = async (work) => {
      if (running) return;
      running = true;
      await work().catch((error) => warn("ticket sweep", error));
      running = false;
    };
    run(reconcile);
    timer = setInterval(() => run(sweep), MINUTE);
    timer.unref?.();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }
  return {
    attach,
    stop,
    store,
    save,
    create,
    handle,
    handleButton,
    onChannelDelete,
    keepName,
    reconcile,
    sweep,
  };
}

let shared = null;
function tickets(options = {}) {
  return (shared ||= createTickets({ db: require("../db").db, ...options }));
}

module.exports = { createTickets, tickets, nameOf, LIMITS, STATUS };
