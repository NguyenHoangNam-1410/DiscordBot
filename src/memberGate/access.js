"use strict";

// Dò quyền kênh: người chưa xác minh chat được ở đâu, role mute không chặn được ở đâu,
// kênh xác minh có thiếu quyền không. Chỉ đọc, không sửa quyền.
// Cách Discord tính: quyền cấp server của mọi role cộng lại → quyền riêng của @everyone
// → ✗ của các role → ✓ của các role (✓ luôn thắng ✗). Không xét quyền riêng cho từng người.
const { ChannelType, PermissionFlagsBits } = require("discord.js");

const VIEW = "ViewChannel";
const LABELS = {
  ViewChannel: "Xem kênh",
  ReadMessageHistory: "Đọc lịch sử tin nhắn",
  SendMessages: "Gửi tin nhắn",
  SendMessagesInThreads: "Gửi tin trong luồng",
  Connect: "Kết nối kênh thoại",
};
const CHAT = ["SendMessages", "SendMessagesInThreads"];
const VOICE = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
const TEXT = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
];
const labels = (flags) => flags.map((flag) => LABELS[flag]).join(", ");

function base(role, flag) {
  return role.permissions?.has?.(PermissionFlagsBits[flag]) === true;
}
// ✓ = 1, ✗ = -1, / = 0
function own(channel, role, flag) {
  const row = channel.permissionOverwrites?.cache?.get(role.id);
  if (row?.allow.has(PermissionFlagsBits[flag])) return 1;
  if (row?.deny.has(PermissionFlagsBits[flag])) return -1;
  return 0;
}
// Người chỉ có @everyone và các role này có quyền ở kênh không.
function can(channel, everyone, roles, flag) {
  const marks = roles.map((role) => own(channel, role, flag));
  if (marks.includes(1)) return true;
  if (marks.includes(-1)) return false;
  const common = own(channel, everyone, flag);
  if (common) return common > 0;
  return [everyone, ...roles].some((role) => base(role, flag));
}

// everyone: role @everyone; loose: role mà người chưa xác minh có thể đang giữ;
// verified, mute: có thể null. channels: kênh thật (không gồm danh mục, luồng).
function checkAccess({
  everyone,
  loose,
  verified,
  mute,
  channels,
  verifyChannel,
}) {
  // Role nào cho quyền flag ở kênh, với người luôn có sẵn các role `held`.
  // Role cho xem và role cho chat có thể khác nhau nên thử ghép thêm một role cho xem.
  function sources(channel, held, extra, flag) {
    // Các role có cùng quyền ở kênh này cho cùng kết quả: chỉ tính một lần.
    const groupOf = (role) =>
      [
        own(channel, role, VIEW),
        base(role, VIEW),
        own(channel, role, flag),
        base(role, flag),
      ].join();
    const groups = new Map(extra.map((role) => [groupOf(role), role]));
    const viewers = [null, ...groups.values()];
    const common = own(channel, everyone, flag);
    const known = new Map();
    const works = (role) => {
      const mine = role === everyone ? [] : [role];
      return viewers.some((viewer) => {
        const set = [
          ...new Set([...held, ...mine, ...(viewer ? [viewer] : [])]),
        ];
        return (
          can(channel, everyone, set, VIEW) && can(channel, everyone, set, flag)
        );
      });
    };
    const found = [];
    for (const role of [everyone, ...held, ...extra]) {
      const mark = role === everyone ? common : own(channel, role, flag);
      const viaChannel = mark > 0;
      if (!viaChannel && (mark < 0 || common || !base(role, flag))) continue;
      const key = extra.includes(role) ? groupOf(role) : role.id;
      if (!known.has(key)) known.set(key, works(role));
      if (known.get(key)) found.push({ role, viaChannel });
    }
    return found;
  }
  function collector() {
    const rows = new Map();
    return {
      add(key, data, flag, channel) {
        if (!rows.has(key))
          rows.set(key, { ...data, flags: new Set(), channels: new Set() });
        const row = rows.get(key);
        row.flags.add(flag);
        row.channels.add(channel);
      },
      list: () =>
        [...rows.values()].map((row) => ({
          ...row,
          flags: [...row.flags],
          channels: [...row.channels],
        })),
    };
  }

  const setup = [];
  if (verifyChannel) {
    const missing = [VIEW, "ReadMessageHistory"].filter(
      (flag) => !can(verifyChannel, everyone, [], flag),
    );
    if (missing.length)
      setup.push({
        title: `Kênh xác minh: @everyone thiếu quyền ${labels(missing)}`,
        fix: "Thiếu quyền này thì người mới không thấy nút xác minh. Bật ✓ cho @everyone trong quyền của kênh.",
        channels: [verifyChannel],
      });
  }
  if (
    verified &&
    !base(verified, "SendMessages") &&
    !base(everyone, "SendMessages")
  )
    setup.push({
      title: `Role ${verified.name} chưa bật ${LABELS.SendMessages}`,
      fix: "@everyone cũng đang tắt nên người đã xác minh có thể không chat được. Bật ở Cài đặt máy chủ → Vai trò.",
      channels: [],
    });

  const open = collector();
  for (const channel of channels)
    // Tắt Kết nối ở kênh thoại thì cũng không chat được trong kênh đó.
    for (const flag of VOICE.includes(channel.type) ? ["Connect"] : CHAT)
      for (const { role, viaChannel } of sources(channel, [], loose, flag))
        open.add(
          `${viaChannel}:${role.id}`,
          { role, viaChannel },
          flag,
          channel,
        );

  const muted = collector();
  if (mute)
    for (const channel of channels) {
      if (!TEXT.includes(channel.type)) continue;
      const held = verified ? [verified, mute] : [mute];
      for (const flag of CHAT) {
        const found = sources(channel, held, loose, flag);
        if (!found.length) continue;
        if (own(channel, mute, flag) >= 0)
          muted.add("mute", { role: null }, flag, channel);
        else
          for (const { role } of found)
            muted.add(role.id, { role }, flag, channel);
      }
    }

  const nameOf = (role) =>
    role.id === everyone.id ? "@everyone" : `Role ${role.name}`;
  return {
    setup,
    open: open
      .list()
      .sort((a, b) => a.viaChannel - b.viaChannel)
      .map(({ role, viaChannel, flags, channels: list }) => ({
        title: `${nameOf(role)} đang bật ${labels(flags)}${viaChannel ? " trong quyền của kênh" : ""}`,
        fix: viaChannel
          ? "Đổi ✓ thành / trong quyền của kênh hoặc danh mục."
          : "Tắt ở Cài đặt máy chủ → Vai trò.",
        channels: list,
      })),
    mute: muted.list().map(({ role, flags, channels: list }) => ({
      title: role
        ? `${nameOf(role)} đang bật ${labels(flags)} trong quyền của kênh`
        : `Role ${mute.name} chưa bị chặn ${labels(flags)}`,
      fix: role
        ? "✓ này thắng ✗ của role mute. Đổi thành / rồi bật quyền ở Cài đặt máy chủ → Vai trò."
        : "Đặt ✗ cho role mute trong quyền của kênh hoặc danh mục.",
      channels: list,
    })),
  };
}

const isChatChannel = (channel) =>
  TEXT.includes(channel.type) || VOICE.includes(channel.type);

module.exports = { checkAccess, isChatChannel };
