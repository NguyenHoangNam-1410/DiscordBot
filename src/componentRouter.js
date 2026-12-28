const { MessageFlags } = require("discord.js");
const {
  handleBetButton,
  handleBetModal,
} = require("./services/multiplayerGameService");
const { handleBlackjackButton } = require("./services/blackjackService");
const {
  handleBlackjackTableButton,
  handleBlackjackTablePrivateButton,
  getBlackjackTableLock,
} = require("./services/blackjackService");
const {
  handleBlackjackDuelButton,
} = require("./services/blackjackDuelService");
const {
  handlePokerButton,
  handlePokerPrivateButton,
  handlePokerModal,
} = require("./services/pokerService");
const {
  handleHorseButton,
  handleHorseModal,
} = require("./services/horseRaceService");
const { handleMinesButton } = require("./services/minesService");
const { handleGame2048Button } = require("./services/game2048Service");
const {
  handleHardcoreButton,
  handleHardcoreSetup,
} = require("./services/hardcoreService");
const { handleCoinRequestButton } = require("./services/coinRequestService");
const { handleReplayButton } = require("./services/replayService");
const { handleChinchiroButton } = require("./services/chinchiroService");
const profileCommand = require("./commands/hoso");
const shopCommand = require("./commands/shop");
const gachaCommand = require("./commands/gacha");
const useCommand = require("./commands/use");
const leaderboardCommand = require("./commands/xephang");
const chatPointsCommand = require("./commands/diemchat");
const statsCommand = require("./commands/thongke");
const helpCommand = require("./commands/trogiup");
const rulesCommand = require("./commands/luat");
const gameCommand = require("./commands/game");
const vuaTiengVietCommand = require("./commands/vuatiengviet");
const itemCatalogViewCommand = require("./commands/itemCatalogView");
const adminCommand = require("./commands/quantri");
const hardcoreCommand = require("./commands/hardcore");
const {
  handleRoleRewardInteraction,
  handleWinMultiplierInteraction,
} = require("./commands/quantriPanels");
const checklistCommand = require("./commands/kiemtra");

