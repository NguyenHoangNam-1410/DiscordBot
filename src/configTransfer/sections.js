"use strict";

// Các mục cấu hình xuất/nhập được. Mỗi mục:
//   read(ctx)               cấu hình đang dùng, đúng dạng mà hàm lưu của trang đó nhận
//   shape(ctx, now, input)  đưa dữ liệu trong file về đúng dạng (file có thể bị sửa tay)
//   map(config, ref)        thay ID role/kênh; ref(id) trả về null khi mục đó bị bỏ qua
//   settle(ctx, now, next, raw, note)  chỉnh cho hợp server này; raw: trước khi thay ID
//   rows(ctx, config)       các dòng để so sánh (adminAudit/describe)
//   write(ctx, next, now)   lưu qua hàm của trang, nên có đủ kiểm tra và lịch sử
const describe = require("../adminAudit/describe");
const { selfAssignProblem } = require("../services/roleSafety");
const { UNICODE_EMOJI, CUSTOM_EMOJI, emojiKey } = require("../utils/emoji");

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const idList = (value) => [
  ...new Set(
    (Array.isArray(value) ? value : [])
      .map(String)
      .filter((id) => /^\d{17,20}$/.test(id)),
  ),
];
const mapList = (ids, ref) => [...new Set(ids.map(ref).filter(Boolean))];

// Lấy giá trị trong file khi cùng kiểu với giá trị mẫu; thiếu hoặc sai kiểu thì giữ mẫu.
function fit(base, input) {
  if (Array.isArray(base)) return Array.isArray(input) ? input : base;
  if (isObject(base)) {
    const from = isObject(input) ? input : {};
    return Object.fromEntries(
      Object.entries(base).map(([key, value]) => [
        key,
        own(from, key) ? fit(value, from[key]) : value,
      ]),
    );
  }
  // null đi với chuỗi: ID chưa chọn, thời gian đang tắt…
  if (base === null || typeof base === "string")
    return input === null || typeof input === "string" ? input : base;
  if (typeof base === "number") return Number.isFinite(input) ? input : base;
  return typeof input === typeof base ? input : base;
}
const HEX = /^#[0-9a-f]{6}$/i;
const numberOf = (hex) => parseInt(String(hex).slice(1), 16);

// Mục đơn bị bỏ qua (có trong file nhưng không ghép được): giữ giá trị đang dùng.
function keepSkipped(now, next, raw, key, label, note) {
  if (!raw[key] || next[key]) return;
  next[key] = now[key];
  note(`${label}: giữ như đang dùng vì chưa ghép được.`);
}

const channels = {
  key: "channels",
  label: "Kênh chặn bot",
  read: ({ backend, guild }) => ({
    blocked: backend
      .listChannels(guild.id)
      .channels.filter((channel) => channel.blocked)
      .map((channel) => channel.id),
  }),
  shape: (ctx, now, input) => ({ blocked: idList(input.blocked) }),
  map: (config, ref) => ({ blocked: mapList(config.blocked, ref) }),
  rows: ({ guild }, config) => describe.channelRows(guild, config.blocked),
  write: ({ backend, guild, userId }, next) =>
    backend.setBlocked(guild.id, next.blocked, userId),
};

const mod = {
  key: "mod",
  label: "Kiểm duyệt",
  restricted: true,
  async read({ backend, guild, userId }) {
    const { muteRoleId, defaults } = await backend.getModeration(
      guild.id,
      userId,
    );
    return { muteRoleId, defaults };
  },
  shape: (ctx, now, input) => fit(now, input),
  map: (config, ref) => ({
    ...config,
    muteRoleId: config.muteRoleId && ref(config.muteRoleId),
  }),
  async settle({ backend, guild, userId }, now, next, raw, note) {
    keepSkipped(now, next, raw, "muteRoleId", "Role mute", note);
    if (!next.muteRoleId || next.muteRoleId === now.muteRoleId) return;
    const { roles } = await backend.getModeration(guild.id, userId);
    const role = roles.find((item) => item.id === next.muteRoleId);
    if (role?.eligible) return;
    next.muteRoleId = now.muteRoleId;
    note(
      `Role mute: giữ như đang dùng vì role trong file không dùng được${role?.note ? ` (${role.note.toLowerCase()})` : ""}.`,
    );
  },
  rows: ({ guild }, config) =>
    describe.moderationRows(guild, config.muteRoleId, config.defaults),
  write: ({ backend, guild, userId }, next) =>
    backend.setModeration(guild.id, next, userId),
};

