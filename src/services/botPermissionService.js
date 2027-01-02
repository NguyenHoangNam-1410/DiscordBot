"use strict";

// Quyền bot cần cho từng trang admin web, và kiểm tra quyền thật ở server, kênh, role đang cấu hình.
const { PermissionFlagsBits } = require("discord.js");

const LABELS = Object.freeze({
  ViewChannel: "Xem kênh",
  SendMessages: "Gửi tin nhắn",
  SendMessagesInThreads: "Gửi tin trong luồng",
  EmbedLinks: "Nhúng liên kết",
  AttachFiles: "Đính kèm tệp",
  AddReactions: "Thêm biểu cảm",
  ReadMessageHistory: "Đọc lịch sử tin nhắn",
  MentionEveryone: "Nhắc đến @everyone, @here và tất cả vai trò",
  ManageMessages: "Quản lý tin nhắn",
  ManageRoles: "Quản lý vai trò",
  ManageChannels: "Quản lý kênh",
  ManageGuildExpressions: "Quản lý biểu cảm",
  ModerateMembers: "Hạn chế thành viên (timeout)",
  KickMembers: "Kick thành viên",
  BanMembers: "Ban thành viên",
  MoveMembers: "Di chuyển thành viên",
  ViewAuditLog: "Xem nhật ký kiểm tra",
  Connect: "Kết nối",
  Speak: "Nói",
});
// Quyền thường được cấp riêng ở từng kênh thay vì cho cả server.
const PER_CHANNEL = new Set([
  "ViewChannel",
  "SendMessages",
  "SendMessagesInThreads",
  "EmbedLinks",
  "AttachFiles",
  "AddReactions",
  "ReadMessageHistory",
  "Connect",
  "Speak",
]);
const POST = ["ViewChannel", "SendMessages", "EmbedLinks"];

// needs: bắt buộc; extras: chỉ cần khi dùng phần ghi kèm. places/roles: kênh và role đang cấu hình
// (services là các hàm lấy service, truyền từ adminBackend).
const MODULES = Object.freeze({
  gate: {
    label: "Thành viên mới",
    needs: ["ManageRoles", ...POST, "ReadMessageHistory"],
    extras: { KickMembers: "tự kick người không xác minh" },
    memberEvents: "trả role khi quay lại, DM người mới, tự kick",
    places: (id, { memberGate }) => [
      [memberGate().store.config(id, "verify").channelId, POST],
    ],
    roles: (id, { memberGate }) => [
      memberGate().store.config(id, "verify").roleId,
    ],
  },
  mod: {
    label: "Kiểm duyệt",
    needs: [
      "KickMembers",
      "BanMembers",
      "ManageRoles",
      "ManageMessages",
      "ReadMessageHistory",
      "ViewChannel",
      "SendMessages",
    ],
    roles: (id, { moderation }) => [moderation().muteRole(id)],
  },
  automod: {
    label: "Automod",
    needs: ["ViewChannel", "SendMessages", "ManageMessages"],
    extras: {
      ManageRoles: "hình phạt mute bằng role",
      ModerateMembers: "hình phạt mute khi chưa chọn role mute",
      KickMembers: "hình phạt kick",
      BanMembers: "hình phạt ban",
    },
    places: (id, { automod }) => [
      [
        automod().config(id).honeypot.channelId,
        ["ViewChannel", "ManageMessages"],
      ],
    ],
  },
  tickets: {
    label: "Phiếu",
    needs: [
      "ManageChannels",
      "ManageRoles",
      ...POST,
      "SendMessagesInThreads",
      "ReadMessageHistory",
    ],
    places(id, { tickets }) {
      const config = tickets().store.config(id);
      return [
        [config.channelId, POST],
        [config.logChannelId, POST],
        [config.openCategoryId, ["ViewChannel", "ManageChannels"]],
        [config.closedCategoryId, ["ViewChannel", "ManageChannels"]],
      ];
    },
  },
  logs: {
    label: "Nhật ký server",
    needs: ["ViewAuditLog", ...POST, "AttachFiles"],
    places(id, { serverLog }) {
      const config = serverLog().config(id);
      return Object.values(config)
        .filter((item) => item?.channelId)
        .map((item) => [item.channelId, [...POST, "AttachFiles"]]);
    },
  },
  announce: {
    label: "Thông báo",
    needs: POST,
    extras: {
      AttachFiles: "gửi kèm banner",
      MentionEveryone: "ping @everyone, @here hoặc role không cho nhắc",
    },
  },
  giveaway: {
    label: "Giveaway",
    needs: [...POST, "ReadMessageHistory"],
    extras: {
      ManageRoles: "tặng role cho người thắng",
      MentionEveryone: "ping role không cho nhắc",
    },
  },
  points: {
    label: "Điểm chat",
    needs: ["ViewChannel", "SendMessages"],
    extras: {
      ManageRoles: "gắn role theo mốc điểm",
      AttachFiles: "ảnh bảng xếp hạng",
    },
    places: (id, { chatPoints }) => [
      [
        chatPoints().store.config(id).levelUp.channelId,
        ["ViewChannel", "SendMessages"],
      ],
    ],
    roles: (id, { chatPoints }) =>
      chatPoints()
        .store.config(id)
        .rewards.map((row) => row.roleId),
  },
  rr: {
    label: "Reaction role",
    needs: ["ManageRoles", ...POST, "AddReactions", "ReadMessageHistory"],
    extras: {
      AttachFiles: "gửi kèm banner",
      ManageMessages: "gỡ emoji cũ ở chế độ chỉ 1 role",
    },
    places: (id, { reactionRoles }) =>
      reactionRoles()
        .store.list(id)
        .map((panel) => [
          panel.channelId,
          [...POST, "AddReactions", "ReadMessageHistory"],
        ]),
    roles: (id, { reactionRoles }) =>
      reactionRoles()
        .store.list(id)
        .flatMap((panel) => panel.items.map((item) => item.roleId)),
  },
  booster: {
    label: "Booster",
    needs: POST,
    extras: { ManageRoles: "role riêng của booster và màu role" },
    places(id, { booster }) {
      const config = booster().store.config(id);
      return [
        [config.thanks.channelId, POST],
        [config.lossChannelId, POST],
      ];
    },
  },
  tv: {
    label: "Phòng thoại tạm",
    needs: [
      "ManageChannels",
      "ManageRoles",
      "MoveMembers",
      ...POST,
      "Connect",
      "Speak",
    ],
    places: (id, { tempVoice }) =>
      tempVoice()
        .store.config(id)
        .hubs.flatMap((hub) => [
          [hub.hubId, ["ViewChannel", "Connect", "ManageChannels"]],
          [hub.categoryId, ["ViewChannel", "Connect", "ManageChannels"]],
        ]),
  },
  commands: {
    label: "Cấu hình lệnh",
    needs: [...POST, "AttachFiles", "ReadMessageHistory"],
    extras: { ManageGuildExpressions: "lệnh !steal thêm emoji, sticker" },
  },
  stats: {
    label: "Thống kê",
    needs: ["ViewChannel", "ReadMessageHistory"],
    extras: { ViewAuditLog: "phân biệt bị kick với tự rời" },
  },
});

