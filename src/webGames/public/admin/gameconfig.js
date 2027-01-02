"use strict";

// Trang "Cấu hình lệnh": năm tab con dùng chung một bản nháp, ô tìm và thanh lưu.
// Mục game đọc/ghi qua /game-config (chung dịch vụ với lệnh /game); tự đổi link qua /commands.
window.AdminGameConfig = (kit) => {
  const icon = window.AdminIcon;
  const { $, el, api, status, rolePicker, roleChip, fold, setPath } = kit;

  const VIEWS = [
    ["utilities", "link", "Tiện ích"],
    ["games", "gamepad-2", "Trò chơi"],
    ["economy", "coins", "Kinh tế"],
    ["gacha", "sparkles", "Gacha"],
    ["chatbot", "bot", "Chatbot AI"],
  ];
  const VIEW_LABEL = Object.fromEntries(
    VIEWS.map(([key, , label]) => [key, label]),
  );
  const GAME_ICONS = {
    baucua: "fish",
    taixiu: "dice-5",
    chinchiro: "dices",
    blackjack: "spade",
    poker: "club",
    duangua: "flag",
    mines: "bomb",
    hardcore: "tent",
    vuatiengviet: "book-open",
    covua: "chess-knight",
    2048: "grid-2x2",
  };
  // Mục riêng của một game nhưng nằm ở nhóm phần thưởng: hiện cả trong bảng của game đó.
  const GAME_EXTRAS = {
    poker: ["POKER_ANTE"],
    vuatiengviet: [
      "VUATIENGVIET_REWARD",
      "HARD_QUESTION_CHANCE",
      "HARD_QUESTION_DURATION_SECONDS",
      "VTV_DAILY_SKIP_LIMIT",
    ],
    covua: ["REWARD_COVUA"],
  };
  const UNITS = {
    ECONOMY_STARTING_COINS: "xu",
    VUATIENGVIET_REWARD: "xu",
    REWARD_COVUA: "xu",
    HARD_QUESTION_DURATION_SECONDS: "giây",
    VTV_DAILY_SKIP_LIMIT: "lượt",
    POKER_ANTE: "xu",
    LEVEL_XP_PER_LEVEL: "EXP",
    GAME_EXP_BASE: "EXP",
    GAME_EXP_WIN_COIN_DIVISOR: "xu",
    GAME_EXP_MAX: "EXP",
    GAME_COIN_DROP_MIN: "xu",
    GAME_COIN_DROP_MAX: "xu",
    CHATBOT_DAILY_LIMIT: "lượt",
    CHATBOT_MAX_TOKENS: "token",
    CHATBOT_RETRY_DELAY_MS: "ms",
  };
  const CHANCES = new Set(["GAME_COIN_DROP_CHANCE", "HARD_QUESTION_CHANCE"]);
  const TIERS = ["XU", "R", "SR", "SSR", "UR"];
  const PLATFORMS = {
    facebook: "Facebook",
    instagram: "Instagram",
    tiktok: "TikTok",
    douyin: "Douyin",
  };
  const PROVIDERS = {
    openai: "OpenAI",
    gemini: "Google Gemini",
    openrouter: "OpenRouter",
  };
  const STATES = {
    default: "Mặc định",
    custom: "Đã tùy chỉnh",
    unsaved: "Chưa lưu",
    invalid: "Không hợp lệ",
  };

  let data = null; // /game-config
  let cmds = null; // /commands
  let items = new Map(); // key → mục cấu hình kèm view, name (tên đầy đủ), alias
  // key → { value } | { reset: true }; chỉ chứa mục đang khác giá trị đã lưu.
  let draft = new Map();
  let embed = null; // bản nháp tự đổi link
  let view = "utilities";
  let query = "";
  let gameQuery = "";
  let gameFilter = "all";
  const link = kit.urlState("commands");
  // q: ô tìm chung; game và status: ô tìm, bộ lọc riêng của tab Trò chơi.
  const BASE = { q: "", game: "", status: "all" };
  const saveUrl = (replace) =>
    link.write(
      {
        q: query.trim(),
        ...(view === "games" && {
          game: gameQuery.trim(),
          status: gameFilter,
        }),
      },
      BASE,
      replace,
    );
  let openGame = null;
  let picked = new Set();
  let details = new Set(); // mục đang mở phần giải thích
  let aiTest = null; // { busy } | { results } | { error }
  let busy = false;
  let shell = null;
  let updates = []; // hàm cập nhật tại chỗ của các dòng đang hiện

  const number = (n) =>
    Number(n).toLocaleString("vi-VN", { maximumFractionDigits: 4 });
  const percent = (ratio) =>
    (ratio * 100).toLocaleString("vi-VN", { maximumFractionDigits: 2 }) + "%";

  // ---- Giá trị -------------------------------------------------------------------
  // Nhận "100.000" (dấu chấm hàng nghìn) cho số nguyên và "2,5" cho số thập phân.
  function parse(item, text) {
    let raw = String(text).replace(/\s/g, "");
    if (item.type === "integer") {
      if (/^\d{1,3}(\.\d{3})+$/.test(raw)) raw = raw.replaceAll(".", "");
      return /^\d+$/.test(raw) ? Number(raw) : null;
    }
    raw = raw.replace(",", ".");
    return /^\d*\.?\d+$/.test(raw) ? Number(raw) : null;
  }
  const stored = (item) => String(item.value);
  const effective = (item) => {
    const change = draft.get(item.key);
    if (!change) return stored(item);
    return change.reset ? String(item.fallback) : change.value;
  };
  const numeric = (item) => item.type !== "string";
  const amount = (key) => parse(items.get(key), effective(items.get(key)));
  const modelList = (text) =>
    String(text)
      .split(",")
      .map((name) => name.trim());
  // Lý do giá trị đang nhập không dùng được, null = hợp lệ.
  function problem(item) {
    const change = draft.get(item.key);
    if (change && !change.reset && numeric(item)) {
      const value = parse(item, change.value);
      const range = `từ ${number(item.min)} đến ${number(item.max)}`;
      if (value === null)
        return `Nhập ${item.type === "integer" ? "số nguyên" : "số"} ${range}.`;
      if (value < item.min || value > item.max) return `Chỉ nhận ${range}.`;
    }
    if (item.key === "OPENAI_MODEL" && change && !change.reset) {
      if (!change.value) return null;
      if (!modelList(change.value)[0])
        return "Nhập model chính trước khi thêm model dự phòng.";
      if (item.pattern && !new RegExp(item.pattern).test(change.value))
        return "Tên model chỉ gồm chữ, số và . _ : / -";
    }
    if (/^GAME_COIN_DROP_M/.test(item.key)) {
      const [min, max] = [
        amount("GAME_COIN_DROP_MIN"),
        amount("GAME_COIN_DROP_MAX"),
      ];
      if (min !== null && max !== null && min > max)
        return "Mức tối thiểu đang lớn hơn mức tối đa.";
    }
    return null;
  }
  function stateOf(item) {
    if (problem(item)) return "invalid";
    if (draft.has(item.key)) return "unsaved";
    return item.customized ? "custom" : "default";
  }
  function setValue(item, text) {
    const same = numeric(item)
      ? parse(item, text) === Number(item.value)
      : text === stored(item);
    if (same) draft.delete(item.key);
    else draft.set(item.key, { value: text });
    refresh();
  }
  function reset(item) {
    if (item.customized) draft.set(item.key, { reset: true });
    else draft.delete(item.key);
  }
  const resettable = (item) =>
    draft.get(item.key)?.reset ? false : item.customized || draft.has(item.key);

  function unitOf(item) {
    if (item.key.startsWith("MAX_BET_")) return "xu";
    if (item.key.startsWith("WIN_MULT_")) return "× tiền cược";
    if (CHANCES.has(item.key)) {
      const value = parse(item, effective(item));
      return value === null ? "" : `= ${percent(value)}`;
    }
    if (item.key.startsWith("GACHA_RATE_")) {
      const rate = rates().find((row) => row.item.key === item.key);
      return rate.share === null ? "" : `= ${percent(rate.share)}`;
    }
    return UNITS[item.key] || "";
  }
  const channelName = (id) => {
    const channel = data.channels.find((entry) => entry.id === id);
    return channel ? "#" + channel.name : "Kênh đã xóa";
  };
  const idsOf = (item) => effective(item).split(",").filter(Boolean);
  // Giá trị viết cho người đọc, dùng ở bảng so sánh trước khi lưu.
  function describe(item, text) {
    const { key } = item;
    if (key.startsWith("MAINTENANCE_"))
      return text === "1" ? "Bảo trì" : "Hoạt động";
    if (key.startsWith("CHANNELS_") || key === "CHATBOT_CHANNEL")
      return (
        text.split(",").filter(Boolean).map(channelName).join(", ") ||
        "Mọi kênh"
      );
    if (key === "CHATBOT_PROVIDER") return PROVIDERS[text] || text;
    if (key === "CHATBOT_GOOGLE_SEARCH") return text === "1" ? "Bật" : "Tắt";
    if (key === "OPENAI_MODEL")
      return modelList(text).join(" → ") || "Model mặc định";
    const value = parse(item, text);
    if (value === null) return text || "(trống)";
    if (CHANCES.has(key)) return percent(value);
    const unit =
      UNITS[key] ||
      (key.startsWith("MAX_BET_") ? "xu" : key.startsWith("WIN_") ? "×" : "");
    return `${number(value)} ${unit}`.trim();
  }

  // ---- Danh mục ------------------------------------------------------------------
  function index() {
    items = new Map();
    const add = (item, group, name, alias = "") =>
      items.set(item.key, { ...item, view: group, name, alias });
    for (const row of data.maintenance) {
      add(row.maintenance, "games", `Bảo trì · ${row.label}`);
      add(row.channels, "games", `Kênh · ${row.label}`);
    }
    for (const row of data.limits.bets)
      add(
        {
          ...row.item,
          label: "Cược tối đa",
          note: "Mức cược cao nhất mỗi ván.",
        },
        "games",
        `Cược tối đa · ${row.label}`,
        "giới hạn cược",
      );
    for (const row of data.limits.wins)
      add(
        {
          ...row.item,
          note: `Hệ số thắng = tiền nhận về / tiền cược (2 = lãi bằng tiền cược). ${row.item.note}`,
        },
        "games",
        `Hệ số thắng · ${row.label.replace(/^\S+ /, "")}`,
      );
    add(data.limits.ante, "games", data.limits.ante.label, "cược");
    for (const section of data.rewards)
      for (const item of section.items) {
        const tier = item.key.match(/^GACHA_RATE_(.+)$/)?.[1];
        if (tier)
          add(
            {
              ...item,
              label: tier === "XU" ? "Bậc XU (ra xu)" : `Bậc ${tier}`,
            },
            "gacha",
            item.label,
            "trọng số vật phẩm",
          );
        else
          add(
            item,
            "economy",
            item.label,
            /VUATIENGVIET|HARD_|VTV/.test(item.key) ? "vua tiếng việt" : "",
          );
      }
    const alias = {
      CHATBOT_PROVIDER: "openai gemini openrouter google",
      OPENAI_MODEL: "openai gemini openrouter",
      CHATBOT_GOOGLE_SEARCH: "gemini tìm kiếm",
    };
    for (const item of data.chatbot.items)
      add(
        item.key === "CHATBOT_RETRY_DELAY_MS"
          ? {
              ...item,
              label: "Thời gian chờ thử lại",
              note: "Khi mọi model đều lỗi, chờ bấy lâu rồi thử lại một lượt nữa.",
            }
          : item,
        "chatbot",
        item.key === "CHATBOT_RETRY_DELAY_MS"
          ? "Thời gian chờ thử lại"
          : item.label,
        `ai chatbot ${alias[item.key] || ""}`,
      );
  }
  const viewItems = (group) =>
    [...items.values()].filter((item) => item.view === group);

  // ---- Tự đổi link: so bản nháp với bản đã lưu ----------------------------------
  function embedChanges() {
    if (!cmds) return [];
    const old = cmds.embed;
    const onOff = (on) => (on === false ? "Tắt" : on ? "Bật" : "Tắt");
    const names = (list) =>
      list.map((id) => {
        const place = embedPlaces().find((x) => x.id === id);
        if (!place) return id;
        return (place.icon === "folder" ? "" : "#") + place.name;
      });
    const list = [];
    const add = (name, before, after, undo) =>
      before !== after && list.push({ name, before, after, undo });
    add("Tự đổi link", onOff(old.auto), onOff(embed.auto), () => {
      embed.auto = old.auto;
    });
    for (const kind of cmds.platforms)
      add(
        `Tự đổi link · ${PLATFORMS[kind] || kind}`,
        onOff(old.platforms[kind] !== false),
        onOff(embed.platforms[kind] !== false),
        () => (embed.platforms[kind] = old.platforms[kind]),
      );
    const scope = {
      all: "Mọi kênh, trừ kênh đã chọn",
      only: "Chỉ kênh đã chọn",
    };
    add("Phạm vi tự đổi link", scope[old.scope], scope[embed.scope], () => {
      embed.scope = old.scope;
    });
    add(
      "Kênh tự đổi link",
      names(old.channels).join(", ") || "Chưa chọn",
      names(embed.channels).join(", ") || "Chưa chọn",
      () => (embed.channels = [...old.channels]),
    );
    return list;
  }
  // Mọi thay đổi chưa lưu của một tab (hoặc tất cả).
  function changesOf(group = null) {
    const list = [];
    if (!group || group === "utilities")
      for (const row of embedChanges())
        list.push({ ...row, view: "utilities" });
    for (const [key, change] of draft) {
      const item = items.get(key);
      if (!item || (group && item.view !== group)) continue;
      list.push({
        view: item.view,
        name: item.name,
        before: describe(item, stored(item)),
        after:
          describe(item, effective(item)) + (change.reset ? " (mặc định)" : ""),
        problem: problem(item),
        undo: () => draft.delete(key),
      });
    }
    return list;
  }
  const problems = (group = null) =>
    [...items.values()].filter(
      (item) => (!group || item.view === group) && problem(item),
    );
  const dirty = () => Boolean(data) && changesOf().length > 0;

  // ---- Thành phần chung ----------------------------------------------------------
  // fid: tên để đưa con trỏ về đúng chỗ sau khi vẽ lại.
  function button(label, className, onClick, fid) {
    const node = el("button", className, label);
    node.type = "button";
    if (fid) node.dataset.fid = fid;
    node.addEventListener("click", onClick);
    return node;
  }
  function toggle(label, checked, fid, onChange, disabled = false) {
    const wrap = el("label", "switch toggle");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.disabled = disabled;
    input.dataset.fid = fid;
    input.setAttribute("aria-label", label);
    input.addEventListener("change", () => onChange(input.checked));
    wrap.append(input, el("span"));
    return wrap;
  }
  function selectBox(label, fid, options, value, onChange) {
    const select = el("select", "st-select gc-select");
    select.dataset.fid = fid;
    select.setAttribute("aria-label", label);
    for (const [key, text] of options) {
      const option = el("option", "", text);
      option.value = key;
      select.append(option);
    }
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  }
  function card(title, note, className = "") {
    const box = el("section", `st-card gc-card ${className}`.trim());
    const head = el("div", "st-card-head");
    head.append(el("h3", "", title));
    if (note) head.append(el("p", "muted small-note", note));
    box.append(head);
    return box;
  }
  // Khung một dòng: tên, ô nhập, trạng thái, nút về mặc định và phần giải thích mở khi cần.
  // paint() chạy lại mỗi khi bản nháp đổi, không vẽ lại dòng nên không mất con trỏ.
  function fieldRow(item, control, { label, note, swatch, paint } = {}) {
    const name = label || item.label;
    const row = el("div", "gc-row");
    row.dataset.key = item.key;
    const head = el("div", "gc-label");
    if (swatch) head.append(el("span", `gc-swatch gc-tier-${swatch}`));
    head.append(el("span", "gc-name", name));
    const info = el("div", "gc-info");
    info.id = `gc-info-${item.key}`;
    const range = numeric(item)
      ? `Từ ${number(item.min)} đến ${number(item.max)} · `
      : "";
    const text = note ?? item.note;
    if (text) info.append(el("span", "", text));
    info.append(
      el(
        "span",
        "",
        `${range}Mặc định: ${describe(item, String(item.fallback))}`,
      ),
    );
    const help = button(
      "?",
      "gc-help",
      () => {
        details.has(item.key)
          ? details.delete(item.key)
          : details.add(item.key);
        show();
      },
      `help-${item.key}`,
    );
    help.dataset.tip = "Giải thích";
    help.setAttribute("aria-label", `Giải thích: ${name}`);
    help.setAttribute("aria-controls", info.id);
    const show = () => {
      const open = details.has(item.key);
      info.hidden = !open;
      help.setAttribute("aria-expanded", String(open));
    };
    show();
    head.append(help);

    const wrap = el("div", "gc-control");
    const state = el("span", "gc-state");
    const back = button(
      [icon("rotate-ccw")],
      "gc-reset",
      () => {
        reset(item);
        render();
      },
      `reset-${item.key}`,
    );
    back.dataset.tip = `Về mặc định: ${describe(item, String(item.fallback))}`;
    back.setAttribute("aria-label", `Về mặc định: ${name}`);
    wrap.append(...[control].flat(), state, back);
    const error = el("p", "gc-error");
    error.id = `gc-error-${item.key}`;
    row.append(head, wrap, error, info);
    const update = () => {
      const current = stateOf(item);
      const why = problem(item);
      row.dataset.state = current;
      state.textContent = draft.get(item.key)?.reset
        ? "Chưa lưu · về mặc định"
        : STATES[current];
      back.hidden = !resettable(item);
      error.textContent = why || "";
      error.hidden = !why;
      const input = wrap.querySelector("input.gc-input");
      if (input) {
        input.setAttribute("aria-invalid", String(Boolean(why)));
        if (why) input.setAttribute("aria-describedby", error.id);
        else input.removeAttribute("aria-describedby");
      }
      paint?.();
    };
    update();
    updates.push(update);
    return row;
  }
  function numberRow(item, options = {}) {
    const input = el("input", "st-select gc-input");
    input.type = "text";
    input.inputMode = item.type === "integer" ? "numeric" : "decimal";
    input.autocomplete = "off";
    input.dataset.fid = item.key;
    const change = draft.get(item.key);
    input.value =
      change && !change.reset ? change.value : number(effective(item));
    input.setAttribute("aria-label", options.label || item.label);
    input.addEventListener("input", () => setValue(item, input.value.trim()));
    const unit = el("span", "gc-unit");
    return fieldRow(item, [input, unit], {
      ...options,
      paint: () => (unit.textContent = unitOf(item)),
    });
  }

  // ---- Tiện ích ------------------------------------------------------------------
  const embedPlaces = () => [
    ...cmds.categories.map((category) => ({
      id: category.id,
      name: category.name,
      icon: "folder",
      color: null,
    })),
    ...cmds.channels
      .filter((channel) => channel.kind !== "voice" && channel.kind !== "stage")
      .map((channel) => ({
        id: channel.id,
        name: channel.name,
        icon: icon.channel(channel.kind),
        color: null,
      })),
  ];
  function embedCard() {
    const box = card(
      "Tự đổi link",
      "Bot trả lời tin có link bằng bản xem trước. Lệnh /embed chuyendoi không bị ảnh hưởng.",
    );
    const line = (label, node) => {
      const row = el("div", "gc-row");
      const head = el("div", "gc-label");
      head.append(el("span", "gc-name", label));
      const wrap = el("div", "gc-control");
      wrap.append(node);
      row.append(head, wrap);
      return row;
    };
    box.append(
      line(
        "Bật tự đổi link",
        toggle("Bật tự đổi link", embed.auto, "embed-auto", (on) => {
          embed.auto = on;
          render();
        }),
      ),
    );
    for (const kind of cmds.platforms) {
      const name = PLATFORMS[kind] || kind;
      box.append(
        line(
          name,
          toggle(
            `Tự đổi link ${name}`,
            embed.platforms[kind] !== false,
            `embed-${kind}`,
            (on) => {
              embed.platforms[kind] = on;
              render();
            },
            !embed.auto,
          ),
        ),
      );
    }
    const scope = selectBox(
      "Phạm vi tự đổi link",
      "embed-scope",
      [
        ["all", "Mọi kênh, trừ kênh chọn dưới đây"],
        ["only", "Chỉ các kênh chọn dưới đây"],
      ],
      embed.scope,
      (value) => {
        embed.scope = value;
        render();
      },
    );
    scope.disabled = !embed.auto;
    box.append(line("Phạm vi", scope));
    const places = embedPlaces();
    const chips = kit.chipRow("embed-channels");
    for (const id of embed.channels) {
      const item = places.find((place) => place.id === id);
      if (item)
        chips.append(
          roleChip(item, "kênh", true, () => {
            embed.channels = embed.channels.filter((other) => other !== id);
            render();
          }),
        );
    }
    if (!embed.channels.length)
      chips.append(
        el(
          "span",
          "muted small-note",
          embed.scope === "only"
            ? "Chưa chọn kênh nào: bot sẽ không tự đổi link ở đâu cả."
            : "Chưa chọn kênh nào: áp dụng mọi kênh.",
        ),
      );
    box.append(
      chips,
      rolePicker("embed-channels", "Kênh", {
        roles: places,
        taken: (item) => embed.channels.includes(item.id),
        onChoose: (item) => {
          embed.channels = [...embed.channels, item.id].sort();
          render();
        },
        placeholder: "Tìm kênh hoặc danh mục…",
        ariaLabel: "Thêm kênh cho tự đổi link",
        emptyAll: "Đã chọn tất cả.",
      }),
      el(
        "p",
        "muted small-note",
        "Chọn danh mục là áp dụng cho mọi kênh bên trong, kể cả luồng.",
      ),
    );
    return box;
  }

  // ---- Trò chơi ------------------------------------------------------------------
  const gameItems = (game) =>
    [
      `MAINTENANCE_${game}`,
      `CHANNELS_${game}`,
      `MAX_BET_${game}`,
      `WIN_MULT_${game.toUpperCase()}`,
      ...(GAME_EXTRAS[game] || []),
    ]
      .map((key) => items.get(key))
      .filter(Boolean);
  const paused = (game) => effective(items.get(`MAINTENANCE_${game}`)) === "1";
  function setPaused(game, on) {
    setValue(items.get(`MAINTENANCE_${game}`), on ? "1" : "0");
  }
  function channelControl(item, row) {
    const box = el("div", "gc-channels");
    const ids = idsOf(item);
    const commit = (list) => {
      setValue(item, list.join(","));
      render();
    };
    const place = (id) => {
      const channel = data.channels.find((entry) => entry.id === id);
      return {
        id,
        name: channel?.name || "Kênh đã xóa",
        icon: icon.channel(channel?.kind),
      };
    };
    if (ids.length) {
      const chips = kit.chipRow("game-" + item.key);
      for (const id of ids)
        chips.append(
          roleChip(place(id), "kênh", true, () =>
            commit(ids.filter((other) => other !== id)),
          ),
        );
      box.append(chips);
    }
    if (!(row.single && ids.length))
      box.append(
        rolePicker("add-" + item.key, "Kênh", {
          roles: data.channels.map((channel) => place(channel.id)),
          taken: (channel) => ids.includes(channel.id),
          onChoose: (channel) => commit([...ids, channel.id]),
          placeholder: ids.length
            ? "Thêm kênh…"
            : row.single
              ? "Chọn một kênh…"
              : "Mọi kênh, chọn để giới hạn…",
          ariaLabel: `Thêm kênh cho ${row.label}`,
        }),
      );
    return box;
  }
  function gamePanel(row) {
    const { game } = row;
    const box = el("div", "gc-panel");
    box.id = `gc-panel-${game}`;
    for (const item of gameItems(game)) {
      if (item.key === row.maintenance.key)
        box.append(
          fieldRow(
            item,
            toggle(`Bảo trì ${row.label}`, paused(game), item.key, (on) => {
              setPaused(game, on);
              render();
            }),
            {
              label: "Bảo trì",
              note: "Tạm dừng ván mới; ván đang chơi vẫn chạy tiếp.",
            },
          ),
        );
      else if (item.key === row.channels.key)
        box.append(
          fieldRow(item, channelControl(item, row), {
            label: "Kênh được phép chơi",
            note: row.single
              ? "Game này cần đúng một kênh."
              : "Để trống là cho chơi ở mọi kênh.",
          }),
        );
      else box.append(numberRow(item));
    }
    const all = button(
      `Khôi phục mặc định cho ${row.label}`,
      "ghost small",
      () => {
        gameItems(game).forEach(reset);
        render();
      },
      `reset-game-${game}`,
    );
    updates.push(
      () => (all.disabled = !gameItems(game).some((item) => resettable(item))),
    );
    all.disabled = !gameItems(game).some((item) => resettable(item));
    box.append(all);
    return box;
  }
  function gameTable(rows, selectable) {
    const table = el("table", "gc-table");
    const head = el("tr");
    if (selectable) {
      const cell = el("th", "gc-check");
      const all = el("input");
      all.type = "checkbox";
      all.dataset.fid = "pick-all";
      all.setAttribute("aria-label", "Chọn mọi game đang hiện");
      const count = rows.filter((row) => picked.has(row.game)).length;
      all.checked = rows.length > 0 && count === rows.length;
      all.indeterminate = count > 0 && count < rows.length;
      all.addEventListener("change", () => {
        picked = new Set(all.checked ? rows.map((row) => row.game) : []);
        render();
      });
      cell.append(all);
      head.append(cell);
    }
    for (const label of ["Trò chơi", "Trạng thái", "Kênh"])
      head.append(el("th", "", label));
    const gear = el("th", "gc-gear-cell");
    gear.setAttribute("aria-label", "Cấu hình");
    head.append(gear);
    const thead = el("thead");
    thead.append(head);
    const body = el("tbody");
    for (const row of rows) {
      const { game } = row;
      const open = openGame === game;
      const line = el("tr", open ? "gc-open" : "");
      line.dataset.game = game;
      if (selectable) {
        const cell = el("td", "gc-check");
        const check = el("input");
        check.type = "checkbox";
        check.checked = picked.has(game);
        check.dataset.fid = `pick-${game}`;
        check.setAttribute("aria-label", `Chọn ${row.label}`);
        check.addEventListener("change", () => {
          check.checked ? picked.add(game) : picked.delete(game);
          render();
        });
        cell.append(check);
        line.append(cell);
      }
      const name = el("td", "gc-game-name");
      const glyph = icon(GAME_ICONS[game] || "gamepad-2", "gc-game-icon");
      const mark = el("span", "gc-mark");
      name.append(glyph, el("span", "", row.label), mark);
      const state = el("td");
      const badge = el("span", "gc-badge");
      state.append(badge);
      const places = el("td", "gc-places");
      const gear = button(
        [icon("settings")],
        "gc-gear",
        () => {
          openGame = open ? null : game;
          render();
        },
        `gear-${game}`,
      );
      gear.setAttribute("aria-label", `Cấu hình ${row.label}`);
      gear.dataset.tip = `Cấu hình ${row.label}`;
      gear.setAttribute("aria-expanded", String(open));
      const last = el("td", "gc-gear-cell");
      last.append(gear);
      line.append(name, state, places, last);
      const update = () => {
        const off = paused(game);
        badge.textContent = off ? "Bảo trì" : "Hoạt động";
        badge.classList.toggle("gc-badge-off", off);
        const ids = idsOf(items.get(row.channels.key));
        places.textContent =
          ids.length > 1
            ? `${ids.length} kênh`
            : ids.length
              ? channelName(ids[0])
              : row.single
                ? "Chưa chọn kênh"
                : "Mọi kênh";
        const states = gameItems(game).map(stateOf);
        const worst = ["invalid", "unsaved", "custom"].find((key) =>
          states.includes(key),
        );
        mark.dataset.state = worst || "default";
        mark.title = worst ? STATES[worst] : "";
        mark.textContent =
          worst === "unsaved" || worst === "invalid" ? STATES[worst] : "";
      };
      update();
      updates.push(update);
      body.append(line);
      if (open) {
        const more = el("tr", "gc-more");
        const cell = el("td");
        cell.colSpan = selectable ? 5 : 4;
        cell.append(gamePanel(row));
        more.append(cell);
        body.append(more);
      }
    }
    table.append(thead, body);
    return table;
  }
  function gamesView() {
    const box = card(
      "Danh sách trò chơi",
      "Bấm nút bánh răng để chỉnh bảo trì, kênh, mức cược và phần thưởng riêng của từng game.",
    );
    const tools = el("div", "gc-tools");
    const search = el("input", "st-select gc-game-search");
    search.type = "search";
    search.placeholder = "Tìm game…";
    search.value = gameQuery;
    search.dataset.fid = "game-search";
    search.setAttribute("aria-label", "Tìm game");
    search.addEventListener("input", () => {
      gameQuery = search.value;
      saveUrl(true);
      render();
    });
    tools.append(search);
    const customized = (row) =>
      gameItems(row.game).some((item) => stateOf(item) !== "default");
    const filters = {
      all: ["Tất cả", () => true],
      paused: ["Đang bảo trì", (row) => paused(row.game)],
      custom: ["Đã tùy chỉnh", customized],
    };
    for (const [key, [label, test]] of Object.entries(filters)) {
      const chip = button(
        `${label} (${data.maintenance.filter(test).length})`,
        gameFilter === key ? "chip active" : "chip",
        () => {
          gameFilter = key;
          saveUrl();
          render();
        },
        `filter-${key}`,
      );
      chip.setAttribute("aria-pressed", String(gameFilter === key));
      tools.append(chip);
    }
    box.append(tools);
    const wanted = fold(gameQuery.trim());
    const rows = data.maintenance.filter(
      (row) =>
        fold(row.label).includes(wanted) &&
        // Game đang mở vẫn ở lại dù vừa đổi trạng thái.
        (filters[gameFilter][1](row) || openGame === row.game),
    );
    const chosen = rows.filter((row) => picked.has(row.game));
    if (chosen.length) {
      const bulk = el("div", "gc-bulk");
      const set = (on) => () => {
        for (const row of chosen) setPaused(row.game, on);
        render();
      };
      bulk.append(
        el("strong", "", `Đã chọn ${chosen.length} game`),
        button("Bật bảo trì", "ghost small", set(true), "bulk-on"),
        button("Tắt bảo trì", "ghost small", set(false), "bulk-off"),
        button(
          "Bỏ chọn",
          "ghost small",
          () => {
            picked = new Set();
            render();
          },
          "bulk-clear",
        ),
      );
      box.append(bulk);
    }
    box.append(
      rows.length
        ? gameTable(rows, true)
        : el("p", "empty", "Không có game nào khớp."),
    );
    return [box];
  }

  // ---- Kinh tế -------------------------------------------------------------------
  function economyView() {
    const groups = [
      [
        "Tiền thưởng",
        "Xu khởi đầu và phần thưởng của Vua tiếng Việt, Cờ vua.",
        (key) => !/^(LEVEL_|GAME_)/.test(key),
      ],
      [
        "EXP",
        "EXP nhận sau mỗi ván và EXP cần để lên cấp.",
        (key) => /_EXP_|_XP_/.test(key),
      ],
      [
        "Drop sau ván",
        "Xu rơi ngẫu nhiên khi chơi xong.",
        (key) => /_DROP_/.test(key),
      ],
    ];
    return groups.map(([title, note, test]) => {
      const box = card(title, note);
      for (const item of viewItems("economy"))
        if (test(item.key)) box.append(numberRow(item));
      return box;
    });
  }

  // ---- Gacha ---------------------------------------------------------------------
  // Tỷ lệ thật của từng bậc = trọng số / tổng trọng số.
  function rates() {
    const rows = TIERS.map((tier) => {
      const item = items.get(`GACHA_RATE_${tier}`);
      return { tier, item, weight: parse(item, effective(item)) };
    });
    const ok = rows.every((row) => row.weight !== null);
    const total = rows.reduce((sum, row) => sum + (row.weight || 0), 0);
    return rows.map((row) => ({
      ...row,
      total,
      share: ok && total ? row.weight / total : null,
    }));
  }
  function rateWarnings(rows) {
    if (rows.some((row) => row.share === null)) return [];
    const list = [];
    for (const row of rows)
      if (!row.weight)
        list.push(`Bậc ${row.tier} đang là 0 nên không bao giờ ra.`);
    rows.slice(1).forEach((row, i) => {
      if (row.weight > rows[i].weight)
        list.push(
          `Bậc ${row.tier} (${percent(row.share)}) đang dễ ra hơn bậc thấp hơn là ${rows[i].tier} (${percent(rows[i].share)}).`,
        );
    });
    return list;
  }
  function gachaBar() {
    const wrap = el("div", "gc-odds");
    const update = () => {
      const rows = rates();
      wrap.replaceChildren();
      const summary = rows
        .map(
          (row) =>
            `${row.tier} ${row.share === null ? "?" : percent(row.share)}`,
        )
        .join(", ");
      const bar = el("div", "gc-odds-bar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `Xác suất thật: ${summary}`);
      const legend = el("ul", "gc-odds-legend");
      for (const row of rows) {
        if (row.share) {
          const part = el("span", `gc-tier-${row.tier}`);
          part.style.flexGrow = String(row.share * 1000);
          part.title = `${row.tier}: ${percent(row.share)}`;
          bar.append(part);
        }
        const entry = el("li");
        entry.append(
          el("span", `gc-swatch gc-tier-${row.tier}`),
          el("span", "", row.tier),
          el("strong", "", row.share === null ? "–" : percent(row.share)),
        );
        legend.append(entry);
      }
      const total = rows[0].total;
      wrap.append(
        bar,
        legend,
        el(
          "p",
          "muted small-note",
          `Tổng trọng số: ${number(total)}. ${
            Math.abs(total - 100) < 1e-9
              ? "Tổng đang đúng 100 nên trọng số trùng với phần trăm."
              : "Bot chia theo tổng này nên trọng số không phải là phần trăm."
          }`,
        ),
      );
      for (const text of rateWarnings(rows))
        wrap.append(el("p", "gc-warning", [icon("triangle-alert"), text]));
    };
    update();
    updates.push(update);
    return wrap;
  }
  function gachaView() {
    const box = card(
      "Tỷ lệ vật phẩm",
      "Thanh dưới là xác suất thật của mỗi lượt quay, chưa tính bảo hiểm, vé và buff may mắn.",
    );
    box.append(gachaBar());
    for (const { item, tier } of rates())
      box.append(numberRow(item, { swatch: tier }));
    const all = button(
      "Khôi phục tỷ lệ mặc định",
      "ghost small",
      () => {
        viewItems("gacha").forEach(reset);
        render();
      },
      "reset-gacha",
    );
    const update = () => (all.disabled = !viewItems("gacha").some(resettable));
    update();
    updates.push(update);
    box.append(all);
    return [box, pityCard()];
  }
  function pityCard() {
    const box = card(
      "Bảo hiểm",
      "Cố định trong bot, không chỉnh ở đây. Quay đủ số lượt mà chưa ra thì chắc chắn ra bậc đó hoặc cao hơn.",
    );
    const list = el("ul", "gc-pity");
    for (const [tier, turns] of Object.entries(data.pity)) {
      const row = el("li");
      row.append(
        el("span", `gc-swatch gc-tier-${tier}`),
        el("span", "", `Bậc ${tier}`),
        el("strong", "", `${turns} lượt`),
      );
      list.append(row);
    }
    box.append(list);
    return box;
  }

  // ---- Chatbot AI ----------------------------------------------------------------
  const chatbotItem = (key) => items.get(key);
  function modelInput(part) {
    const item = chatbotItem("OPENAI_MODEL");
    const main = part === "main";
    const input = el("input", "st-select gc-input gc-wide");
    input.type = "text";
    input.maxLength = main ? 120 : 170;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.dataset.fid = `model-${part}`;
    const label = main ? "Model chính" : "Model dự phòng";
    input.setAttribute("aria-label", label);
    const [first, ...rest] = modelList(effective(item));
    input.value = main ? first : rest.join(", ");
    input.placeholder = main
      ? data.chatbot.status.defaultModels[
          effective(chatbotItem("CHATBOT_PROVIDER"))
        ] || "Bắt buộc với OpenRouter"
      : "Không có";
    input.addEventListener("input", () => {
      const list = modelList(effective(item));
      const typed = modelList(input.value).filter(Boolean);
      const next = main
        ? [input.value.trim().replaceAll(",", ""), ...list.slice(1)]
        : [list[0], ...typed];
      while (next.length > 1 && !next.at(-1)) next.pop();
      const text = next.join(",");
      // Bỏ qua khác biệt khoảng trắng so với giá trị đã lưu.
      setValue(
        item,
        text === modelList(stored(item)).join(",") ? stored(item) : text,
      );
    });
    return fieldRow(item, input, {
      label,
      note: main
        ? "Để trống là dùng model mặc định của nhà cung cấp."
        : "Dùng lần lượt khi model chính lỗi hoặc hết lượt; cách nhau bằng dấu phẩy.",
    });
  }
  const TEST_REASONS = {
    timeout: "không trả lời trong 15 giây",
    network: "không kết nối được tới nhà cung cấp",
    key: "khóa API sai hoặc không có quyền",
    model: "không có model này",
    credit: "tài khoản AI hết tiền",
    limit: "đang bị giới hạn lượt gọi",
    server: "nhà cung cấp đang lỗi",
    rejected: "nhà cung cấp từ chối yêu cầu",
  };
  async function runTest() {
    aiTest = { busy: true };
    render();
    try {
      aiTest = await api("/game-config/test-ai", {
        method: "POST",
        body: "{}",
      });
    } catch (error) {
      aiTest = { error: error.message };
    }
    render();
  }
  function connectionCard() {
    const { status: info } = data.chatbot;
    const box = card(
      "Kết nối AI",
      "Khóa API đặt trong .env (OPENAI_API_KEY), không hiện và không sửa được ở đây.",
    );
    const state = el("ul", "gc-status");
    const line = (text, ok) =>
      state.append(
        el("li", ok ? "gc-ok" : "gc-bad", [icon(ok ? "check" : "x"), text]),
      );
    line(
      info.keyConfigured ? "Đã có khóa API" : "Chưa có khóa API",
      info.keyConfigured,
    );
    line(
      info.ready
        ? `Đang dùng: ${info.models.join(" → ")}`
        : "Chưa chạy được: cần khóa API và một model",
      info.ready,
    );
    if (info.baseUrlOverride)
      state.append(
        el("li", "", "Địa chỉ API đang lấy từ OPENAI_BASE_URL trong .env."),
      );
    const test = button(
      "Kiểm tra kết nối AI",
      "ghost small",
      runTest,
      "test-ai",
    );
    const hint = el("span", "muted small-note");
    const update = () => {
      const pending = changesOf("chatbot").length > 0;
      test.disabled = Boolean(aiTest?.busy) || !info.ready || pending;
      hint.textContent = pending
        ? "Lưu thay đổi trước rồi kiểm tra."
        : "Gửi một câu thật ngắn tới từng model đã lưu, không trừ lượt của ai.";
    };
    update();
    updates.push(update);
    const line2 = el("div", "gc-test");
    line2.append(test, hint);
    const result = el("div", "gc-test-result");
    result.setAttribute("aria-live", "polite");
    if (aiTest?.busy) result.append(el("p", "muted", "Đang kiểm tra…"));
    if (aiTest?.error) result.append(el("p", "gc-error", aiTest.error));
    for (const row of aiTest?.results || [])
      result.append(
        el("p", row.ok ? "gc-ok" : "gc-bad", [
          icon(row.ok ? "check" : "x"),
          row.ok
            ? `${row.model}: hoạt động, trả lời sau ${number(Math.round(row.ms / 100) / 10)} giây`
            : `${row.model}: ${TEST_REASONS[row.reason] || "lỗi"}${row.status ? ` (mã ${row.status})` : ""}`,
        ]),
      );
    box.append(state, line2, result, providerRow());
    box.append(modelInput("main"), modelInput("backup"));
    return box;
  }
  function providerRow() {
    const item = chatbotItem("CHATBOT_PROVIDER");
    return fieldRow(
      item,
      selectBox(
        item.label,
        item.key,
        item.choices.map((value) => [value, PROVIDERS[value] || value]),
        effective(item),
        (value) => {
          setValue(item, value);
          render();
        },
      ),
      { note: "Khóa API phải là của nhà cung cấp này." },
    );
  }
  function searchRow() {
    const item = chatbotItem("CHATBOT_GOOGLE_SEARCH");
    return fieldRow(
      item,
      toggle(item.label, effective(item) === "1", item.key, (on) => {
        setValue(item, on ? "1" : "0");
        render();
      }),
      {
        note: "Cho AI tra Google khi trả lời. Chỉ chạy với Google Gemini và khi không đặt OPENAI_BASE_URL; có thể phát sinh phí tìm kiếm.",
      },
    );
  }
  function chatChannelRow() {
    const item = chatbotItem("CHATBOT_CHANNEL");
    const current = effective(item);
    const options = [
      ["", "Mọi kênh"],
      ...data.channels.map((channel) => [channel.id, "#" + channel.name]),
    ];
    if (current && !options.some(([id]) => id === current))
      options.push([current, "Kênh đã xóa"]);
    return fieldRow(
      item,
      selectBox(item.label, item.key, options, current, (value) => {
        setValue(item, value);
        render();
      }),
      { note: "Chỉ cho hỏi chatbot ở kênh này." },
    );
  }
  // Server khác dùng chung khóa AI của chủ bot: chỉ chủ bot thấy thẻ này. Lưu ngay từng server.
  async function saveAccess(server, patch) {
    if (busy) return;
    busy = true;
    try {
      const { servers } = await api("/chatbot-access", {
        method: "POST",
        body: JSON.stringify({
          guildId: server.id,
          enabled: server.enabled,
          daily: server.daily,
          monthly: server.monthly,
          ...patch,
        }),
      });
      data.chatbotServers = servers;
      status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      render();
    }
  }
  function serversCard() {
    const box = card(
      "Server dùng chung khóa AI của bạn",
      "Chỉ chủ bot thấy mục này. Server không bật thì chatbot tắt. Server được bật dùng model của server chính, chạm trần thì nghỉ tới ngày hoặc tháng sau.",
    );
    const others = data.chatbotServers.filter((server) => !server.home);
    if (others.length === data.chatbotServers.length)
      box.append(
        el(
          "p",
          "gc-error",
          "Bot chưa nhận ra server chính. Kiểm tra GUILD_ID trong .env rồi khởi động lại bot.",
        ),
      );
    if (!others.length)
      box.append(el("p", "muted", "Bot chưa ở server nào khác."));
    for (const server of others) {
      const row = el("div", "gc-row");
      const head = el("div", "gc-label");
      head.append(el("span", "gc-name", server.name));
      const control = el("div", "gc-control");
      control.append(
        toggle(
          `Cho ${server.name} dùng chatbot`,
          server.enabled,
          `access-${server.id}`,
          (enabled) => saveAccess(server, { enabled }),
        ),
      );
      if (server.enabled)
        for (const [key, unit, used] of [
          ["daily", "ngày", server.used.day],
          ["monthly", "tháng", server.used.month],
        ]) {
          const input = el("input", "st-select gc-input");
          input.type = "text";
          input.inputMode = "numeric";
          input.autocomplete = "off";
          input.value = number(server[key]);
          input.dataset.fid = `access-${key}-${server.id}`;
          input.setAttribute(
            "aria-label",
            `Trần lượt mỗi ${unit} của ${server.name}`,
          );
          input.addEventListener("change", () =>
            saveAccess(server, {
              [key]: Number(input.value.replace(/[.\s]/g, "")),
            }),
          );
          const cap = el("span", "gc-cap");
          cap.append(
            input,
            el("span", "gc-unit", `lượt/${unit}, đã dùng ${number(used)}`),
          );
          control.append(cap);
        }
      row.append(head, control);
      box.append(row);
    }
    return box;
  }
  // Server không phải server chính: chưa bật thì chỉ có thông báo, đã bật thì xem được trần.
  function sharedView({ level, daily, monthly, used }) {
    if (level === "off")
      return card(
        "Chatbot chưa được bật",
        "Server này chưa được phép dùng khóa AI của bot. Liên hệ chủ bot để được bật.",
      );
    const box = card(
      "Lượt của server",
      "Server đang dùng khóa AI của chủ bot, nên model và các trần này do chủ bot đặt.",
    );
    const list = el("ul", "gc-status");
    for (const [label, count, max] of [
      ["Hôm nay", used.day, daily],
      ["Tháng này", used.month, monthly],
    ])
      list.append(
        el("li", "", `${label}: ${number(count)}/${number(max)} lượt`),
      );
    box.append(list);
    return box;
  }
  function chatbotView() {
    const owner = data.chatbotServers ? [serversCard()] : [];
    const { access } = data.chatbot;
    if (access.level === "off") return [sharedView(access), ...owner];
    const shared = access.level === "shared";
    const limits = card(
      "Giới hạn sử dụng",
      "Kiểm soát chi phí và độ dài câu trả lời.",
    );
    for (const key of [
      "CHATBOT_DAILY_LIMIT",
      "CHATBOT_MAX_TOKENS",
      "CHATBOT_RETRY_DELAY_MS",
    ])
      if (chatbotItem(key))
        limits.append(
          numberRow(
            chatbotItem(key),
            key === "CHATBOT_DAILY_LIMIT"
              ? { label: "Lượt mỗi người mỗi ngày" }
              : {},
          ),
        );
    const features = card(
      "Tính năng",
      "Phong cách trả lời và kiến thức về server chỉnh bằng lệnh /chatbot.",
    );
    if (!shared) features.append(searchRow());
    features.append(chatChannelRow());
    return [
      shared ? sharedView(access) : connectionCard(),
      limits,
      features,
      ...owner,
    ];
  }

  // ---- Tìm cấu hình --------------------------------------------------------------
  // Mọi từ gõ vào phải là đầu của một từ trong tên, để "ai" không ra "tài".
  function matcher(text) {
    const wanted = fold(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    return (haystack) => {
      const words = fold(haystack).split(/[^\p{L}\p{N}]+/u);
      return wanted.every((part) =>
        words.some((word) => word.startsWith(part)),
      );
    };
  }
  function rowFor(item) {
    if (item.key === "CHATBOT_PROVIDER") return [providerRow()];
    if (item.key === "OPENAI_MODEL")
      return [modelInput("main"), modelInput("backup")];
    if (item.key === "CHATBOT_GOOGLE_SEARCH") return [searchRow()];
    if (item.key === "CHATBOT_CHANNEL") return [chatChannelRow()];
    return [numberRow(item, { label: item.name })];
  }
  function searchView() {
    const test = matcher(query);
    const sections = [];
    for (const [key, glyph, label] of VIEWS) {
      const nodes = [];
      if (key === "utilities") {
        if (
          test(
            "tiện ích tự đổi link embed kênh " +
              Object.values(PLATFORMS).join(" "),
          )
        )
          nodes.push(embedCard());
      } else {
        const box = card([icon(glyph), label]);
        const games =
          key === "games"
            ? data.maintenance.filter((row) =>
                test(`trò chơi game bảo trì kênh ${row.label}`),
              )
            : [];
        if (games.length) box.append(gameTable(games, false));
        const found = viewItems(key).filter(
          (item) =>
            !/^(MAINTENANCE|CHANNELS)_/.test(item.key) &&
            // Đang hiện trong bảng của game vừa mở thì không lặp lại.
            !(
              games.some((row) => row.game === openGame) &&
              gameItems(openGame).includes(item)
            ) &&
            test(`${item.name} ${item.alias} ${label}`),
        );
        for (const item of found) box.append(...rowFor(item));
        if (key === "gacha" && test("bảo hiểm gacha pity")) {
          if (found.length) nodes.push(box);
          nodes.push(pityCard());
        } else if (games.length || found.length) nodes.push(box);
      }
      sections.push(...nodes);
    }
    if (!sections.length)
      sections.push(
        el("p", "empty", `Không có cấu hình nào khớp “${query.trim()}”.`),
      );
    return sections;
  }

  // ---- Lưu -----------------------------------------------------------------------
  // group: chỉ lưu một tab; bỏ trống là lưu tất cả.
  async function save(group = null) {
    if (busy || !changesOf(group).length || problems(group).length) return;
    busy = true;
    refresh();
    try {
      const sent = [...draft].filter(
        ([key]) => !group || items.get(key).view === group,
      );
      if (sent.length) {
        data = await api("/game-config", {
          method: "POST",
          body: JSON.stringify({
            changes: sent.map(([key, change]) => {
              if (change.reset) return { key, reset: true };
              const item = items.get(key);
              return {
                key,
                value: numeric(item)
                  ? String(parse(item, change.value))
                  : change.value,
              };
            }),
          }),
        });
        index();
        // Giữ lại mục vừa sửa tiếp trong lúc chờ lưu.
        for (const [key, change] of sent)
          if (draft.get(key) === change) draft.delete(key);
        if (sent.some(([key]) => items.get(key).view === "chatbot"))
          aiTest = null;
      }
      if ((!group || group === "utilities") && embedChanges().length)
        loadEmbed(
          await api("/commands", {
            method: "POST",
            body: JSON.stringify({ embed }),
          }),
        );
      status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      render();
      if (shell.dialog.open) renderReview();
    }
  }
  function undoAll() {
    draft = new Map();
    embed = JSON.parse(JSON.stringify(cmds.embed));
    render();
  }
  function loadEmbed(next) {
    cmds = next;
    embed = JSON.parse(JSON.stringify(next.embed));
  }
  function renderReview() {
    const { dialog } = shell;
    const list = changesOf();
    if (!list.length) return dialog.close();
    const body = dialog.querySelector(".gc-review");
    body.replaceChildren();
    for (const [key, glyph, label] of VIEWS) {
      const rows = list.filter((row) => row.view === key);
      if (!rows.length) continue;
      const head = el("div", "gc-review-head");
      head.append(el("h4", "", [icon(glyph), label]));
      const only = button(
        `Lưu tab ${label}`,
        "ghost small",
        () => save(key),
        `save-${key}`,
      );
      only.disabled = busy || problems(key).length > 0;
      head.append(only);
      const table = el("table", "gc-diff");
      const top = el("tr");
      for (const text of ["Mục", "Đang dùng", "Giá trị mới", ""])
        top.append(el("th", "", text));
      const thead = el("thead");
      thead.append(top);
      const tbody = el("tbody");
      for (const row of rows) {
        const line = el("tr");
        const undo = button("Bỏ", "gc-undo", () => {
          row.undo();
          render();
          renderReview();
        });
        undo.setAttribute("aria-label", `Bỏ thay đổi: ${row.name}`);
        const last = el("td");
        last.append(undo);
        const after = el("td", "gc-new", row.after);
        if (row.problem) after.append(el("p", "gc-error", row.problem));
        line.append(
          el("td", "", row.name),
          el("td", "gc-old", row.before),
          after,
          last,
        );
        tbody.append(line);
      }
      table.append(thead, tbody);
      body.append(head, table);
    }
    dialog.querySelector(".primary").disabled = busy || problems().length > 0;
  }

  // ---- Khung trang ---------------------------------------------------------------
  function openView(next, { replace = false } = {}) {
    view = next;
    query = "";
    if (shell) shell.search.value = "";
    setPath(view, replace);
    saveUrl(true);
    render();
  }
  function build() {
    const host = $("gameconfig-body");
    host.replaceChildren();
    const search = el("input", "gc-search");
    search.type = "search";
    search.id = "gc-search";
    search.placeholder = "Tìm cấu hình… (phím /)";
    search.setAttribute("aria-label", "Tìm cấu hình");
    search.autocomplete = "off";
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      saveUrl(true);
      render();
    });
    search.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !query) return;
      event.preventDefault();
      search.value = query = "";
      saveUrl(true);
      render();
    });
    const tabs = el("div", "filters gc-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Nhóm cấu hình");
    VIEWS.forEach(([key, glyph, label], position) => {
      const tab = button("", "chip", () => openView(key));
      tab.id = `gc-tab-${key}`;
      tab.dataset.view = key;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "gc-content");
      tab.append(icon(glyph), el("span", "", label), el("span", "gc-count"));
      tab.addEventListener("keydown", (event) => {
        const last = VIEWS.length - 1;
        const next = {
          ArrowRight: position === last ? 0 : position + 1,
          ArrowLeft: position ? position - 1 : last,
          Home: 0,
          End: last,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        openView(VIEWS[next][0]);
        tabs.children[next].focus();
      });
      tabs.append(tab);
    });
    kit.glide(tabs);
    const content = el("div", "gc-content");
    content.id = "gc-content";
    content.setAttribute("role", "tabpanel");

    const bar = el("div", "savebar gc-savebar");
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Thay đổi chưa lưu");
    bar.hidden = true;
    const text = el("span", "gc-dirty");
    text.setAttribute("aria-live", "polite");
    const actions = el("div", "actions");
    const undo = button("Hoàn tác", "ghost", undoAll);
    const review = button("Xem thay đổi", "ghost", () => {
      renderReview();
      dialog.showModal();
    });
    const saveAll = button("Lưu cấu hình", "primary", () => save());
    actions.append(undo, review, saveAll);
    bar.append(text, actions);

    const dialog = el("dialog", "gc-dialog");
    dialog.setAttribute("aria-label", "Thay đổi chưa lưu");
    const foot = el("div", "actions");
    foot.append(
      button("Đóng", "ghost", () => dialog.close()),
      button("Lưu tất cả", "primary", () => save()),
    );
    dialog.append(
      el("h3", "", "Thay đổi chưa lưu"),
      el("div", "gc-review"),
      foot,
    );
    host.append(search, tabs, content, bar, dialog);
    shell = { search, tabs, content, bar, text, undo, saveAll, dialog };
  }
  // Cập nhật tại chỗ sau mỗi phím gõ: trạng thái dòng, số trên tab, thanh lưu.
  function refresh() {
    if (!shell || !data) return;
    for (const update of updates) update();
    const count = changesOf().length;
    const bad = problems().length;
    for (const tab of shell.tabs.children) {
      const changed = changesOf(tab.dataset.view).length;
      const mark = tab.querySelector(".gc-count");
      mark.textContent = changed || "";
      mark.hidden = !changed;
      mark.title = `${changed} thay đổi chưa lưu`;
    }
    shell.bar.hidden = !count;
    shell.text.textContent =
      `Có ${count} thay đổi chưa lưu` +
      (bad ? ` · ${bad} giá trị không hợp lệ` : "");
    shell.text.classList.toggle("gc-bad", bad > 0);
    shell.undo.disabled = busy;
    shell.saveAll.disabled = busy || bad > 0;
    shell.saveAll.setAttribute("aria-busy", String(busy));
  }
  function render() {
    if (!data || !cmds) return;
    if (!shell) build();
    const active = document.activeElement;
    const fid = shell.content.contains(active) ? active.dataset.fid : null;
    const caret =
      fid && active.type !== "checkbox" ? active.selectionStart : null;
    updates = [];
    const searching = Boolean(query.trim());
    const nodes = searching
      ? searchView()
      : {
          utilities: () => [embedCard()],
          games: gamesView,
          economy: economyView,
          gacha: gachaView,
          chatbot: chatbotView,
        }[view]();
    shell.content.replaceChildren(...nodes);
    for (const tab of shell.tabs.children) {
      const on = !searching && tab.dataset.view === view;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = tab.dataset.view === view ? 0 : -1;
    }
    shell.content.setAttribute("aria-labelledby", `gc-tab-${view}`);
    if (fid) {
      const next = shell.content.querySelector(`[data-fid="${fid}"]`);
      next?.focus({ preventScroll: true });
      if (caret !== null && next?.setSelectionRange)
        next.setSelectionRange(caret, caret);
    }
    refresh();
  }
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "/" ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !shell ||
      $("commands-panel").hidden ||
      shell.dialog.open ||
      event.target.closest?.("input, textarea, select")
    )
      return;
    event.preventDefault();
    shell.search.focus();
    shell.search.select();
  });

  return {
    async show(sub) {
      if (VIEW_LABEL[sub]) view = sub;
      const asked = link.read(BASE, { status: /^(all|paused|custom)$/ });
      if (asked) {
        query = asked.q;
        if (shell) shell.search.value = query;
        if (view === "games") {
          gameQuery = asked.game;
          gameFilter = asked.status;
        }
      }
      setPath(view, true);
      saveUrl(true);
      if (!data) {
        const [config, commands] = await Promise.all([
          api("/game-config"),
          api("/commands"),
        ]);
        data = config;
        index();
        loadEmbed(commands);
      }
      render();
    },
    dirty,
    reset() {
      data = cmds = embed = shell = aiTest = null;
      draft = new Map();
      items = new Map();
      picked = new Set();
      updates = [];
      query = gameQuery = "";
      $("gameconfig-body")?.replaceChildren();
    },
  };
};
