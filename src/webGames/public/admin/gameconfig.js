"use strict";

// Cấu hình game trong tab "Cấu hình lệnh": bảo trì & kênh, giới hạn cược & hệ số thắng, thưởng/EXP/drop/Gacha.
// Dùng chung dịch vụ với lệnh /game nên chỉnh ở đâu cũng được. app.js gọi window.AdminGameConfig(kit).
window.AdminGameConfig = (kit) => {
  const { $, el, api, status } = kit;
  let data = null;
  // key → { value: string } | { reset: true }; chỉ chứa mục đang khác giá trị đã lưu.
  let draft = new Map();
  let busy = false;
  let saveButton = null;
  let counter = null;

  const number = (n) => Number(n).toLocaleString("vi-VN");
  const stored = (item) => String(item.value);
  const effective = (item) => {
    const change = draft.get(item.key);
    if (!change) return stored(item);
    return change.reset ? String(item.fallback) : change.value;
  };
  const parse = (item, text) => {
    const value = Number(String(text).trim().replace(",", "."));
    if (!String(text).trim() || !Number.isFinite(value)) return null;
    if (item.type === "integer" && !Number.isSafeInteger(value)) return null;
    return value < item.min || value > item.max ? null : value;
  };
  const valid = (item, text) => {
    if (item.type !== "string") return parse(item, text) !== null;
    if (item.choices) return item.choices.includes(text);
    return !item.pattern || new RegExp(item.pattern).test(text);
  };

  function setValue(item, text) {
    if (text === stored(item)) draft.delete(item.key);
    else draft.set(item.key, { value: text });
    refresh();
  }
  function reset(item) {
    if (item.customized) draft.set(item.key, { reset: true });
    else draft.delete(item.key);
  }
  const dirty = () => draft.size > 0;
  const allItems = () => {
    const list = [];
    for (const row of data?.maintenance || [])
      list.push(row.maintenance, row.channels);
    if (data) {
      for (const row of data.limits.bets) list.push(row.item);
      for (const row of data.limits.wins) list.push(row.item);
      list.push(data.limits.ante);
      for (const section of data.rewards) list.push(...section.items);
      list.push(...data.chatbot.items);
    }
    return list;
  };
  const invalidItems = () =>
    allItems().filter((item) => {
      const change = draft.get(item.key);
      if (!change || change.reset || item.key.startsWith("CHANNELS_"))
        return false;
      return !valid(item, change.value);
    });
  function refresh() {
    if (counter)
      counter.textContent = draft.size
        ? `${draft.size} thay đổi chưa lưu`
        : "Chưa có thay đổi";
    const bad = invalidItems().length;
    if (saveButton) {
      saveButton.disabled = busy || !draft.size || bad > 0;
      saveButton.title = bad ? "Có ô nhập giá trị chưa hợp lệ." : "";
    }
    document.querySelectorAll("#gameconfig-body [data-key]").forEach((row) => {
      const item = allItems().find((x) => x.key === row.dataset.key);
      if (!item) return;
      row.classList.toggle("gc-changed", draft.has(item.key));
      const input = row.querySelector("input.gc-input");
      if (input)
        input.classList.toggle(
          "gc-invalid",
          !draft.get(item.key)?.reset &&
            draft.has(item.key) &&
            !valid(item, draft.get(item.key).value),
        );
    });
  }

  // ---- Ô nhập --------------------------------------------------------------------
  function resetButton(item, onReset) {
    const button = el("button", "gc-reset", "↩");
    button.type = "button";
    button.title = `Khôi phục mặc định (${item.fallback})`;
    button.setAttribute("aria-label", `Khôi phục mặc định: ${item.label}`);
    button.hidden = !item.customized && !draft.has(item.key);
    button.disabled = !item.customized && !draft.has(item.key);
    button.addEventListener("click", () => {
      onReset();
      render();
    });
    return button;
  }
  function suffixOf(item, text) {
    const value = Number(String(text).replace(",", "."));
    if (!Number.isFinite(value)) return "";
    if (
      item.key.endsWith("_DROP_CHANCE") ||
      item.key === "HARD_QUESTION_CHANCE"
    )
      return `= ${(value * 100).toFixed(2).replace(/\.?0+$/, "")}%`;
    if (item.key === "HARD_QUESTION_DURATION_SECONDS") return "giây";
    if (item.key.startsWith("GACHA_RATE_")) {
      const total = data.rewards
        .flatMap((section) => section.items)
        .filter((x) => x.key.startsWith("GACHA_RATE_"))
        .reduce(
          (sum, x) => sum + (Number(effective(x).replace(",", ".")) || 0),
          0,
        );
      return total ? `≈ ${((value / total) * 100).toFixed(1)}%` : "";
    }
    return "";
  }
  function numberField(item) {
    const row = el("div", "gc-row");
    row.dataset.key = item.key;
    const label = el("div", "gc-label");
    label.append(el("span", "gc-name", item.label));
    label.append(el("span", "gc-note", item.note));
    const control = el("div", "gc-control");
    const input = el("input", "st-select gc-input");
    input.type = "text";
    input.inputMode = "decimal";
    input.value = effective(item);
    input.setAttribute("aria-label", item.label);
    const suffix = el("span", "gc-suffix", suffixOf(item, input.value));
    input.addEventListener("input", () => {
      setValue(item, input.value.trim());
      suffix.textContent = suffixOf(item, input.value);
      if (item.key.startsWith("GACHA_RATE_")) updateGachaSuffixes();
    });
    const hint = el(
      "span",
      "gc-hint",
      `${number(item.min)}–${number(item.max)} · mặc định ${item.fallback}`,
    );
    control.append(
      input,
      suffix,
      resetButton(item, () => reset(item)),
    );
    row.append(label, control, hint);
    if (draft.get(item.key)?.reset)
      row.append(
        el("span", "gc-hint gc-pending", "Sẽ khôi phục mặc định khi lưu"),
      );
    return row;
  }
  function updateGachaSuffixes() {
    for (const row of document.querySelectorAll(
      "#gameconfig-body [data-key^=GACHA_RATE_]",
    )) {
      const item = allItems().find((x) => x.key === row.dataset.key);
      const input = row.querySelector("input.gc-input");
      const suffix = row.querySelector(".gc-suffix");
      if (item && input && suffix)
        suffix.textContent = suffixOf(item, input.value);
    }
  }

  // ---- Bảo trì & kênh ------------------------------------------------------------
  function channelPicker(row) {
    const item = row.channels;
    const box = el("div", "gc-channels");
    const ids = draft.has(item.key)
      ? draft.get(item.key).reset
        ? []
        : draft.get(item.key).value
          ? draft.get(item.key).value.split(",")
          : []
      : item.ids;
    const names = new Map(data.channels.map((c) => [c.id, c.name]));
    const commit = (list) => {
      const text = list.join(",");
      if (text === item.ids.join(",")) draft.delete(item.key);
      else draft.set(item.key, { value: text });
      render();
    };
    for (const id of ids) {
      const chip = el("span", "gc-chip");
      chip.append(
        el("span", "", names.has(id) ? "# " + names.get(id) : "Kênh đã xóa"),
      );
      const remove = el("button", "gc-chip-x", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", "Gỡ kênh");
      remove.addEventListener("click", () =>
        commit(ids.filter((x) => x !== id)),
      );
      chip.append(remove);
      box.append(chip);
    }
    if (!(row.single && ids.length)) {
      const select = el("select", "st-select gc-add");
      select.setAttribute("aria-label", `Thêm kênh cho ${row.label}`);
      const none = el(
        "option",
        "",
        ids.length ? "Thêm kênh…" : "Mọi kênh (chưa giới hạn)",
      );
      none.value = "";
      select.append(none);
      for (const channel of data.channels) {
        if (ids.includes(channel.id)) continue;
        const option = el("option", "", "# " + channel.name);
        option.value = channel.id;
        select.append(option);
      }
      select.addEventListener("change", () => {
        if (select.value) commit([...ids, select.value]);
      });
      box.append(select);
    }
    return box;
  }
  function maintenanceCard() {
    const box = el("section", "st-card gc-card");
    const head = el("div", "st-card-head");
    head.append(
      el("h3", "", "Bảo trì & kênh trò chơi"),
      el(
        "p",
        "muted",
        "Bảo trì tạm dừng ván mới của game. Kênh: chỉ cho chơi ở các kênh đã chọn; để trống là cho phép mọi kênh (Vua tiếng Việt cần đúng một kênh).",
      ),
    );
    box.append(head);
    for (const row of data.maintenance) {
      const line = el("div", "gc-game");
      line.dataset.key = row.maintenance.key;
      line.append(el("span", "gc-game-name", row.label));
      const toggle = el("label", "bo-toggle");
      const input = el("input");
      input.type = "checkbox";
      input.checked = effective(row.maintenance) === "1";
      input.addEventListener("change", () => {
        setValue(row.maintenance, input.checked ? "1" : "0");
      });
      toggle.append(input, el("span", "", "Đang bảo trì"));
      const picker = el("div", "gc-picker");
      picker.dataset.key = row.channels.key;
      picker.append(channelPicker(row));
      line.append(toggle, picker);
      box.append(line);
    }
    return box;
  }

  // ---- Giới hạn cược & hệ số thắng ------------------------------------------------
  function limitsCard() {
    const box = el("section", "st-card gc-card");
    const head = el("div", "st-card-head");
    head.append(
      el("h3", "", "Giới hạn cược & hệ số thắng"),
      el(
        "p",
        "muted",
        "Hệ số thắng = tiền nhận về / tiền cược (2 = lãi bằng tiền cược). Áp dụng cho ván mới trong server này.",
      ),
    );
    box.append(head);
    box.append(el("h4", "gc-sub", "Cược tối đa mỗi ván (xu)"));
    for (const row of data.limits.bets)
      box.append(numberField({ ...row.item, label: row.label, note: "" }));
    box.append(el("h4", "gc-sub", "Hệ số thắng"));
    for (const row of data.limits.wins)
      box.append(numberField({ ...row.item, label: row.label }));
    box.append(el("h4", "gc-sub", "Poker"));
    box.append(numberField(data.limits.ante));
    return box;
  }

  // ---- Thưởng / EXP / drop / Gacha -----------------------------------------------
  function rewardsCard() {
    const box = el("section", "st-card gc-card");
    const head = el("div", "st-card-head");
    head.append(
      el("h3", "", "Phần thưởng, EXP, drop & Gacha"),
      el(
        "p",
        "muted",
        "Các giá trị này áp dụng ngay cho server; ô để mặc định sẽ theo cấu hình hệ thống (.env).",
      ),
    );
    box.append(head);
    for (const section of data.rewards) {
      box.append(el("h4", "gc-sub", section.title));
      for (const item of section.items) box.append(numberField(item));
    }
    return box;
  }

  // ---- Chatbot ---------------------------------------------------------------------
  const PROVIDER_NAMES = {
    openai: "OpenAI",
    gemini: "Google Gemini",
    openrouter: "OpenRouter",
  };
  function itemRow(item, control, hint) {
    const row = el("div", "gc-row");
    row.dataset.key = item.key;
    const label = el("div", "gc-label");
    label.append(el("span", "gc-name", item.label));
    if (item.note) label.append(el("span", "gc-note", item.note));
    const wrap = el("div", "gc-control");
    wrap.append(
      control,
      resetButton(item, () => reset(item)),
    );
    row.append(label, wrap);
    if (hint) row.append(el("span", "gc-hint", hint));
    if (draft.get(item.key)?.reset)
      row.append(
        el("span", "gc-hint gc-pending", "Sẽ khôi phục mặc định khi lưu"),
      );
    return row;
  }
  function chatbotCard() {
    const box = el("section", "st-card gc-card");
    const head = el("div", "st-card-head");
    head.append(
      el("h3", "", "Chatbot"),
      el(
        "p",
        "muted",
        "Cấu hình riêng cho server này. Khóa API đặt ở .env (OPENAI_API_KEY), không hiện và không sửa được ở đây.",
      ),
    );
    box.append(head);
    const { status: info, items } = data.chatbot;
    const by = Object.fromEntries(items.map((item) => [item.key, item]));
    const state = el("ul", "gc-status");
    const line = (text, ok) =>
      state.append(el("li", ok === false ? "gc-bad" : "", text));
    line(
      info.keyConfigured
        ? "Khóa API: đã cấu hình"
        : "Khóa API: chưa có (đặt OPENAI_API_KEY trong .env)",
      info.keyConfigured,
    );
    line(
      info.ready
        ? `Sẵn sàng · model: ${info.models.join(" → ")}`
        : "Chưa sẵn sàng: cần khóa API và một model",
      info.ready,
    );
    if (info.baseUrlOverride)
      line("Đang dùng OPENAI_BASE_URL tùy chỉnh trong .env.");
    box.append(state);

    const provider = by.CHATBOT_PROVIDER;
    const providerSelect = el("select", "st-select gc-select");
    providerSelect.setAttribute("aria-label", provider.label);
    for (const value of provider.choices) {
      const option = el("option", "", PROVIDER_NAMES[value] || value);
      option.value = value;
      option.selected = value === effective(provider);
      providerSelect.append(option);
    }
    providerSelect.addEventListener("change", () => {
      setValue(provider, providerSelect.value);
      render();
    });
    box.append(itemRow(provider, providerSelect));

    const modelItem = by.OPENAI_MODEL;
    const model = el("input", "st-select gc-input gc-wide");
    model.type = "text";
    model.value = effective(modelItem);
    model.maxLength = 300;
    model.placeholder = "Để trống = model mặc định";
    model.setAttribute("aria-label", modelItem.label);
    model.addEventListener("input", () =>
      setValue(modelItem, model.value.trim()),
    );
    box.append(itemRow(modelItem, model));

    for (const key of [
      "CHATBOT_DAILY_LIMIT",
      "CHATBOT_MAX_TOKENS",
      "CHATBOT_RETRY_DELAY_MS",
    ])
      box.append(numberField(by[key]));

    const search = by.CHATBOT_GOOGLE_SEARCH;
    const searchLabel = el("label", "bo-toggle");
    const searchInput = el("input");
    searchInput.type = "checkbox";
    searchInput.checked = effective(search) === "1";
    searchInput.addEventListener("change", () =>
      setValue(search, searchInput.checked ? "1" : "0"),
    );
    searchLabel.append(searchInput, el("span", "", "Bật"));
    box.append(
      itemRow(
        search,
        searchLabel,
        info.googleSearchActive
          ? "Đang hoạt động với cấu hình đã lưu."
          : "Chỉ hoạt động khi nhà cung cấp là Gemini và không đặt OPENAI_BASE_URL.",
      ),
    );

    const channel = by.CHATBOT_CHANNEL;
    const select = el("select", "st-select gc-select");
    select.setAttribute("aria-label", channel.label);
    const none = el("option", "", "Mọi kênh");
    none.value = "";
    select.append(none);
    const current = effective(channel);
    for (const entry of data.channels) {
      const option = el("option", "", "# " + entry.name);
      option.value = entry.id;
      option.selected = entry.id === current;
      select.append(option);
    }
    if (current && !data.channels.some((entry) => entry.id === current)) {
      const gone = el("option", "", "Kênh đã xóa");
      gone.value = current;
      gone.selected = true;
      select.append(gone);
    }
    select.addEventListener("change", () => setValue(channel, select.value));
    box.append(itemRow(channel, select));
    return box;
  }

  // ---- Lưu ------------------------------------------------------------------------
  async function save() {
    if (busy || !draft.size) return;
    busy = true;
    refresh();
    try {
      const changes = [...draft].map(([key, change]) =>
        change.reset ? { key, reset: true } : { key, value: change.value },
      );
      data = await api("/game-config", {
        method: "POST",
        body: JSON.stringify({ changes }),
      });
      draft = new Map();
      status("Đã lưu cấu hình game.", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      render();
    }
  }
  function undo() {
    draft = new Map();
    render();
  }

  function render() {
    const body = $("gameconfig-body");
    if (!body) return;
    body.replaceChildren();
    if (!data) return;
    const head = el("div", "intro gc-intro");
    head.append(
      el("h2", "", "Cấu hình game"),
      el(
        "p",
        "muted",
        "Dùng chung với lệnh /game của admin: chỉnh ở đâu cũng được và luôn khớp nhau.",
      ),
    );
    body.append(
      head,
      maintenanceCard(),
      limitsCard(),
      rewardsCard(),
      chatbotCard(),
    );
    const bar = el("div", "gc-bar");
    counter = el("span", "muted");
    const undoButton = el("button", "ghost", "Hoàn tác");
    undoButton.type = "button";
    undoButton.addEventListener("click", undo);
    saveButton = el("button", "primary", "Lưu cấu hình game");
    saveButton.type = "button";
    saveButton.addEventListener("click", save);
    bar.append(counter, undoButton, saveButton);
    body.append(bar);
    refresh();
  }
  async function load() {
    try {
      data = await api("/game-config");
      draft = new Map();
      render();
    } catch (error) {
      status(error.message, "error");
    }
  }

  return {
    async show() {
      if (!data) await load();
      else render();
    },
    dirty,
    reset() {
      data = null;
      draft = new Map();
      $("gameconfig-body")?.replaceChildren();
    },
  };
};