const automod = {
  key: "automod",
  label: "Automod",
  read: ({ backend, guild }) => backend.getAutomod(guild.id).config,
  shape: (ctx, now, input) =>
    require("../automod/config").normalizeConfig(input),
  map: (config, ref) => ({
    ...config,
    spam: { ...config.spam, channels: mapList(config.spam.channels, ref) },
    honeypot: {
      ...config.honeypot,
      channelId: config.honeypot.channelId && ref(config.honeypot.channelId),
    },
    exemptRoles: mapList(config.exemptRoles, ref),
  }),
  settle(ctx, now, next, raw, note) {
    const trap = next.honeypot;
    keepSkipped(
      now.honeypot,
      trap,
      raw.honeypot,
      "channelId",
      "Kênh bẫy",
      note,
    );
    if (!trap.channelId) trap.enabled = false;
  },
  rows: ({ guild }, config) => describe.automodRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setAutomod(guild.id, next, userId),
};

const logs = {
  key: "logs",
  label: "Nhật ký server",
  read: ({ backend, guild }) => backend.getLogs(guild.id).config,
  shape: (ctx, now, input) =>
    require("../serverLog/store").normalizeConfig(input),
  map(config, ref) {
    const next = {};
    for (const [key, value] of Object.entries(config))
      next[key] = Array.isArray(value)
        ? mapList(value, ref)
        : { ...value, channelId: value.channelId && ref(value.channelId) };
    return next;
  },
  settle({ backend, guild }, now, next, raw, note) {
    const usable = new Set(
      backend
        .getLogs(guild.id)
        .channels.filter((channel) => channel.canLog)
        .map((channel) => channel.id),
    );
    for (const type of require("../serverLog/store").TYPES) {
      const label = `Log ${describe.LOG_LABELS[type]}`;
      const wanted = next[type].channelId;
      if (wanted && !usable.has(wanted)) {
        next[type] = { ...now[type] };
        note(`${label}: giữ như đang dùng vì bot không gửi được vào kênh đó.`);
      } else if (raw[type].channelId && !wanted) {
        next[type] = { ...now[type] };
        note(`${label}: giữ như đang dùng vì chưa ghép được kênh.`);
      }
    }
  },
  rows: ({ guild }, config) => describe.logRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setLogs(guild.id, next, userId),
};

const commands = {
  key: "commands",
  label: "Tự đổi link",
  read: ({ backend, guild }) => backend.getCommands(guild.id).embed,
  shape(ctx, now, input) {
    const next = fit(now, input);
    return {
      ...next,
      scope: next.scope === "only" ? "only" : "all",
      channels: idList(next.channels),
    };
  },
  map: (config, ref) => ({
    ...config,
    channels: mapList(config.channels, ref),
  }),
  rows: ({ guild }, config) => describe.embedRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setCommands(guild.id, { embed: next }, userId),
};

// Cấu hình game: khóa → giá trị, null = mặc định. Chatbot để riêng cho dễ chọn.
const isChannelKey = (key) =>
  key.startsWith("CHANNELS_") || key === "CHATBOT_CHANNEL";
