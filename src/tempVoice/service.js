"use strict";

// Phòng thoại tạm: vào kênh chỉ định thì bot tạo một kênh thoại riêng và chuyển người đó sang.
// Chủ phòng chỉnh phòng bằng nút của bot (không được cấp quyền Quản lý kênh thật), hết người thì xóa.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits: P,
  PermissionsBitField,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require("discord.js");
const { fail, prepareText } = require("../announce/post");
const permissions = require("../services/permissionService");
const {
  hasBotPermission,
  hasStaffPermission,
} = require("../services/roleSafety");
const { HUB, STATE, createTempVoiceStore } = require("./store");

const MINUTE = 60_000;
const EMPTY_MS = 10_000; // chờ người bị rớt mạng vào lại
const NOTICE_MS = 20_000;
const RECENT_MS = 5 * MINUTE;
const RECENT_MAX = 3; // số phòng một người được tạo trong RECENT_MS
const RENAME_MS = 10 * MINUTE;
const RENAME_MAX = 2;
const CATEGORY_MAX = 50; // giới hạn của Discord
const PEOPLE_MAX = 50;
const LIMITS = Object.freeze({ hubs: 10, name: 80, userLimit: [0, 99] });
// Đầu mọi lý do ghi vào audit log, để nhật ký server bỏ qua.
const ROOM_REASON = "Phòng thoại tạm";
const GONE = [10003, 10008]; // kênh, tin không còn
const NEEDS = [
  ["ManageChannels", "Quản lý kênh"],
  ["ManageRoles", "Quản lý role"],
  ["MoveMembers", "Di chuyển thành viên"],
  ["ViewChannel", "Xem kênh"],
  ["Connect", "Kết nối"],
  ["Speak", "Nói"],
  ["SendMessages", "Gửi tin nhắn"],
  ["EmbedLinks", "Embed Links"],
];
const ENTER = [P.ViewChannel, P.Connect];
const SILENT = [P.Connect, P.Speak, P.SendMessages];
const reasonOf = (text) => `${ROOM_REASON}: ${text}`;
const button = (id, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(`tv:${id}`).setLabel(label).setStyle(style);
const row = (...items) => new ActionRowBuilder().addComponents(...items);
const mentions = (ids) => ids.map((id) => `<@${id}>`).join(" ");

function panelPayload(room, userLimit) {
  const embed = new EmbedBuilder()
    .setTitle("Điều khiển phòng")
    .setColor(0x5865f2)
    .setDescription(
      [
        `**Chủ phòng:** <@${room.ownerId}>`,
        `**Trạng thái:** ${room.locked ? "Đã khóa" : "Mở"}${room.hidden ? ", đang ẩn" : ""}`,
        `**Giới hạn:** ${userLimit ? `${userLimit} người` : "Không"}`,
        room.permitted.length && `**Cho phép:** ${mentions(room.permitted)}`,
        room.blocked.length && `**Chặn:** ${mentions(room.blocked)}`,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 4000),
    )
    .setFooter({ text: "Phòng tự xóa khi không còn ai." });
  return {
    embeds: [embed],
    components: [
      row(
        button("lock", room.locked ? "Mở khóa" : "Khóa"),
        button("hide", room.hidden ? "Hiện" : "Ẩn"),
        button("limit", "Giới hạn"),
        button("rename", "Đổi tên"),
      ),
      row(
        button("permit", "Cho phép"),
        button("block", "Chặn"),
        button("claim", "Nhận phòng"),
        button("transfer", "Chuyển chủ"),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

function createTempVoice({
  db,
  logger = null,
  now = Date.now,
  setTimer = setTimeout,
  store = createTempVoiceStore(db),
  moderation = () => require("../moderation/store").moderationStore(),
  verifyConfig = (guildId) =>
    require("../memberGate/service")
      .memberGate()
      .store.config(guildId, "verify"),
  wordRules = (guildId) =>
    require("../automod/config").automodConfig().config(guildId).wordRules,
}) {
  let client = null;
  let timer = null;
  const creating = new Set(); // guild:user
  const numbering = new Set(); // "kênh:số" đang được tạo phòng
  const recent = new Map(); // guild:user → các lần tạo phòng gần đây
  const emptying = new Set(); // phòng đang chờ xóa
  const queues = new Map(); // phòng → việc đang làm, để không ghi đè nhau
  const warn = (what, error, more = {}) =>
    logger?.warn({ code: error.code, err: error.message, ...more }, what);

  const isMuted = (guildId, userId) => {
    const mute = moderation().getMute(guildId, userId);
    return Boolean(mute && mute.expires_at > now());
  };
  function badWord(guildId, name) {
    const { compileWords } = require("../automod/engine");
    return wordRules(guildId).some(
      (rule) => rule.enabled && compileWords(rule.list)(name),
    );
  }
  function serial(id, work) {
    const next = (queues.get(id) || Promise.resolve()).then(work, work);
    queues.set(id, next);
    const clear = () => queues.get(id) === next && queues.delete(id);
    next.then(clear, clear);
    return next;
  }
  function explain(error) {
    if (error.httpStatus) return error;
    warn("temp voice", error);
    if (error.code === 30013)
      return fail("Server đã đủ 500 kênh (giới hạn của Discord).");
    if (error.code === 50013 || error.code === 50001)
      return fail("Bot thiếu quyền ở danh mục chứa phòng. Hãy báo quản trị.");
    if (GONE.includes(error.code)) return fail("Phòng này không còn.");
    return fail("Discord chưa nhận thao tác này. Thử lại sau.", 502);
  }

  // ---- Quyền trong phòng ---------------------------------------------------------------
  const isStaffRole = (guild, role) =>
    hasStaffPermission(role) || hasBotPermission(guild, role, db);
  // Tính lại từ đầu mỗi lần: quyền của danh mục (hoặc kênh tạo phòng) cộng với trạng thái phòng.
  function rulesOf(guild, source, room) {
    const { me } = guild.members;
    // Bot chỉ đặt được quyền mà chính nó có; quyền Quản lý role trong kênh cần Administrator.
    const admin = me.permissions.has(P.Administrator);
    const usable = (bits) =>
      admin
        ? new PermissionsBitField(bits)
        : new PermissionsBitField(
            new PermissionsBitField(bits).bitfield &
              me.permissions.bitfield &
              ~P.ManageRoles,
          );
    const rules = new Map();
    const rule = (id, type) => {
      if (!rules.has(id))
        rules.set(id, { id, type, allow: usable([]), deny: usable([]) });
      return rules.get(id);
    };
    const allow = (item, flags) => {
      item.allow.add(usable(flags));
      item.deny.remove(flags);
    };
    const deny = (item, flags) => {
      item.deny.add(usable(flags));
      item.allow.remove(flags);
    };
    for (const item of source?.permissionOverwrites?.cache.values() || [])
      rules.set(item.id, {
        id: item.id,
        type: item.type,
        allow: usable(item.allow),
        deny: usable(item.deny),
      });
    const closed = [
      ...(room.locked ? [P.Connect] : []),
      ...(room.hidden ? [P.ViewChannel, P.Connect] : []),
    ];
    if (closed.length) {
      // Người kiểm duyệt vẫn vào được phòng khóa hoặc ẩn, nếu vốn vào được danh mục.
      const staff = [...guild.roles.cache.values()].filter(
        (role) =>
          role.id !== guild.id &&
          !role.managed &&
          isStaffRole(guild, role) &&
          (source?.permissionsFor?.(role)?.has(ENTER) ?? true),
      );
      deny(rule(guild.id, OverwriteType.Role), closed);
      for (const item of rules.values())
        if (item.type === OverwriteType.Role) item.allow.remove(closed);
      for (const role of staff) allow(rule(role.id, OverwriteType.Role), ENTER);
    }
    const muteRole = moderation().muteRole(guild.id);
    if (muteRole && guild.roles.cache.has(muteRole))
      deny(rule(muteRole, OverwriteType.Role), SILENT);
    for (const id of room.permitted)
      allow(rule(id, OverwriteType.Member), ENTER);
    for (const id of room.blocked) deny(rule(id, OverwriteType.Member), ENTER);
    // Không cấp quyền nói hay chat riêng cho chủ phòng: sẽ thắng role mute.
    allow(rule(room.ownerId, OverwriteType.Member), ENTER);
    allow(rule(me.id, OverwriteType.Member), [
      ...ENTER,
      P.ManageChannels,
      P.MoveMembers,
      P.SendMessages,
      P.EmbedLinks,
    ]);
    return [...rules.values()];
  }
  const sourceOf = (guild, parentId, room) =>
    guild.channels.cache.get(String(parentId || "")) ||
    guild.channels.cache.get(
      String(room.hubId || store.config(guild.id).hubs[0]?.hubId || ""),
    );
  // Người đang ở trong kênh. Thành viên chưa có trong bộ nhớ vẫn tính là người.
  const peopleIn = (channel) =>
    [...channel.guild.voiceStates.cache.values()]
      .filter(
        (state) => state.channelId === channel.id && !state.member?.user?.bot,
      )
      .map((state) => state.id);

  // ---- Tạo và xóa phòng --------------------------------------------------------------------
  async function notice(hub, userId, text) {
    try {
      const message = await hub.send({
        content: `<@${userId}> ${text}`,
        allowedMentions: { users: [userId] },
      });
      setTimer(() => message.delete().catch(() => {}), NOTICE_MS).unref?.();
    } catch (error) {
      warn("temp voice notice", error);
    }
  }
  function roomName(guild, member, template, number) {
    const values = { user: member.displayName, number: String(number) };
    const name = template
      .replace(/\{(user|number)\}/g, (_, key) => values[key])
      .slice(0, 100)
      .trim();
    return name && !badWord(guild.id, name) ? name : `Phòng ${number}`;
  }
  // Số nhỏ nhất chưa phòng nào của kênh này dùng.
  function freeNumber(guildId, hubId) {
    const used = new Set(
      store
        .list(guildId)
        .filter((room) => room.hubId === hubId)
        .map((room) => room.number),
    );
    let number = 1;
    while (used.has(number) || numbering.has(`${hubId}:${number}`)) number++;
    return number;
  }
  async function create(member, hub, config) {
    const { guild } = member;
    if (isMuted(guild.id, member.id))
      throw fail("bạn đang bị mute nên không tạo phòng được.");
    // Mỗi người một phòng: đang có phòng thì đưa về phòng đó.
    const mine = store
      .list(guild.id)
      .find(
        (room) =>
          room.ownerId === member.id && guild.channels.cache.has(room.id),
      );
    if (mine) {
      const old = guild.channels.cache.get(mine.id);
      // Sang kênh tạo phòng khác khi phòng cũ đã trống là muốn đổi kiểu phòng.
      if (mine.hubId === hub.id || peopleIn(old).length)
        return member.voice.setChannel(mine.id, reasonOf("về phòng"));
      await dropRoom(old);
    }
    const key = `${guild.id}:${member.id}`;
    const times = (recent.get(key) || []).filter(
      (at) => now() - at < RECENT_MS,
    );
    if (times.length >= RECENT_MAX)
      throw fail("bạn vừa tạo nhiều phòng liên tục, chờ vài phút rồi thử lại.");
    const parentId = config.categoryId || hub.parentId || null;
    const parent = parentId && guild.channels.cache.get(parentId);
    if (config.categoryId && !parent)
      throw fail("danh mục chứa phòng không còn. Hãy báo quản trị.");
    if (
      parent &&
      [...guild.channels.cache.values()].filter(
        (channel) => channel.parentId === parent.id,
      ).length >= CATEGORY_MAX
    )
      throw fail("đã hết chỗ tạo phòng, chờ có phòng trống rồi thử lại.");
    recent.set(key, [...times, now()]);
    const number = freeNumber(guild.id, hub.id);
    const room = {
      ...structuredClone(STATE),
      guildId: guild.id,
      hubId: hub.id,
      number,
      ownerId: member.id,
      name: roomName(guild, member, config.name, number),
      createdAt: now(),
    };
    // Giữ số trong lúc chờ Discord, để hai người vào cùng lúc không trùng số.
    const held = `${hub.id}:${number}`;
    numbering.add(held);
    let channel;
    try {
      channel = await openRoom(guild, member, hub, parent, room, config);
    } finally {
      numbering.delete(held);
    }
    try {
      // Đã rời kênh tạo phòng trong lúc chờ thì thôi.
      if (guild.voiceStates.cache.get(member.id)?.channelId !== hub.id)
        return await dropRoom(channel);
      await member.voice.setChannel(channel.id, reasonOf("vào phòng vừa tạo"));
    } catch (error) {
      await dropRoom(channel);
      throw error;
    }
    try {
      const message = await channel.send(panelPayload(room, config.userLimit));
      // Chủ phòng có thể đã bấm lệnh khác trong lúc chờ, nên đọc lại trước khi ghi.
      const latest = store.get(channel.id);
      if (latest) store.save({ ...latest, messageId: message.id });
    } catch (error) {
      warn("temp voice panel", error, { guildId: guild.id });
    }
  }
  async function openRoom(guild, member, hub, parent, room, config) {
    const channel = await guild.channels.create({
      name: room.name,
      type: ChannelType.GuildVoice,
      ...(parent && { parent: parent.id }),
      userLimit: config.userLimit,
      permissionOverwrites: rulesOf(guild, parent || hub, room),
      reason: reasonOf(`${member.user.username} tạo`),
    });
    room.id = channel.id;
    store.save(room);
    return channel;
  }
  async function dropRoom(channel) {
    try {
      await channel.delete(reasonOf("hết người"));
    } catch (error) {
      if (!GONE.includes(error.code)) throw error;
    }
    store.remove(channel.id);
  }
  async function dropIfEmpty(channelId) {
    const room = store.get(channelId);
    if (!room) return;
    const guild = client?.guilds.cache.get(room.guildId);
    if (!guild || guild.available === false) return;
    const channel = guild.channels.cache.get(channelId);
    if (!channel) store.remove(channelId);
    else if (!peopleIn(channel).length) await dropRoom(channel);
  }
  function watchEmpty(channelId) {
    if (emptying.has(channelId)) return;
    emptying.add(channelId);
    setTimer(() => {
      emptying.delete(channelId);
      dropIfEmpty(channelId).catch((error) => warn("temp voice drop", error));
    }, EMPTY_MS).unref?.();
  }
  async function onVoiceState(before, after) {
    if (before.channelId === after.channelId) return;
    if (before.channelId && store.get(before.channelId))
      watchEmpty(before.channelId);
    const { guild } = after;
    if (!after.channelId) return;
    const { enabled, hubs } = store.config(guild.id);
    const config = enabled && hubs.find((h) => h.hubId === after.channelId);
    if (!config) return;
    const member =
      after.member || (await guild.members.fetch(after.id).catch(() => null));
    if (!member || member.user.bot) return;
    const key = `${guild.id}:${member.id}`;
    if (creating.has(key)) return;
    creating.add(key);
    const hub = guild.channels.cache.get(config.hubId);
    try {
      await create(member, hub, config);
    } catch (error) {
      // 40032: người đó vừa ngắt kết nối.
      if (error.code !== 40032)
        await notice(hub, member.id, explain(error).message);
    } finally {
      creating.delete(key);
    }
  }

  // ---- Nút trong phòng -----------------------------------------------------------------------
  const memberIn = async (guild, id) =>
    guild.members.fetch(id).catch(() => null);
  const isStaffMember = (guild, member) =>
    [...member.roles.cache.values()].some(
      (role) => role.id !== guild.id && isStaffRole(guild, role),
    ) || member.id === guild.ownerId;
  const canManage = (interaction, room) =>
    interaction.user.id === room.ownerId ||
    Boolean(interaction.memberPermissions?.has(P.ManageChannels)) ||
    permissions.isAdminGroup(permissions.fromInteraction(interaction), db);

  async function refresh(channel, room) {
    const payload = panelPayload(room, channel.userLimit);
    try {
      if (room.messageId) await channel.messages.edit(room.messageId, payload);
    } catch (error) {
      if (!GONE.includes(error.code)) return warn("temp voice panel", error);
      // Bảng nút bị xóa: đăng lại.
      const message = await channel.send(payload).catch(() => null);
      if (message) store.save({ ...room, messageId: message.id });
    }
  }
  // Đặt lại quyền trên Discord trước, thành công mới lưu.
  async function apply(channel, room, patch, reason) {
    const next = { ...room, ...patch };
    await channel.permissionOverwrites.set(
      rulesOf(
        channel.guild,
        sourceOf(channel.guild, channel.parentId, next),
        next,
      ),
      reasonOf(reason),
    );
    store.save(next);
    await refresh(channel, next);
  }
  const without = (list, ids) => list.filter((id) => !ids.includes(id));

  const ACTIONS = {
    async lock({ channel, room }) {
      await apply(channel, room, { locked: !room.locked }, "khóa/mở khóa");
      return room.locked
        ? "Đã mở khóa phòng."
        : "Đã khóa phòng, chỉ người được cho phép mới vào được.";
    },
    async hide({ channel, room }) {
      await apply(channel, room, { hidden: !room.hidden }, "ẩn/hiện");
      return room.hidden
        ? "Phòng đã hiện lại."
        : "Đã ẩn phòng, chỉ người được cho phép mới thấy.";
    },
    async limit({ channel, room, value }) {
      const count = Number(value.trim() || 0);
      const [min, max] = LIMITS.userLimit;
      if (!Number.isInteger(count) || count < min || count > max)
        throw fail(`Số người phải từ ${min} đến ${max}, 0 là không giới hạn.`);
      await channel.setUserLimit(count, reasonOf("giới hạn số người"));
      await refresh(channel, room);
      return count ? `Đã giới hạn ${count} người.` : "Đã bỏ giới hạn.";
    },
    async rename({ channel, room, value }) {
      const name = value.trim().slice(0, 100);
      if (!name) throw fail("Hãy nhập tên phòng.");
      if (badWord(channel.guild.id, name))
        throw fail("Tên này có từ bị cấm trong server.");
      const renames = room.renames.filter((at) => now() - at < RENAME_MS);
      if (renames.length >= RENAME_MAX)
        throw fail(
          `Discord chỉ cho đổi tên ${RENAME_MAX} lần mỗi 10 phút. Thử lại <t:${Math.ceil((renames[0] + RENAME_MS) / 1000)}:R>.`,
        );
      await channel.setName(name, reasonOf("đổi tên"));
      store.save({ ...room, name, renames: [...renames, now()] });
      return "Đã đổi tên phòng.";
    },
    async permit({ channel, room, ids }) {
      const { guild } = channel;
      const verify = verifyConfig(guild.id);
      const picked = [];
      const skipped = [];
      for (const id of ids) {
        const member = await memberIn(guild, id);
        const unverified =
          verify.enabled &&
          verify.roleId &&
          !member?.user.bot &&
          !member?.roles.cache.has(verify.roleId);
        if (!member || unverified || isMuted(guild.id, id)) skipped.push(id);
        else if (id !== room.ownerId) picked.push(id);
      }
      const permitted = [...new Set([...room.permitted, ...picked])];
      if (permitted.length > PEOPLE_MAX)
        throw fail(`Mỗi phòng cho phép tối đa ${PEOPLE_MAX} người.`);
      if (picked.length)
        await apply(
          channel,
          room,
          { permitted, blocked: without(room.blocked, picked) },
          "cho phép",
        );
      return [
        picked.length && `Đã cho phép ${mentions(picked)}.`,
        skipped.length &&
          `Bỏ qua ${mentions(skipped)}: chưa xác minh, đang bị mute hoặc không còn trong server.`,
      ]
        .filter(Boolean)
        .join("\n");
    },
    async block({ channel, room, ids }) {
      const { guild } = channel;
      const picked = [];
      const skipped = [];
      for (const id of ids) {
        const member = await memberIn(guild, id);
        const safe =
          id === room.ownerId ||
          id === guild.members.me.id ||
          (member && isStaffMember(guild, member));
        (safe ? skipped : picked).push(id);
      }
      const blocked = [...new Set([...room.blocked, ...picked])];
      if (blocked.length > PEOPLE_MAX)
        throw fail(`Mỗi phòng chặn tối đa ${PEOPLE_MAX} người.`);
      if (picked.length) {
        await apply(
          channel,
          room,
          { blocked, permitted: without(room.permitted, picked) },
          "chặn",
        );
        for (const id of picked) {
          const state = guild.voiceStates.cache.get(id);
          if (state?.channelId === channel.id)
            await state
              .setChannel(null, reasonOf("bị chủ phòng chặn"))
              .catch((error) => warn("temp voice kick", error));
        }
      }
      return [
        picked.length &&
          `Đã chặn ${mentions(picked)}. Dùng **Cho phép** để bỏ chặn.`,
        skipped.length &&
          `Không chặn được ${mentions(skipped)}: chủ phòng hoặc người quản trị.`,
      ]
        .filter(Boolean)
        .join("\n");
    },
    async claim({ channel, room, user }) {
      if (user.id === room.ownerId) throw fail("Bạn đang là chủ phòng rồi.");
      const people = peopleIn(channel);
      if (!people.includes(user.id))
        throw fail("Vào phòng trước rồi mới nhận phòng được.");
      if (people.includes(room.ownerId))
        throw fail("Chủ phòng vẫn đang ở trong phòng.");
      return handOver(channel, room, user.id, "Bạn đã là chủ phòng.");
    },
    async transfer({ channel, room, ids: [id] }) {
      if (id === room.ownerId) throw fail("Người này đang là chủ phòng rồi.");
      if (!peopleIn(channel).includes(id))
        throw fail("Chỉ chuyển được cho người đang ở trong phòng.");
      return handOver(channel, room, id, `Đã chuyển phòng cho <@${id}>.`);
    },
  };
  async function handOver(channel, room, id, done) {
    if (isMuted(channel.guild.id, id))
      throw fail("Người đang bị mute không làm chủ phòng được.");
    if (
      store
        .list(channel.guild.id)
        .some((other) => other.ownerId === id && other.id !== room.id)
    )
      throw fail("Người này đang có phòng khác.");
    await apply(
      channel,
      room,
      {
        ownerId: id,
        permitted: without(room.permitted, [id]),
        blocked: without(room.blocked, [id]),
      },
      "đổi chủ phòng",
    );
    return done;
  }
  const PICK = {
    permit: ["Chọn người được vào phòng", 10],
    block: ["Chọn người bị chặn", 10],
    transfer: ["Chọn chủ phòng mới", 1],
  };
  const ASK = {
    limit: ["Giới hạn số người", "Số người tối đa (0 = không giới hạn)", 2],
    rename: ["Đổi tên phòng", "Tên phòng", 100],
  };
  async function handleInteraction(interaction) {
    const { channel, guild } = interaction;
    if (!guild) return;
    const action = interaction.customId.split(":")[1];
    if (!Object.hasOwn(ACTIONS, action)) return;
    const refuse = (content) =>
      interaction.reply({ content, flags: MessageFlags.Ephemeral });
    const problem = () => {
      const room = store.get(interaction.channelId);
      if (!room) return "Phòng này không còn do bot quản lý.";
      if (action !== "claim" && !canManage(interaction, room))
        return "Chỉ chủ phòng dùng được nút này.";
      return null;
    };
    const stopped = problem();
    if (stopped) return refuse(stopped);
    if (interaction.isButton() && ASK[action]) {
      const [title, label, max] = ASK[action];
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(`tv:${action}`)
          .setTitle(title)
          .addComponents(
            row(
              new TextInputBuilder()
                .setCustomId("value")
                .setLabel(label)
                .setStyle(TextInputStyle.Short)
                .setMaxLength(max)
                .setRequired(true),
            ),
          ),
      );
    }
    if (interaction.isButton() && PICK[action]) {
      const [placeholder, max] = PICK[action];
      return interaction.reply({
        components: [
          row(
            new UserSelectMenuBuilder()
              .setCustomId(`tv:${action}`)
              .setPlaceholder(placeholder)
              .setMaxValues(max),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }
    // Chọn người xong thì thay luôn menu bằng kết quả.
    if (interaction.isUserSelectMenu?.()) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const content = await serial(channel.id, async () => {
      const late = problem(); // chủ phòng có thể vừa đổi trong lúc xếp hàng
      if (late) return late;
      return ACTIONS[action]({
        channel,
        room: store.get(channel.id),
        user: interaction.user,
        ids: interaction.values || [],
        value: interaction.fields?.getTextInputValue("value") || "",
      });
    }).catch((error) => explain(error).message);
    return interaction.editReply({
      content: content || "Không có gì thay đổi.",
      components: [],
      allowedMentions: { parse: [] },
    });
  }

  // ---- Lưu cấu hình -----------------------------------------------------------------------------
  function hubFrom(guild, input, enabled) {
    const id = input?.hubId ? String(input.hubId) : null;
    const hub = guild.channels.cache.get(id || "");
    const at = hub ? `${hub.name}: ` : "";
    const name = prepareText(guild, input?.name);
    if (!name) throw fail(`${at}Hãy nhập tên phòng.`);
    if (name.length > LIMITS.name)
      throw fail(`${at}Tên phòng tối đa ${LIMITS.name} ký tự.`);
    const userLimit = Number(input.userLimit);
    const [min, max] = LIMITS.userLimit;
    if (!Number.isInteger(userLimit) || userLimit < min || userLimit > max)
      throw fail(`${at}Giới hạn số người phải từ ${min} đến ${max}.`);
    const categoryId = input.categoryId ? String(input.categoryId) : null;
    const next = { hubId: id, categoryId, name, userLimit };
    if (!enabled) return next;
    if (!id) throw fail("Hãy chọn kênh tạo phòng.");
    if (hub?.type !== ChannelType.GuildVoice)
      throw fail(`${at}Kênh tạo phòng phải là một kênh thoại còn tồn tại.`);
    if (store.get(id))
      throw fail(`${at}Kênh này là phòng tạm, hãy chọn kênh thoại cố định.`);
    const parent = categoryId
      ? guild.channels.cache.get(categoryId)
      : hub.parent;
    if (categoryId && parent?.type !== ChannelType.GuildCategory)
      throw fail(`${at}Danh mục chứa phòng không còn, hãy chọn lại.`);
    const { me } = guild.members;
    for (const [place, label] of [
      [hub, "kênh tạo phòng"],
      [parent, "danh mục chứa phòng"],
    ])
      if (
        place?.permissionsFor(me)?.has([...ENTER, P.ManageChannels]) === false
      )
        throw fail(
          `${at}Bot thiếu quyền Xem kênh, Kết nối hoặc Quản lý kênh ở ${label}.`,
        );
    return next;
  }
  function save(guild, input = {}) {
    const enabled = input.enabled === true;
    const list = Array.isArray(input.hubs) ? input.hubs : [];
    if (list.length > LIMITS.hubs)
      throw fail(`Tối đa ${LIMITS.hubs} kênh tạo phòng.`);
    if (enabled) {
      const { me } = guild.members;
      const missing = NEEDS.filter(([flag]) => !me.permissions.has(P[flag]));
      if (missing.length)
        throw fail(
          `Bot thiếu quyền ${missing.map(([, label]) => label).join(", ")}.`,
        );
      if (!list.length) throw fail("Hãy thêm ít nhất một kênh tạo phòng.");
    }
    const hubs = list.map((item) => hubFrom(guild, item, enabled));
    const ids = hubs.map((hub) => hub.hubId).filter(Boolean);
    if (new Set(ids).size < ids.length)
      throw fail("Mỗi kênh tạo phòng chỉ được thêm một lần.");
    store.setConfig(guild.id, { enabled, hubs });
  }

  // ---- Việc định kỳ --------------------------------------------------------------------------------
  async function sweep() {
    for (const [key, times] of recent)
      if (times.every((at) => now() - at >= RECENT_MS)) recent.delete(key);
    for (const guild of client?.guilds.cache.values() || [])
      for (const room of store.list(guild.id))
        // Phòng vừa tạo có thể chưa kịp có người.
        if (now() - room.createdAt >= MINUTE)
          await dropIfEmpty(room.id).catch((error) =>
            warn("temp voice sweep", error, { guildId: guild.id }),
          );
  }
  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) => warn("temp voice " + name, error));
      });
    safe(Events.VoiceStateUpdate, onVoiceState);
    safe(Events.ChannelDelete, (channel) => store.remove(channel.id));
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      await sweep().catch((error) => warn("temp voice sweep", error));
      running = false;
    };
    run(); // dọn phòng trống còn lại từ trước khi bot khởi động lại
    timer = setInterval(run, MINUTE);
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
    sweep,
    rulesOf,
    onVoiceState,
    handleInteraction,
  };
}

let shared = null;
function tempVoice(options = {}) {
  return (shared ||= createTempVoice({ db: require("../db").db, ...options }));
}

module.exports = { createTempVoice, tempVoice, ROOM_REASON, LIMITS, HUB };
