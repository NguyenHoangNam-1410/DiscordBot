"use strict";

// Thành viên mới: trả lại role cho người quay lại server và xác minh người thật bằng mã trong ảnh.
// Hai phần độc lập, đều mặc định tắt; bật ở trang Thành viên mới của admin web.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const {
  fail,
  prepareText,
  parseColor,
  postChannel,
} = require("../announce/post");
const {
  hasBotPermission,
  hasStaffPermission,
  selfAssignProblem,
} = require("../services/roleSafety");
const { createMemberGateStore } = require("./store");
const captcha = require("./captcha");
const { checkAccess, isChatChannel } = require("./access");

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const SWEEP_MS = 5 * 60_000;
const CODE_TTL_MS = 5 * 60_000;
const BAN_WINDOW_MS = 60_000;
const MEMBER_FETCH_MS = 5 * 60_000;
const KICKS_PER_SWEEP = 20;
// DM cho người mới: chờ một lúc rồi mới gửi, gửi thưa, có đợt vào dồn dập thì ngừng để không bị coi là spam.
const DM_DELAY_MS = 60_000;
const DM_GAP_MS = 3000;
const DM_AGAIN_MS = DAY_MS;
const DM_PAUSE_MS = 10 * 60_000;
const DM_TEST_MS = 10_000;
const RAID_WINDOW_MS = 60_000;
const RAID_JOINS = 15;
const DM_CLOSED = 50007; // người nhận chặn DM
const LIMITS = Object.freeze({
  message: 1500,
  title: 200,
  description: 1500,
  button: 40,
  attempts: [1, 10],
  lockMinutes: [1, 1440],
  minAgeDays: [0, 365],
  kickHours: [0, 720],
});
const RESULTS = Object.freeze({
  passed: "Xác minh xong",
  pending: "Chờ duyệt",
  approved: "Được duyệt",
  rejected: "Bị từ chối",
  manual: "Gắn role bằng tay",
  locked: "Sai nhiều lần",
  kicked: "Bị kick vì quá hạn",
  error: "Không gắn được role",
  dm: "Đã gửi DM",
  dm_failed: "Không gửi được DM",
});
const UNKNOWN_MEMBER = 10007;
const GONE = [10003, 10008]; // kênh, tin không còn

const foldText = (text) =>
  String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();

