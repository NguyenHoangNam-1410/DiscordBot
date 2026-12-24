"use strict";

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");
const permissions = require("../services/permissionService");
const purgeModule = require("../moderation/purge");

const PERMISSION = "mod.purge";
const PREVIEW_MAX = 300;
const NEEDS = [
  ["ViewChannel", "Xem kênh"],
  ["ReadMessageHistory", "Đọc lịch sử tin nhắn"],
  ["ManageMessages", "Quản lý tin nhắn"],
];
const time = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

function denied(interaction) {
  if (permissions.can(permissions.fromInteraction(interaction), PERMISSION))
    return null;
  const { label } = permissions.PERMISSIONS.find(
    (item) => item.key === PERMISSION,
  );
  return `Bạn không có quyền **${label}**.`;
}
function missing(interaction) {
  const names = NEEDS.filter(
    ([flag]) => !interaction.appPermissions?.has(PermissionFlagsBits[flag]),
  ).map(([, label]) => label);
  return names.length
    ? `Bot thiếu quyền ở kênh này: ${names.join(", ")}.`
    : null;
}
function snippet(message) {
  const text = String(message.content || "").trim();
  const extras = [
    message.attachments?.size && `${message.attachments.size} tệp`,
    message.stickers?.size && "sticker",
    message.embeds?.length && !text && "embed",
  ].filter(Boolean);
  const cut =
    text.length > PREVIEW_MAX ? text.slice(0, PREVIEW_MAX - 1) + "…" : text;
  return (
    [cut, extras.length && `*[${extras.join(", ")}]*`]
      .filter(Boolean)
      .join("\n") || "*(không có chữ)*"
  );
}
const field = (name, message) => ({
  name,
  value: `<@${message.author.id}> · ${time(message.createdTimestamp, "f")} · [Xem tin](${message.url})\n${snippet(message)}`,
});
function preview(found, count) {
  const { messages, pinned, locked, tooOld, expiresAt } = found;
  const notes = [
    messages.length < count &&
      (tooOld
        ? `Chỉ xóa được ${messages.length}/${count} tin: các tin còn lại quá 14 ngày, Discord không cho xóa hàng loạt.`
        : `Kênh chỉ có ${messages.length} tin xóa được.`),
    pinned && `Giữ lại ${pinned} tin ghim.`,
    locked && `Bỏ qua ${locked} tin hệ thống không xóa được.`,
  ].filter(Boolean);
  return new EmbedBuilder()
    .setColor(0xd64545)
    .setTitle(`Xóa ${messages.length} tin nhắn?`)
    .setDescription(
      [
        ...notes,
        `Xóa xong không khôi phục được. Xác nhận ${time(expiresAt, "R")}.`,
      ].join("\n"),
    )
    .addFields(
      messages.length === 1
        ? [field("Tin sẽ xóa", messages[0])]
        : [
            field("Tin đầu (cũ nhất)", messages.at(-1)),
            field("Tin cuối (mới nhất)", messages[0]),
          ],
    );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("xoatin")
    .setDescription("Xóa hàng loạt tin nhắn mới nhất của kênh này")
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((option) =>
      option
        .setName("soluong")
        .setDescription(
          `Số tin cần xóa, 1–${purgeModule.MAX_COUNT}; xem trước rồi mới xóa`,
        )
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(purgeModule.MAX_COUNT),
    ),
  async execute(interaction, { purge = purgeModule.purge() } = {}) {
    const problem = denied(interaction) || missing(interaction);
    if (problem)
      return interaction.reply({
        content: problem,
        flags: MessageFlags.Ephemeral,
      });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const count = interaction.options.getInteger("soluong", true);
    const found = await purge.prepare({
      channel: interaction.channel,
      userId: interaction.user.id,
      count,
    });
    if (!found.token)
      return interaction.editReply(
        found.tooOld
          ? "Không có tin nào xóa được: Discord chỉ cho xóa hàng loạt tin chưa quá 14 ngày."
          : "Kênh không có tin nào xóa được.",
      );
    return interaction.editReply({
      embeds: [preview(found, count)],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`xoatin:ok:${found.token}`)
            .setLabel(`Xóa ${found.messages.length} tin`)
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`xoatin:huy:${found.token}`)
            .setLabel("Hủy")
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
      allowedMentions: { parse: [] },
    });
  },
  async handleButton(interaction, { purge = purgeModule.purge() } = {}) {
    const [, action, token] = interaction.customId.split(":");
    const close = (content) => ({ content, embeds: [], components: [] });
    if (action === "huy") {
      purge.cancel(token, interaction.user.id);
      return interaction.update(close("Đã hủy, không xóa tin nào."));
    }
    // Quyền có thể đã bị gỡ trong lúc chờ xác nhận.
    const problem = denied(interaction) || missing(interaction);
    const job = purge.take(token, interaction.user.id);
    if (problem || !job)
      return interaction.update(
        close(problem || "Đã hết hạn xác nhận. Hãy gõ lại /xoatin."),
      );
    await interaction.update(close(`Đang xóa ${job.ids.length} tin…`));
    const { done, total, failure } = await purge.execute(job, interaction.user);
    return interaction.editReply(
      close(
        failure
          ? `Đã xóa ${done}/${total} tin rồi gặp lỗi. Kiểm tra quyền Quản lý tin nhắn của bot rồi thử lại.`
          : `Đã xóa ${done} tin.`,
      ),
    );
  },
};