const { handleStore, handleBag } = require("./services/hardcoreInventoryView");
const ROUTES = Object.freeze([
  {
    kind: "button",
    prefix: "xoatin:",
    handle: (interaction) =>
      require("./commands/xoatin").handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "giveaway:",
    handle: (interaction) =>
      require("./giveaway/service").giveaways().handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "ticket:",
    handle: (interaction) =>
      require("./tickets/service").tickets().handleButton(interaction),
  },
  ...["button", "modal", "select"].map((kind) => ({
    kind,
    prefix: "tv:",
    handle: (interaction) =>
      require("./tempVoice/service").tempVoice().handleInteraction(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "verify:",
    handle: (interaction) =>
      require("./memberGate/service")
        .memberGate()
        .handleInteraction(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "gunny:",
    handle: (interaction) =>
      require("./commands/gunny").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "cotuong:",
    handle: (interaction) =>
      require("./commands/cotuong").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "oanquan:",
    handle: (interaction) =>
      require("./commands/oanquan").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "cothu:",
    handle: (interaction) =>
      require("./commands/cothu").handleButton(interaction),
  })),
  {
    kind: "button",
    prefix: "webgame:",
    handle: (interaction) =>
      require("./commands/webgame").handleButton(interaction),
  },
  {
    kind: "select",
    prefix: "webgame:",
    handle: (interaction) =>
      require("./commands/webgame").handleSelect(interaction),
  },
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "santorini:",
    handle: (interaction) =>
      require("./commands/santorini").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "mecung:",
    handle: (interaction) =>
      require("./commands/mecung").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "blokus:",
    handle: (interaction) =>
      require("./commands/blokus").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "dots:",
    handle: (interaction) =>
      require("./commands/dots").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "battleship:",
    handle: (interaction) =>
      require("./commands/battleship").handleButton(interaction),
  })),
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "walls:",
    handle: (interaction) =>
      require("./commands/walls").handleButton(interaction),
  })),
  {
    kind: "modal",
    prefix: "caro:",
    handle: (interaction) =>
      require("./commands/caro").handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "caro:",
    handle: (interaction) =>
      require("./commands/caro").handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "chatbot-stats:",
    handle: (interaction) =>
      require("./services/chatbotUsageService").handleButton(interaction),
  },
  ...["button", "select"].map((kind) => ({
    kind,
    prefix: "hardcore-cg:",
    handle: (i, logger) => require("./hardcore/gacha/ui").handle(i, logger),
  })),
  ...["button", "select"].map((kind) => ({
    kind,
    prefix: "changelog:",
    handle: (interaction) =>
      require("./commands/changelog").handleButton(interaction),
  })),
  {
    kind: "button",
    prefix: "hardcore-tower:",
    handle: (interaction, logger) =>
      require("./services/hardcoreTowerService").handleTowerButton(
        interaction,
        logger,
      ),
  },
  ...["button", "select", "modal"].map((kind) => ({
    kind,
    prefix: "hardcore-store:",
    handle: handleStore,
  })),
  ...["button", "select"].map((kind) => ({
    kind,
    prefix: "hardcore-bag:",
    handle: handleBag,
  })),
  {
    kind: "button",
    prefix: "luat:",
    handle: (interaction) => rulesCommand.handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "replay:",
    handle: (interaction, logger) => handleReplayButton(interaction, logger),
  },
  {
    kind: "select",
    prefix: "hoso:",
    handle: (interaction) => profileCommand.handleSelect(interaction),
  },
  {
    kind: "select",
    prefix: "hardcore-char:",
    handle: (i) => hardcoreCommand.handleCharacterInteraction(i),
  },
  {
    kind: "button",
    prefix: "hardcore-char:",
    handle: (i) => hardcoreCommand.handleCharacterInteraction(i),
  },
  {
    kind: "select",
    prefix: "hardcore-hoso:",
    handle: (i) => hardcoreCommand.handleProfileSelect(i),
  },
  {
    kind: "button",
    prefix: "hardcore-hosopg:",
    handle: (i) => hardcoreCommand.handleProfilePage(i),
  },
  {
    kind: "select",
    prefix: "hardcore-top:",
    handle: (i) => hardcoreCommand.handleTopSelect(i),
  },
  {
    kind: "button",
    prefix: "hardcore-toppg:",
    handle: (i) => hardcoreCommand.handleTopPage(i),
  },
  {
    kind: "select",
    prefix: "hardcore-rates:",
    handle: (interaction) => hardcoreCommand.handleRatesSelect(interaction),
  },
  {
    kind: "button",
    prefix: "hardcore-rates-page:",
    handle: (interaction) => hardcoreCommand.handleRatesPage(interaction),
  },
  {
    kind: "select",
    prefix: "shop:",
    handle: (interaction) => shopCommand.handleSelect(interaction),
  },
  { kind: "select", prefix: "hardcore-setup:", handle: handleHardcoreSetup },
  {
    kind: "select",
    prefix: "use:",
    handle: (interaction) => useCommand.handleSelect(interaction),
  },
  {
    kind: "select",
    prefix: "use-filter:",
    handle: (interaction) => useCommand.handleFilter(interaction),
  },
  {
    kind: "select",
    prefix: "iteminfo-filter:",
    handle: (interaction) => itemCatalogViewCommand.handleFilter(interaction),
  },
  {
    kind: "button",
    prefix: "game-config-page:",
    handle: (i) => gameCommand.handleConfigPage(i),
  },
  {
    kind: "select",
    prefix: "game-config-select",
    handle: (interaction) => gameCommand.handleConfigSelect(interaction),
  },
  {
    kind: "modal",
    prefix: "thongke:",
    handle: (interaction) => statsCommand.handleButton(interaction),
  },
  {
    kind: "modal",
    prefix: "diemchat:",
    handle: (interaction) => chatPointsCommand.handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "thongke:",
    handle: (interaction) => statsCommand.handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "diemchat:",
    handle: (interaction) => chatPointsCommand.handleButton(interaction),
  },
  {
    kind: "select",
    prefix: "xephang:",
    handle: (interaction) => leaderboardCommand.handleSelect(interaction),
  },
  {
    kind: "select",
    prefix: "trogiup:",
    handle: (interaction) => helpCommand.handleSelect(interaction),
  },
  {
    kind: "select",
    prefix: "kiemtra:",
    handle: (interaction) => checklistCommand.handleSelect(interaction),
  },
  {
    kind: "select",
    prefix: "kiemtra-status:",
    handle: (interaction) =>
      checklistCommand.handleAchievementFilter(interaction),
  },
  {
    kind: "select",
    prefix: "kiemtra-category:",
    handle: (interaction) =>
      checklistCommand.handleAchievementFilter(interaction),
  },
  {
    kind: "button",
    prefix: "kiemtra-page:",
    handle: (interaction) =>
      checklistCommand.handleAchievementPage(interaction),
  },
  {
    kind: "button",
    prefix: "gacha-history:",
    handle: (interaction) => gachaCommand.handleHistoryButton(interaction),
  },
  {
    kind: "button",
    prefix: "gacha:",
    handle: (interaction) => gachaCommand.handleButton(interaction),
  },
  { kind: "button", prefix: "chinchiro:", handle: handleChinchiroButton },
  {
    kind: "button",
    prefix: "vuatiengviet:",
    handle: (interaction) => vuaTiengVietCommand.handleButton(interaction),
  },
  {
    kind: "button",
    prefix: "use-page:",
    handle: (interaction) => useCommand.handlePage(interaction),
  },
  {
    kind: "button",
    prefix: "iteminfo-page:",
    handle: (interaction) => itemCatalogViewCommand.handlePage(interaction),
  },
  {
    kind: "button",
    prefix: "admin-clear-all:",
    handle: (interaction) => adminCommand.handleClearAllButton(interaction),
  },
  {
    kind: "button",
    prefix: "admin-maintenance:",
    handle: (interaction) => adminCommand.handleMaintenanceButton(interaction),
  },
  {
    kind: "button",
    prefix: "admin-rolereward:",
    handle: handleRoleRewardInteraction,
  },
  {
    kind: "select",
    prefix: "admin-rolereward:",
    handle: handleRoleRewardInteraction,
  },
  {
    kind: "modal",
    prefix: "admin-rolereward:",
    handle: handleRoleRewardInteraction,
  },
  {
    kind: "button",
    prefix: "admin-winmult:",
    handle: handleWinMultiplierInteraction,
  },
  {
    kind: "select",
    prefix: "admin-winmult:",
    handle: handleWinMultiplierInteraction,
  },
  {
    kind: "modal",
    prefix: "admin-winmult:",
    handle: handleWinMultiplierInteraction,
  },
  { kind: "button", prefix: "anxin:", handle: handleCoinRequestButton },
  { kind: "button", prefix: "bjduel:", handle: handleBlackjackDuelButton },
  {
    kind: "button",
    prefix: "poker-private:",
    handle: handlePokerPrivateButton,
  },
  { kind: "button", prefix: "poker:", handle: handlePokerButton },
  { kind: "button", prefix: "hardcore:", handle: handleHardcoreButton },
  {
    kind: "select",
    prefix: "hardcore:",
    handle: handleHardcoreButton,
  },

  { kind: "button", prefix: "hardcore-setup:", handle: handleHardcoreSetup },
  { kind: "button", prefix: "mines:", handle: handleMinesButton },
  { kind: "button", prefix: "g2048:", handle: handleGame2048Button },
  ...["button", "modal"].map((kind) => ({
    kind,
    prefix: "coquay:",
    handle: (interaction) =>
      require("./commands/coquay").handleButton(interaction),
  })),
  { kind: "button", prefix: "horserace:", handle: handleHorseButton },
  { kind: "button", prefix: "blackjack:", handle: handleBlackjackButton },
  {
    kind: "button",
    prefix: "blackjack-table-private:",
    handle: handleBlackjackTablePrivateButton,
  },
  {
    kind: "button",
    prefix: "blackjack-table:",
    handle: handleBlackjackTableButton,
  },
  { kind: "button", prefix: "gamebet:", handle: handleBetButton },
  { kind: "modal", prefix: "horserace-modal:", handle: handleHorseModal },
  {
    kind: "modal",
    prefix: "hardcore-setup-modal:",
    handle: handleHardcoreSetup,
  },
  { kind: "modal", prefix: "gamebet-modal:", handle: handleBetModal },
  { kind: "modal", prefix: "poker-modal:", handle: handlePokerModal },
  { kind: "modal", prefix: "poker-private-modal:", handle: handlePokerModal },
  {
    kind: "modal",
    prefix: "game-config-modal:",
    handle: (interaction) => gameCommand.handleConfigModal(interaction),
  },
]);

