"use strict";

// /booster: xem tình trạng boost của server và để người đang boost tự tạo/sửa role riêng.
const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  InteractionContextType,
} = require("discord.js");
const { boosters } = require("../booster/service");

const COLOR = 0xf47fff;
const MODE_LABELS = {
  solid: "Màu đơn",
  gradient: "Gradient",
  holographic: "Holographic",
};

function roleLines(role) {
  if (!role) return ["Chưa có role riêng."];
  const colors =
    role.mode === "holographic"
      ? "Holographic"
      : role.mode === "gradient"
        ? `Gradient ${role.primary} → ${role.secondary}`
        : `Màu ${role.primary}`;
  const icon = role.emoji
    ? `Icon ${role.emoji}`
    : role.icon
      ? "Có icon ảnh"
      : "Chưa có icon";
  const lines = [`<@&${role.id}> · ${colors} · ${icon}`];
  if (role.pendingIcon) lines.push("🕓 Icon mới đang chờ admin duyệt.");
  return lines;
}
const time = (ms) => (ms ? `<t:${Math.floor(ms / 1000)}:R>` : "—");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("booster")
    .setDescription("Boost của server và role riêng cho người boost")
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((command) =>
      command
        .setName("thongtin")
        .setDescription(
          "Số boost, level của server và trạng thái boost của bạn",
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName("role")
        .setDescription("Role riêng cho người đang boost")
        .addSubcommand((command) =>
          command
            .setName("ten")
            .setDescription("Đặt tên role riêng (tạo mới nếu chưa có)")
            .addStringOption((option) =>
              option
                .setName("ten")
                .setDescription("Tên role")
                .setRequired(true)
                .setMaxLength(100),
            ),
        )
        .addSubcommand((command) =>
          command
            .setName("mau")
            .setDescription("Đổi màu role: màu đơn, gradient hoặc holographic")
            .addStringOption((option) =>
              option
                .setName("kieu")
                .setDescription("Kiểu màu")
                .setRequired(true)
                .addChoices(
                  { name: "Màu đơn", value: "solid" },
                  { name: "Gradient (2 màu)", value: "gradient" },
                  {
                    name: "Holographic (bộ màu cố định)",
                    value: "holographic",
                  },
                ),
            )
            .addStringOption((option) =>
              option
                .setName("mau1")
                .setDescription("Màu chính, mã hex (ví dụ #FF66CC)")
                .setMaxLength(7),
            )
            .addStringOption((option) =>
              option
                .setName("mau2")
                .setDescription("Màu phụ cho gradient, mã hex")
                .setMaxLength(7),
            ),
        )
        .addSubcommand((command) =>
          command
            .setName("icon")
            .setDescription(
              "Đặt icon role: ảnh (PNG/JPG/WebP ≤256 KB) hoặc 1 emoji",
            )
            .addAttachmentOption((option) =>
              option
                .setName("file")
                .setDescription("Ảnh icon, nên vuông từ 64×64"),
            )
            .addStringOption((option) =>
              option
                .setName("emoji")
                .setDescription("Hoặc dùng 1 emoji Unicode làm icon")
                .setMaxLength(32),
            )
            .addBooleanOption((option) =>
              option.setName("xoa").setDescription("Xóa icon hiện tại"),
            ),
        )
        .addSubcommand((command) =>
          command.setName("xem").setDescription("Xem role riêng của bạn"),
        )
        .addSubcommand((command) =>
          command.setName("xoa").setDescription("Xóa role riêng của bạn"),
        ),
    ),
  async execute(interaction, { service = boosters() } = {}) {
    const ephemeral = (content, extra = {}) =>
      interaction.deferred || interaction.replied
        ? interaction.editReply({ content, embeds: [], ...extra })
        : interaction.reply({
            content,
            flags: MessageFlags.Ephemeral,
            ...extra,
          });
    if (!interaction.guild) return ephemeral("Lệnh này chỉ dùng trong server.");
    const guild = interaction.guild;
    const member =
      interaction.member?.premiumSince !== undefined &&
      interaction.member?.guild
        ? interaction.member
        : await guild.members.fetch(interaction.user.id).catch(() => null);
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    if (!group && sub === "thongtin") {
      const info = service.status(guild, member);
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`💎 ${guild.name}`)
        .setDescription(
          [
            `**${info.count}** boost · **Level ${info.tier}**`,
            info.short
              ? `Thiếu **${info.short}** boost để giữ Level ${info.tier}. Discord thường giữ Level thêm 72 giờ`
              : info.margin != null
                ? `Dư **${info.margin}** boost so với mốc Level ${info.tier}`
                : "Chưa đạt Level 1",
            info.toNext != null
              ? `Cần thêm **${info.toNext}** boost để lên Level ${info.tier + 1}`
              : "Đã đạt Level cao nhất",
          ].join("\n"),
        )
        .addFields({
          name: "Bạn",
          value: info.since
            ? [
                `Đang boost từ ${time(info.since)}`,
                info.rolesEnabled
                  ? roleLines(info.role).join("\n")
                  : "Server chưa bật role riêng cho Booster.",
              ].join("\n")
            : "Bạn chưa boost server.",
        });
      return interaction.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    }

    if (!member)
      return ephemeral("Không đọc được thông tin thành viên của bạn.");
    try {
      if (sub === "xem") {
        const info = service.status(guild, member);
        return ephemeral(
          [
            info.since
              ? `💎 Đang boost từ ${time(info.since)}`
              : "Bạn chưa boost server.",
            ...roleLines(info.role),
            "",
            `Màu nâng cao (gradient/holographic): ${info.features.enhancedColors ? "có" : "chưa có"} · Icon role: ${info.features.roleIcons ? "có" : "chưa có"}`,
          ].join("\n"),
          { allowedMentions: { parse: [] } },
        );
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      if (sub === "xoa") {
        await service.deleteOwnRole(member);
        return ephemeral("🗑️ Đã xóa role riêng của bạn.");
      }
      let changes;
      if (sub === "ten")
        changes = { name: interaction.options.getString("ten", true) };
      else if (sub === "mau") {
        const mode = interaction.options.getString("kieu", true);
        const primary = interaction.options.getString("mau1");
        if (mode !== "holographic" && !primary)
          return ephemeral(
            "Hãy nhập màu chính `mau1` dạng hex, ví dụ `#FF66CC`.",
          );
        changes = {
          colors: {
            mode,
            primary,
            secondary: interaction.options.getString("mau2"),
          },
        };
      } else if (sub === "icon") {
        const file = interaction.options.getAttachment("file");
        const emoji = interaction.options.getString("emoji");
        const clear = interaction.options.getBoolean("xoa");
        const given = [file, emoji, clear].filter(Boolean).length;
        if (given !== 1)
          return ephemeral(
            "Chọn đúng 1 trong 3: `file` (ảnh), `emoji`, hoặc `xoa: True`.",
          );
        changes = {
          icon: file
            ? { attachment: file }
            : emoji
              ? { emoji }
              : { clear: true },
        };
      }
      const result = await service.editRole(member, changes);
      const done = result.created
        ? `✨ Đã tạo role riêng <@&${result.role.id}> và gắn cho bạn.`
        : `✅ Đã cập nhật role <@&${result.role.id}>.`;
      const extra = result.pendingIcon
        ? "\n🕓 Icon mới đang chờ admin duyệt, sẽ hiện sau khi được duyệt."
        : "";
      const tip =
        sub === "mau" && changes.colors.mode !== "solid"
          ? "\nMàu gradient/holographic chỉ hiện trên ứng dụng Discord đã cập nhật."
          : "";
      return ephemeral(done + extra + tip, { allowedMentions: { parse: [] } });
    } catch (error) {
      if (!["BOOSTER", "INVALID", "COOLDOWN"].includes(error.code)) {
        if (error.code === 50013)
          return ephemeral(
            "Bot không đủ quyền: role của bot phải nằm trên role riêng và có quyền Manage Roles.",
          );
        if (error.code === 30005)
          return ephemeral("Server đã đủ 250 role, không tạo thêm được.");
        throw error;
      }
      return ephemeral(error.message);
    }
  },
};