function panelPayload(config) {
  return {
    embeds: [
      new EmbedBuilder()
        .setTitle(config.title)
        .setDescription(config.description || null)
        .setColor(config.color),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("verify:start")
          .setLabel(config.button)
          .setStyle(ButtonStyle.Success),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

// Lý do ghi vào audit log. Nhật ký role dựa vào đây để nhận ra lần cấp role xác minh.
const VERIFY_REASON = Object.freeze({
  self: "Đã xác minh",
  web: "Xác minh trên admin web bởi ",
});

function createMemberGate({
  db,
  logger = null,
  now = Date.now,
  memberEvents = false,
  store = createMemberGateStore(db),
  moderationStore = () => require("../moderation/store").moderationStore(),
  boosterRoles = (guildId) =>
    require("../booster/service").boosters().store.customRoles(guildId),
  // Kênh phiếu và phòng thoại tạm có quyền riêng do bot đặt nên không tính khi dò quyền.
  botChannels = (guildId) => [
    ...require("../tickets/service")
      .tickets()
      .store.live(guildId)
      .map((ticket) => ticket.channel_id),
    ...require("../tempVoice/service")
      .tempVoice()
      .store.list(guildId)
      .map((room) => room.id),
  ],
  makeCode = captcha.newCode,
  draw = captcha.drawCaptcha,
}) {
  let client = null;
  let timer = null;
  let pruned = -Infinity;
  const challenges = new Map(); // guild:user → { code, expiresAt }
  const bans = new Map(); // guild:user → lúc bị ban
  const fetched = new Map(); // guild → lần tải đủ thành viên gần nhất
  const saving = new Set();
  const dmQueue = new Map(); // guild:user → { guildId, userId, dueAt }
  const dmSent = new Map(); // guild:user → lần gửi gần nhất
  const joins = new Map(); // guild → các lần vào trong một phút
  const dmPaused = new Map(); // guild → tạm ngừng tới lúc
  let dmTimer = null;
  let lastTest = -Infinity;
  const keyOf = (guildId, userId) => `${guildId}:${userId}`;
  const warn = (what, error, more = {}) =>
    logger?.warn({ code: error.code, err: error.message, ...more }, what);

  const muteOf = (guildId, userId) => {
    const mute = moderationStore().getMute(guildId, userId);
    return mute && mute.expires_at > now() ? mute : null;
  };
  const verifyRole = (guild, config = store.config(guild.id, "verify")) =>
    (config.roleId && guild.roles.cache.get(config.roleId)) || null;

  // ---- Trả role khi quay lại ------------------------------------------------------
  // Lọc lúc trả chứ không lúc lưu, nên đổi danh sách loại trừ có tác dụng cả với người đã rời.
  function returnable(guild, ids) {
    const { excluded } = store.config(guild.id, "sticky");
    const skip = new Set(excluded);
    try {
      const muteRole = moderationStore().muteRole(guild.id);
      if (muteRole) skip.add(muteRole);
      // Role riêng của Booster do trang Booster quản lý.
      for (const row of boosterRoles(guild.id)) skip.add(row.roleId);
    } catch (error) {
      warn("sticky role filter", error, { guildId: guild.id });
    }
    return ids.filter(
      (id) =>
        !skip.has(id) &&
        !selfAssignProblem(guild, guild.roles.cache.get(id), db),
    );
  }
  async function giveBack(member) {
    const { guild } = member;
    if (!store.config(guild.id, "sticky").enabled) return 0;
    const saved = store.takeSticky(guild.id, member.id);
    if (!saved) return 0;
    const ids = returnable(guild, saved.roles);
    const mute = muteOf(guild.id, member.id);
    if (mute?.kind === "hardmute") {
      // Cất chung với role đang giữ, trả khi hết hardmute.
      moderationStore().saveMute({
        guildId: guild.id,
        userId: member.id,
        kind: mute.kind,
        roleId: mute.role_id,
        savedRoles: [...new Set([...mute.saved_roles, ...ids])],
        moderatorId: mute.moderator_id,
        reason: mute.reason,
        expiresAt: mute.expires_at,
        now: mute.created_at,
      });
      return 0;
    }
    let count = 0;
    // Gắn từng role: gắn cả loạt sẽ ghi đè role mà phần khác vừa gắn lúc vào server.
    for (const id of ids) {
      if (member.roles.cache.has(id)) continue;
      try {
        await member.roles.add(id, "Trả role khi quay lại server");
        count++;
      } catch (error) {
        warn("could not give back role", error, {
          guildId: guild.id,
          roleId: id,
        });
        if (error.code === UNKNOWN_MEMBER) break;
      }
    }
    return count;
  }

  function onLeave(member) {
    const { guild } = member;
    const userId = member.id;
    challenges.delete(keyOf(guild.id, userId));
    dmQueue.delete(keyOf(guild.id, userId));
    if (member.user?.bot) return;
    const person = store.person(guild.id, userId);
    // Giữ số lần sai, thời gian khóa và lần bị từ chối: rời rồi vào lại không xóa được.
    if (person)
      store.patchPerson(
        guild.id,
        userId,
        { joined_at: null, pending_at: null },
        now(),
      );
    if (!store.config(guild.id, "sticky").enabled) return;
    if (
      now() - (bans.get(keyOf(guild.id, userId)) ?? -Infinity) <
      BAN_WINDOW_MS
    )
      return store.takeSticky(guild.id, userId);
    const before = store.sticky(guild.id, userId);
    // Chưa xác minh xong đã rời: giữ nguyên role cũ đang chờ trả.
    const held = before?.held ? before.roles : [];
    // Thành viên chưa có trong bộ nhớ thì không biết role lúc rời.
    const current = member.partial
      ? []
      : [...member.roles.cache.keys()].filter((id) => id !== guild.id);
    const roles = [...new Set([...held, ...current])];
    if (roles.length) store.saveSticky(guild.id, userId, roles, now());
    else store.takeSticky(guild.id, userId);
  }
  // Người bị ban không được trả role; ban/softban bằng lệnh của bot có cơ chế trả role riêng.
  function onBan(ban) {
    bans.set(keyOf(ban.guild.id, ban.user.id), now());
    store.takeSticky(ban.guild.id, ban.user.id);
  }

  // Gọi sau khi phần kiểm duyệt áp lại mute xong (index.js).
  async function onJoin(member) {
    const { guild } = member;
    if (member.user?.bot) return 0;
    const verify = store.config(guild.id, "verify");
    if (verify.enabled) {
      store.patchPerson(guild.id, member.id, { joined_at: now() }, now());
      queueDm(guild, member.id);
    }
    const sticky = store.config(guild.id, "sticky");
    const saved = sticky.enabled && store.sticky(guild.id, member.id);
    if (!saved) return 0;
    if (
      verify.enabled &&
      !(sticky.keepVerified && saved.roles.includes(verify.roleId)) &&
      !member.roles.cache.has(verify.roleId)
    ) {
      // Phải xác minh trước: các role khác có thể mở kênh.
      store.holdSticky(guild.id, member.id);
      return 0;
    }
    return giveBack(member);
  }
  // Có role xác minh từ bất kỳ đâu (nút của bot, bot khác, quản trị viên gắn tay).
  async function onUpdate(member) {
    const roleId = store.config(member.guild.id, "verify").roleId;
    if (!roleId || !member.roles.cache.has(roleId)) return;
    if (store.person(member.guild.id, member.id))
      store.clearPerson(member.guild.id, member.id);
    if (store.sticky(member.guild.id, member.id)?.held) await giveBack(member);
  }

  // ---- DM dẫn tới tin xác minh -------------------------------------------------------
  const verifyLink = (guild, config) =>
    `https://discord.com/channels/${guild.id}/${config.channelId}/${config.messageId}`;
  const dmPayload = (guild, userId, message, config) => ({
    content: message.replace(/\{(user|server)\}/g, (_, key) =>
      key === "user" ? `<@${userId}>` : guild.name,
    ),
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel("Đến kênh xác minh")
          .setURL(verifyLink(guild, config)),
      ),
    ],
    allowedMentions: { parse: [] },
  });
  const dmPausedUntil = (guildId) => {
    const until = dmPaused.get(guildId) || 0;
    return until > now() ? until : null;
  };
  function pauseDm(guildId) {
    dmPaused.set(guildId, now() + DM_PAUSE_MS);
    for (const [key, item] of dmQueue)
      if (item.guildId === guildId) dmQueue.delete(key);
  }
  function queueDm(guild, userId) {
    if (!store.config(guild.id, "dm").enabled) return;
    const recent = (joins.get(guild.id) || []).filter(
      (at) => now() - at < RAID_WINDOW_MS,
    );
    recent.push(now());
    joins.set(guild.id, recent);
    if (recent.length > RAID_JOINS) {
      if (!dmPausedUntil(guild.id))
        logger?.warn({ guildId: guild.id }, "join rush, newcomer DMs paused");
      return pauseDm(guild.id);
    }
    if (dmPausedUntil(guild.id)) return;
    const key = keyOf(guild.id, userId);
    if (now() - (dmSent.get(key) ?? -Infinity) < DM_AGAIN_MS) return;
    dmQueue.set(key, {
      guildId: guild.id,
      userId,
      dueAt: now() + DM_DELAY_MS,
    });
  }
  // Gửi tối đa một DM; hàng đợi theo thứ tự vào nên chỉ cần xem người đầu tiên đến giờ.
  async function sendNextDm() {
    for (const [key, item] of dmQueue) {
      if (item.dueAt > now()) return false;
      dmQueue.delete(key);
      const guild = client?.guilds.cache.get(item.guildId);
      if (!guild) continue;
      const verify = store.config(guild.id, "verify");
      const dm = store.config(guild.id, "dm");
      if (!dm.enabled || !verify.enabled || !verify.messageId) continue;
      const person = store.person(guild.id, item.userId);
      // Đã bấm nút xác minh rồi thì không cần chỉ đường nữa.
      if (
        challenges.has(key) ||
        person?.fails ||
        person?.pending_at ||
        person?.rejected_at ||
        person?.locked_until > now() ||
        muteOf(guild.id, item.userId)
      )
        continue;
      const member = await guild.members.fetch(item.userId).catch(() => null);
      if (!member || member.roles.cache.has(verify.roleId)) continue;
      dmSent.set(key, now());
      try {
        await member.send(dmPayload(guild, member.id, dm.message, verify));
        store.log(guild.id, member.id, "dm", now());
      } catch (error) {
        store.log(guild.id, member.id, "dm_failed", now());
        if (error.code !== DM_CLOSED) {
          // Discord từ chối vì lý do khác (gửi quá nhanh, bot bị hạn chế…): nghỉ một lúc.
          warn("newcomer DM", error, { guildId: guild.id });
          pauseDm(guild.id);
        }
      }
      return true;
    }
    return false;
  }
  async function testDm(guild, userId, message) {
    const content = text(guild, message, LIMITS.message, "Nội dung DM");
    const verify = store.config(guild.id, "verify");
    if (!verify.enabled || !verify.messageId)
      throw fail("Hãy bật xác minh và lưu trước, để có tin cho nút dẫn tới.");
    if (now() - lastTest < DM_TEST_MS)
      throw fail("Vừa gửi thử xong, chờ vài giây.", 429);
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    if (!member) throw fail("Không thấy bạn trong server.", 404);
    lastTest = now();
    try {
      await member.send(dmPayload(guild, member.id, content, verify));
    } catch (error) {
      throw fail(
        error.code === DM_CLOSED
          ? "Bạn đang chặn DM từ server này."
          : `Discord không nhận DM: ${error.message}`,
        502,
      );
    }
  }

  // ---- Xác minh ---------------------------------------------------------------------
  const accountAge = (userId) =>
    now() - Number((BigInt(userId) >> 22n) + 1_420_070_400_000n);

  async function grant(member, result, by = null) {
    const { guild } = member;
    const role = verifyRole(guild);
    const problem = selfAssignProblem(guild, role, db);
    if (problem) throw fail(`Role xác minh: ${problem}.`);
    try {
      await member.roles.add(
        role.id,
        by ? VERIFY_REASON.web + by : VERIFY_REASON.self,
      );
    } catch (error) {
      warn("could not grant verify role", error, { guildId: guild.id });
      throw fail(
        "Bot chưa gắn được role. Kiểm tra quyền Quản lý role và vị trí role của bot.",
        502,
      );
    }
    store.clearPerson(guild.id, member.id);
    store.log(guild.id, member.id, result, now(), by);
    if (store.sticky(guild.id, member.id)?.held) await giveBack(member);
  }

  const codeRow = () =>
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("verify:code")
        .setLabel("Nhập mã")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("verify:new")
        .setLabel("Đổi ảnh")
        .setStyle(ButtonStyle.Secondary),
    );
  function challenge(key, note = "") {
    const code = makeCode();
    const expiresAt = now() + CODE_TTL_MS;
    challenges.set(key, { code, expiresAt });
    return {
      content: `${note ? note + "\n" : ""}Bấm **Nhập mã** rồi gõ ${code.length} ký tự trong ảnh, không phân biệt hoa thường. Ảnh hết hạn <t:${Math.floor(expiresAt / 1000)}:R>.`,
      files: [new AttachmentBuilder(draw(code), { name: "ma-xac-minh.png" })],
      attachments: [],
      components: [codeRow()],
    };
  }
  const plain = (content) => ({
    content,
    files: [],
    attachments: [],
    components: [],
  });
  const done = (guild) =>
    plain(`Đã xác minh. Chào mừng bạn đến với **${guild.name}**!`);
  const WAITING = "Tài khoản của bạn còn mới nên cần quản trị viên duyệt.";

  // Lý do chưa được làm mã (null = được).
  function blocked(guild, member, config) {
    if (!config.enabled) return "Xác minh đang tắt.";
    if (member.roles.cache.has(config.roleId))
      return "Bạn đã được xác minh rồi.";
    if (muteOf(guild.id, member.id)) return "Bạn đang bị mute.";
    const person = store.person(guild.id, member.id);
    if (person?.rejected_at)
      return "Quản trị viên chưa duyệt tài khoản này. Hãy nhắn quản trị viên nếu cần.";
    if (person?.locked_until > now())
      return `Bạn đã nhập sai nhiều lần. Thử lại <t:${Math.ceil(person.locked_until / 1000)}:R>.`;
    return null;
  }

  async function handleInteraction(interaction) {
    const { guild, member } = interaction;
    if (!guild) return;
    const action = interaction.customId.split(":")[1];
    const config = store.config(guild.id, "verify");
    const key = keyOf(guild.id, member.id);
    const current = () => {
      const item = challenges.get(key);
      return item && item.expiresAt > now() ? item : null;
    };
    if (action === "code" && current() && !blocked(guild, member, config))
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId("verify:submit")
          .setTitle("Nhập mã xác minh")
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId("code")
                .setLabel("Mã trong ảnh")
                .setStyle(TextInputStyle.Short)
                .setMaxLength(12)
                .setRequired(true),
            ),
          ),
      );
    // Nút ở tin chung trả lời riêng cho người bấm; các bước sau sửa ngay tin riêng đó.
    if (action === "start")
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    else await interaction.deferUpdate();
    const reason = blocked(guild, member, config);
    if (reason) return interaction.editReply(plain(reason));

    const waiting = store.person(guild.id, member.id)?.pending_at;
    const oldEnough = accountAge(member.id) >= config.minAgeDays * DAY_MS;
    const finish = async () => {
      try {
        await grant(member, "passed");
        return done(guild);
      } catch (error) {
        store.log(guild.id, member.id, "error", now());
        warn("verification", error, { guildId: guild.id });
        return plain(
          "Mã đúng nhưng bot chưa gắn được role. Hãy báo quản trị viên.",
        );
      }
    };
    // Đã làm đúng mã trước đó, chỉ còn chờ tuổi tài khoản.
    if (waiting)
      return interaction.editReply(oldEnough ? await finish() : plain(WAITING));

    if (action !== "submit")
      return interaction.editReply(
        challenge(
          key,
          action === "code" ? "Ảnh trước đã hết hạn, đây là ảnh mới." : "",
        ),
      );
    const item = current();
    // Mỗi ảnh chỉ dùng một lần, kể cả khi gửi hai lần cùng lúc.
    challenges.delete(key);
    if (!item)
      return interaction.editReply(
        challenge(key, "Ảnh trước đã hết hạn, đây là ảnh mới."),
      );
    if (
      !captcha.sameCode(item.code, interaction.fields.getTextInputValue("code"))
    ) {
      const person = store.person(guild.id, member.id);
      const fails = (person?.fails || 0) + 1;
      if (fails >= config.attempts) {
        const until = now() + config.lockMinutes * 60_000;
        store.patchPerson(
          guild.id,
          member.id,
          { fails: 0, locked_until: until },
          now(),
        );
        store.log(guild.id, member.id, "locked", now());
        return interaction.editReply(
          plain(
            `Bạn đã nhập sai ${fails} lần. Thử lại <t:${Math.ceil(until / 1000)}:R>.`,
          ),
        );
      }
      store.patchPerson(guild.id, member.id, { fails }, now());
      return interaction.editReply(
        challenge(key, `Mã chưa đúng, còn ${config.attempts - fails} lần thử.`),
      );
    }
    if (!oldEnough) {
      store.patchPerson(
        guild.id,
        member.id,
        { pending_at: now(), fails: 0, locked_until: null },
        now(),
      );
      store.log(guild.id, member.id, "pending", now());
      return interaction.editReply(plain(WAITING));
    }
    return interaction.editReply(await finish());
  }

  // ---- Lưu cấu hình -------------------------------------------------------------------
  function whole(value, [min, max], label) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max)
      throw fail(`${label} phải là số nguyên từ ${min} đến ${max}.`);
    return number;
  }
  function text(guild, value, max, label, required = true) {
    const result = prepareText(guild, value);
    if (required && !result) throw fail(`Hãy nhập ${label}.`);
    if (result.length > max) throw fail(`${label} tối đa ${max} ký tự.`);
    return result;
  }
  const NEED_EVENTS =
    "Bot chưa nhận sự kiện vào/rời server. Bật Server Members Intent và MODERATION_MEMBER_EVENTS=true trước.";
  function stickyFrom(guild, input) {
    const next = {
      enabled: input.enabled === true,
      keepVerified: input.keepVerified === true,
      excluded: [
        ...new Set(
          (Array.isArray(input.excluded) ? input.excluded : []).map(String),
        ),
      ].filter((id) => guild.roles.cache.has(id)),
    };
    if (next.enabled && !memberEvents) throw fail(NEED_EVENTS);
    return next;
  }
  function dmFrom(guild, input, old) {
    if (!input) return old;
    const next = {
      enabled: input.enabled === true,
      message: text(guild, input.message, LIMITS.message, "Nội dung DM"),
    };
    if (next.enabled && !memberEvents) throw fail(NEED_EVENTS);
    return next;
  }
  function verifyFrom(guild, input, old) {
    const next = {
      enabled: input.enabled === true,
      channelId: input.channelId ? String(input.channelId) : null,
      roleId: input.roleId ? String(input.roleId) : null,
      title: text(guild, input.title, LIMITS.title, "Tiêu đề"),
      description: text(
        guild,
        input.description,
        LIMITS.description,
        "Nội dung",
        false,
      ),
      button: text(guild, input.button, LIMITS.button, "Chữ trên nút"),
      color: parseColor(input.color, old.color),
      attempts: whole(input.attempts, LIMITS.attempts, "Số lần thử"),
      lockMinutes: whole(input.lockMinutes, LIMITS.lockMinutes, "Số phút chờ"),
      minAgeDays: whole(input.minAgeDays, LIMITS.minAgeDays, "Tuổi tài khoản"),
      kickHours: whole(input.kickHours, LIMITS.kickHours, "Số giờ chờ kick"),
      messageId: old.messageId,
      kickSince: old.kickSince,
    };
    if (next.roleId) {
      const problem = selfAssignProblem(
        guild,
        guild.roles.cache.get(next.roleId),
        db,
      );
      if (problem) throw fail(`Role xác minh: ${problem}.`);
    }
    if (next.enabled) {
      if (!next.roleId) throw fail("Hãy chọn role xác minh.");
      const has = (flag) => guild.members.me?.permissions?.has?.(flag);
      if (!has(PermissionFlagsBits.ManageRoles))
        throw fail("Bot thiếu quyền Quản lý role.");
      if (next.kickHours && !memberEvents) throw fail(NEED_EVENTS);
      if (next.kickHours && !has(PermissionFlagsBits.KickMembers))
        throw fail("Bot thiếu quyền Kick thành viên.");
    }
    return next;
  }
  async function dropMessage(guild, config, warnings) {
    if (!config.messageId) return;
    try {
      await guild.channels.cache
        .get(config.channelId)
        ?.messages.delete(config.messageId);
    } catch (error) {
      if (!GONE.includes(error.code))
        warnings.push("Chưa xóa được tin xác minh cũ, hãy xóa tay.");
    }
  }
  // Đăng tin mới hoặc sửa tin đang có.
  async function publish(guild, next, old, warnings) {
    const { channel } = postChannel(guild, next.channelId, { db, embed: true });
    const everyone = channel.permissionsFor(guild.roles.everyone || guild.id);
    if (everyone?.has(PermissionFlagsBits.ViewChannel) === false)
      warnings.push(
        "@everyone không xem được kênh này nên người mới sẽ không thấy nút xác minh.",
      );
    else if (everyone?.has(PermissionFlagsBits.ReadMessageHistory) === false)
      warnings.push(
        "@everyone không đọc được lịch sử tin nhắn ở kênh này nên người mới sẽ không thấy nút xác minh.",
      );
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
        await dropMessage(guild, old, warnings);
      return message.id;
    } catch (error) {
      throw fail(`Discord không nhận tin xác minh: ${error.message}`, 502);
    }
  }
  async function save(guild, input) {
    if (saving.has(guild.id))
      throw fail("Đang lưu. Chờ vài giây rồi thử lại.", 409);
    saving.add(guild.id);
    try {
      const old = store.config(guild.id, "verify");
      const sticky = stickyFrom(guild, input?.sticky || {});
      const next = verifyFrom(guild, input?.verify || {}, old);
      const dm = dmFrom(guild, input?.dm, store.config(guild.id, "dm"));
      const warnings = [];
      if (next.enabled)
        next.messageId = await publish(guild, next, old, warnings);
      else {
        await dropMessage(guild, old, warnings);
        next.messageId = null;
      }
      // Bật lại, rút ngắn giờ hoặc vừa có lại nút: người đang chờ được tính giờ từ đầu.
      const kicking = next.enabled && next.kickHours > 0;
      const same =
        old.enabled &&
        old.messageId &&
        old.kickHours > 0 &&
        old.kickHours <= next.kickHours;
      next.kickSince = !kicking ? null : same ? old.kickSince : now();
      store.setConfig(guild.id, "verify", next);
      store.setConfig(guild.id, "sticky", sticky);
      store.setConfig(guild.id, "dm", dm);
      return { warnings };
    } finally {
      saving.delete(guild.id);
    }
  }
  function forget(guildId, matches) {
    if (!guildId) return;
    const config = store.config(guildId, "verify");
    if (config.messageId && matches(config))
      store.setConfig(guildId, "verify", { ...config, messageId: null });
  }

  // ---- Danh sách trên admin web ----------------------------------------------------------
  async function members(guild) {
    const { cache } = guild.members;
    const last = fetched.get(guild.id) ?? -Infinity;
    if (
      memberEvents &&
      cache.size < (guild.memberCount || 0) * 0.98 &&
      now() - last > MEMBER_FETCH_MS
    ) {
      fetched.set(guild.id, now());
      await guild.members
        .fetch()
        .catch((error) => warn("member list", error, { guildId: guild.id }));
    }
    return [...cache.values()];
  }
  // Người chờ duyệt lên trước, sau đó người mới vào nhất.
  async function unverified(
    guild,
    { query = "", offset = 0, limit = 20 } = {},
  ) {
    const role = verifyRole(guild);
    if (!role) return { total: 0, rows: [] };
    const people = new Map(
      store.people(guild.id).map((row) => [row.user_id, row]),
    );
    const wanted = foldText(query).trim();
    const list = (await members(guild))
      .filter((member) => !member.user?.bot && !member.roles.cache.has(role.id))
      .filter(
        (member) =>
          !wanted ||
          member.id === wanted ||
          foldText(`${member.displayName} ${member.user?.username}`).includes(
            wanted,
          ),
      )
      .map((member) => ({ member, person: people.get(member.id) }))
      .sort(
        (a, b) =>
          Number(Boolean(b.person?.pending_at)) -
            Number(Boolean(a.person?.pending_at)) ||
          (b.member.joinedTimestamp || 0) - (a.member.joinedTimestamp || 0),
      );
    return {
      total: list.length,
      rows: list.slice(offset, offset + limit).map(({ member, person }) => ({
        member,
        joinedAt: member.joinedTimestamp || null,
        createdAt: now() - accountAge(member.id),
        state: person?.pending_at
          ? "pending"
          : person?.rejected_at
            ? "rejected"
            : person?.locked_until > now()
              ? "locked"
              : muteOf(guild.id, member.id)
                ? "muted"
                : null,
      })),
    };
  }
  // Dò quyền kênh, null = chưa chọn role xác minh.
  function access(guild) {
    const config = store.config(guild.id, "verify");
    const verified = verifyRole(guild, config);
    if (!verified) return null;
    const muteId = moderationStore().muteRole(guild.id);
    const mute = (muteId && guild.roles.cache.get(muteId)) || null;
    // Role mà người chưa xác minh có thể có: chọn ở Onboarding, role level, Booster…
    const loose = [...guild.roles.cache.values()]
      .filter(
        (role) =>
          ![guild.id, verified.id, mute?.id].includes(role.id) &&
          !role.tags?.botId &&
          !hasStaffPermission(role) &&
          !hasBotPermission(guild, role, db),
      )
      .sort((a, b) => b.position - a.position);
    const skip = new Set(botChannels(guild.id));
    const channels = [...guild.channels.cache.values()]
      .filter((channel) => isChatChannel(channel) && !skip.has(channel.id))
      .sort((a, b) => a.rawPosition - b.rawPosition);
    return {
      checked: channels.length,
      hasMute: Boolean(mute),
      ...checkAccess({
        everyone: guild.roles.everyone,
        loose,
        verified,
        mute,
        channels,
        verifyChannel: guild.channels.cache.get(config.channelId),
      }),
    };
  }
  async function act(guild, userId, action, by) {
    if (!/^\d{17,20}$/.test(String(userId || "")))
      throw fail("Người dùng không hợp lệ.");
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    if (!member) throw fail("Người này không còn trong server.", 404);
    const pending = store.person(guild.id, member.id)?.pending_at;
    if (action === "grant") {
      if (muteOf(guild.id, member.id))
        throw fail("Người này đang bị mute. Gỡ mute trước.", 409);
      if (member.roles.cache.has(store.config(guild.id, "verify").roleId))
        throw fail("Người này đã có role xác minh.", 409);
      return grant(member, pending ? "approved" : "manual", by);
    }
    if (action === "reject") {
      if (!pending) throw fail("Người này không còn chờ duyệt.", 409);
      store.patchPerson(
        guild.id,
        member.id,
        { pending_at: null, rejected_at: now() },
        now(),
      );
      return store.log(guild.id, member.id, "rejected", now(), by);
    }
    throw fail("Thao tác không hợp lệ.");
  }

  // ---- Kick người quá hạn -------------------------------------------------------------------
  async function sweepGuild(guild) {
    const config = store.config(guild.id, "verify");
    // Nút xác minh không còn thì người mới không có cách nào xác minh.
    if (
      !memberEvents ||
      !config.enabled ||
      !config.kickHours ||
      !config.messageId ||
      !config.kickSince ||
      !verifyRole(guild, config)
    )
      return 0;
    const limit = now() - config.kickHours * HOUR_MS;
    if (config.kickSince > limit) return 0;
    let kicked = 0;
    for (const userId of store.overdue(guild.id, limit)) {
      if (kicked >= KICKS_PER_SWEEP) break;
      let member;
      try {
        member = await guild.members.fetch({ user: userId, force: true });
      } catch (error) {
        if (error.code === UNKNOWN_MEMBER)
          store.patchPerson(guild.id, userId, { joined_at: null }, now());
        continue;
      }
      if (member.roles.cache.has(config.roleId)) {
        store.clearPerson(guild.id, userId);
        continue;
      }
      if (
        muteOf(guild.id, userId) ||
        member.kickable === false ||
        [...member.roles.cache.values()].some(hasStaffPermission)
      )
        continue;
      try {
        await member.kick(`Chưa xác minh sau ${config.kickHours} giờ`);
        store.log(guild.id, userId, "kicked", now());
        kicked++;
      } catch (error) {
        warn("could not kick unverified member", error, { guildId: guild.id });
        break;
      }
    }
    return kicked;
  }
  async function sweep() {
    const at = now();
    for (const [key, item] of challenges)
      if (item.expiresAt <= at) challenges.delete(key);
    for (const [key, time] of bans)
      if (at - time > BAN_WINDOW_MS) bans.delete(key);
    for (const [key, time] of dmSent)
      if (at - time > DM_AGAIN_MS) dmSent.delete(key);
    if (at - pruned > DAY_MS) {
      pruned = at;
      store.prune(at);
    }
    for (const guild of client?.guilds.cache.values() || [])
      await sweepGuild(guild).catch((error) =>
        warn("verification sweep", error, { guildId: guild.id }),
      );
  }

  function attach(nextClient) {
    client = nextClient;
    const safe = (name, fn) =>
      client.on(name, (...args) => {
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) => warn("member gate " + name, error));
      });
    if (memberEvents) {
      safe(Events.GuildMemberRemove, onLeave);
      safe(Events.GuildBanAdd, onBan);
      safe(Events.GuildMemberUpdate, (_old, member) => onUpdate(member));
    }
    safe(Events.MessageDelete, (message) =>
      forget(message.guildId, (config) => config.messageId === message.id),
    );
    safe(Events.MessageBulkDelete, (messages, channel) =>
      forget(channel.guildId, (config) => messages.has(config.messageId)),
    );
    safe(Events.ChannelDelete, (channel) =>
      forget(channel.guildId, (config) => config.channelId === channel.id),
    );
    let sweeping = false;
    timer = setInterval(async () => {
      if (sweeping) return;
      sweeping = true;
      await sweep().catch((error) => warn("member gate sweep", error));
      sweeping = false;
    }, SWEEP_MS);
    timer.unref?.();
    let sending = false;
    dmTimer = setInterval(async () => {
      if (sending || !dmQueue.size) return;
      sending = true;
      await sendNextDm().catch((error) => warn("newcomer DM", error));
      sending = false;
    }, DM_GAP_MS);
    dmTimer.unref?.();
  }
  function stop() {
    clearInterval(timer);
    clearInterval(dmTimer);
    timer = dmTimer = null;
  }
  return {
    attach,
    stop,
    store,
    memberEvents,
    save,
    unverified,
    access,
    act,
    onJoin,
    onLeave,
    onBan,
    onUpdate,
    handleInteraction,
    sweep,
    sendNextDm,
    testDm,
    dmPausedUntil,
  };
}

let shared = null;
function memberGate(options = {}) {
  return (shared ||= createMemberGate({ db: require("../db").db, ...options }));
}

module.exports = {
  VERIFY_REASON,
  createMemberGate,
  memberGate,
  panelPayload,
  LIMITS,
  RESULTS,
};
