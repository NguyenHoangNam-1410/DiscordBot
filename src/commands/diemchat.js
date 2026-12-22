"use strict";

// /diemchat: xem điểm chat của mình và bảng xếp hạng.
const {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  InteractionContextType,
  escapeMarkdown,
} = require("discord.js");
const { chatPoints } = require("../chatPoints/service");
const { renderBoard, progressOf } = require("../chatPoints/boardImage");

const COLOR = 0x7c4dff;
const PAGE_SIZE = 10;
const IMAGE = "xep-hang.png";
const number = (value) => Number(value).toLocaleString("vi-VN");
const label = (config) => `${config.emoji} ${config.name}`.trim();
const closed = {
  content: "Điểm chat chưa mở ở server này.",
  flags: MessageFlags.Ephemeral,
};

// Hạng và khoảng cách tới người trên, tới mốc role kế tiếp của người mở bảng.
function standing(guild, viewerId) {
  const { store } = chatPoints();
  const { rewards } = store.config(guild.id);
  const mine = store.get(guild.id, viewerId);
  if (!mine.rank) return "Bạn chưa có điểm. Chat trong server để được cộng.";
  const lines = [
    `Bạn hạng **#${number(mine.rank)}** · **${number(mine.total)}** điểm`,
  ];
  const above = store.nextAbove(guild.id, mine.total);
  if (above)
    lines.push(`Kém người ngay trên **${number(above - mine.total)}** điểm`);
  const next = progressOf(mine.total, rewards)?.next;
  if (next)
    lines.push(
      `Còn **${number(next.points - mine.total)}** điểm tới <@&${next.roleId}>`,
    );
  return lines.join("\n");
}

