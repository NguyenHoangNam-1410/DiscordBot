"use strict";

// Đổi từng cấu hình thành các dòng [khóa, nhãn, giá trị] để so sánh trước/sau (xem diffRows).
const SECTIONS = Object.freeze({
  channels: "Kênh chặn bot",
  perms: "Phân quyền",
  commands: "Cấu hình lệnh",
  mod: "Kiểm duyệt",
  automod: "Automod",
  logs: "Nhật ký server",
  announce: "Thông báo",
  rr: "Reaction role",
  gate: "Thành viên mới",
  tickets: "Phiếu",
  tempVoice: "Phòng thoại tạm",
  giveaway: "Giveaway",
  points: "Điểm chat",
  booster: "Booster",
  transfer: "Xuất / nhập cấu hình",
});
const ACTIONS = {
  delete: "Chỉ xóa tin",
  warn: "Cảnh cáo",
  mute: "Mute",
  kick: "Kick",
  ban: "Ban",
};
const onOff = (value) => (value ? "Bật" : "Tắt");
const number = (value) =>
  value == null
    ? null
    : Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 6 });
const words = (list) => (list || []).map((word) => ({ id: word, text: word }));
const vnTime = (ms) =>
  ms
    ? new Date(ms).toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        dateStyle: "short",
        timeStyle: "short",
      })
    : null;

function namesOf(guild) {
  const channel = (id) => {
    if (!id) return null;
    const found = guild?.channels?.cache?.get(String(id));
    return found ? `#${found.name}` : `Kênh đã xóa (${id})`;
  };
  const role = (id) => {
    if (!id) return null;
    const found = guild?.roles?.cache?.get(String(id));
    return found ? `@${found.name}` : `Role đã xóa (${id})`;
  };
  const refs = (name) => (ids) =>
    [...(ids || [])].map((id) => ({ id: String(id), text: name(id) }));
  return { channel, role, channels: refs(channel), roles: refs(role) };
}

const channelRows = (guild, ids) => [
  ["blocked", "Kênh bị chặn", namesOf(guild).channels(ids)],
];

function permissionRows(guild, grants, above) {
  const { roles } = namesOf(guild);
  const { PERMISSIONS } = require("../services/permissionService");
  const labels = new Map(PERMISSIONS.map((item) => [item.key, item.label]));
  return Object.entries(grants).flatMap(([key, ids]) => {
    const label = labels.get(key) || `Lệnh /${key.replace(/^cmd:/, "")}`;
    return [
      [key, label, roles(ids)],
      // Cờ chỉ có nghĩa khi quyền còn role.
      [
        `${key}:above`,
        `${label} · gồm cả role cao hơn`,
        above.has(key) ? "Có" : null,
      ],
    ];
  });
}

const moderationRows = (guild, muteRoleId, defaults) => [
  ["mute", "Role mute", namesOf(guild).role(muteRoleId)],
  ["defaultMute", "Thời gian mute mặc định", defaults.mute],
  ["banDays", "Xóa tin khi ban", `${defaults.banDays} ngày`],
];

function automodRows(guild, config) {
  const { channel, channels, roles } = namesOf(guild);
  const penalty = (key, label, item) => [
    [`${key}.enabled`, `${label} · trạng thái`, onOff(item.enabled)],
    [
      `${key}.action`,
      `${label} · hình phạt`,
      ACTIONS[item.action] || item.action,
    ],
    [
      `${key}.duration`,
      `${label} · thời gian mute`,
      item.action === "mute" ? item.duration : null,
    ],
    [`${key}.warning`, `${label} · nội dung cảnh cáo`, item.warning || null],
  ];
  return [
    ...config.wordRules.flatMap((rule) => {
      const label = `Luật “${rule.name}”`;
      return [
        [`rule${rule.id}.name`, `${label} · tên luật`, rule.name],
        ...penalty(`rule${rule.id}`, label, rule),
        [`rule${rule.id}.list`, `${label} · từ cấm`, words(rule.list)],
      ];
    }),
    ...penalty("spam", "Chống spam", config.spam),
    ["spam.channels", "Chống spam · kênh", channels(config.spam.channels)],
    ["spam.threshold", "Chống spam · số tin", number(config.spam.threshold)],
    [
      "spam.window",
      "Chống spam · trong (giây)",
      number(config.spam.windowSeconds),
    ],
    ...penalty("trap", "Kênh bẫy", config.honeypot),
    ["trap.channel", "Kênh bẫy · kênh", channel(config.honeypot.channelId)],
    ["exempt", "Role được miễn", roles(config.exemptRoles)],
  ];
}

