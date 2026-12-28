"use strict";

const { InteractionContextType, SlashCommandBuilder } = require("discord.js");

const ACTIONS = { dong: "close", molai: "reopen", xoa: "delete" };

module.exports = {
  data: new SlashCommandBuilder()
    .setName("phieu")
    .setDescription("Đóng, mở lại hoặc xóa phiếu ở kênh này")
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName("dong")
        .setDescription("Đóng phiếu: chuyển danh mục, tắt chat của người tạo"),
    )
    .addSubcommand((sub) =>
      sub.setName("molai").setDescription("Mở lại phiếu đã đóng"),
    )
    .addSubcommand((sub) =>
      sub.setName("xoa").setDescription("Xóa hẳn kênh phiếu, có hỏi lại"),
    ),
  execute(
    interaction,
    { service = require("../tickets/service").tickets() } = {},
  ) {
    return service.handle(
      interaction,
      ACTIONS[interaction.options.getSubcommand()],
    );
  },
};
