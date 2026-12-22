"use strict";

// Lệnh Discord sửa cùng cấu hình với admin web cũng ghi vào Lịch sử chỉnh sửa.
// ctx: interaction hoặc message.
const { adminAudit } = require("./index");
const describe = require("./describe");

const entryOf = (ctx) => ({
  guildId: ctx.guildId,
  userId: (ctx.user || ctx.author).id,
  source: "discord",
});
const trackGame = (ctx, keys, job) =>
  adminAudit().track(
    { ...entryOf(ctx), section: "commands" },
    () => describe.gameRows(ctx.guild, ctx.guildId, keys),
    job,
  );
const recordDiscord = (ctx, entry) =>
  adminAudit().record({ ...entryOf(ctx), ...entry });
const trackEmbed = (ctx, job) =>
  adminAudit().track(
    { ...entryOf(ctx), section: "commands" },
    () =>
      describe.embedRows(
        ctx.guild,
        require("../services/embedLinkService").getEmbedConfig(ctx.guildId),
      ),
    job,
  );

module.exports = { trackGame, trackEmbed, recordDiscord };