const LOG_LABELS = {
  chat: "Chat",
  mod: "Mod",
  role: "Role",
  voice: "Voice",
  member: "Thành viên",
  automod: "Automod",
};
function logRows(guild, config) {
  const { channel, channels, roles } = namesOf(guild);
  return [
    ...Object.entries(LOG_LABELS)
      .filter(([type]) => config[type])
      .flatMap(([type, label]) => [
        [`${type}.enabled`, `Log ${label}`, onOff(config[type].enabled)],
        [
          `${type}.channel`,
          `Log ${label} · kênh nhận`,
          channel(config[type].channelId),
        ],
      ]),
    ["ignoredChannels", "Kênh bỏ qua", channels(config.ignoredChannels)],
    ["ignoredRoles", "Role bỏ qua", roles(config.ignoredRoles)],
  ];
}

const PLATFORMS = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  douyin: "Douyin",
};
const embedRows = (guild, embed) => [
  ["embed", "Tự đổi link", onOff(embed.auto)],
  ...Object.entries(embed.platforms || {}).map(([key, value]) => [
    `embed.${key}`,
    `Tự đổi link · ${PLATFORMS[key] || key}`,
    onOff(value),
  ]),
  [
    "embed.scope",
    "Tự đổi link · phạm vi",
    embed.scope === "only"
      ? "Chỉ các kênh đã chọn"
      : "Mọi kênh trừ kênh đã chọn",
  ],
  [
    "embed.channels",
    "Tự đổi link · kênh đã chọn",
    namesOf(guild).channels(embed.channels),
  ],
];

// keys: khóa của gameConfigService, hoặc REWARD_<game> cho thưởng không nằm trong đó.
// valueOf: đọc giá trị từ chỗ khác (bản xem trước khi nhập); bỏ trống là giá trị đang dùng.
function gameRows(guild, guildId, keys, valueOf = null) {
  const config = require("../services/gameConfigService");
  const { GAME_LABELS } = require("../services/gameChannelService");
  const { channels } = namesOf(guild);
  return [...new Set(keys)].map((key) => {
    const reward = key.match(/^REWARD_(.+)$/)?.[1].toLowerCase();
    if (reward) {
      const { getGameReward } = require("../services/gameRewardService");
      return [
        key,
        `Thưởng · ${GAME_LABELS[reward] || reward}`,
        number(valueOf ? valueOf(key) : getGameReward(guildId, reward)),
      ];
    }
    const spec = config.GAME_CONFIG_SPECS[key];
    const value = valueOf ? valueOf(key) : config.getGameConfig(guildId, key);
    const game = key.match(
      /^(?:MAINTENANCE|CHANNELS|MAX_BET|WIN_MULT)_(.+)$/,
    )?.[1];
    const name = game && (GAME_LABELS[game.toLowerCase()] || game);
    const label = name ? `${spec.label} · ${name}` : spec.label;
    if (["channels", "chatbot_channel"].includes(spec.storage))
      return [
        key,
        label,
        channels(
          String(value || "")
            .split(/\s*,\s*/)
            .filter(Boolean),
        ),
      ];
    if (key.startsWith("MAINTENANCE_") || key === "CHATBOT_GOOGLE_SEARCH")
      return [key, label, onOff(Number(value))];
    return [key, label, spec.type === "string" ? value : number(value)];
  });
}

const chatbotAccessRows = (row) => [
  ["chatbot", "Chatbot · dùng khóa của chủ bot", onOff(row.enabled)],
  ["chatbot.daily", "Chatbot · trần lượt mỗi ngày", number(row.daily)],
  ["chatbot.monthly", "Chatbot · trần lượt mỗi tháng", number(row.monthly)],
];