const gameSection = (key, label, mine) => ({
  key,
  label,
  read: ({ guild }) => ({
    values: Object.fromEntries(
      Object.entries(
        require("../webGames/gameConfigAdmin").values(guild.id),
      ).filter(([name]) => mine(name)),
    ),
  }),
  shape(ctx, now, input) {
    const from = isObject(input.values) ? input.values : {};
    const values = { ...now.values };
    for (const name of Object.keys(values)) {
      if (!own(from, name)) continue;
      const value = from[name];
      if (value === null) values[name] = null;
      else if (["string", "number"].includes(typeof value))
        values[name] = String(value);
    }
    return { values };
  },
  map(config, ref) {
    const values = { ...config.values };
    for (const [name, value] of Object.entries(values))
      if (isChannelKey(name) && value)
        values[name] =
          mapList(idList(String(value).split(/\s*,\s*/)), ref).join(",") ||
          null;
    return { values };
  },
  settle({ guild }, now, next, raw, note) {
    // Mất hết kênh thì thành "mọi kênh": giữ như cũ, không tự mở rộng.
    for (const [name, value] of Object.entries(raw.values)) {
      if (!isChannelKey(name) || !value || next.values[name]) continue;
      next.values[name] = now.values[name];
      const [[, row]] = describe.gameRows(guild, guild.id, [name]);
      note(`${row}: giữ như đang dùng vì chưa ghép được kênh.`);
    }
  },
  rows: ({ guild }, config) =>
    describe.gameRows(
      guild,
      guild.id,
      Object.keys(config.values),
      (name) =>
        config.values[name] ??
        require("../webGames/gameConfigAdmin").fallback(name),
    ),
  write({ backend, guild, userId }, next, now) {
    const same = (a, b) => (a === null ? b === null : String(a) === String(b));
    const changes = Object.entries(next.values)
      .filter(([name, value]) => !same(value, now.values[name]))
      .map(([name, value]) =>
        value === null ? { key: name, reset: true } : { key: name, value },
      );
    if (changes.length)
      return backend.setGameConfigs(guild.id, { changes }, userId);
  },
});
const isChatbotKey = (key) => /^(?:CHATBOT_|OPENAI_)/.test(key);
const games = gameSection(
  "games",
  "Trò chơi, kinh tế, Gacha",
  (key) => !isChatbotKey(key),
);
const chatbot = gameSection("chatbot", "Chatbot AI", isChatbotKey);

// Mục có tin đăng ở kênh: nhập không tự bật, tắt hay chuyển kênh, chỉ sửa tin đang có.
function keepPosted(now, next, note) {
  if (next.enabled !== now.enabled)
    note(
      now.enabled
        ? "Tính năng đang bật nên vẫn bật."
        : "Nhập ở trạng thái tắt. Xem lại rồi tự bật ở trang của nó.",
    );
  next.enabled = now.enabled;
  if (!now.enabled || next.channelId === now.channelId) return;
  next.channelId = now.channelId;
  note("Kênh đăng tin: giữ như đang dùng vì tính năng đang bật.");
}

const gate = {
  key: "gate",
  label: "Thành viên mới",
  read: ({ backend, guild }) => backend.getNewcomers(guild.id).config,
  shape(ctx, now, input) {
    const next = fit(now, input);
    if (!HEX.test(next.verify.color)) next.verify.color = now.verify.color;
    next.sticky.excluded = idList(next.sticky.excluded);
    return next;
  },
  map: (config, ref) => ({
    ...config,
    verify: {
      ...config.verify,
      channelId: config.verify.channelId && ref(config.verify.channelId),
      roleId: config.verify.roleId && ref(config.verify.roleId),
    },
    sticky: {
      ...config.sticky,
      excluded: mapList(config.sticky.excluded, ref),
    },
  }),
  settle({ backend, guild, db }, now, next, raw, note) {
    const { verify } = next;
    keepSkipped(
      now.verify,
      verify,
      raw.verify,
      "channelId",
      "Kênh xác minh",
      note,
    );
    keepSkipped(
      now.verify,
      verify,
      raw.verify,
      "roleId",
      "Role xác minh",
      note,
    );
    const problem =
      verify.roleId &&
      verify.roleId !== now.verify.roleId &&
      selfAssignProblem(guild, guild.roles.cache.get(verify.roleId), db);
    if (problem) {
      verify.roleId = now.verify.roleId;
      note(
        `Role xác minh: giữ như đang dùng vì role trong file không dùng được (${problem.toLowerCase()}).`,
      );
    }
    if (now.verify.enabled && !verify.roleId) verify.roleId = now.verify.roleId;
    keepPosted(now.verify, verify, note);
    if (!backend.getNewcomers(guild.id).memberEvents)
      for (const [part, label] of [
        ["dm", "DM người mới"],
        ["sticky", "Trả role khi quay lại"],
      ]) {
        if (!next[part].enabled) continue;
        next[part].enabled = false;
        note(`${label}: để tắt vì bot chưa bật Server Members Intent.`);
      }
  },
  rows: ({ guild }, config) =>
    describe.memberGateRows(guild, {
      ...config,
      verify: { ...config.verify, color: numberOf(config.verify.color) },
    }),
  write: ({ backend, guild, userId }, next) =>
    backend.setNewcomers(guild.id, next, userId),
};