function interactionKind(interaction) {
  if (interaction.isButton()) return "button";
  // Menu chọn chuỗi, vai trò, người dùng đều định tuyến theo tiền tố customId.
  if (
    interaction.isStringSelectMenu() ||
    interaction.isRoleSelectMenu?.() ||
    interaction.isUserSelectMenu?.()
  )
    return "select";
  if (interaction.isModalSubmit()) return "modal";
  return null;
}

async function routeComponentInteraction(interaction, logger) {
  const kind = interactionKind(interaction);
  if (!kind) return false;
  const route = ROUTES.find(
    (item) =>
      item.kind === kind && interaction.customId.startsWith(item.prefix),
  );
  if (!route) return false;
  const gameAction =
    /^(replay:|chinchiro:|bjduel:|poker:|poker-private:|hardcore-tower:|hardcore:|hardcore-setup:|hardcore-setup-modal:|mines:|g2048:|horserace:|blackjack:|gamebet:|gamebet-modal:|poker-modal:|poker-private-modal:|horserace-modal:)/.test(
      interaction.customId,
    );
  if (
    gameAction &&
    interaction.guildId &&
    !interaction.customId.startsWith("blackjack-table:") &&
    getBlackjackTableLock(interaction.guildId, interaction.user.id)
  ) {
    await interaction.reply({
      content:
        "Bạn đang ở bàn Xì dách và chỉ có thể thao tác tại bàn đó cho đến khi ván kết thúc.",
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  await route.handle(interaction, logger);
  return true;
}

module.exports = { ROUTES, interactionKind, routeComponentInteraction };
