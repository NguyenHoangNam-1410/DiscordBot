"use strict";

// Bọc các hàm ghi của adminBackend để lưu Lịch sử chỉnh sửa, và đọc lịch sử cho trang web.
const { diffRows, RETENTION_DAYS } = require("./index");
const describe = require("./describe");

const PAGE = 30;
const DAY_MS = 86_400_000;
const RANGES = [7, 30, 90, RETENTION_DAYS];

function withAudit(
  backend,
  {
    guildOf,
    audit,
    db,
    lookupUser,
    booster,
    giveaways,
    chatPoints,
    reactionRole,
    memberGate,
    tickets,
    tempVoice,
  },
) {
  const { number } = describe;
  const record = (guildId, userId, section, action, more = {}) =>
    audit().record({ guildId, userId, section, action, ...more });
  // rows(guild): các dòng cấu hình hiện tại.
  const tracked = (section, name, rows) => (guildId, input, userId) => {
    const guild = guildOf(guildId);
    return audit().track(
      { guildId: guild.id, userId, section },
      () => rows(guild, input),
      () => backend[name](guildId, input, userId),
    );
  };
  const personText = async (guildId, id) => {
    const person = await lookupUser(guildOf(guildId), id).catch(() => null);
    return person ? `${person.name} (${id})` : String(id);
  };
  const gameKeys = (input) => {
    const { ALLOWED } = require("../webGames/gameConfigAdmin");
    return (Array.isArray(input?.changes) ? input.changes : [])
      .map((change) => String(change?.key || ""))
      .filter((key) => ALLOWED.has(key));
  };
  const giveawayName = (item) =>
    `#${item.seq}${item.prize || item.title ? " " + (item.prize || item.title) : ""}`;

  return {
    ...backend,
    setBlocked: tracked("channels", "setBlocked", (guild) =>
      describe.channelRows(
        guild,
        require("../services/channelBlockService").blockedChannels(
          guild.id,
          db,
        ),
      ),
    ),
    setPermissions: tracked("perms", "setPermissions", (guild) => {
      const service = require("../services/permissionService");
      return describe.permissionRows(
        guild,
        service.grants(guild.id, db),
        service.aboveKeys(guild.id, db),
      );
    }),
    setModeration: tracked("mod", "setModeration", (guild) => {
      const store = require("../moderation/store").moderationStore();
      return describe.moderationRows(
        guild,
        store.muteRole(guild.id),
        store.defaults(guild.id),
      );
    }),
    setAutomod: tracked("automod", "setAutomod", (guild) =>
      describe.automodRows(
        guild,
        require("../automod/config").automodConfig().config(guild.id),
      ),
    ),
    setLogs: tracked("logs", "setLogs", (guild) =>
      describe.logRows(
        guild,
        require("../serverLog/store").serverLogStore().config(guild.id),
      ),
    ),
    setCommands: tracked("commands", "setCommands", (guild) =>
      describe.embedRows(
        guild,
        require("../services/embedLinkService").getEmbedConfig(guild.id),
      ),
    ),
    setGameConfigs: tracked("commands", "setGameConfigs", (guild, input) =>
      describe.gameRows(guild, guild.id, gameKeys(input)),
    ),
    setGiveawayConfig: tracked("giveaway", "setGiveawayConfig", (guild) =>
      describe.giveawayConfigRows(guild, giveaways().store.config(guild.id)),
    ),
    setBooster: tracked("booster", "setBooster", (guild) =>
      describe.boosterRows(guild, booster().store.config(guild.id)),
    ),
    setChatPoints: tracked("points", "setChatPoints", (guild) =>
      describe.pointRows(guild, chatPoints().store.config(guild.id)),
    ),
    async sendAnnounce(guildId, input, userId) {
      const result = await backend.sendAnnounce(guildId, input, userId);
      const { channel, roles } = describe.namesOf(guildOf(guildId));
      const { ping } = input;
      record(guildId, userId, "announce", "gửi thông báo", {
        target: channel(input.channelId),
        changes: diffRows(
          [],
          [
            [
              "ping",
              "Ping",
              ping === "roles"
                ? roles(input.pingRoles)
                : ping && ping !== "none"
                  ? "@" + ping
                  : null,
            ],
            ["title", "Tiêu đề", input.style === "dialog" ? input.title : null],
            ["content", "Nội dung", input.content],
            ["banner", "Banner", input.banner ? "Có ảnh" : null],
            ["url", "Link tin", result.url],
          ],
        ),
      });
      return result;
    },
    async saveReactionRole(guildId, id, input, userId) {
      const guild = guildOf(guildId);
      const find = (panelId) =>
        reactionRole()
          .store.list(guild.id)
          .find((panel) => panel.id === Number(panelId));
      const before = id ? find(id) : null;
      const result = await backend.saveReactionRole(guildId, id, input);
      const panel = find(result.savedId);
      const changes = diffRows(
        describe.panelRows(guild, before),
        describe.panelRows(guild, panel),
      );
      const published = Boolean(before?.draft && !panel?.draft);
      const action = panel?.draft
        ? before?.draft
          ? "sửa nháp"
          : "lưu nháp"
        : published
          ? "đăng bảng từ nháp"
          : before
            ? "sửa"
            : "tạo bảng";
      if (changes.length || published)
        record(guildId, userId, "rr", action, {
          target: panel?.title,
          changes,
        });
      return result;
    },
    setTempVoice: tracked("tempVoice", "setTempVoice", (guild) =>
      describe.tempVoiceRows(guild, tempVoice().store.config(guild.id)),
    ),
    setTickets: tracked("tickets", "setTickets", (guild) =>
      describe.ticketRows(guild, tickets().store.config(guild.id)),
    ),
    setNewcomers: tracked("gate", "setNewcomers", (guild) => {
      const { store } = memberGate();
      return describe.memberGateRows(guild, {
        sticky: store.config(guild.id, "sticky"),
        verify: store.config(guild.id, "verify"),
        dm: store.config(guild.id, "dm"),
      });
    }),
    async newcomerAction(guildId, targetId, action, userId) {
      const target = await personText(guildId, targetId);
      await backend.newcomerAction(guildId, targetId, action, userId);
      record(
        guildId,
        userId,
        "gate",
        action === "grant" ? "gắn role xác minh" : "từ chối xác minh",
        { target },
      );
    },
    async removeReactionRole(guildId, id, userId) {
      const guild = guildOf(guildId);
      const panel = reactionRole()
        .store.list(guild.id)
        .find((item) => item.id === Number(id));
      const result = await backend.removeReactionRole(guildId, id);
      record(guildId, userId, "rr", panel?.draft ? "xóa nháp" : "xóa bảng", {
        target: panel?.title,
        changes: diffRows(describe.panelRows(guild, panel), []),
      });
      return result;
    },
    async saveGiveaway(guildId, ref, input, userId) {
      const guild = guildOf(guildId);
      const before = ref ? giveaways().store.find(guild.id, ref) : null;
      const result = await backend.saveGiveaway(guildId, ref, input, userId);
      const changes = diffRows(
        describe.giveawayRows(guild, before),
        describe.giveawayRows(guild, result),
      );
      if (changes.length || !before)
        record(guildId, userId, "giveaway", before ? "sửa" : "tạo nháp", {
          target: giveawayName(result),
          changes,
        });
      return result;
    },
    async giveawayAction(guildId, ref, action, input, userId) {
      const guild = guildOf(guildId);
      const before = giveaways().store.find(guild.id, ref);
      const result = await backend.giveawayAction(guildId, ref, action, input);
      record(
        guildId,
        userId,
        "giveaway",
        {
          start: "bắt đầu",
          end: "kết thúc sớm",
          cancel: result.deleted ? "xóa nháp" : "hủy",
          reroll: "reroll",
        }[action],
        { target: before && giveawayName(before) },
      );
      return result;
    },
    async adjustChatPoints(guildId, input, userId) {
      const result = await backend.adjustChatPoints(guildId, input, userId);
      record(guildId, userId, "points", "chỉnh điểm", {
        target: `${result.name} (${input.userId})`,
        changes: diffRows(
          [["total", "Tổng điểm", number(result.before)]],
          [
            ["total", "Tổng điểm", number(result.total)],
            ["note", "Lý do", String(input.note ?? "").trim()],
          ],
        ),
      });
      return result;
    },
    // Các hàm dưới chạy đồng bộ như bản gốc, lỗi vẫn ném ra ngay.
    resetChatPoints(guildId, input, userId) {
      const result = backend.resetChatPoints(guildId, input, userId);
      record(guildId, userId, "points", "reset điểm cả server", {
        target: `${number(result.people)} người · bản lưu #${result.id}`,
        changes: diffRows(
          [["total", "Tổng điểm", number(result.total)]],
          [
            ["total", "Tổng điểm", "0"],
            ["note", "Lý do", String(input.note).trim()],
          ],
        ),
      });
      return result;
    },
    restoreChatPoints(guildId, id, input, userId) {
      const result = backend.restoreChatPoints(guildId, id, input, userId);
      record(guildId, userId, "points", "khôi phục điểm", {
        target: `bản lưu #${result.id}`,
        changes: diffRows(
          [],
          [
            ["total", "Tổng điểm", number(result.total)],
            ["note", "Lý do", String(input.note).trim()],
          ],
        ),
      });
      return result;
    },
    clearVoicePoints(guildId, userId) {
      const people = backend.clearVoicePoints(guildId, userId);
      if (people)
        record(guildId, userId, "points", "xóa điểm voice", {
          target: `${number(people)} người`,
        });
      return people;
    },
    importTatsuPoints(guildId, input, userId) {
      const people = backend.importTatsuPoints(guildId, input, userId);
      record(guildId, userId, "points", "nhập điểm Tatsu", {
        target: `${number(people)} người`,
      });
      return people;
    },
    undoTatsuImport(guildId, userId) {
      const people = backend.undoTatsuImport(guildId, userId);
      record(guildId, userId, "points", "hoàn tác nhập Tatsu");
      return people;
    },
    startPointRoles(guildId, userId) {
      backend.startPointRoles(guildId, userId);
      record(guildId, userId, "points", "đồng bộ role cả server");
    },
    stopPointRoles(guildId, userId) {
      backend.stopPointRoles(guildId);
      record(guildId, userId, "points", "dừng đồng bộ role");
    },
    async syncPointMember(guildId, memberId, userId) {
      await backend.syncPointMember(guildId, memberId);
      record(guildId, userId, "points", "đồng bộ role một người", {
        target: await personText(guildId, memberId),
      });
    },
    roleColorAction(guildId, input, userId) {
      const count = backend.roleColorAction(guildId, input, userId);
      const id = `#${input.id}`;
      const [action, target] = {
        save: ["lưu phiên bản màu role", String(input.note || "").trim()],
        delete: ["xóa phiên bản màu role", id],
        restore: ["áp lại màu role", `bản ${id}, ${number(count)} role`],
        auto: ["đổi tự áp lại màu role", input.on === true ? "Bật" : "Tắt"],
      }[input.action];
      record(guildId, userId, "booster", action, { target: target || null });
      return count;
    },
    async boosterAction(guildId, targetId, action, userId) {
      const target = await personText(guildId, targetId);
      const result = await backend.boosterAction(guildId, targetId, action);
      record(
        guildId,
        userId,
        "booster",
        {
          approve: "duyệt icon role",
          reject: "từ chối icon role",
          remove: "xóa role riêng",
        }[action],
        { target },
      );
      return result;
    },
    async getAudit(guildId, { user, section, range, before } = {}) {
      const guild = guildOf(guildId);
      const days = RANGES.includes(Number(range)) ? Number(range) : 30;
      const rows = audit().list(guild.id, {
        userId: /^\d{17,20}$/.test(user || "") ? user : null,
        section: Object.hasOwn(describe.SECTIONS, section || "")
          ? section
          : null,
        since: Date.now() - days * DAY_MS,
        before: Math.trunc(Number(before)) || null,
        limit: PAGE + 1,
      });
      const editors = audit().editors(guild.id);
      const people = {};
      await Promise.all(
        [...new Set([...editors, ...rows.map((row) => row.userId)])].map(
          async (id) => {
            people[id] = await lookupUser(guild, id).catch(() => null);
          },
        ),
      );
      return {
        sections: describe.SECTIONS,
        editors,
        people,
        rows: rows.slice(0, PAGE),
        more: rows.length > PAGE,
      };
    },
  };
}

module.exports = { withAudit };
