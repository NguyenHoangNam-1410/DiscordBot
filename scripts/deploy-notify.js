"use strict";
// Gửi DM kết quả tự cập nhật cho chủ bot, dùng token sẵn có của bot.
require("dotenv").config();
const { REST, Routes } = require("discord.js");
const { recipientId } = require("../src/discordBackupConfig.json");

(async () => {
  const recipient = (
    process.env.DEPLOY_NOTIFY_USER_ID ??
    process.env.DB_BACKUP_DISCORD_USER_ID ??
    recipientId ??
    ""
  ).trim();
  if (!recipient) return;
  const rest = new REST({ version: "10", timeout: 15_000 }).setToken(
    process.env.DISCORD_TOKEN,
  );
  const dm = await rest.post(Routes.userChannels(), {
    body: { recipient_id: recipient },
  });
  await rest.post(Routes.channelMessages(dm.id), {
    body: {
      content: process.argv[2].slice(0, 1900),
      allowed_mentions: { parse: [] },
    },
  });
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
