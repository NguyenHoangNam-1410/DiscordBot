"use strict";

// /thongke emoji|sticker: emoji/sticker dùng nhiều/ít nhất, theo người dùng, theo khoảng thời gian.
// Ai được dùng do phân quyền "Lệnh tự chọn" trên trang quản trị quyết định.
const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  InteractionContextType,
} = require("discord.js");
const {
  emojiStats,
  RANGES,
  KIND_LABELS,
  SOURCE_LABELS,
} = require("../emojiStats/service");

const {
  memberStats,
  RANGES: MEMBER_RANGES,
} = require("../memberStats/service");

const {
  activityStats,
  RANGES: ACTIVITY_RANGES,
} = require("../activityStats/service");

const LIST_SIZE = 15;
const COLOR = 0x5865f2;
const number = (value) => Number(value || 0).toLocaleString("vi-VN");
const formatDay = (day) => (day ? day.split("-").reverse().join("/") : "—");

function bar(value, max, width = 8) {
  if (!max || !value) return "▱".repeat(width);
  const filled = Math.max(1, Math.round((value / max) * width));
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}
const rangeOption = (option) =>
  option
    .setName("khoang")
    .setDescription("Khoảng thời gian (mặc định 30 ngày)")
    .addChoices(
      ...Object.entries(RANGES).map(([value, { label }]) => ({
        name: label,
        value,
      })),
    );
const orderOption = (option) =>
  option
    .setName("sapxep")
    .setDescription("Dùng nhiều nhất hay ít nhất (mặc định nhiều nhất)")
    .addChoices(
      { name: "Nhiều nhất", value: "most" },
      { name: "Ít nhất (gồm cả chưa dùng)", value: "least" },
    );
const userOption = (option) =>
  option
    .setName("nguoidung")
    .setDescription("Chỉ xem emoji/sticker của người này");
const kindChoices = (withUnicode) =>
  Object.entries(KIND_LABELS)
    .filter(([value]) => withUnicode || value !== "unicode")
    .map(([value, name]) => ({ name, value }));

function sourceText(item) {
  if (item.type === "sticker") return "";
  const parts = [];
  if (item.messages) parts.push(`💬 ${number(item.messages)}`);
  if (item.reactions) parts.push(`👆 ${number(item.reactions)}`);
  return parts.length ? ` · ${parts.join(" ")}` : "";
}

function header(report, title) {
  const bits = [report.range.label];
  if (report.kind) bits.push(KIND_LABELS[report.kind]);
  if (report.source) bits.push(SOURCE_LABELS[report.source]);
  return `${title} · ${bits.join(" · ")}`;
}
function footer(report) {
  const since = report.since
    ? `Bắt đầu ghi nhận từ ${formatDay(report.since)}`
    : "Chưa có dữ liệu";
  return `${since} · Không tính bot · Biểu đồ: /admin web → Thống kê`;
}

function listEmbed(report, service, member) {
  const what = report.type === "sticker" ? "sticker" : "emoji";
  const title =
    (report.order === "least" ? "📉 " : "📈 ") +
    (report.type === "sticker" ? "Sticker" : "Emoji") +
    (report.order === "least" ? " ít dùng nhất" : " dùng nhiều nhất");
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(header(report, title))
    .setFooter({ text: footer(report) });
  const items = report.items.slice(0, LIST_SIZE);
  const max = Math.max(...report.items.map((item) => item.uses), 0);
  const lines = items.map(
    (item, index) =>
      `\`${String(index + 1).padStart(2)}\` ${service.display(item)} ${bar(item.uses, max)} **${number(item.uses)}**${sourceText(item)}${item.server || item.key.startsWith("u:") ? "" : " · ngoài server"}`,
  );
  const intro = [];
  if (member) intro.push(`Của ${member}`);
  const t = report.totals;
  intro.push(
    `Tổng **${number(t.uses)}** lượt · **${number(t.distinct)}** ${what} khác nhau · **${number(t.users)}** người dùng`,
  );
  if (report.type === "emoji" && t.uses)
    intro.push(
      `Unicode ${number(t.byKind.unicode)} · Tĩnh ${number(t.byKind.static)} · Động ${number(t.byKind.animated)} — 💬 trong tin ${number(t.bySource.message)} · 👆 reaction ${number(t.bySource.reaction)}`,
    );
  else if (report.type === "sticker" && t.uses)
    intro.push(
      `Tĩnh ${number(t.byKind.static)} · Động ${number(t.byKind.animated)}`,
    );
  if (!member && t.serverAssets)
    intro.push(
      `Server có ${t.serverAssets} ${what}, **${t.unusedServerAssets}** chưa dùng trong khoảng này`,
    );
  embed.setDescription(
    [
      intro.join("\n"),
      "",
      lines.join("\n") || `_Chưa có ${what} nào được dùng trong khoảng này._`,
    ]
      .join("\n")
      .slice(0, 4096),
  );
  if (!member && report.users.length)
    embed.addFields({
      name: "Người dùng nhiều nhất",
      value: report.users
        .slice(0, 5)
        .map(
          (user, index) =>
            `${index + 1}. <@${user.userId}> — **${number(user.uses)}** lượt · ${user.distinct} loại`,
        )
        .join("\n"),
    });
  return embed;
}