async function board(guild, viewerId, wanted) {
  const { store } = chatPoints();
  const config = store.config(guild.id);
  const { people } = store.summary(guild.id);
  const pages = Math.max(1, Math.ceil(people / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, wanted));
  const rows = store.page(guild.id, page - 1, PAGE_SIZE);
  // Một lần gọi cho cả trang; người đã rời server không có trong kết quả.
  const members = rows.length
    ? await guild.members
        .fetch({ user: rows.map((row) => row.userId) })
        .catch(() => null)
    : null;
  const entries = rows.map((row) => {
    const member = members?.get(row.userId);
    const progress = progressOf(row.total, config.rewards);
    const color = progress && guild.roles.cache.get(progress.roleId)?.color;
    return {
      ...row,
      name: member?.displayName || row.userId,
      username: member?.user.username,
      avatarUrl: member?.displayAvatarURL?.({ extension: "png", size: 64 }),
      gone: Boolean(members) && !member,
      mine: row.userId === viewerId,
      progress,
      color: color ? "#" + color.toString(16).padStart(6, "0") : null,
    };
  });
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setAuthor({
      name: guild.name,
      iconURL: guild.iconURL?.({ size: 64 }) || undefined,
    })
    .setTitle(`${label(config)} · Bảng xếp hạng`.slice(0, 256))
    .setFooter({
      text: [
        `${number(people)} người`,
        ...(config.rewards.length
          ? ["Phần nền tô màu: tiến độ tới mốc role kế tiếp"]
          : []),
      ].join(" · "),
    });
  const files = [];
  const list = entries.map((row) => {
    const name = row.gone ? "Đã rời server" : row.name;
    return `#${row.rank} ${name}: ${number(row.total)}`;
  });
  let body = rows.length ? "" : "Chưa có ai có điểm.";
  if (rows.length)
    try {
      files.push(
        new AttachmentBuilder(await renderBoard(entries), {
          name: IMAGE,
          // Cho trình đọc màn hình.
          description: list.join("; ").slice(0, 1024),
        }),
      );
      embed.setImage(`attachment://${IMAGE}`);
    } catch {
      // Không vẽ được ảnh thì hiện danh sách chữ.
      body = list.map((line) => escapeMarkdown(line)).join("\n");
    }
  embed.setDescription(
    [standing(guild, viewerId), body].filter(Boolean).join("\n\n"),
  );
  const button = (id, text, target, disabled, style = ButtonStyle.Secondary) =>
    new ButtonBuilder()
      .setCustomId(`diemchat:${viewerId}:${id}:${target}`)
      .setLabel(text)
      .setStyle(style)
      .setDisabled(disabled);
  const place = store.position(guild.id, viewerId);
  const myPage = place == null ? null : Math.floor(place / PAGE_SIZE) + 1;
  return {
    embeds: [embed],
    files,
    attachments: [], // bỏ ảnh của trang trước khi chuyển trang
    components: [
      new ActionRowBuilder().addComponents(
        button("first", "« Đầu", 1, page === 1),
        button("prev", "‹ Trước", page - 1, page === 1),
        button(
          "jump",
          `Trang ${page}/${pages}`,
          pages,
          pages === 1,
          ButtonStyle.Primary,
        ),
        button("next", "Sau ›", page + 1, page === pages),
        button("last", "Cuối »", pages, page === pages),
      ),
      new ActionRowBuilder().addComponents(
        button(
          "mine",
          myPage ? `Hạng của tôi (trang ${myPage})` : "Hạng của tôi",
          myPage || 1,
          !myPage || myPage === page,
        ),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

function profile(guild, user, member) {
  const { store } = chatPoints();
  const config = store.config(guild.id);
  const row = store.get(guild.id, user.id);
  const embed = new EmbedBuilder().setColor(COLOR).setAuthor({
    name: member?.displayName || user.globalName || user.username,
    iconURL: (member || user).displayAvatarURL?.() || undefined,
  });
  const lines = [
    row.rank
      ? `${label(config)}: **${number(row.total)}** · hạng **#${number(row.rank)}**`
      : `${label(config)}: chưa có điểm`,
  ];
  const reached = config.rewards.filter((item) => item.points <= row.total);
  const next = config.rewards.find((item) => item.points > row.total);
  if (reached.length) lines.push(`Mốc đã đạt: <@&${reached.at(-1).roleId}>`);
  if (next)
    lines.push(
      `Mốc tiếp theo: <@&${next.roleId}> ở ${number(next.points)} điểm, còn **${number(next.points - row.total)}**`,
    );
  return {
    embeds: [embed.setDescription(lines.join("\n"))],
    allowedMentions: { parse: [] },
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("diemchat")
    .setDescription("Điểm chat và bảng xếp hạng của server")
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((command) =>
      command
        .setName("xem")
        .setDescription("Điểm, hạng và mốc role tiếp theo")
        .addUserOption((option) =>
          option
            .setName("nguoi")
            .setDescription("Xem của người khác (để trống = của bạn)"),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("top")
        .setDescription("Bảng xếp hạng điểm chat")
        .addIntegerOption((option) =>
          option.setName("trang").setDescription("Trang").setMinValue(1),
        ),
    ),
  async execute(interaction) {
    const { guild } = interaction;
    if (!guild || chatPoints().store.config(guild.id).mode !== "live")
      return interaction.reply(closed);
    if (interaction.options.getSubcommand() === "top") {
      await interaction.deferReply();
      return interaction.editReply(
        await board(
          guild,
          interaction.user.id,
          interaction.options.getInteger("trang") || 1,
        ),
      );
    }
    const other = interaction.options.getUser("nguoi");
    const user = other || interaction.user;
    if (user.bot)
      return interaction.reply({
        content: "Bot không có điểm chat.",
        flags: MessageFlags.Ephemeral,
      });
    const member = other
      ? interaction.options.getMember("nguoi")
      : interaction.member;
    return interaction.reply(profile(guild, user, member));
  },
  async handleButton(interaction) {
    const [, ownerId, action, target] = interaction.customId.split(":");
    if (interaction.user.id !== ownerId)
      return interaction.reply({
        content:
          "Chỉ người mở bảng này mới chuyển trang được. Dùng `/diemchat top` để mở bảng của bạn.",
        flags: MessageFlags.Ephemeral,
      });
    const { guild } = interaction;
    if (!guild || chatPoints().store.config(guild.id).mode !== "live")
      return interaction.reply(closed);
    // Nút "Trang x/y": hỏi số trang rồi mới chuyển.
    if (action === "jump")
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(`diemchat:${ownerId}:page:${target}`)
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
    return interaction.editReply(await board(guild, ownerId, page));
  },
};
