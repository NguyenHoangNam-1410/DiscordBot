const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const { prepare, calculate, CalcError, MAX_INPUT } = require("../calc");

const HINT =
  "Ví dụ: `2^10 / 3`, `x^2 - 5x + 6 = 0`, `Integrate[x^2, {x, 0, 1}]`, `x+y=3, x-y=1`.";

module.exports = {
  data: new SlashCommandBuilder()
    .setName("calc")
    .setDescription("Tính toán, giải phương trình theo cú pháp Wolfram")
    .addStringOption((option) =>
      option
        .setName("bieuthuc")
        .setDescription("Ví dụ: x^2 - 5x + 6 = 0 · Integrate[x^2, {x, 0, 1}]")
        .setRequired(true)
        .setMaxLength(MAX_INPUT),
    ),
  async execute(interaction) {
    let job;
    try {
      job = prepare(interaction.options.getString("bieuthuc", true));
    } catch (error) {
      if (!(error instanceof CalcError)) throw error;
      return interaction.reply({
        content: `${error.message}\n${HINT}`,
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply();
    try {
      return await interaction.editReply({
        content: await calculate(job),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      if (!(error instanceof CalcError)) throw error;
      // Lỗi chỉ người gọi thấy, không để tin lỗi lại trong kênh.
      await interaction.deleteReply().catch(() => {});
      return interaction.followUp({
        content: `\`${job.title}\`\n${error.message}`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