function detailEmbed(report, service, member) {
  const item = report.detail;
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(header(report, `🔎 ${item.name}`))
    .setFooter({ text: footer(report) });
  if (item.url) embed.setThumbnail(item.url);
  const lines = [
    `${service.display(item)} · ${KIND_LABELS[item.kind]}${item.server ? "" : item.key.startsWith("u:") ? "" : " · ngoài server"}`,
  ];
  if (member) lines.push(`Của ${member}`);
  lines.push(
    `Tổng **${number(item.uses)}** lượt · **${number(item.users)}** người · dùng gần nhất ${formatDay(item.lastDay)}`,
  );
  if (item.type === "emoji")
    lines.push(
      `💬 trong tin ${number(item.messages)} · 👆 reaction ${number(item.reactions)}`,
    );
  const rank = report.items.findIndex((other) => other.key === item.key) + 1;
  if (rank && item.uses)
    lines.push(
      `Xếp hạng #${rank}/${report.itemCount} (${report.order === "least" ? "ít" : "nhiều"} nhất)`,
    );
  embed.setDescription(lines.join("\n"));
  if (report.users.length)
    embed.addFields({
      name: "Ai dùng nhiều nhất",
      value: report.users
        .map(
          (user, index) =>
            `${index + 1}. <@${user.userId}> — **${number(user.uses)}**`,
        )
        .join("\n"),
    });
  return embed;
}

const signed = (n) =>
  n == null ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + number(Math.abs(n));
const percent = (n) =>
  n == null
    ? "—"
    : (n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) + "%";

// Cột nhỏ 1 dòng cho từng ngày gần nhất (vào +, rời −).
function memberEmbed(report) {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`👥 Thành viên · ${report.range.label}`);
  const lines = [
    `Tổng **${number(report.total)}** thành viên${report.humans == null ? "" : ` (${number(report.humans)} người · ${number(report.bots)} bot)`}`,
    `7 ngày qua **${signed(report.net7)}** · 30 ngày qua **${signed(report.net30)}**`,
  ];
  if (report.memberEvents)
    lines.push(
      `Trong khoảng này: **+${number(report.joins)}** vào · **−${number(report.leaves)}** rời` +
        (report.humanJoins
          ? ` · ${percent(report.quickLeaveRate)} người vào rời trong 24 giờ`
          : ""),
    );
  else
    lines.push(
      "_Chưa bật Server Members Intent nên chưa có số vào/rời, chỉ có tổng thành viên._",
    );
  const recent = report.series.slice(-7);
  const max = Math.max(1, ...recent.map((r) => Math.max(r.joins, r.leaves)));
  embed.setDescription(lines.join("\n"));
  if (report.memberEvents && recent.some((r) => r.joins || r.leaves))
    embed.addFields({
      name: "7 ngày gần nhất",
      value: recent
        .map(
          (r) =>
            `\`${formatDay(r.day).slice(0, 5)}\` ${bar(r.joins, max, 6)} +${number(r.joins)} · ${bar(r.leaves, max, 6)} −${number(r.leaves)}`,
        )
        .join("\n"),
    });
  const causes = report.causes.filter((c) => c.count);
  if (causes.length)
    embed.addFields({
      name: "Người rời",
      value: causes
        .map((c) => `${c.label}: **${number(c.count)}**`)
        .join(" · "),
    });
  embed.setFooter({
    text: `${report.since ? `Ghi nhận từ ${formatDay(report.since)}` : "Chưa có dữ liệu"} · Biểu đồ: /admin web → Thành viên`,
  });
  return embed;
}

