"use strict";

// /thongke emoji|sticker: emoji/sticker dùng nhiều/ít nhất, theo người dùng, theo khoảng thời gian.
// Ai được dùng do phân quyền "Lệnh tự chọn" trên trang quản trị quyết định.
const {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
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
  renderEmojiBoard,
  nameOf,
  isOutside,
} = require("../emojiStats/boardImage");
const {
  memberStats,
  RANGES: MEMBER_RANGES,
} = require("../memberStats/service");

const {
  activityStats,
  RANGES: ACTIVITY_RANGES,
} = require("../activityStats/service");

const PAGE_SIZE = 10;
const MAX_ITEMS = 1000;
const IMAGE = "xep-hang.png";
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

// Bộ lọc nằm trong mã nút để chuyển trang không cần nhớ gì trong RAM.
const SOURCE_CODES = { message: "m", reaction: "r" };
const pack = (o) =>
  [
    o.type === "sticker" ? "s" : "e",
    o.range,
    o.kind?.[0] || "",
    SOURCE_CODES[o.source] || "",
    o.order === "least" ? "l" : "m",
    o.userId || "",
  ].join(":");
function unpack([type, range, kind, source, order, userId]) {
  return {
    type: type === "s" ? "sticker" : "emoji",
    range,
    kind: Object.keys(KIND_LABELS).find((k) => k[0] === kind) || null,
    source:
      Object.keys(SOURCE_CODES).find((k) => SOURCE_CODES[k] === source) || null,
    order: order === "l" ? "least" : "most",
    userId: userId || null,
  };
}

async function listPage(report, service, options, ownerId, wanted) {
  const { items } = report;
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, wanted));
  const first = (page - 1) * PAGE_SIZE + 1;
  const rows = items.slice(first - 1, first - 1 + PAGE_SIZE);
  const embed = listEmbed(
    report,
    options.userId ? `<@${options.userId}>` : null,
  );
  const files = [];
  if (rows.length)
    try {
      const image = await renderEmojiBoard(rows, {
        first,
        max: Math.max(...items.map((item) => item.uses)),
        medals: report.order !== "least",
        // Nhiều trang thì giữ nguyên khổ ảnh để tin không nhảy khi chuyển trang.
        slots: pages > 1 ? PAGE_SIZE : rows.length,
      });
      files.push(
        new AttachmentBuilder(image, {
          name: IMAGE,
          // Cho trình đọc màn hình.
          description: rows
            .map(
              (item, i) =>
                `#${first + i} ${nameOf(item)}: ${number(item.uses)}`,
            )
            .join("; ")
            .slice(0, 1024),
        }),
      );
      embed.setImage(`attachment://${IMAGE}`);
    } catch {
      // Không vẽ được ảnh thì hiện danh sách chữ.
      const list = rows.map(
        (item, i) =>
          `#${first + i} ${service.display(item)} **${number(item.uses)}**${isOutside(item) ? " · ngoài server" : ""}`,
      );
      embed.setDescription(
        `${embed.data.description}\n\n${list.join("\n")}`.slice(0, 4096),
      );
    }
  const filter = pack(options);
  const button = (action, label, target, style = ButtonStyle.Secondary) =>
    new ButtonBuilder()
      .setCustomId(`thongke:${ownerId}:${action}:${target}:${filter}`)
      .setLabel(label)
      .setStyle(style);
  return {
    embeds: [embed],
    files,
    attachments: [], // bỏ ảnh của trang trước khi chuyển trang
    components:
      pages > 1
        ? [
            new ActionRowBuilder().addComponents(
              // Vòng tròn như /diemchat top.
              button("prev", "‹ Trước", page === 1 ? pages : page - 1),
              button(
                "jump",
                `Trang ${page}/${pages}`,
                pages,
                ButtonStyle.Primary,
              ),
              button("next", "Sau ›", page === pages ? 1 : page + 1),
            ),
          ]
        : [],
    allowedMentions: { parse: [] },
  };
}

function listEmbed(report, member) {
  const what = report.type === "sticker" ? "sticker" : "emoji";
  const title =
    (report.order === "least" ? "📉 " : "📈 ") +
    (report.type === "sticker" ? "Sticker" : "Emoji") +
    (report.order === "least" ? " ít dùng nhất" : " dùng nhiều nhất");
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(header(report, title))
    .setFooter({ text: footer(report) });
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
      ...intro,
      ...(report.items.length
        ? []
        : ["", `_Chưa có ${what} nào được dùng trong khoảng này._`]),
    ].join("\n"),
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
    const options = {
      type,
      range: interaction.options.getString("khoang") || "30d",
      kind: interaction.options.getString("kieu"),
      source: interaction.options.getString("nguon"),
      order: interaction.options.getString("sapxep") || "most",
      userId: user?.id || null,
    };
    let report;
    try {
      report = service.report(interaction.guild, {
        ...options,
        key,
        limit: MAX_ITEMS,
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
    if (key)
      return interaction.reply({
        embeds: [detailEmbed(report, service, member)],
        allowedMentions: { parse: [] },
      });
    await interaction.deferReply();
    return interaction.editReply(
      await listPage(report, service, options, interaction.user.id, 1),
    );
  },
  // Nút chuyển trang và ô nhập số trang của /thongke emoji|sticker.
  async handleButton(interaction, { service = emojiStats() } = {}) {
    const [, ownerId, action, target, ...filter] =
      interaction.customId.split(":");
    if (!interaction.guild) return;
    if (interaction.user.id !== ownerId)
      return interaction.reply({
        content:
          "Chỉ người mở bảng này mới chuyển trang được. Dùng `/thongke` để mở bảng của bạn.",
        flags: MessageFlags.Ephemeral,
      });
    if (action === "jump")
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(
            ["thongke", ownerId, "page", target, ...filter].join(":"),
          )
          .setTitle("Chuyển trang")
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId("page")
                .setLabel(`Số trang (1 tới ${target})`)
                .setStyle(TextInputStyle.Short)
                .setMaxLength(6)
                .setRequired(true),
            ),
          ),
      );
    let page = Number(target) || 1;
    if (action === "page") {
      page = Number(interaction.fields.getTextInputValue("page").trim());
      if (!Number.isInteger(page) || page < 1)
        return interaction.reply({
          content: `Nhập số trang từ 1 tới ${target}.`,
          flags: MessageFlags.Ephemeral,
        });
    }
    await interaction.deferUpdate();
    const options = unpack(filter);
    const report = service.report(interaction.guild, {
      ...options,
      limit: MAX_ITEMS,
    });
    return interaction.editReply(
      await listPage(report, service, options, ownerId, page),
    );
  },
};