const tickets = {
  key: "tickets",
  label: "Phiếu",
  read({ backend, guild }) {
    const { messageId, ...config } = backend.getTickets(guild.id).config;
    return config;
  },
  shape(ctx, now, input) {
    const next = fit(now, input);
    if (!HEX.test(next.color)) next.color = now.color;
    next.roleIds = idList(next.roleIds);
    return next;
  },
  map(config, ref) {
    const next = { ...config, roleIds: mapList(config.roleIds, ref) };
    for (const key of [
      "channelId",
      "openCategoryId",
      "closedCategoryId",
      "logChannelId",
    ])
      next[key] = config[key] && ref(config[key]);
    return next;
  },
  settle(ctx, now, next, raw, note) {
    for (const [key, label] of [
      ["channelId", "Kênh"],
      ["openCategoryId", "Danh mục phiếu"],
      ["closedCategoryId", "Danh mục phiếu đã đóng"],
      ["logChannelId", "Kênh ghi log"],
    ])
      keepSkipped(now, next, raw, key, label, note);
    if (raw.roleIds.length && !next.roleIds.length) {
      next.roleIds = now.roleIds;
      note("Role phụ trách: giữ như đang dùng vì chưa ghép được role nào.");
    }
    keepPosted(now, next, note);
  },
  rows: ({ guild }, config) =>
    describe.ticketRows(guild, { ...config, color: numberOf(config.color) }),
  write: ({ backend, guild, userId }, next) =>
    backend.setTickets(guild.id, next, userId),
};

const tempVoice = {
  key: "tempVoice",
  label: "Phòng thoại tạm",
  read: ({ backend, guild }) => backend.getTempVoice(guild.id).config,
  shape({ backend, guild }, now, input) {
    const { blank } = backend.getTempVoice(guild.id);
    const next = fit(now, input);
    next.hubs = next.hubs.filter(isObject).map((hub) => fit(blank, hub));
    return next;
  },
  map: (config, ref) => ({
    ...config,
    hubs: config.hubs.map((hub) => ({
      ...hub,
      hubId: hub.hubId && ref(hub.hubId),
      categoryId: hub.categoryId && ref(hub.categoryId),
    })),
  }),
  settle(ctx, now, next, raw, note) {
    const used = new Set();
    const kept = next.hubs.filter((hub, index) => {
      if (!hub.hubId) return !raw.hubs[index].hubId;
      if (used.has(hub.hubId)) return false;
      used.add(hub.hubId);
      if (raw.hubs[index].categoryId && !hub.categoryId)
        note(
          "Có danh mục chưa ghép được: phòng sẽ nằm cùng danh mục với kênh tạo phòng.",
        );
      return true;
    });
    if (kept.length < next.hubs.length)
      note(
        `Bỏ ${next.hubs.length - kept.length} kênh tạo phòng chưa ghép được hoặc bị trùng.`,
      );
    next.hubs = kept;
    if (raw.hubs.length && !kept.length) {
      next.hubs = now.hubs;
      next.enabled = now.enabled;
    }
    if (!next.hubs.length) next.enabled = false;
  },
  rows: ({ guild }, config) => describe.tempVoiceRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setTempVoice(guild.id, next, userId),
};

