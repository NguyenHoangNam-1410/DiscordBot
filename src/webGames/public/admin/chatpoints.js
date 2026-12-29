"use strict";

// Trang Điểm chat, năm tab: Tổng quan, Cách tính, Role và thông báo, Thành viên, Nhập từ Tatsu.
// File này giữ khung trang, bản nháp cấu hình và ba tab đầu; hai tab sau ở chatpoints-members.js
// và chatpoints-tatsu.js, thẻ Reset và khôi phục ở chatpoints-reset.js. app.js gọi window.AdminChatPoints(kit).
window.AdminChatPoints = (kit) => {
  const icon = window.AdminIcon;
  const { $, el, api, status, rolePicker, roleChip, ui, compose, fold } = kit;
  const { iconButton, ask } = kit;
  const { field, radios } = compose;
  const VIEWS = [
    ["overview", "chart-column", "Tổng quan"],
    ["rules", "calculator", "Cách tính"],
    ["rewards", "medal", "Role & thông báo"],
    ["members", "users", "Thành viên"],
    ["tatsu", "import", "Nhập từ Tatsu"],
  ];
  // Mục nào của bản nháp thuộc tab nào, để đếm thay đổi và chỉ hiện đúng chỗ.
  const FIELDS = {
    rules: {
      mode: "trạng thái",
      min: "điểm ít nhất",
      max: "điểm nhiều nhất",
      cooldownSeconds: "thời gian chờ",
      name: "tên điểm",
      emoji: "biểu tượng",
      voice: "điểm voice",
      noChannels: "kênh loại trừ",
      noRoles: "role loại trừ",
    },
    rewards: {
      rewards: "mốc role",
      stack: "cách giữ role",
      levelUp: "tin lên mốc",
    },
  };
  const MODES = [
    ["off", "Tắt"],
    ["trial", "Chạy thử"],
    ["live", "Mở"],
  ];
  const MODE_NOTES = {
    off: "Bot không cộng điểm. Điểm đã có vẫn giữ.",
    trial: "Bot cộng điểm nhưng chưa mở lệnh /diemchat và chưa phát role.",
    live: "Thành viên dùng được /diemchat, bot tự gắn role khi đủ điểm.",
  };
  let data = null;
  let draft = null;
  let saved = null; // bản nháp ngay sau khi tải, để biết mục nào đã đổi
  let view = "overview";
  let shell = null;
  let busy = false;
  let stats = null;
  let statDays = 30;
  const link = kit.urlState("points");
  const BASE = { range: "30", q: "", page: "1" };
  // Mỗi tab chỉ ghi bộ lọc của mình lên URL.
  const saveUrl = (replace) =>
    link.write(
      view === "overview"
        ? { range: String(statDays) }
        : view === "members"
          ? members.query()
          : {},
      BASE,
      replace,
    );
  let fixedChannel = false; // đang chọn "Kênh chỉ định" cho tin lên mốc

  const number = (value) => Number(value).toLocaleString("vi-VN");
  const time = (ms) =>
    new Date(ms).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  const roleById = (id) => data.roles.find((role) => role.id === id);
  const changed = (tab) =>
    draft
      ? Object.keys(FIELDS[tab] || {}).filter(
          (key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key]),
        )
      : [];
  const dirty = () => Object.keys(FIELDS).some((tab) => changed(tab).length);
  const button = (text, className, onClick, disabled = false) => {
    const node = el("button", className, text);
    node.type = "button";
    node.disabled = busy || disabled;
    node.addEventListener("click", onClick);
    return node;
  };

  // Hộp thoại dùng chung: className "cp-drawer" thì trượt từ cạnh phải.
  function openDialog(title, className = "") {
    const dialog = el("dialog", `gc-dialog ${className}`.trim());
    dialog.setAttribute("aria-label", title);
    const head = el("div", "cp-dialog-head");
    const close = button([icon("x")], "gc-chip-x", () => dialog.close());
    close.setAttribute("aria-label", "Đóng");
    head.append(el("h3", "", title), close);
    const body = el("div", "cp-dialog-body");
    const foot = el("div", "actions");
    dialog.append(head, body, foot);
    dialog.addEventListener("close", () => dialog.remove());
    // Bấm ra ngoài hộp thoại thì đóng.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
    return { dialog, body, foot, close: () => dialog.close() };
  }
  const table = (heads, className = "") => {
    const box = el("table", `gc-table ${className}`.trim());
    const line = el("tr");
    for (const [text, cls = ""] of heads) {
      const cell = el("th", cls, text);
      if (!text) cell.setAttribute("aria-label", "Thao tác");
      line.append(cell);
    }
    const thead = el("thead");
    thead.append(line);
    const rows = el("tbody");
    box.append(thead, rows);
    return { box, rows };
  };

  function take(view) {
    data = view;
    const { config } = view;
    const known = new Set();
    for (const group of view.channelGroups) {
      if (group.id) known.add(group.id);
      for (const channel of group.channels) known.add(channel.id);
    }
    draft = {
      ...config,
      noChannels: config.noChannels.filter((id) => known.has(id)).sort(),
      noRoles: config.noRoles.filter(roleById),
      rewards: config.rewards.map((row) => ({ ...row })),
      voice: { ...config.voice },
      levelUp: {
        ...config.levelUp,
        channelId: view.channels.some(
          (channel) => channel.id === config.levelUp.channelId,
        )
          ? config.levelUp.channelId
          : null,
      },
    };
    fixedChannel = Boolean(draft.levelUp.channelId);
    saved = JSON.parse(JSON.stringify(draft));
  }
  function refresh() {
    if (!shell) return;
    const names = [];
    for (const tab of shell.tabs.children) {
      const list = changed(tab.dataset.view);
      names.push(...list.map((key) => FIELDS[tab.dataset.view][key]));
      const mark = tab.querySelector(".gc-count");
      mark.textContent = list.length || "";
      mark.hidden = !list.length;
      mark.title = `${list.length} mục chưa lưu`;
    }
    shell.bar.hidden = !names.length;
    shell.text.textContent = "Chưa lưu: " + names.join(", ");
    shell.save.disabled = shell.undo.disabled = busy;
    shell.save.setAttribute("aria-busy", String(busy));
  }

  // ---- Tổng quan ---------------------------------------------------------------
  const goTo = (label, next) =>
    button(label, "ghost small", () => openView(next));
  function overviewView() {
    const { summary, config, milestones, tatsu } = data;
    const state = ui.card("Trạng thái");
    const line = el("div", "cp-inline");
    line.append(
      el(
        "span",
        "gc-badge" + (config.mode === "live" ? "" : " cp-badge-quiet"),
        MODES.find(([key]) => key === config.mode)[1],
      ),
      el("span", "", MODE_NOTES[config.mode]),
      goTo("Đổi trạng thái", "rules"),
    );
    state.append(line);
    const broken = config.rewards.filter(
      (row) => !roleById(row.roleId) || roleById(row.roleId).problem,
    ).length;
    if (broken) {
      const warn = el(
        "div",
        "warn cp-warn",
        `${broken} mốc có role bot không gắn được.`,
      );
      warn.append(goTo("Xem mốc", "rewards"));
      state.append(warn);
    }
    const others = summary.total - summary.earned - summary.voice;
    const tiles = ui.tiles([
      ["Người có điểm", number(summary.people)],
      ["Tổng điểm", number(summary.total)],
      [
        "Từ chat",
        number(summary.earned),
        tatsu ? `Từ lần nhập ${time(tatsu.at)}` : "",
      ],
      ["Từ voice", number(summary.voice)],
      ["Từ Tatsu và admin", number(others)],
    ]);
    const nodes = [state, tiles, growthCard()];
    if (milestones.length) {
      const below = summary.people - milestones[0].reached;
      nodes.push(
        ui.ringCard(
          "Thành viên theo mốc",
          "Mỗi người tính ở mốc cao nhất đã đạt.",
          [
            { label: "Chưa tới mốc", count: below, rest: true },
            ...milestones.map((row) => ({
              label: roleById(row.roleId)?.name || "Role đã xóa",
              count: row.here,
            })),
          ],
          "người",
        ),
      );
    }
    return nodes;
  }
  function growthCard() {
    const box = ui.card(
      "Điểm cộng mỗi ngày",
      "Điểm bot tự cộng, không gồm lần nhập Tatsu và phần admin điều chỉnh.",
    );
    const range = el("div", "filters");
    for (const days of [7, 30, 90]) {
      const pick = button(`${days} ngày`, "chip", () => {
        statDays = days;
        saveUrl();
        loadStats();
      });
      pick.classList.toggle("active", days === statDays);
      pick.setAttribute("aria-pressed", String(days === statDays));
      range.append(pick);
    }
    box.append(range);
    if (!stats) return box;
    if (!stats.rows.length) {
      box.append(
        ui.empty("Chưa có số liệu. Bot bắt đầu ghi từ lần cộng điểm kế tiếp."),
      );
      return box;
    }
    const sum = (key) => stats.rows.reduce((total, row) => total + row[key], 0);
    box.append(
      el(
        "p",
        "",
        `${number(sum("total"))} điểm · trung bình ${number(Math.round(sum("people") / stats.rows.length))} người được cộng mỗi ngày.`,
      ),
      ui.legend([
        ["k-message", "Chat"],
        ["k-reaction", "Voice"],
      ]),
    );
    const host = el("div", "cp-chart");
    box.append(host);
    drawChart = () =>
      ui.columnChart(
        host,
        {
          bucket: "day",
          points: stats.rows.map((row) => ({
            ...row,
            message: row.chat,
            reaction: row.voice,
          })),
        },
        [
          ["message", "Chat"],
          ["reaction", "Voice"],
        ],
        {
          label: "Điểm cộng mỗi ngày",
          lines: (row) => [[`${number(row.people)} người được cộng`, null]],
        },
      );
    if (stats.since)
      box.append(
        el(
          "p",
          "muted small-note",
          `Số liệu có từ ${ui.fullDay(stats.since)}.`,
        ),
      );
    return box;
  }
  let drawChart = null; // vẽ sau khi khung đã nằm trong trang để biết bề ngang
  async function loadStats() {
    const days = statDays;
    try {
      const next = await api("/chat-points/stats?days=" + days);
      if (days !== statDays) return;
      stats = next;
    } catch (error) {
      status(error.message, "error");
    }
    if (view === "overview") render();
  }
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!$("points-panel").hidden) drawChart?.();
    }, 150);
  });

  // ---- Cách tính ---------------------------------------------------------------
  function numberInput(key, label, max, target = draft) {
    const input = el("input", "am-duration");
    input.type = "number";
    input.min = key === "cooldownSeconds" ? 0 : 1;
    input.max = max;
    input.value = target[key];
    input.disabled = busy;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => {
      target[key] = input.value === "" ? "" : Number(input.value);
      refresh();
    });
    return input;
  }
  function textInput(key, label, max, className = "ga-input") {
    const input = el("input", className);
    input.maxLength = max;
    input.value = draft[key];
    input.disabled = busy;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => {
      draft[key] = input.value;
      refresh();
    });
    return input;
  }
  const inline = (...nodes) => {
    const line = el("div", "cp-inline");
    line.append(...nodes);
    return line;
  };
  function rulesCard() {
    const box = ui.card("Cách tính điểm");
    const form = el("div", "cp-form");
    form.append(
      field(
        "Trạng thái",
        radios("cp-mode", "Trạng thái", MODES, draft.mode, (mode) => {
          draft.mode = mode;
          render();
        }),
        MODE_NOTES[draft.mode],
      ),
      field(
        "Điểm mỗi lần cộng",
        inline(
          el("span", "muted", "từ"),
          numberInput("min", "Điểm ít nhất", data.limits.points),
          el("span", "muted", "tới"),
          numberInput("max", "Điểm nhiều nhất", data.limits.points),
        ),
        "Bot chọn ngẫu nhiên trong khoảng này.",
      ),
      field(
        "Thời gian chờ",
        inline(
          numberInput(
            "cooldownSeconds",
            "Thời gian chờ",
            data.limits.cooldownSeconds,
          ),
          el("span", "muted", "giây"),
        ),
        "Tin gửi trong lúc chờ không được cộng, để chống spam.",
      ),
      field(
        "Biểu tượng và tên điểm",
        inline(
          textInput("emoji", "Biểu tượng", 64, "ga-input cp-emoji"),
          textInput("name", "Tên điểm", data.limits.name),
        ),
      ),
    );
    box.append(form);
    return box;
  }

  // ---- Voice -------------------------------------------------------------------
  function voiceCard() {
    const { voice } = draft;
    const box = ui.card(
      "Điểm voice",
      "Cộng vào cùng tổng điểm. Chỉ tính khi kênh có từ 2 người không tắt loa; không tính bot và kênh AFK. Kênh và role loại trừ áp dụng cho cả voice.",
    );
    box.append(
      kit.switchRow(
        "Cộng điểm khi ngồi voice",
        voice.enabled,
        (on) => {
          voice.enabled = on;
          render();
        },
        busy,
      ),
    );
    if (voice.enabled) {
      const form = el("div", "cp-form");
      form.append(
        field(
          "Mức cộng",
          inline(
            numberInput("points", "Điểm voice", data.limits.points, voice),
            el("span", "muted", "điểm mỗi"),
            numberInput(
              "minutes",
              "Số phút voice",
              data.limits.voiceMinutes,
              voice,
            ),
            el("span", "muted", "phút"),
          ),
        ),
        field(
          "Tối đa mỗi người mỗi ngày",
          inline(
            numberInput(
              "dailyMax",
              "Điểm voice tối đa mỗi ngày",
              data.limits.voiceDaily,
              voice,
            ),
            el("span", "muted", "điểm"),
          ),
          "Bot không biết ai đang nói nên trần này là cách chính để hạn chế treo máy. Tính lại lúc 0 giờ.",
        ),
        kit.switchRow(
          "Tính cả người tắt mic",
          voice.countMuted,
          (on) => {
            voice.countMuted = on;
            render();
          },
          busy,
        ),
      );
      box.append(form);
    }
    const total = data.summary.voice;
    if (total) {
      const actions = el("div", "ga-actions");
      actions.append(
        el("span", "muted", `Đã cộng ${number(total)} điểm voice.`),
        button("Gỡ hết điểm voice", "ghost small danger", async () => {
          if (
            !(await ask("Gỡ hết điểm voice?", {
              note: `Trừ ${number(total)} điểm voice khỏi tổng điểm của mọi người. Role đã nhận vẫn giữ.`,
              ok: "Gỡ điểm voice",
              danger: true,
            }))
          )
            return;
          run("/clear-voice", {}, async ({ result }) => {
            await reload();
            status(`Đã gỡ điểm voice của ${number(result)} người.`, "ok");
          });
        }),
      );
      box.append(actions);
    }
    return box;
  }

  // ---- Loại trừ ----------------------------------------------------------------
  function check(label, checked, disabled, onChange) {
    const line = el("label", "cp-check");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.disabled = busy || disabled;
    input.addEventListener("change", () => onChange(input.checked));
    line.append(input, el("span", "", label));
    return line;
  }
  const isVoice = (channel) => ["voice", "stage"].includes(channel.kind);
  const placeLabel = (kind, name) => [icon(icon.channel(kind)), name];
  // Danh sách đang loại trừ, mỗi mục một dòng, bỏ được ngay tại chỗ.
  function excludedList() {
    const list = el("ul", "cp-excluded");
    const add = (id, kind, name, note) => {
      const line = el("li");
      const text = el("span", "cp-excluded-name");
      text.append(
        el("strong", "", placeLabel(kind, name)),
        el("span", "muted", note),
      );
      const remove = button([icon("x")], "gc-chip-x", () => {
        draft.noChannels = draft.noChannels.filter((other) => other !== id);
        render();
      });
      remove.setAttribute("aria-label", `Tính điểm lại ở ${name}`);
      line.append(text, remove);
      list.append(line);
    };
    for (const group of data.channelGroups) {
      if (group.id && draft.noChannels.includes(group.id))
        add(
          group.id,
          "category",
          group.name,
          `Cả category, ${group.channels.length} kênh và kênh tạo sau này`,
        );
      for (const channel of group.channels)
        if (draft.noChannels.includes(channel.id))
          add(channel.id, channel.kind, channel.name, group.name);
    }
    return list;
  }
  // Hộp chọn kênh: sửa trên một bản riêng, bấm Áp dụng mới đưa vào bản nháp.
  function pickChannels() {
    const chosen = new Set(draft.noChannels);
    const opened = new Set();
    let query = "";
    let only = "all";
    const { dialog, body, foot, close } = openDialog(
      "Chọn nơi không tính điểm",
    );
    const search = el("input", "gc-search");
    search.type = "search";
    search.placeholder = "Tìm category hoặc kênh…";
    search.setAttribute("aria-label", "Tìm category hoặc kênh");
    const filters = el("div", "filters");
    const tree = el("div", "cp-tree");
    const count = el("span", "muted cp-picked");
    count.setAttribute("aria-live", "polite");
    const KINDS = [
      ["all", "Tất cả", () => true],
      ["text", "Kênh chat", (channel) => !isVoice(channel)],
      ["voice", "Kênh voice", isVoice],
      [
        "picked",
        "Đã chọn",
        (channel, group) => chosen.has(channel.id) || chosen.has(group.id),
      ],
    ];
    for (const [key, label] of KINDS) {
      const pick = button(label, "chip", () => {
        only = key;
        draw();
      });
      pick.dataset.kind = key;
      filters.append(pick);
    }
    function draw(focus) {
      const word = fold(query.trim().replace(/^#/, ""));
      const fits = KINDS.find(([key]) => key === only)[2];
      tree.replaceChildren();
      for (const group of data.channelGroups) {
        const whole = Boolean(group.id) && chosen.has(group.id);
        const hit = fold(group.name).includes(word);
        const shown = group.channels.filter(
          (channel) =>
            fits(channel, group) && (hit || fold(channel.name).includes(word)),
        );
        const alone =
          !group.channels.length &&
          hit &&
          (only === "all" || (only === "picked" && whole));
        if (!shown.length && !alone) continue;
        const picked = group.channels.filter((channel) =>
          chosen.has(channel.id),
        ).length;
        const key = group.id || "none";
        const open = Boolean(word) || only !== "all" || opened.has(key);
        const node = el("div", "cp-group");
        const head = el("div", "cp-group-head");
        head.dataset.id = key;
        const toggle = button(
          [icon(open ? "chevron-down" : "chevron-right")],
          "cp-toggle",
          () => {
            if (opened.has(key)) opened.delete(key);
            else opened.add(key);
            draw(`[data-id="${key}"] .cp-toggle`);
          },
        );
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", `Các kênh trong ${group.name}`);
        head.append(toggle);
        if (group.id) {
          const all = check(group.name, whole, false, (on) => {
            // Chọn cả category thì bỏ các kênh lẻ bên trong cho gọn.
            for (const channel of group.channels) chosen.delete(channel.id);
            if (on) chosen.add(group.id);
            else chosen.delete(group.id);
            draw(`[data-id="${key}"] input`);
          });
          all.querySelector("input").indeterminate = !whole && picked > 0;
          head.append(all);
        } else head.append(el("span", "", group.name));
        head.append(
          el(
            "span",
            "muted cp-count",
            whole ? "Cả category" : `${picked}/${group.channels.length} kênh`,
          ),
        );
        node.append(head);
        if (open) {
          const list = el("div", "cp-channels");
          for (const channel of shown) {
            const line = check(
              placeLabel(channel.kind, channel.name),
              whole || chosen.has(channel.id),
              whole,
              (on) => {
                if (on) chosen.add(channel.id);
                else chosen.delete(channel.id);
                draw(`[data-id="${channel.id}"] input`);
              },
            );
            line.dataset.id = channel.id;
            list.append(line);
          }
          node.append(list);
        }
        tree.append(node);
      }
      if (!tree.children.length)
        tree.append(el("p", "muted", "Không có kênh nào khớp."));
      for (const pick of filters.children) {
        const on = pick.dataset.kind === only;
        pick.classList.toggle("active", on);
        pick.setAttribute("aria-pressed", String(on));
      }
      const { channels: max } = data.limits;
      count.textContent =
        `Đã chọn ${chosen.size}/${max} mục` +
        (chosen.size > max ? ", vượt giới hạn. Chọn cả category cho gọn." : "");
      apply.disabled = chosen.size > max;
      if (focus) tree.querySelector(focus)?.focus();
    }
    search.addEventListener("input", () => {
      query = search.value;
      draw();
    });
    const apply = button("Áp dụng", "primary", () => {
      draft.noChannels = [...chosen].sort();
      close();
      render();
    });
    body.append(
      el(
        "p",
        "muted small-note",
        "Tích category để loại trừ mọi kênh bên trong, kể cả kênh tạo sau này. Thread tính theo kênh chứa nó.",
      ),
      search,
      filters,
      tree,
    );
    foot.append(count, button("Hủy", "ghost", close), apply);
    dialog.classList.add("cp-channel-dialog");
    draw();
  }
  function excludeCard() {
    const box = ui.card(
      "Không tính điểm",
      "Tin nhắn và thời gian voice ở những nơi này, hoặc của người có role này, không được cộng điểm.",
    );
    const chips = kit.chipRow("cp-roles");
    for (const id of draft.noRoles)
      chips.append(
        roleChip(roleById(id), "role", !busy, () => {
          draft.noRoles = draft.noRoles.filter((other) => other !== id);
          render();
        }),
      );
    const pick = button(
      [icon("plus"), "Chọn kênh hoặc category"],
      "ghost small",
      pickChannels,
    );
    pick.classList.add("cp-pick");
    box.append(
      field("Kênh và category", [
        draft.noChannels.length
          ? excludedList()
          : el("p", "st-empty", "Mọi kênh đều được tính điểm."),
        pick,
      ]),
      field("Role", [
        ...(draft.noRoles.length ? [chips] : []),
        rolePicker("cp-no-role", "Role", {
          roles: data.roles.map((role) => ({ ...role, note: "" })),
          taken: (role) => draft.noRoles.includes(role.id),
          onChoose: (role) => {
            draft.noRoles.push(role.id);
            render();
          },
          placeholder: "Thêm role…",
          ariaLabel: "Thêm role không được tính điểm",
          refocus: false,
        }),
      ]),
    );
    return box;
  }

  // ---- Role theo mốc -------------------------------------------------------------
  // index trống = thêm mốc mới.
  function editReward(index = null) {
    const row = index === null ? null : draft.rewards[index];
    let roleId = row?.roleId || null;
    const { dialog, body, foot, close } = openDialog(
      row ? "Sửa mốc" : "Thêm mốc",
    );
    const points = el("input", "ga-input");
    points.type = "number";
    points.min = 1;
    points.max = data.limits.total;
    points.placeholder = "Ví dụ 5000";
    points.value = row?.points ?? "";
    points.setAttribute("aria-label", "Điểm cần đạt");
    const target = el("div", "cp-form");
    const error = el("p", "gc-error");
    error.setAttribute("role", "alert");
    const others = draft.rewards.filter((other) => other !== row);
    const drawRole = () => {
      const role = roleId && roleById(roleId);
      target.replaceChildren();
      if (roleId) {
        const chips = el("div", "chips");
        chips.append(
          roleChip(role || { name: "Role đã xóa" }, "role", true, () => {
            roleId = null;
            drawRole();
          }),
        );
        target.append(chips);
        return;
      }
      target.append(
        rolePicker("cp-reward-role", "Role", {
          roles: data.roles
            .filter((item) => !item.problem)
            .map((item) => ({ ...item, note: "" })),
          taken: (item) => others.some((other) => other.roleId === item.id),
          onChoose: (item) => {
            roleId = item.id;
            drawRole();
          },
          placeholder: "Tìm role…",
          ariaLabel: "Role của mốc",
          refocus: false,
        }),
        el(
          "span",
          "muted small-note",
          "Role có quyền quản trị hoặc cao hơn bot không có trong danh sách.",
        ),
      );
    };
    drawRole();
    const submit = () => {
      const value = Number(points.value);
      const problem =
        !Number.isInteger(value) || value < 1 || value > data.limits.total
          ? "Điểm phải là số nguyên từ 1."
          : others.some((other) => other.points === value)
            ? "Đã có mốc khác dùng số điểm này."
            : !roleId
              ? "Hãy chọn role."
              : "";
      error.textContent = problem;
      if (problem) return;
      draft.rewards = [...others, { roleId, points: value }].sort(
        (a, b) => a.points - b.points,
      );
      close();
      render();
    };
    points.addEventListener("keydown", (event) => {
      if (event.key === "Enter") submit();
    });
    body.append(
      field("Điểm cần đạt", points),
      field("Role nhận được", target),
      error,
    );
    foot.append(
      button("Hủy", "ghost", close),
      button(row ? "Xong" : "Thêm mốc", "primary", submit),
    );
    dialog.classList.add("cp-small-dialog");
    points.focus();
  }
  function rewardsCard() {
    const box = ui.card(
      "Role theo mốc",
      "Bot gắn role ở lần được cộng điểm kế tiếp sau khi đủ mốc. Muốn phát ngay cho mọi người thì dùng Đồng bộ role.",
    );
    if (draft.rewards.length) {
      const { box: list, rows } = table([
        ["Điểm"],
        ["Role"],
        ["Đã đạt", "cp-num"],
        [""],
      ]);
      draft.rewards.forEach((row, index) => {
        const role = roleById(row.roleId);
        const line = el("tr");
        const name = el("td");
        const chips = el("div", "chips");
        chips.append(roleChip(role || { name: "Role đã xóa" }, "role", false));
        const problem = role ? role.problem : "Chọn role khác";
        if (problem) chips.append(el("span", "bo-warn", problem));
        name.append(chips);
        const reached = data.milestones.find(
          (item) => item.roleId === row.roleId && item.points === row.points,
        )?.reached;
        const actions = el("td", "cp-row-actions");
        const edit = iconButton("pencil", "Sửa mốc", () => editReward(index), {
          label: `Sửa mốc ${number(row.points)} điểm`,
        });
        const remove = iconButton(
          "trash-2",
          "Xóa mốc",
          () => {
            draft.rewards.splice(index, 1);
            render();
          },
          { label: `Xóa mốc ${number(row.points)} điểm`, danger: true },
        );
        edit.disabled = remove.disabled = busy;
        actions.append(edit, remove);
        line.append(
          el("td", "cp-total", number(row.points)),
          name,
          el(
            "td",
            "cp-num",
            reached === undefined ? "Chưa lưu" : `${number(reached)} người`,
          ),
          actions,
        );
        rows.append(line);
      });
      box.append(list);
    } else box.append(ui.empty("Chưa có mốc nào."));
    if (draft.rewards.length < data.limits.rewards) {
      const add = button([icon("plus"), "Thêm mốc"], "ghost small", () =>
        editReward(),
      );
      add.classList.add("cp-pick");
      box.append(add);
    }
    if (draft.rewards.length > 1)
      box.append(
        field(
          "Khi lên mốc mới",
          radios(
            "cp-stack",
            "Khi lên mốc mới",
            [
              ["all", "Giữ mọi role đã đạt"],
              ["top", "Chỉ giữ role cao nhất"],
            ],
            draft.stack ? "all" : "top",
            (value) => {
              draft.stack = value === "all";
              render();
            },
          ),
        ),
      );
    return box;
  }

  // ---- Tin lên mốc ---------------------------------------------------------------
  function messagePreview() {
    const box = el("div", "ga-preview cp-preview");
    box.id = "cp-preview";
    const top = draft.rewards.find((row) => roleById(row.roleId));
    const sample = draft.levelUp.message
      .replaceAll("{user}", "**@Thành viên**")
      .replaceAll("{roleReward}", top ? `<@&${top.roleId}>` : "**@Role mốc**")
      .replaceAll("{points}", number(top?.points || 5000));
    box.append(
      el("div", "ga-preview-label", "Xem trước"),
      compose.text(data).rich(sample || "…"),
    );
    return box;
  }
  function levelUpCard() {
    const { levelUp } = draft;
    const box = ui.card(
      "Tin chúc mừng lên mốc",
      "Gửi khi thành viên vừa chat đủ điểm và nhận được role. Người đã đủ điểm từ trước chỉ nhận role, không có tin; Đồng bộ role cũng không gửi tin.",
    );
    box.append(
      kit.switchRow(
        "Gửi tin khi lên mốc",
        levelUp.enabled,
        (on) => {
          levelUp.enabled = on;
          render();
        },
        busy,
      ),
    );
    if (!levelUp.enabled) return box;
    const area = el("textarea", "am-words");
    area.setAttribute("aria-label", "Nội dung tin lên mốc");
    const tokens = el("div", "chips");
    for (const [token, label] of [
      ["{user}", "Người lên mốc"],
      ["{roleReward}", "Role nhận được"],
      ["{points}", "Số điểm"],
    ]) {
      const chip = button(token, "chip", () => compose.insertText(area, token));
      chip.title = label;
      tokens.append(chip);
    }
    const form = el("div", "cp-form");
    form.append(
      field("Nội dung", [
        compose.counted(area, data.limits.message, {
          value: levelUp.message,
          disabled: busy,
          onInput(value) {
            levelUp.message = value;
            $("cp-preview")?.replaceWith(messagePreview());
            refresh();
          },
        }),
        tokens,
        ...(data.emojis.length
          ? [
              compose.emojiPanel(data.emojis, (code) =>
                compose.insertText(area, code),
              ),
            ]
          : []),
      ]),
      field(
        "Nơi gửi",
        radios(
          "cp-place",
          "Nơi gửi",
          [
            ["here", "Ngay kênh vừa cán mốc"],
            ["fixed", "Kênh chỉ định"],
          ],
          fixedChannel ? "fixed" : "here",
          (value) => {
            fixedChannel = value === "fixed";
            if (!fixedChannel) levelUp.channelId = null;
            render();
          },
        ),
        fixedChannel
          ? ""
          : "Bot gửi tại kênh có tin nhắn giúp thành viên đủ điểm.",
      ),
      ...(fixedChannel
        ? [
            compose.channelField("cp-channel", {
              label: "Kênh chỉ định",
              hint: levelUp.channelId ? "" : "Hãy chọn kênh trước khi lưu.",
              channels: data.channels,
              value: levelUp.channelId,
              disabled: busy,
              onPick(id) {
                levelUp.channelId = id;
                render();
              },
            }),
          ]
        : []),
      messagePreview(),
    );
    box.append(form);
    return box;
  }

  // ---- Gọi máy chủ và khung trang ------------------------------------------------
  // done nhận kết quả; trả về true nếu thành công.
  async function run(path, payload, done) {
    if (busy) return false;
    busy = true;
    render();
    try {
      const result = await api("/chat-points" + path, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await done?.(result);
      return true;
    } catch (error) {
      status(error.message, "error");
      return false;
    } finally {
      busy = false;
      if (data) render();
    }
  }
  // Tải lại số liệu nhưng giữ phần cấu hình đang sửa dở.
  async function reload() {
    const keep = dirty() ? draft : null;
    const fixed = fixedChannel;
    take(await api("/chat-points"));
    if (keep) {
      draft = keep;
      fixedChannel = fixed;
    }
    if (view === "overview") loadStats();
  }
  function save() {
    if (!dirty()) return;
    if (draft.levelUp.enabled && fixedChannel && !draft.levelUp.channelId) {
      openView("rewards");
      return status("Hãy chọn kênh gửi tin lên mốc.", "error");
    }
    run("", draft, (next) => {
      take(next);
      status("Đã lưu thành công", "ok");
    });
  }
  function undo() {
    draft = JSON.parse(JSON.stringify(saved));
    fixedChannel = Boolean(draft.levelUp.channelId);
    render();
  }

  const ctx = {
    ...kit,
    button,
    check,
    number,
    time,
    openDialog,
    table,
    run,
    reload,
    openView,
    saveUrl,
    changed,
    roleById: (id) => roleById(id),
    data: () => data,
    view: () => view,
    busy: () => busy,
    render: () => render(),
    // Đưa mức điểm gợi ý vào bản nháp.
    suggest(values) {
      Object.assign(draft, values);
      openView("rules");
    },
  };
  const resets = window.AdminPointsReset(ctx);
  const members = window.AdminPointsMembers({ ...ctx, resets });
  const tatsu = window.AdminPointsTatsu(ctx);

  function openView(next, { replace = false } = {}) {
    const moved = next !== view;
    if (moved) status(""); // thông báo của tab trước
    view = next;
    kit.setPath(view, replace);
    saveUrl(true);
    render();
    if (view === "overview" && (moved || !stats)) loadStats();
    if (view === "members") members.load();
    if (view === "tatsu" || view === "rewards") tatsu.poll();
  }
  function build() {
    const tabs = el("div", "filters gc-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Các phần của Điểm chat");
    VIEWS.forEach(([key, glyph, label], position) => {
      const tab = el("button", "chip");
      tab.type = "button";
      tab.id = `cp-tab-${key}`;
      tab.dataset.view = key;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "cp-content");
      tab.append(icon(glyph), el("span", "", label), el("span", "gc-count"));
      tab.addEventListener("click", () => openView(key));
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
    const content = el("div", "gc-content cp-content");
    content.id = "cp-content";
    content.setAttribute("role", "tabpanel");
    const bar = el("div", "savebar gc-savebar");
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Thay đổi chưa lưu");
    const text = el("span", "gc-dirty");
    text.setAttribute("aria-live", "polite");
    const actions = el("div", "actions");
    const back = button("Hoàn tác", "ghost", undo);
    const submit = button("Lưu", "primary", save);
    actions.append(back, submit);
    bar.append(text, actions);
    const warn = el(
      "div",
      "warn",
      "Bot thiếu quyền Quản lý role nên chưa gắn được role cho ai.",
    );
    $("points-body").replaceChildren(
      el("h2", "", "Điểm chat"),
      warn,
      tabs,
      content,
      bar,
    );
    shell = { tabs, content, bar, text, warn, undo: back, save: submit };
  }
  function render() {
    if (!data) return;
    if (!shell) build();
    // Vẽ lại thì đưa con trỏ về đúng ô đang dùng.
    const active = document.activeElement;
    const inside = shell.content.contains(active);
    const label = inside && active.getAttribute("aria-label");
    const fid = inside && active.dataset.fid;
    const caret =
      inside && active.matches("textarea, [type=search]")
        ? active.selectionStart
        : null;
    drawChart = null;
    shell.warn.hidden = data.canManageRoles || !draft.rewards.length;
    const nodes = {
      overview: overviewView,
      rules: () => [rulesCard(), voiceCard(), excludeCard()],
      rewards: () => [rewardsCard(), tatsu.syncCard(), levelUpCard()],
      members: members.view,
      tatsu: tatsu.view,
    }[view]();
    shell.content.replaceChildren(...nodes);
    shell.content.dataset.view = view;
    shell.content.setAttribute("aria-labelledby", `cp-tab-${view}`);
    for (const tab of shell.tabs.children) {
      const on = tab.dataset.view === view;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    const again = fid
      ? `[data-fid="${CSS.escape(fid)}"]`
      : label && `[aria-label="${CSS.escape(label)}"]`;
    if (again) {
      const next = shell.content.querySelector(again);
      next?.focus({ preventScroll: true });
      if (caret !== null) next?.setSelectionRange?.(caret, caret);
    }
    drawChart?.();
    refresh();
  }
  return {
    async show(sub) {
      if (VIEWS.some(([key]) => key === sub)) view = sub;
      const asked = link.read(BASE, {
        range: /^(7|30|90)$/,
        page: /^[1-9]\d{0,4}$/,
      });
      if (asked && view === "overview") statDays = Number(asked.range);
      if (asked && view === "members") members.setQuery(asked);
      // Đang sửa dở thì giữ nguyên, không tải đè.
      if (!data || !dirty()) {
        const next = await api("/chat-points");
        kit.setGuild?.(next.guild);
        take(next);
      }
      stats = null;
      openView(view, { replace: true });
    },
    dirty,
    reset() {
      data = draft = saved = stats = shell = null;
      $("points-body").replaceChildren();
    },
  };
};
