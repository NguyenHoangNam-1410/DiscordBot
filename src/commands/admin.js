"use strict";

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
} = require("discord.js");
const { isAdminInteraction } = require("../utils/adminCheck");
const { blockedChannels } = require("../services/channelBlockService");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("admin")
    .setDescription("Công cụ quản trị server dành cho admin")
    .addSubcommand((command) =>
      command
        .setName("web")
        .setDescription(
          "Mở trang quản trị web: kênh chặn bot và phân quyền lệnh theo role",
        ),
    ),
  async execute(interaction) {
    if (!interaction.guildId)
      return interaction.reply({
        content: "Lệnh này chỉ dùng được trong server.",
        flags: MessageFlags.Ephemeral,
      });
    if (!isAdminInteraction(interaction))
      return interaction.reply({
        content: "Chỉ admin của server mới được mở trang quản trị.",
        flags: MessageFlags.Ephemeral,
      });
    let url;
    try {
      url = require("../webGames").issueAdminTicket(
        interaction.guildId,
        interaction.user.id,
      );
    } catch (error) {
      return interaction.reply({
        content: error.message || "Không tạo được link quản trị.",
        flags: MessageFlags.Ephemeral,
      });
    }
    const count = blockedChannels(interaction.guildId).size;
    return interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle("🛠️ TRANG QUẢN TRỊ SERVER")
          .setDescription(
            [
              "Bấm nút bên dưới để mở trang quản trị. Link chỉ dùng **1 lần** và hết hạn sau **5 phút**; phiên trên web kéo dài 30 phút.",
              "",
              `Đang chặn bot chat ở **${count}** kênh.`,
              "Tab **Phân quyền lệnh**: chọn role được dùng lệnh quản trị và kiểm duyệt (chỉ chủ bot hoặc người có quyền Administrator được sửa).",
              "Không chia sẻ link này: ai mở được link sẽ cấu hình bằng quyền của bạn.",
            ].join("\n"),
          ),
      ],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("Mở trang quản trị")
            .setURL(url),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