const holds = (permissions, flag) =>
  Boolean(permissions?.has?.(PermissionFlagsBits[flag]));

function check(guild, page, services) {
  const spec = MODULES[page];
  const { me } = guild.members;
  // Kênh đang cấu hình; một kênh dùng nhiều chỗ thì gộp quyền cần có.
  const places = new Map();
  for (const [id, flags] of spec.places?.(guild.id, services) || []) {
    const channel = guild.channels.cache.get(id || "");
    if (!channel) continue;
    const need = places.get(channel) || new Set();
    for (const flag of flags) need.add(flag);
    places.set(channel, need);
  }
  const channels = [...places].map(([channel, need]) => {
    const permissions = channel.permissionsFor?.(me);
    return {
      name: channel.name,
      flags: [...need],
      missing: [...need].filter((flag) => !holds(permissions, flag)),
    };
  });
  const row = (flag, why = null) => {
    // Chưa cấp cho cả server nhưng mọi kênh đang dùng đều có thì vẫn chạy được.
    const used = channels.filter((item) => item.flags.includes(flag));
    const perChannel =
      PER_CHANNEL.has(flag) &&
      used.length > 0 &&
      used.every((item) => !item.missing.includes(flag));
    return {
      label: LABELS[flag],
      why,
      ok: holds(me?.permissions, flag) || perChannel,
    };
  };
  const top = me?.roles?.highest?.position ?? 0;
  const roles = [...new Set(spec.roles?.(guild.id, services) || [])]
    .map((id) => guild.roles.cache.get(id || ""))
    .filter((role) => role && role.position >= top)
    .map((role) => role.name);
  const needs = spec.needs.map((flag) => row(flag));
  const extras = Object.entries(spec.extras || {}).map(([flag, why]) =>
    row(flag, why),
  );
  if (spec.memberEvents)
    extras.push({
      label: "Server Members Intent",
      why: spec.memberEvents,
      ok: services.memberEvents(),
      intent: true,
    });
  const blocked = channels
    .filter((item) => item.missing.length)
    .map(({ name, missing }) => ({
      name,
      missing: missing.map((flag) => LABELS[flag]),
    }));
  return {
    page,
    label: spec.label,
    needs,
    extras,
    channels: blocked,
    roles,
    missing:
      needs.filter((item) => !item.ok).length + blocked.length + roles.length,
  };
}

// page = "home": gộp mọi trang để xem trước khi bắt đầu cấu hình.
function botPermissions(guild, page, services) {
  const { me } = guild.members;
  const bot = {
    name: me?.displayName || me?.user?.username || "bot",
    role: me?.roles?.highest?.name || null,
  };
  if (Object.hasOwn(MODULES, page))
    return { bot, modules: [check(guild, page, services)] };
  if (page !== "home") return { bot, modules: [] };
  return {
    bot,
    modules: Object.keys(MODULES).map((key) => check(guild, key, services)),
  };
}

module.exports = { botPermissions, MODULES, LABELS };