function activityEmbed(report) {
  const hoursText = (minutes) =>
    (minutes / 60).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  const scope = report.channel
    ? report.channel.name
      ? ` · #${report.channel.name}`
      : " · kênh đã xóa"
    : "";
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`⚡ Hoạt động · ${report.range.label}${scope}`);
  const t = report.totals;
  embed.setDescription(
    [
      `Hôm nay **${number(report.today)}** người · trung bình **${number(report.avgDaily)}**/ngày · 7 ngày **${number(report.wau)}** · 30 ngày **${number(report.mau)}**`,
      `**${number(t.messages)}** tin · **${number(t.reactions)}** reaction · **${hoursText(t.voiceMinutes)}** giờ voice`,
    ].join("\n"),
  );
  const list = (rows, text) =>
    rows
      .slice(0, 5)
      .map((row, index) => `${index + 1}. <@${row.userId}> — **${text(row)}**`)
      .join("\n") || "_Chưa có dữ liệu_";
  embed.addFields(
    {
      name: "💬 Chat nhiều nhất",
      value: list(report.top.chat, (row) => `${number(row.messages)} tin`),
      inline: true,
    },
    {
      name: "👆 Reaction nhiều nhất",
      value: list(report.top.react, (row) => number(row.reactions)),
      inline: true,
    },
    {
      name: "🔊 Voice nhiều nhất",
      value: list(
        report.top.voice,
        (row) => `${hoursText(row.voiceMinutes)} giờ`,
      ),
      inline: true,
    },
  );
  const rooms = report.channels
    .slice(0, 5)
    .map(
      (room, index) =>
        `${index + 1}. ${room.name ? (room.voice ? `🔊 ${room.name}` : `<#${room.id}>`) : "_kênh đã xóa_"} — **${number(room.total)}**`,
    );
  if (rooms.length)
    embed.addFields({
      name: `Kênh sôi động nhất (${report.metricLabel.toLowerCase()})`,
      value: rooms.join("\n"),
    });
  if (report.peak) {
    const days = [
      "Thứ Hai",
      "Thứ Ba",
      "Thứ Tư",
      "Thứ Năm",
      "Thứ Sáu",
      "Thứ Bảy",
      "Chủ nhật",
    ];
    embed.addFields({
      name: "Giờ cao điểm",
      value: `${days[report.peak.weekday]} lúc ${String(report.peak.hour).padStart(2, "0")}:00 (giờ Việt Nam)`,
    });
  }
  embed.setFooter({
    text: `${report.since ? `Ghi nhận từ ${formatDay(report.since)}` : "Chưa có dữ liệu"} · Không tính bot · Bản đồ nhiệt: /admin web → Hoạt động`,
  });
  return embed;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("thongke")
    .setDescription(
      "Thống kê emoji, sticker, thành viên và hoạt động của server",
    )
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((command) =>
      command
        .setName("emoji")
        .setDescription("Emoji dùng nhiều/ít nhất, ai dùng, theo thời gian")
        .addStringOption(rangeOption)
        .addStringOption((option) =>
          option
            .setName("kieu")
            .setDescription("Unicode, emoji tĩnh hay emoji động")
            .addChoices(...kindChoices(true)),
        )
        .addStringOption((option) =>
          option
            .setName("nguon")
            .setDescription("Trong tin nhắn hay reaction (mặc định cả hai)")
            .addChoices(
              { name: SOURCE_LABELS.message, value: "message" },
              { name: SOURCE_LABELS.reaction, value: "reaction" },
            ),
        )
        .addStringOption(orderOption)
        .addUserOption(userOption)
        .addStringOption((option) =>
          option
            .setName("emoji")
            .setDescription("Xem chi tiết một emoji: dán emoji hoặc gõ tên")
            .setMaxLength(100),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("thanhvien")
        .setDescription("Tổng thành viên và biến động vào/rời")
        .addStringOption((option) =>
          option
            .setName("khoang")
            .setDescription("Khoảng thời gian (mặc định 30 ngày)")
            .addChoices(
              ...Object.entries(MEMBER_RANGES).map(([value, { label }]) => ({
                name: label,
                value,
              })),
            ),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("hoatdong")
        .setDescription("Ai chat, react, ngồi voice; kênh và giờ sôi động")
        .addStringOption((option) =>
          option
            .setName("khoang")
            .setDescription("Khoảng thời gian (mặc định 30 ngày)")
            .addChoices(
              ...Object.entries(ACTIVITY_RANGES).map(([value, { label }]) => ({
                name: label,
                value,
              })),
            ),
        )
        .addChannelOption((option) =>
          option.setName("kenh").setDescription("Chỉ xem một kênh"),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("sticker")
        .setDescription("Sticker dùng nhiều/ít nhất, ai dùng, theo thời gian")
        .addStringOption(rangeOption)
        .addStringOption((option) =>
          option
            .setName("kieu")
            .setDescription("Sticker tĩnh hay động")
            .addChoices(...kindChoices(false)),
        )
        .addStringOption(orderOption)
        .addUserOption(userOption)
        .addStringOption((option) =>
          option
            .setName("sticker")
            .setDescription("Xem chi tiết một sticker: tên hoặc ID")
            .setMaxLength(100),
        ),
    ),
  async execute(
    interaction,
    {
      service = emojiStats(),
      members = memberStats(),
      activity = activityStats(),
    } = {},
  ) {
    if (!interaction.guild)
      return interaction.reply({
        content: "Lệnh này chỉ dùng trong server.",
        flags: MessageFlags.Ephemeral,
      });
    if (interaction.options.getSubcommand() === "hoatdong")
      return interaction.reply({
        embeds: [
          activityEmbed(
            activity.report(interaction.guild, {
              range: interaction.options.getString("khoang") || "30d",
              channelId: interaction.options.getChannel("kenh")?.id || null,
            }),
          ),
        ],
        allowedMentions: { parse: [] },
      });
    if (interaction.options.getSubcommand() === "thanhvien")
      return interaction.reply({
        embeds: [
          memberEmbed(
            members.report(interaction.guild, {
              range: interaction.options.getString("khoang") || "30d",
            }),
          ),
        ],
        allowedMentions: { parse: [] },
      });
    const type =
      interaction.options.getSubcommand() === "sticker" ? "sticker" : "emoji";
    const user = interaction.options.getUser("nguoidung");
    const wanted = interaction.options.getString(type);
    let key = null;
    if (wanted) {
      key = service.keyFromInput(wanted, interaction.guild, type);
      if (!key)
        return interaction.reply({
          content:
            type === "sticker"
              ? "Không tìm thấy sticker này trong server. Gõ đúng tên hoặc ID sticker."
              : "Không nhận ra emoji. Hãy dán đúng 1 emoji hoặc gõ tên emoji của server.",
          flags: MessageFlags.Ephemeral,
        });
    }
    let report;
    try {
      report = service.report(interaction.guild, {
        type,
        range: interaction.options.getString("khoang") || "30d",
        kind: interaction.options.getString("kieu"),
        source: interaction.options.getString("nguon"),
        order: interaction.options.getString("sapxep") || "most",
        userId: user?.id || null,
        key,
      });
    } catch (error) {
      if (error.code !== "INVALID") throw error;
      return interaction.reply({
        content: error.message,
        flags: MessageFlags.Ephemeral,
      });
    }
    const member = user ? `<@${user.id}>` : null;
    if (key && !report.detail)
      return interaction.reply({
        content: `Chưa ai dùng ${type === "sticker" ? "sticker" : "emoji"} này trong khoảng ${report.range.label.toLowerCase()}${member ? ` (${member})` : ""}.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    const embed = key
      ? detailEmbed(report, service, member)
      : listEmbed(report, service, member);
    return interaction.reply({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  },
};