const points = {
  key: "points",
  label: "Điểm chat",
  read: ({ backend, guild }) => backend.getChatPoints(guild.id).config,
  shape(ctx, now, input) {
    const next = fit(now, input);
    // Role của mốc đã bị xóa từ trước khi xuất thì không còn ID.
    next.rewards = next.rewards.filter((row) => isObject(row) && row.roleId);
    return require("../chatPoints/store").normalizeConfig(next);
  },
  map: (config, ref) => ({
    ...config,
    noChannels: mapList(config.noChannels, ref),
    noRoles: mapList(config.noRoles, ref),
    rewards: config.rewards.map((row) => ({ ...row, roleId: ref(row.roleId) })),
    levelUp: {
      ...config.levelUp,
      channelId: config.levelUp.channelId && ref(config.levelUp.channelId),
    },
  }),
  settle({ guild, db }, now, next, raw, note) {
    const current = new Set(now.rewards.map((row) => row.roleId));
    const used = new Set();
    next.rewards = next.rewards.filter(({ roleId, points: at }) => {
      const role = guild.roles.cache.get(roleId || "");
      const problem = !roleId
        ? "chưa ghép được role"
        : used.has(roleId)
          ? "role bị trùng"
          : !current.has(roleId) && selfAssignProblem(guild, role, db);
      if (problem)
        note(
          `Bỏ mốc ${describe.number(at)} điểm${role ? ` (@${role.name})` : ""}: ${problem.toLowerCase()}.`,
        );
      else used.add(roleId);
      return !problem;
    });
    keepSkipped(
      now.levelUp,
      next.levelUp,
      raw.levelUp,
      "channelId",
      "Kênh báo lên mốc",
      note,
    );
    if (
      next.emoji &&
      !UNICODE_EMOJI.test(next.emoji) &&
      !CUSTOM_EMOJI.test(next.emoji)
    ) {
      next.emoji = now.emoji;
      note("Biểu tượng điểm: giữ như đang dùng vì server không có emoji đó.");
    }
  },
  rows: ({ guild }, config) => describe.pointRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setChatPoints(guild.id, next, userId),
};

const booster = {
  key: "booster",
  label: "Booster",
  read: ({ guild, boosterConfig }) => boosterConfig(guild.id),
  shape: (ctx, now, input) =>
    require("../booster/store").normalizeConfig(input),
  map: (config, ref) => ({
    ...config,
    thanks: {
      ...config.thanks,
      channelId: config.thanks.channelId && ref(config.thanks.channelId),
    },
    lossChannelId: config.lossChannelId && ref(config.lossChannelId),
    roles: {
      ...config.roles,
      anchorRoleId: config.roles.anchorRoleId && ref(config.roles.anchorRoleId),
    },
  }),
  settle(ctx, now, next, raw, note) {
    keepSkipped(
      now.thanks,
      next.thanks,
      raw.thanks,
      "channelId",
      "Kênh thư cảm ơn",
      note,
    );
    keepSkipped(now, next, raw, "lossChannelId", "Kênh báo mất boost", note);
    keepSkipped(
      now.roles,
      next.roles,
      raw.roles,
      "anchorRoleId",
      "Role mốc",
      note,
    );
    if (!next.thanks.channelId && !next.thanks.dm) next.thanks.enabled = false;
  },
  rows: ({ guild }, config) => describe.boosterRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setBooster(guild.id, next, userId),
};

