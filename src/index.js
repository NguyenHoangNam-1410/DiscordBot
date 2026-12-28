require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const {
  Client,
  Collection,
  Events,
  RESTEvents,
  GatewayIntentBits,
  Partials,
  MessageFlags,
} = require("discord.js");
const pino = require("pino");
const { db } = require("./db");
const { clientCacheOptions } = require("./clientCache");

const { loadCommands } = require("./commandRegistry");
const monitoring = require("./services/monitoringService");
const { startEconomyMaintenance } = require("./services/economyService");
const { handlePrefixMessage } = require("./services/prefixCommandService");
const { handleGameMessage } = require("./services/gameMessageService");
const { handleEmbedMessage } = require("./services/embedLinkService");
const { handleGamePrefix } = require("./services/gamePrefixService");
const { handleStickerMessage } = require("./services/stickerStealService");
const { resumeOpenRounds } = require("./services/multiplayerGameService");
const {
  startBlackjackDuelMaintenance,
} = require("./services/blackjackDuelService");
const {
  startBlackjackTableMaintenance,
} = require("./services/blackjackService");
const { startPokerMaintenance } = require("./services/pokerService");
const { resumeHorseRaces } = require("./services/horseRaceService");
const {
  startTimedChallengeMaintenance,
} = require("./services/timedChallengeService");
const {
  startCommerceMaintenance,
} = require("./services/commerceMaintenanceService");
const {
  startStaleSessionMaintenance,
} = require("./services/staleSessionService");
const { startDatabaseBackups } = require("./services/databaseBackupService");
const { createRateLimiter } = require("./services/rateLimitService");
const { routeComponentInteraction } = require("./componentRouter");
const { loadApplicationEmojis } = require("./utils/appEmoji");
const { isChannelBlocked } = require("./services/channelBlockService");
const permissions = require("./services/permissionService");
const { isAdminMessage } = permissions;

if (!process.env.DISCORD_TOKEN)
  throw new Error("Missing DISCORD_TOKEN in .env");
const logDir = path.resolve(process.env.LOG_DIR || "./logs");
fs.mkdirSync(logDir, { recursive: true });
const logger = pino(
  { level: process.env.LOG_LEVEL || "info" },
  pino.multistream([
    { stream: process.stdout },
    {
      stream: pino.destination({
        dest: path.join(logDir, process.env.LOG_FILE_NAME || "bot.log"),
        sync: false,
      }),
    },
  ]),
);
const maintenanceTimers = [startEconomyMaintenance(logger)];
const rateLimiter = createRateLimiter();
let backupManager = null;
const webGameRuntime = require("./webGames");
const bankPayments = require("./payments/runtime").runtime();
let shuttingDown = false;
let activeInteractions = 0;
const activeMessageTasks = new Set();
const messageCommandsEnabled = /^(1|true|yes)$/i.test(
  process.env.ENABLE_MESSAGE_COMMANDS ||
    process.env.ENABLE_PREFIX_COMMANDS ||
    "false",
);
// Plain-text game answers are needed even when prefix commands are disabled.
const intents = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  // Nhật ký server: audit log (ban/kick/role…) và kênh thoại; đều không phải intent đặc quyền.
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.GuildVoiceStates,
  // Thống kê emoji/sticker: reaction và danh sách emoji/sticker của server (không đặc quyền).
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildExpressions,
];
const { moderationRuntime, memberEventsEnabled } = require("./moderation");
const { createServerLog } = require("./serverLog");
const { createAutomod } = require("./automod");
// Intent đặc quyền: chỉ bật khi đã bật Server Members Intent trong Developer Portal, nếu không bot không đăng nhập được.
if (memberEventsEnabled()) intents.push(GatewayIntentBits.GuildMembers);
const moderation = moderationRuntime(logger);
// Partial để nhận sự kiện sửa/xóa tin không còn trong cache (nội dung cũ lấy từ SQLite).
const client = new Client({
  intents,
  ...clientCacheOptions(),
  partials: [
    Partials.Message,
    Partials.GuildMember,
    Partials.Reaction,
    Partials.User,
  ],
});
const serverLog = createServerLog({
  client,
  logger,
  memberEvents: memberEventsEnabled(),
});
serverLog.attach();
moderation.service.onAction(serverLog.onModAction);
require("./moderation/purge")
  .purge({ logger })
  .observe({ before: serverLog.beforePurge, after: serverLog.onPurge });