const MODES = { off: "Tắt", trial: "Chạy thử", live: "Mở" };
function pointRows(guild, config) {
  const { channel, role, channels, roles } = namesOf(guild);
  const { voice, levelUp } = config;
  return [
    ["mode", "Trạng thái", MODES[config.mode] || config.mode],
    ["min", "Điểm ít nhất mỗi tin", number(config.min)],
    ["max", "Điểm nhiều nhất mỗi tin", number(config.max)],
    ["cooldown", "Thời gian chờ (giây)", number(config.cooldownSeconds)],
    ["name", "Tên điểm", config.name],
    ["emoji", "Emoji", config.emoji],
    ["noChannels", "Kênh không tính điểm", channels(config.noChannels)],
    ["noRoles", "Role không tính điểm", roles(config.noRoles)],
    ["stack", "Giữ role mốc cũ", onOff(config.stack)],
    ...config.rewards.map((row) => [
      `reward${row.roleId}`,
      `Mốc ${role(row.roleId)}`,
      number(row.points),
    ]),
    ["voice", "Điểm voice", onOff(voice.enabled)],
    ["voice.points", "Điểm voice · điểm mỗi lần", number(voice.points)],
    ["voice.minutes", "Điểm voice · số phút", number(voice.minutes)],
    ["voice.daily", "Điểm voice · tối đa mỗi ngày", number(voice.dailyMax)],
    ["voice.muted", "Điểm voice · tính người tắt mic", onOff(voice.countMuted)],
    ["level", "Tin lên mốc", onOff(levelUp.enabled)],
    [
      "level.channel",
      "Tin lên mốc · kênh",
      channel(levelUp.channelId) || "Ngay tại kênh đang chat",
    ],
    ["level.message", "Tin lên mốc · nội dung", levelUp.message],
  ];
}

function boosterRows(guild, { thanks, lossChannelId, roles }) {
  const { channel, role } = namesOf(guild);
  return [
    ["thanks", "Thư cảm ơn", onOff(thanks.enabled)],
    ["thanks.channel", "Thư cảm ơn · kênh", channel(thanks.channelId)],
    ["thanks.message", "Thư cảm ơn · nội dung", thanks.message],
    ["dm", "Tin DM", onOff(thanks.dm)],
    ["dm.message", "Tin DM · nội dung", thanks.dmMessage],
    ["loss", "Kênh báo mất boost", channel(lossChannelId)],
    ["roles", "Role riêng", onOff(roles.enabled)],
    ["roles.anchor", "Role riêng · role mốc", role(roles.anchorRoleId)],
    ["roles.grace", "Role riêng · giữ thêm (giờ)", number(roles.graceHours)],
    ["roles.icons", "Role riêng · duyệt icon", onOff(roles.approveIcons)],
    [
      "roles.cooldown",
      "Role riêng · thời gian chờ (giây)",
      number(roles.cooldownSeconds),
    ],
  ];
}

const giveawayConfigRows = (guild, config) => [
  ["ping", "Role ping", namesOf(guild).role(config.pingRoleId)],
  ["announce", "Tin thông báo", config.announce],
];
function giveawayRows(guild, item) {
  if (!item) return [];
  const { channel, role, roles } = namesOf(guild);
  return [
    ["title", "Tiêu đề", item.title],
    ["prize", "Phần thưởng", item.prize],
    ["content", "Nội dung", item.content],
    ["channel", "Kênh", channel(item.channelId)],
    ["winners", "Số người thắng", number(item.winners)],
    ["duration", "Thời lượng", item.duration],
    ["ends", "Kết thúc lúc", vnTime(item.endsAt)],
    ["required", "Role chỉ định", roles(item.requiredRoles)],
    ["banned", "Role cấm", roles(item.bannedRoles)],
    [
      "mention",
      "Role đề cập",
      item.mentionRoles ? roles(item.mentionRoles) : [],
    ],
    ["reward", "Role thưởng", role(item.rewardRoleId)],
    ["sponsor", "Nhà tài trợ (ID)", item.sponsorId],
    ["emoji", "Emoji", item.emoji],
  ];
}
function panelRows(guild, panel) {
  if (!panel) return [];
  const { channel, role } = namesOf(guild);
  return [
    ["title", "Tiêu đề", panel.title],
    ["description", "Nội dung", panel.description],
    ["channel", "Kênh", panel.channelId ? channel(panel.channelId) : null],
    ["banner", "Banner", panel.banner ? `Ảnh ${panel.banner.hash}` : null],
    ["color", "Màu", "#" + Number(panel.color).toString(16).padStart(6, "0")],
    [
      "mode",
      "Cách chọn",
      panel.mode === "single" ? "Chỉ giữ 1 role" : "Nhiều role",
    ],
    [
      "items",
      "Role",
      // Bản nháp có thể còn dòng trống hoặc thiếu một nửa.
      panel.items
        .filter((item) => item.emoji || item.roleId)
        .map((item) => ({
          id: `${item.emoji}:${item.roleId}`,
          text: `${item.emoji || "?"} ${item.roleId ? role(item.roleId) : "chưa chọn role"}`,
        })),
    ],
  ];
}