const giveaway = {
  key: "giveaway",
  label: "Cài đặt Giveaway",
  read: ({ guild, giveawayConfig }) => giveawayConfig(guild.id),
  shape: (ctx, now, input) => fit(now, input),
  map: (config, ref) => ({
    ...config,
    pingRoleId: config.pingRoleId && ref(config.pingRoleId),
  }),
  settle: (ctx, now, next, raw, note) =>
    keepSkipped(now, next, raw, "pingRoleId", "Role ping", note),
  rows: ({ guild }, config) => describe.giveawayConfigRows(guild, config),
  write: ({ backend, guild, userId }, next) =>
    backend.setGiveawayConfig(guild.id, next, userId),
};

// Reaction role: chỉ thêm bản nháp, không đụng tới bảng đang có và không đăng tin.
// remove: ID các nháp do lần nhập trước tạo ra, chỉ có trong bản sao lưu để hoàn tác.
const panelKey = (panel) =>
  JSON.stringify([
    panel.title.trim(),
    panel.description.trim(),
    panel.mode,
    panel.items.map((item) => [emojiKey(item.emoji), item.roleId]),
  ]);
const panelView = ({ title, description, color, mode, channelId, items }) => ({
  title,
  description,
  color,
  mode,
  channelId: channelId || null,
  items: items.map(({ emoji, roleId }) => ({ emoji, roleId })),
});
const rr = {
  key: "rr",
  label: "Reaction role",
  read: ({ backend, guild }) => ({
    panels: backend.getReactionRoles(guild.id).panels.map(panelView),
    remove: [],
  }),
  shape({ backend, guild, restoring }, now, input) {
    const { limits, panels } = backend.getReactionRoles(guild.id);
    const drafts = new Set(
      panels.filter((panel) => panel.draft).map((panel) => panel.id),
    );
    const blank = {
      title: "",
      description: "",
      color: "#5865f2",
      mode: "multi",
      channelId: null,
      items: [],
    };
    return {
      panels: (Array.isArray(input.panels) ? input.panels : [])
        .filter(isObject)
        .slice(0, limits.panels)
        .map((item) => {
          const panel = fit(blank, item);
          return {
            ...panel,
            title: String(panel.title ?? "").slice(0, limits.title),
            description: String(panel.description ?? "").slice(
              0,
              limits.description,
            ),
            color: HEX.test(panel.color) ? panel.color : blank.color,
            mode: panel.mode === "single" ? "single" : "multi",
            items: panel.items
              .filter(isObject)
              .slice(0, limits.items)
              .map((row) => ({
                emoji: String(row.emoji ?? "").slice(0, 64),
                roleId: idList([row.roleId])[0] || null,
              })),
          };
        }),
      remove:
        restoring && Array.isArray(input.remove)
          ? input.remove.map(Number).filter((id) => drafts.has(id))
          : [],
    };
  },
  map: (config, ref) => ({
    ...config,
    panels: config.panels.map((panel) => ({
      ...panel,
      channelId: panel.channelId && ref(panel.channelId),
      items: panel.items.map((item) => ({
        ...item,
        roleId: item.roleId && ref(item.roleId),
      })),
    })),
  }),
  settle({ backend, guild }, now, next, raw, note) {
    const { limits, panels } = backend.getReactionRoles(guild.id);
    const existing = new Set(panels.map(panelKey));
    const fresh = next.panels.filter((panel) => !existing.has(panelKey(panel)));
    if (fresh.length < next.panels.length)
      note(
        `Bỏ qua ${next.panels.length - fresh.length} bảng giống bảng đang có.`,
      );
    const room = Math.max(
      0,
      limits.panels - panels.length + next.remove.length,
    );
    if (fresh.length > room)
      note(
        `Chỉ thêm được ${room}/${fresh.length} bảng vì mỗi server tối đa ${limits.panels} bảng.`,
      );
    next.panels = fresh.slice(0, room);
    if (next.panels.length)
      note(
        "Nhập thành nháp, không kèm banner. Mở từng nháp để xem lại rồi đăng.",
      );
  },
  // Chỉ có bảng được thêm hoặc nháp bị xóa, không so với các bảng đang có.
  rows({ backend, guild }, config, side) {
    const text = (panel) =>
      `${panel.title.trim() || "Chưa có tiêu đề"} · ${panel.items.length} role`;
    const removed = backend
      .getReactionRoles(guild.id)
      .panels.filter((panel) => config.remove.includes(panel.id));
    return [
      [
        "panels",
        "Bảng nháp",
        side === "before"
          ? removed.map((panel) => ({
              id: `old${panel.id}`,
              text: text(panel),
            }))
          : config.panels.map((panel, index) => ({
              id: `new${index}`,
              text: text(panel),
            })),
      ],
    ];
  },
  async write({ backend, guild, userId }, next) {
    const removed = backend
      .getReactionRoles(guild.id)
      .panels.filter((panel) => next.remove.includes(panel.id));
    const undo = { panels: removed.map(panelView), remove: [] };
    try {
      for (const { id } of removed)
        await backend.removeReactionRole(guild.id, id, userId);
      for (const panel of next.panels) {
        const { savedId } = await backend.saveReactionRole(
          guild.id,
          null,
          { ...panel, asDraft: true },
          userId,
        );
        undo.remove.push(savedId);
      }
    } catch (error) {
      throw Object.assign(error, { undo });
    }
    return { undo };
  },
};