const giveawayService = require("./giveaway/service").giveaways({ logger });
const emojiStats = require("./emojiStats/service").emojiStats({ logger });
const memberStatsService = require("./memberStats/service").memberStats({
  logger,
  memberEvents: memberEventsEnabled(),
});
const activityService = require("./activityStats/service").activityStats({
  logger,
});
const chatPointsService = require("./chatPoints/service").chatPoints({
  logger,
});
const boosterService = require("./booster/service").boosters({
  logger,
  memberEvents: memberEventsEnabled(),
});
const roleColors = require("./roleColors/service").roleColors({ logger });
const memberGate = require("./memberGate/service").memberGate({
  logger,
  memberEvents: memberEventsEnabled(),
});
const ticketService = require("./tickets/service").tickets({ logger });
const tempVoiceService = require("./tempVoice/service").tempVoice({ logger });
require("./announce/service")
  .announcements({ logger })
  .onSent(serverLog.onAnnouncement);
const automod = createAutomod({
  client,
  moderation: moderation.service,
  report: serverLog.onAutomod,
  logger,
});
client.rest.on(RESTEvents.RateLimited, (limit) => {
  // Never log the request URL: interaction webhook URLs contain private tokens.
  logger.warn(
    {
      global: limit.global,
      method: limit.method,
      timeToResetMs: limit.timeToReset,
      retryAfterMs: limit.retryAfter,
      sublimitTimeoutMs: limit.sublimitTimeout,
      limit: limit.limit,
    },
    "discord REST rate limited",
  );
});
const commandModules = loadCommands();
client.commands = new Collection(
  commandModules.map((command) => [command.data.toJSON().name, command]),
);