function memberGateRows(guild, { sticky, verify, dm }) {
  const { channel, role, roles } = namesOf(guild);
  return [
    ["verify.enabled", "Xác minh", onOff(verify.enabled)],
    ["verify.channel", "Xác minh · Kênh", channel(verify.channelId)],
    ["verify.role", "Xác minh · Role", role(verify.roleId)],
    ["verify.title", "Xác minh · Tiêu đề", verify.title],
    ["verify.description", "Xác minh · Nội dung", verify.description],
    ["verify.button", "Xác minh · Chữ trên nút", verify.button],
    [
      "verify.color",
      "Xác minh · Màu",
      "#" + Number(verify.color).toString(16).padStart(6, "0"),
    ],
    ["verify.attempts", "Xác minh · Số lần thử", number(verify.attempts)],
    ["verify.lock", "Xác minh · Phút chờ khi sai", number(verify.lockMinutes)],
    [
      "verify.age",
      "Xác minh · Tuổi tài khoản tối thiểu (ngày)",
      number(verify.minAgeDays),
    ],
    [
      "verify.kick",
      "Xác minh · Kick sau (giờ)",
      verify.kickHours ? number(verify.kickHours) : "Tắt",
    ],
    ["dm.enabled", "DM người mới", onOff(dm.enabled)],
    ["dm.message", "DM người mới · Nội dung", dm.message],
    ["sticky.enabled", "Trả role khi quay lại", onOff(sticky.enabled)],
    ["sticky.verified", "Trả cả role xác minh", onOff(sticky.keepVerified)],
    ["sticky.excluded", "Role không trả", roles(sticky.excluded)],
  ];
}

function ticketRows(guild, config) {
  const { channel, roles } = namesOf(guild);
  return [
    ["enabled", "Phiếu", onOff(config.enabled)],
    ["channel", "Kênh", channel(config.channelId)],
    ["open", "Danh mục phiếu", channel(config.openCategoryId)],
    ["closed", "Danh mục phiếu đã đóng", channel(config.closedCategoryId)],
    ["roles", "Role phụ trách", roles(config.roleIds)],
    ["log", "Kênh ghi log", channel(config.logChannelId)],
    ["ping", "Ping role phụ trách", onOff(config.ping)],
    ["max", "Số phiếu mở cùng lúc", number(config.maxOpen)],
    ["delete", "Tự xóa sau khi đóng", config.deleteAfter || "Tắt"],
    ["title", "Tiêu đề", config.title],
    ["description", "Nội dung", config.description],
    ["button", "Chữ trên nút", config.button],
    ["color", "Màu", "#" + Number(config.color).toString(16).padStart(6, "0")],
    ["welcome", "Lời nhắn trong phiếu", config.welcome],
  ];
}

function tempVoiceRows(guild, config) {
  const { channel } = namesOf(guild);
  return [
    ["enabled", "Phòng thoại tạm", onOff(config.enabled)],
    [
      "hubs",
      "Kênh tạo phòng",
      config.hubs
        .map((hub) =>
          [
            channel(hub.hubId),
            hub.categoryId && `danh mục ${channel(hub.categoryId)}`,
            hub.name,
            hub.userLimit
              ? `tối đa ${number(hub.userLimit)} người`
              : "không giới hạn",
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n"),
    ],
  ];
}

module.exports = {
  SECTIONS,
  LOG_LABELS,
  chatbotAccessRows,
  tempVoiceRows,
  ticketRows,
  memberGateRows,
  number,
  namesOf,
  channelRows,
  permissionRows,
  moderationRows,
  automodRows,
  logRows,
  embedRows,
  gameRows,
  pointRows,
  boosterRows,
  giveawayConfigRows,
  giveawayRows,
  panelRows,
};