const perms = {
  key: "perms",
  label: "Phân quyền",
  restricted: true,
  careful: true, // không chọn sẵn khi nhập
  async read({ backend, guild, userId }) {
    const { grants, above } = await backend.listPermissions(guild.id, userId);
    return {
      grants: Object.fromEntries(
        Object.entries(grants)
          .filter(([, roles]) => roles.length)
          .map(([key, roles]) => [key, { roles, above: above.includes(key) }]),
      ),
    };
  },
  async shape({ backend, guild, userId }, now, input) {
    const view = await backend.listPermissions(guild.id, userId);
    const known = new Set([
      ...view.catalog.map((item) => item.key),
      ...view.commands.map((command) => `cmd:${command.name}`),
    ]);
    // Thiếu hẳn phần này thì coi như file hỏng, không xóa hết quyền đang có.
    if (!isObject(input.grants)) return now;
    const grants = {};
    for (const [key, value] of Object.entries(input.grants)) {
      if (!known.has(key)) continue;
      const list = isObject(value) ? value.roles : value;
      const roles = idList(list);
      if (roles.length)
        grants[key] = { roles, above: isObject(value) && value.above === true };
      else if (!Array.isArray(list) && now.grants[key])
        grants[key] = now.grants[key];
    }
    return { grants };
  },
  map: (config, ref) => ({
    grants: Object.fromEntries(
      Object.entries(config.grants).map(([key, value]) => [
        key,
        { ...value, roles: mapList(value.roles, ref) },
      ]),
    ),
  }),
  settle(ctx, now, next, raw, note) {
    // Mất hết role thì lệnh thành ai cũng dùng được: giữ quyền đang có.
    let kept = 0;
    for (const [key, { roles }] of Object.entries(next.grants)) {
      if (roles.length) continue;
      kept++;
      if (now.grants[key]) next.grants[key] = now.grants[key];
      else delete next.grants[key];
    }
    if (kept)
      note(`${kept} quyền giữ như đang dùng vì chưa ghép được role nào.`);
  },
  rows: ({ guild }, { grants }) =>
    describe.permissionRows(
      guild,
      Object.fromEntries(
        Object.entries(grants).map(([key, value]) => [key, value.roles]),
      ),
      new Set(Object.keys(grants).filter((key) => grants[key].above)),
    ),
  write: ({ backend, guild, userId }, next) =>
    backend.setPermissions(guild.id, next.grants, userId),
};

// Phân quyền đứng cuối: role vừa được cấp quyền không làm hỏng việc nhập các mục trước.
module.exports = [
  gate,
  mod,
  automod,
  tickets,
  logs,
  giveaway,
  points,
  rr,
  booster,
  tempVoice,
  commands,
  games,
  chatbot,
  channels,
  perms,
];