// Backup starts even if Discord is unavailable or still connecting.
backupManager = startDatabaseBackups(logger);

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "game bot shutting down");
  for (const timer of maintenanceTimers) clearInterval(timer);
  moderation.service.stop();
  automod.stop();
  giveawayService.stop();
  ticketService.stop();
  tempVoiceService.stop();
  emojiStats.stop();
  // Gửi nốt thư cảm ơn đang chờ, tối đa 3 giây.
  await Promise.race([
    boosterService.stop(),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  memberStatsService.stop();
  memberGate.stop();
  roleColors.stop();
  activityService.stop();
  await serverLog.stop();
  rateLimiter.stop();
  await bankPayments.stop();
  await webGameRuntime.stop();
  // Reject new work and give ongoing handlers a bounded chance to persist their action.
  const drainDeadline = Date.now() + 10_000;
  while (
    (activeInteractions || activeMessageTasks.size) &&
    Date.now() < drainDeadline
  )
    await new Promise((resolve) => setTimeout(resolve, 50));
  if (activeInteractions || activeMessageTasks.size)
    logger.warn(
      { activeInteractions, messageTasks: activeMessageTasks.size },
      "shutdown drain timed out; backing up committed state",
    );
  await backupManager
    ?.stop({
      finalBackup: signal !== "uncaughtException",
      skipIfRecentMs: require("./services/databaseBackupService")
        .SHUTDOWN_SKIP_MS,
    })
    .catch((error) =>
      logger.error({ err: error }, "could not finish database backup"),
    );
  await client.destroy();
  try {
    db.close();
  } catch (error) {
    logger.error({ err: error }, "could not close database");
  }
  logger.flush?.();
  process.exitCode = exitCode;
  // Release a supervisor IPC channel after backup and connection cleanup.
  if (process.connected) process.disconnect();
  require("./utils/forceExit").scheduleForcedExit(logger, exitCode);
}
process.once("SIGINT", () => {
  shutdown("SIGINT").catch(() => {
    process.exitCode = 1;
  });
});
process.once("SIGTERM", () => {
  shutdown("SIGTERM").catch(() => {
    process.exitCode = 1;
  });
});
process.on("unhandledRejection", (error) => {
  logger.error({ err: error }, "unhandled rejection");
  monitoring.recordRuntimeError(error, { source: "unhandledRejection" });
});
process.on("uncaughtException", (error) => {
  logger.fatal({ err: error }, "uncaught exception");
  monitoring.recordRuntimeError(error, { source: "uncaughtException" });
  shutdown("uncaughtException", 1).catch(() => {
    process.exitCode = 1;
  });
});
client.once(Events.ClientReady, async () => {
  const retiredSurvivalRuns =
    require("./services/hardcoreService").retireLegacyHardcoreSessions();
  if (retiredSurvivalRuns)
    logger.info(
      { count: retiredSurvivalRuns },
      "retired survival V1 sessions and refunded stakes",
    );
  if (shuttingDown) return;
  // DM delivery runs in the background; gameplay does not wait for backup uploads.
  backupManager
    .discordReady(client)
    .catch((error) =>
      logger.error(
        { code: error.code || error.name },
        "could not start Discord backup delivery",
      ),
    );
  await loadApplicationEmojis(client, logger);
  if (shuttingDown) return;
  const resumedRounds = resumeOpenRounds(client, logger);
  await webGameRuntime
    .start(client, logger)
    .catch((error) =>
      logger.error(
        { code: error.code || error.name, message: error.message },
        "could not start web games",
      ),
    );
  if (shuttingDown) return;
  const resumedHorseRaces = resumeHorseRaces(client, logger);
  try {
    bankPayments.start(client, logger, webGameRuntime.isAvailable("caro"));
  } catch (error) {
    logger.error(
      { code: error.code || error.name, message: error.message },
      "could not start bank payment reconciliation",
    );
  }
  try {
    const refunded =
      require("./hardcore/inventory/service").refundRetiredReviveTickets();
    if (refunded.tickets)
      logger.info(refunded, "refunded retired survival revive tickets");
  } catch (error) {
    logger.error({ err: error }, "revive ticket refund failed");
  }
  moderation.service.start(client);
  giveawayService.attach(client);
  ticketService.attach(client);
  tempVoiceService.attach(client);
  emojiStats.attach(client);
  boosterService.attach(client);
  require("./reactionRoles/service").reactionRoles({ logger }).attach(client);
  memberStatsService.attach(client);
  memberGate.attach(client);
  roleColors.attach(client);
  activityService.attach(client);
  maintenanceTimers.push(
    require("./services/healthHistoryService")
      .healthHistory({ logger })
      .start(client),
  );
  maintenanceTimers.push(chatPointsService.startVoice(client));
  maintenanceTimers.push(startTimedChallengeMaintenance(client, logger));
  maintenanceTimers.push(startCommerceMaintenance(client, logger));
  maintenanceTimers.push(startBlackjackDuelMaintenance(client, logger));
  maintenanceTimers.push(startBlackjackTableMaintenance(client));
  maintenanceTimers.push(startPokerMaintenance(client, logger));
  maintenanceTimers.push(startStaleSessionMaintenance(client, logger));
  maintenanceTimers.push(
    require("./services/chessService").startChessMaintenance(client, logger),
  );
  maintenanceTimers.push(
    require("./hardcore/replay/store").startReplayMaintenance(logger),
  );
  maintenanceTimers.push(
    require("./hardcore/tower/challengeCatalog").startWeeklyMaintenance(logger),
  );
  logger.info(
    {
      user: client.user.tag,
      resumedRounds,
      resumedHorseRaces,
    },
    "game bot ready",
  );
  // scripts/auto-deploy.sh chờ file này để biết bản mới đã chạy được.
  const readyFile = path.join(__dirname, "../logs/ready.json");
  fs.mkdirSync(path.dirname(readyFile), { recursive: true });
  fs.writeFileSync(readyFile, JSON.stringify({ pid: process.pid }));
});
client.on(Events.MessageCreate, (message) => {
  if (shuttingDown) return;
  // Automod chạy trước kênh chặn và rate limit để người spam không lọt qua.
  try {
    if (automod.inspect(message)) return;
  } catch (error) {
    logger.warn({ err: error.message }, "automod inspect failed");
  }
  // Tin bị automod chặn không được tính điểm.
  chatPointsService
    .onMessage(message)
    .catch((error) =>
      logger.warn({ err: error.message }, "chat points failed"),
    );
  // Kênh admin đã chặn: bot không đọc lệnh chữ, không trả lời, không tự đổi link.
  // Tin bot chủ động gửi vào kênh đó không bị chặn.
  // Nhóm admin bỏ qua danh sách chặn; chủ bot (ADMIN_USER_ID) thuộc nhóm admin ở mọi server.
  const admin = Boolean(message.guildId) && isAdminMessage(message);
  if (!admin && isChannelBlocked(message.channel)) return;
  const rate = rateLimiter.consume(
    `message:${message.guildId}:${message.author.id}`,
    8,
    5_000,
  );
  if (!rate.allowed) return;
  const task = (async () => {
    // Lệnh kiểm duyệt luôn bật, không phụ thuộc ENABLE_MESSAGE_COMMANDS; quyền do phân quyền quyết định.
    if (await moderation.handleMessage(message)) return;
    if (messageCommandsEnabled) {
      if (await handlePrefixMessage(message, logger)) return;
      if (await handleStickerMessage(message, logger)) return;
      if (await handleGamePrefix(message)) return;
      if (await handleEmbedMessage(message)) return;
    }
    await handleGameMessage(message, logger);
  })().catch((error) => {
    logger.error({ err: error }, "message command failed");
    monitoring.recordRuntimeError(error, { source: "message" });
  });
  activeMessageTasks.add(task);
  task.then(
    () => activeMessageTasks.delete(task),
    () => activeMessageTasks.delete(task),
  );
});
if (memberEventsEnabled())
  client.on(Events.GuildMemberAdd, (member) => {
    if (shuttingDown) return;
    moderation.service
      .onMemberJoin(member)
      .catch((error) =>
        logger.warn(
          { code: error.code || error.name, guildId: member.guild.id },
          "could not restore moderation state for rejoining member",
        ),
      )
      // Sau phần kiểm duyệt: người đang bị hardmute thì role được cất lại chứ không trả.
      .then(() => memberGate.onJoin(member))
      .catch((error) =>
        logger.warn(
          { code: error.code || error.name, guildId: member.guild.id },
          "could not process new member",
        ),
      );
  });
client.on(Events.InteractionCreate, (interaction) => {
  if (shuttingDown) return;
  // Kênh chặn chỉ áp dụng cho chat thường: slash command và nút bấm vẫn chạy như cũ.
  return handleInteraction(interaction);
});
async function handleInteraction(interaction) {
  activeInteractions++;
  try {
    if (interaction.isAutocomplete()) {
      const command = client.commands.get(interaction.commandName);
      if (command?.autocomplete) await command.autocomplete(interaction);
      return;
    }
    const delivery = rateLimiter.consume(
      `interaction:${interaction.id}`,
      1,
      5 * 60_000,
    );
    if (!delivery.allowed) return;
    const kind = interaction.isChatInputCommand()
      ? "command"
      : interaction.isModalSubmit()
        ? "modal"
        : "component";
    const limit = kind === "component" ? 12 : 6;
    const rate = rateLimiter.consume(
      `${kind}:${interaction.guildId}:${interaction.user.id}`,
      limit,
      5_000,
    );
    if (!rate.allowed) {
      return interaction.reply({
        content: `Bạn thao tác quá nhanh. Hãy thử lại sau ${Math.ceil(rate.retryAfter / 1000)} giây.`,
        flags: MessageFlags.Ephemeral,
      });
    }
    if (await routeComponentInteraction(interaction, logger)) return;
    if (!interaction.isChatInputCommand()) return;
    const command = client.commands.get(interaction.commandName);
    if (!command)
      return interaction.reply({
        content: "Lệnh này không có trong phiên bản game bot.",
        flags: MessageFlags.Ephemeral,
      });
    // Lệnh tự chọn trong Phân quyền: chỉ role được cấp (và nhóm admin) dùng được.
    if (
      interaction.guildId &&
      !permissions.canUseCommand(
        permissions.fromInteraction(interaction),
        interaction.commandName,
      )
    )
      return interaction.reply({
        content: `Bạn không có quyền dùng **/${interaction.commandName}** ở server này.`,
        flags: MessageFlags.Ephemeral,
      });
    await command.execute(interaction);
  } catch (error) {
    logger.error({ err: error }, "interaction failed");
    monitoring.recordRuntimeError(error, { source: "interaction" });
    const payload = {
      content: "Có lỗi khi xử lý lệnh.",
      flags: MessageFlags.Ephemeral,
    };
    if (interaction.deferred || interaction.replied)
      await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  } finally {
    activeInteractions--;
  }
}
client.login(process.env.DISCORD_TOKEN).catch((error) => {
  logger.fatal({ err: error }, "discord login failed");
  process.exitCode = 1;
});
