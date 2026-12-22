"use strict";

// /diemchat: xem điểm chat của mình và bảng xếp hạng.
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  InteractionContextType,
  escapeMarkdown,
} = require("discord.js");
const { chatPoints } = require("../chatPoints/service");

const COLOR = 0x7c4dff;
const PAGE_SIZE = 10;
const number = (value) => Number(value).toLocaleString("vi-VN");
const label = (config) => `${config.emoji} ${config.name}`.trim();
const closed = {
  content: "Điểm chat chưa mở ở server này.",
  flags: MessageFlags.Ephemeral,
};

async function board(guild, viewerId, wanted) {
  const { store } = chatPoints();
  const config = store.config(guild.id);
  const { people } = store.summary(guild.id);
  const pages = Math.max(1, Math.ceil(people / PAGE_SIZE));
  const index = Math.min(pages, Math.max(1, wanted)) - 1;
  const rows = store.page(guild.id, index, PAGE_SIZE);
  // Một lần gọi cho cả trang; người đã rời server không có trong kết quả.
  const members = rows.length
    ? await guild.members
        .fetch({ user: rows.map((row) => row.userId) })
        .catch(() => null)
    : null;
  const lines = rows.map((row) => {
    const member = members?.get(row.userId);
    const name = member
      ? escapeMarkdown(member.displayName)
      : members
        ? "*Đã rời server*"
        : `<@${row.userId}>`;
    const text = `\`#${row.rank}\` ${name} · **${number(row.total)}**`;
    return row.userId === viewerId ? `➤ ${text}` : text;
  });
  const mine = store.get(guild.id, viewerId);
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`${label(config)} · ${guild.name}`.slice(0, 256))
    .setDescription(
      [
        mine.rank
          ? `Bạn hạng **#${number(mine.rank)}** với **${number(mine.total)}** điểm.`
          : "Bạn chưa có điểm.",
        lines.join("\n") || "Chưa có ai có điểm.",
      ].join("\n\n"),
    )
    .setFooter({
      text: `Trang ${index + 1}/${pages} · ${number(people)} người`,
    });
  const icon = guild.iconURL?.({ size: 128 });
  if (icon) embed.setThumbnail(icon);
  const button = (id, text, target, disabled) =>
    new ButtonBuilder()
      .setCustomId(`diemchat:${viewerId}:${id}:${target}`)
      .setLabel(text)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled);
  const myPage = mine.rank ? Math.ceil(mine.rank / PAGE_SIZE) : 1;
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button("prev", "← Trước", index, index === 0),
        button("next", "Sau →", index + 2, index + 1 >= pages),
        button(
          "mine",
          "Hạng của tôi",
          myPage,
          !mine.rank || myPage === index + 1,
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
    const [, ownerId, , page] = interaction.customId.split(":");
    if (interaction.user.id !== ownerId)
      return interaction.reply({
        content:
          "Chỉ người mở bảng này mới chuyển trang được. Dùng `/diemchat top` để mở bảng của bạn.",
        flags: MessageFlags.Ephemeral,
      });
    const { guild } = interaction;
    if (!guild || chatPoints().store.config(guild.id).mode !== "live")
      return interaction.reply(closed);
    await interaction.deferUpdate();
    return interaction.editReply(
      await board(guild, ownerId, Number(page) || 1),
    );
  },
};
