"use strict";

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
} = require("discord.js");
const { giveaways } = require("../giveaway/service");
const { LIMITS } = require("../giveaway/store");
const permissions = require("../services/permissionService");

const STATUS = {
  draft: "nháp",
  running: "đang chạy",
  ended: "đã kết thúc",
  cancelled: "đã hủy",
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName("giveaway")
    .setDescription("Tạo và quản lý giveaway")
    .addSubcommand((command) =>
      command
        .setName("tao")
        .setDescription("Tạo giveaway, mở trang quản trị để chỉnh và bắt đầu")
        .addChannelOption((option) =>
          option
            .setName("kenh")
            .setDescription("Kênh đăng giveaway (mặc định: kênh này)")
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildAnnouncement,
            ),
        )
        .addStringOption((option) =>
          option
            .setName("tieude")
            .setDescription("Tiêu đề in hoa trên cùng hộp giveaway")
            .setMaxLength(LIMITS.title),
        )
        .addStringOption((option) =>
          option
            .setName("noidung")
            .setDescription("Nội dung bên trong hộp")
            .setMaxLength(LIMITS.content),
        )
        .addStringOption((option) =>
          option
            .setName("thoigian")
            .setDescription(
              "Thời lượng (1d, 2h30m) hoặc thời điểm kết thúc (20/12/2026 20:00, giờ VN)",
            )
            .setMaxLength(40),
        )
        .addStringOption((option) =>
          option
            .setName("phanthuong")
            .setDescription("Mô tả phần thưởng")
            .setMaxLength(LIMITS.prize),
        )
        .addIntegerOption((option) =>
          option
            .setName("soluong")
            .setDescription("Số người thắng")
            .setMinValue(1)
            .setMaxValue(LIMITS.winners),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("reroll")
        .setDescription("Chọn lại người thắng cho giveaway đã kết thúc")
        .addStringOption((option) =>
          option
            .setName("id")
            .setDescription("ID giveaway (#12) hoặc ID/link tin nhắn")
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addIntegerOption((option) =>
          option
            .setName("soluong")
            .setDescription("Số người chọn thêm (mặc định: số giải ban đầu)")
            .setMinValue(1)
            .setMaxValue(LIMITS.winners),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("ketthuc")
        .setDescription("Kết thúc ngay và công bố người thắng")
        .addStringOption((option) =>
          option
            .setName("id")
            .setDescription("ID giveaway (#12) hoặc ID/link tin nhắn")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async autocomplete(interaction) {
    if (!interaction.guildId) return interaction.respond([]);
    const sub = interaction.options.getSubcommand();
    const wanted = sub === "reroll" ? "ended" : "running";
    const query = String(interaction.options.getFocused() || "")
      .replace(/^#/, "")
      .toLowerCase();
    const choices = giveaways()
      .store.list(interaction.guildId, 100)
      .filter((item) => item.status === wanted)
      .filter(
        (item) =>
          !query ||
          String(item.seq).startsWith(query) ||
          item.title.toLowerCase().includes(query),
      )
      .slice(0, 25)
      .map((item) => ({
        name: `#${item.seq} · ${item.title || "Chưa có tiêu đề"} (${STATUS[item.status]})`.slice(
          0,
          100,
        ),
        value: String(item.seq),
      }));
    return interaction.respond(choices).catch(() => {});
  },

  async execute(interaction) {
    const ephemeral = (content, extra = {}) => {
      const payload = { content, flags: MessageFlags.Ephemeral, ...extra };
      return interaction.deferred || interaction.replied
        ? interaction.editReply(payload)
        : interaction.reply(payload);
    };
    if (!interaction.guildId)
      return ephemeral("Lệnh này chỉ dùng được trong server.");
    if (!(await permissions.requirePermission(interaction, "giveaway"))) return;
    const service = giveaways();
    const sub = interaction.options.getSubcommand();
    const audit = (action, item) =>
      require("../adminAudit/discord").recordDiscord(interaction, {
        section: "giveaway",
        action,
        target: `#${item.seq} ${item.prize || item.title}`.trim(),
      });
    try {
      if (sub === "tao") {
        // Chỉ kênh chữ/thông báo; gõ lệnh trong luồng thì để trống, chọn kênh trên web.
        const channel =
          interaction.options.getChannel("kenh") || interaction.channel;
        const input = {
          channelId: [
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
          ].includes(channel?.type)
            ? channel.id
            : null,
        };
        const fields = {
          title: interaction.options.getString("tieude"),
          content: interaction.options.getString("noidung"),
          prize: interaction.options.getString("phanthuong"),
          duration: interaction.options.getString("thoigian"),
          winners: interaction.options.getInteger("soluong"),
        };
        for (const [key, value] of Object.entries(fields))
          if (value !== null && value !== undefined) input[key] = value;
        const giveaway = service.create(
          interaction.guildId,
          interaction.user.id,
          input,
        );
        audit("tạo nháp", giveaway);
        let url;
        try {
          url = require("../webGames").issueAdminTicket(
            interaction.guildId,
            interaction.user.id,
            { path: `giveaway/${giveaway.seq}` },
          );
        } catch (error) {
          return ephemeral(
            `Đã tạo nháp giveaway **#${giveaway.seq}** nhưng không mở được trang quản trị: ${error.message}`,
          );
        }
        return ephemeral(
          [
            `📝 Đã tạo nháp giveaway **#${giveaway.seq}**. Mở trang quản trị để kiểm tra, chỉnh thêm và bấm **Bắt đầu**.`,
            "Link dùng **1 lần**, hết hạn sau **5 phút**. Không chia sẻ link này.",
          ].join("\n"),
          {
            components: [
              new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                  .setStyle(ButtonStyle.Link)
                  .setLabel(`Mở giveaway #${giveaway.seq}`)
                  .setURL(url),
              ),
            ],
          },
        );
      }
      const ref = interaction.options.getString("id", true);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      if (sub === "ketthuc") {
        const ended = await service.finish(interaction.guildId, ref);
        audit("kết thúc sớm", ended);
        return ephemeral(
          `✅ Đã kết thúc giveaway **#${ended.seq}**: ${ended.winnerIds.length} người thắng. Kết quả đã đăng ở <#${ended.channelId}>.`,
        );
      }
      const { giveaway, winners } = await service.reroll(
        interaction.guildId,
        ref,
        interaction.options.getInteger("soluong"),
      );
      audit("reroll", giveaway);
      return ephemeral(
        winners.length
          ? `🔁 Đã reroll giveaway **#${giveaway.seq}**: ${winners.length} người thắng mới, kết quả ở <#${giveaway.channelId}>.`
          : `Giveaway **#${giveaway.seq}** không còn ai đủ điều kiện để chọn thêm.`,
      );
    } catch (error) {
      if (error.code !== "GIVEAWAY" && error.code !== "INVALID") throw error;
      return ephemeral(error.message);
    }
  },
};
