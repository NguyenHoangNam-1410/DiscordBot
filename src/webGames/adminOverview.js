"use strict";

// Số liệu trang Tổng quan của admin web: gom từ các dịch vụ có sẵn, không gọi thêm Discord
// ngoài tên người trong phần xử lý gần đây.
const { PermissionFlagsBits } = require("discord.js");
const { selfAssignProblem } = require("../services/roleSafety");

const LOG_NAMES = {
  chat: "Chat",
  mod: "Mod",
  role: "Role",
  voice: "Voice",
  member: "Thành viên",
  automod: "Automod",
};
const RECENT = 5;

async function buildOverview(
  guild,
  {
    activity,
    members,
    chatbot,
    booster,
    giveaways,
    reactionRoles,
    chatPoints,
    memberGate,
    roleColors,
    tickets,
    tempVoice,
  },
  { getAutomod, getLogs, lookupUser, getHealthNow },
) {
  const failed = [];
  // Một mục lỗi không được làm hỏng cả trang.
  const part = (name, read) => {
    try {
      return read();
    } catch (error) {
      failed.push({ name, message: error.message });
      return null;
    }
  };
  const warnings = [];
  const warn = (tab, text) => warnings.push({ tab, text });
  const features = [];
  const feature = (tab, name, on, detail) =>
    features.push({ tab, name, on: Boolean(on), detail });

  const stats = {
    members: part("Thành viên", () => {
      const report = members().report(guild, { range: "7d" });
      return { total: report.total, net7: report.net7 };
    }),
    activity: part("Hoạt động", () => {
      const report = activity().report(guild, { range: "7d" });
      return {
        today: report.today,
        week: report.wau,
        messagesToday: report.series.at(-1).messages,
      };
    }),
    boost: {
      count: guild.premiumSubscriptionCount ?? 0,
      tier: guild.premiumTier ?? 0,
    },
    giveaways: part("Giveaway", () => {
      const running = giveaways()
        .store.list(guild.id, 100)
        .filter((item) => item.status === "running");
      const ends = running.map((item) => item.endsAt).filter(Boolean);
      return {
        running: running.length,
        nextEnd: ends.length ? Math.min(...ends) : null,
      };
    }),
    chatbot: part("Chatbot", () => {
      const report = chatbot().report(guild.id, { range: "today" });
      return {
        today: report.totals.turns || 0,
        users: report.totals.users || 0,
      };
    }),
  };

  let health = null;
  try {
    const { now } = await getHealthNow();
    health = {
      status: now.status,
      cpu: now.process.cpuPercent,
      memory: now.memory.percent,
      disk: now.disk?.percent ?? null,
      ping: now.discord.ping,
      uptimeSeconds: now.process.uptimeSeconds,
    };
    for (const item of now.warnings) warn("health", `${item.message}.`);
  } catch (error) {
    failed.push({ name: "Health check", message: error.message });
  }
  part("Automod", () => {
    const view = getAutomod(guild.id);
    const rules = view.config.wordRules.filter((rule) => rule.enabled).length;
    const on = [
      rules && `${rules} luật từ cấm`,
      view.config.spam.enabled && "chống spam",
      view.config.honeypot.enabled && "kênh bẫy",
    ].filter(Boolean);
    feature(
      "automod",
      "Automod",
      on.length,
      on.join(", ") || "Từ cấm, chống spam, kênh bẫy",
    );
    if (on.length && view.missing.length)
      warn("automod", `Automod thiếu quyền: ${view.missing.join(", ")}.`);
  });
  part("Nhật ký server", () => {
    const { config, channels } = getLogs(guild.id);
    const saved = require("../serverLog/store")
      .serverLogStore()
      .config(guild.id);
    const types = Object.keys(LOG_NAMES);
    const on = types.filter((type) => config[type].enabled);
    feature(
      "logs",
      "Nhật ký server",
      on.length,
      on.length
        ? on.map((type) => LOG_NAMES[type]).join(", ")
        : "Ghi lại chat, role, voice, kiểm duyệt",
    );
    for (const type of types) {
      if (saved[type].enabled && !config[type].enabled)
        warn("logs", `Kênh nhận log ${LOG_NAMES[type]} đã bị xóa.`);
      const target =
        config[type].enabled &&
        channels.find((channel) => channel.id === config[type].channelId);
      if (target && !target.canLog)
        warn(
          "logs",
          `Bot thiếu quyền gửi log ${LOG_NAMES[type]} vào #${target.name}.`,
        );
    }
    if (!saved.mod.enabled)
      warn(
        "logs",
        "Mod log đang tắt: không ghi lại ai xử lý hay gửi thông báo.",
      );
  });
  part("Kiểm duyệt", () => {
    const id = require("../moderation/store")
      .moderationStore()
      .muteRole(guild.id);
    const role = id && guild.roles.cache.get(id);
    feature("mod", "Role mute", role, role ? role.name : "Chưa chọn");
    if (!role) warn("mod", "Chưa có role mute nên lệnh mute chưa dùng được.");
  });
  part("Reaction role", () => {
    // Bản nháp chưa đăng thì không tính là mất tin.
    const panels = reactionRoles()
      .store.list(guild.id)
      .filter((panel) => !panel.draft);
    const live = panels.filter(
      (panel) => panel.messageId && guild.channels.cache.has(panel.channelId),
    ).length;
    feature(
      "rr",
      "Reaction role",
      live,
      live ? `${live} bảng đang dùng` : "Chưa có bảng",
    );
    if (live < panels.length)
      warn(
        "rr",
        `${panels.length - live} bảng Reaction role có tin đã bị xóa trên Discord.`,
      );
    if (
      live &&
      !guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageRoles)
    )
      warn("rr", "Bot thiếu quyền Quản lý role nên không gắn được role.");
  });
  part("Thành viên mới", () => {
    const { store } = memberGate();
    const verify = store.config(guild.id, "verify");
    const sticky = store.config(guild.id, "sticky");
    const on = [
      verify.enabled && "xác minh",
      sticky.enabled && "trả role khi quay lại",
    ].filter(Boolean);
    feature(
      "gate",
      "Thành viên mới",
      on.length,
      on.join(", ") || "Xác minh, trả role khi quay lại",
    );
    if (!verify.enabled) return;
    if (!verify.messageId)
      warn("gate", "Tin xác minh đã bị xóa nên người mới chưa xác minh được.");
    const problem = selfAssignProblem(
      guild,
      guild.roles.cache.get(verify.roleId),
    );
    if (problem) warn("gate", `Bot không gắn được role xác minh: ${problem}.`);
    const waiting = store.countPending(guild.id);
    if (waiting) warn("gate", `${waiting} người đang chờ duyệt xác minh.`);
  });
  part("Phiếu", () => {
    const { store } = tickets();
    const config = store.config(guild.id);
    const { open = 0 } = store.counts(guild.id);
    feature(
      "tickets",
      "Phiếu",
      config.enabled,
      config.enabled || open ? `${open} phiếu đang mở` : "Kênh hỗ trợ riêng",
    );
    if (!config.enabled) return;
    if (!config.messageId)
      warn("tickets", "Tin tạo phiếu đã bị xóa nên không ai tạo phiếu được.");
    if (!config.roleIds.some((id) => guild.roles.cache.has(id)))
      warn("tickets", "Role phụ trách phiếu không còn.");
    for (const [id, name] of [
      [config.openCategoryId, "Danh mục phiếu"],
      [config.closedCategoryId, "Danh mục phiếu đã đóng"],
    ])
      if (!guild.channels.cache.has(id)) warn("tickets", `${name} không còn.`);
    if (config.logChannelId && !guild.channels.cache.has(config.logChannelId))
      warn("tickets", "Kênh ghi log phiếu không còn.");
  });
  part("Phòng thoại tạm", () => {
    const { store } = tempVoice();
    const config = store.config(guild.id);
    feature(
      "tv",
      "Phòng thoại tạm",
      config.enabled,
      config.enabled
        ? `${store.list(guild.id).length} phòng đang mở`
        : "Vào kênh là có phòng riêng",
    );
    if (!config.enabled) return;
    const gone = (id) => id && !guild.channels.cache.has(id);
    if (config.hubs.some((hub) => gone(hub.hubId)))
      warn("tv", "Có kênh tạo phòng thoại không còn.");
    if (config.hubs.some((hub) => gone(hub.categoryId)))
      warn("tv", "Có danh mục chứa phòng thoại tạm không còn.");
  });
  part("Điểm chat", () => {
    const { mode, rewards } = chatPoints().store.config(guild.id);
    feature(
      "points",
      "Điểm chat",
      mode !== "off",
      { off: "Chưa bật", trial: "Đang chạy thử", live: "Đã mở" }[mode],
    );
    if (
      mode === "live" &&
      rewards.some(({ roleId }) =>
        selfAssignProblem(guild, guild.roles.cache.get(roleId)),
      )
    )
      warn("points", "Có role mốc điểm chat mà bot không gắn được.");
  });
  part("Booster", () => {
    const { store, levelInfo } = booster();
    const { tier, earned, short, margin } = levelInfo(guild);
    if (short)
      warn(
        "booster",
        `Thiếu ${short} boost để giữ Level ${tier}, server có thể tụt xuống Level ${earned}.`,
      );
    else if (margin === 0)
      warn("booster", `Vừa đủ Level ${tier}, mất 1 boost là thiếu.`);
    const { thanks } = store.config(guild.id);
    feature(
      "booster",
      "Thư cảm ơn boost",
      thanks.enabled,
      "Tự nhắn khi có người boost",
    );
    const waiting = store
      .customRoles(guild.id)
      .filter((role) => role.pendingIcon).length;
    if (waiting) warn("booster", `${waiting} icon role đang chờ duyệt.`);
  });

  part("Màu role", () => {
    const { lostAt, auto } = roleColors().store.state(guild.id);
    const count = lostAt ? roleColors().pending(guild) : 0;
    if (count)
      warn(
        "booster",
        `Server đang mất ưu đãi màu role: ${count} role ${auto ? "sẽ được áp lại màu khi có lại ưu đãi" : "mất màu nâng cao, tự áp lại đang tắt"}.`,
      );
  });

  const recent = part("Xử lý gần đây", () =>
    require("../moderation/store").moderationStore().recent(guild.id, RECENT),
  );
  const people = new Map();
  const nameOf = async (id) => {
    if (!people.has(id))
      people.set(
        id,
        lookupUser(guild, id).then((user) => user?.name || id),
      );
    return people.get(id);
  };
  return {
    guild: { id: guild.id, name: guild.name },
    health,
    stats,
    features,
    warnings,
    recent: await Promise.all(
      (recent || []).map(async (row) => ({
        action: row.action,
        target: await nameOf(row.target_id),
        moderator: await nameOf(row.moderator_id),
        at: row.created_at,
      })),
    ),
    failed,
  };
}

module.exports = { buildOverview };
