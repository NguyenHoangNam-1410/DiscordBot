"use strict";

// Trang Điểm chat: cách tính điểm, kênh loại trừ, role theo mốc, nhập từ Tatsu, bảng xếp hạng.
// app.js gọi window.AdminChatPoints(kit).
window.AdminChatPoints = (kit) => {
  const { $, el, api, status, rolePicker, roleChip, ui, compose } = kit;
  const { field, radios } = compose;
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
  let savedJson = "";
  let busy = false;
  let compared = null;
  let channelQuery = "";
  let fixedChannel = false; // đang chọn "Kênh chỉ định" cho tin lên mốc
  const opened = new Set(); // category đang mở
  const adjust = { userId: "", delta: "" };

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
  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;
  const button = (text, className, onClick, disabled = false) => {
    const node = el("button", className, text);
    node.type = "button";
    node.disabled = busy || disabled;
    node.addEventListener("click", onClick);
    return node;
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
    savedJson = JSON.stringify(draft);
  }
  function refresh() {
    const save = $("cp-save");
    if (save) save.disabled = busy || !dirty();
    const note = $("cp-dirty");
    if (note) note.textContent = dirty() ? "Có thay đổi chưa lưu" : "";
  }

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
      "Cộng vào cùng tổng điểm. Chỉ tính khi kênh có từ 2 người không tắt loa; không tính bot và kênh AFK. Kênh và role loại trừ bên dưới áp dụng cho cả voice.",
    );
    box.append(
      check("Cộng điểm khi ngồi voice", voice.enabled, false, (on) => {
        voice.enabled = on;
        render();
      }),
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
        check("Tính cả người tắt mic", voice.countMuted, false, (on) => {
          voice.countMuted = on;
          render();
        }),
      );
      box.append(form);
    }
    const total = data.summary.voice;
    if (total) {
      const actions = el("div", "ga-actions");
      actions.append(
        el("span", "muted", `Đã cộng ${number(total)} điểm voice.`),
        button("Gỡ hết điểm voice", "ghost small danger", () => {
          if (
            !confirm(
              `Trừ ${number(total)} điểm voice khỏi tổng điểm của mọi người? Role đã nhận vẫn giữ.`,
            )
          )
            return;
          run("/clear-voice", {}, (view) => {
            takeScores(view);
            status(
              `✅ Đã gỡ điểm voice của ${number(view.result)} người.`,
              "ok",
            );
          });
        }),
      );
      box.append(actions);
    }
    return box;
  }

  // ---- Loại trừ ----------------------------------------------------------------
  function toggleChannel(id, on, children = []) {
    const drop = new Set([id, ...children]);
    draft.noChannels = draft.noChannels.filter((other) => !drop.has(other));
    if (on) draft.noChannels.push(id);
    draft.noChannels.sort();
  }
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
  function channelTree() {
    const tree = el("div", "cp-tree");
    tree.id = "cp-tree";
    const query = channelQuery.trim().toLowerCase().replace(/^#/, "");
    const redraw = (focus) => {
      tree.replaceWith(channelTree());
      $("cp-tree").querySelector(`[data-id="${focus}"] input`)?.focus();
      refresh();
    };
    for (const group of data.channelGroups) {
      const whole = Boolean(group.id) && draft.noChannels.includes(group.id);
      const hit = group.name.toLowerCase().includes(query);
      const shown = group.channels.filter(
        (channel) => hit || channel.name.toLowerCase().includes(query),
      );
      if (query && !hit && !shown.length) continue;
      const count = group.channels.filter((channel) =>
        draft.noChannels.includes(channel.id),
      ).length;
      const node = el("div", "cp-group");
      const head = el("div", "cp-group-head");
      const key = group.id || "none";
      const open = Boolean(query) || opened.has(key);
      const toggle = button(open ? "▾" : "▸", "cp-toggle", () => {
        if (opened.has(key)) opened.delete(key);
        else opened.add(key);
        redraw(key);
        $("cp-tree").querySelector(`[data-id="${key}"] .cp-toggle`)?.focus();
      });
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", `Các kênh trong ${group.name}`);
      head.dataset.id = key;
      head.append(toggle);
      if (group.id)
        head.append(
          check(group.name, whole, false, (on) => {
            toggleChannel(
              group.id,
              on,
              group.channels.map((channel) => channel.id),
            );
            redraw(group.id);
          }),
        );
      else head.append(el("span", "", group.name));
      head.append(
        el(
          "span",
          "muted cp-count",
          whole
            ? "Loại trừ cả category"
            : count
              ? `Loại trừ ${count}/${group.channels.length} kênh`
              : `${group.channels.length} kênh`,
        ),
      );
      node.append(head);
      if (open) {
        const list = el("div", "cp-channels");
        for (const channel of shown) {
          const line = check(
            (["voice", "stage"].includes(channel.kind) ? "🔊 " : "#") +
              channel.name,
            whole || draft.noChannels.includes(channel.id),
            whole,
            (on) => {
              toggleChannel(channel.id, on);
              redraw(channel.id);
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
    return tree;
  }
  function excludeCard() {
    const box = ui.card(
      "Không tính điểm",
      "Tích category để loại trừ mọi kênh bên trong, kể cả kênh tạo sau này; hoặc mở ra để chọn từng kênh. Thread tính theo kênh chứa nó.",
    );
    const search = el("input", "ga-input");
    search.type = "search";
    search.placeholder = "Tìm category hoặc kênh…";
    search.setAttribute("aria-label", "Tìm kênh loại trừ");
    search.value = channelQuery;
    search.addEventListener("input", () => {
      channelQuery = search.value;
      $("cp-tree").replaceWith(channelTree());
    });
    const chips = el("div", "chips");
    for (const id of draft.noRoles)
      chips.append(
        roleChip(roleById(id), "role", !busy, () => {
          draft.noRoles = draft.noRoles.filter((other) => other !== id);
          render();
        }),
      );
    box.append(
      search,
      channelTree(),
      field("Role không được tính điểm", [
        ...(draft.noRoles.length ? [chips] : []),
        rolePicker("cp-no-role", "Role", {
          roles: data.roles.map((role) => ({ ...role, note: "" })),
          taken: (role) => draft.noRoles.includes(role.id),
          onChoose: (role) => {
            draft.noRoles.push(role.id);
            render();
          },
          placeholder: "＋ Thêm role…",
          ariaLabel: "Thêm role không được tính điểm",
          refocus: false,
        }),
      ]),
    );
    return box;
  }

  // ---- Role theo mốc -------------------------------------------------------------
  function rewardsCard() {
    const box = ui.card(
      "Role theo mốc",
      "Bot gắn role ở lần được cộng điểm kế tiếp sau khi đủ mốc, nên người đã đủ điểm từ trước sẽ nhận khi họ chat.",
    );
    const rows = el("div", "rr-rows");
    draft.rewards.forEach((row, index) => {
      const line = el("div", "rr-row");
      const points = el("input", "ga-input");
      points.type = "number";
      points.min = 1;
      points.max = data.limits.total;
      points.value = row.points;
      points.placeholder = "Điểm";
      points.disabled = busy;
      points.setAttribute("aria-label", `Điểm của mốc ${index + 1}`);
      points.addEventListener("input", () => {
        row.points = points.value === "" ? "" : Number(points.value);
        refresh();
      });
      const target = el("div", "rr-role");
      if (row.roleId) {
        const role = roleById(row.roleId);
        target.append(
          roleChip(role || { name: "Role đã xóa" }, "role", !busy, () => {
            row.roleId = null;
            render();
          }),
        );
        const problem = role ? role.problem : "Chọn role khác";
        if (problem) target.append(el("span", "bo-warn", problem));
      } else
        target.append(
          rolePicker("cp-role-" + index, "Role", {
            roles: data.roles
              .filter((role) => !role.problem)
              .map((role) => ({ ...role, note: "" })),
            taken: (role) =>
              draft.rewards.some((other) => other.roleId === role.id),
            onChoose: (role) => {
              row.roleId = role.id;
              render();
            },
            placeholder: "Chọn role…",
            ariaLabel: `Role của mốc ${index + 1}`,
            refocus: false,
          }),
        );
      const remove = button("×", "ghost small", () => {
        draft.rewards.splice(index, 1);
        render();
      });
      remove.setAttribute("aria-label", `Xóa mốc ${index + 1}`);
      line.append(points, target, remove);
      rows.append(line);
    });
    box.append(rows);
    if (draft.rewards.length < data.limits.rewards)
      box.append(
        button("＋ Thêm mốc", "chip rr-add", () => {
          draft.rewards.push({ points: "", roleId: null });
          render();
        }),
      );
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
      "Gửi khi thành viên vừa chat đủ điểm và nhận được role. Người đã đủ điểm từ trước chỉ nhận role, không có tin.",
    );
    box.append(
      check("Gửi tin khi lên mốc", levelUp.enabled, false, (on) => {
        levelUp.enabled = on;
        render();
      }),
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

  // ---- Tatsu -------------------------------------------------------------------
  async function run(path, payload, done) {
    if (busy) return;
    busy = true;
    render();
    try {
      done(
        await api("/chat-points" + path, {
          method: "POST",
          body: JSON.stringify(payload),
        }),
      );
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }
  // Giữ phần cấu hình đang sửa dở khi chỉ số điểm thay đổi.
  function takeScores(view) {
    data = { ...data, summary: view.summary, board: view.board };
  }
  function importTatsu() {
    const { people } = data.summary;
    if (
      !confirm(
        `Nhập điểm từ Tatsu?${people ? ` Điểm hiện có của ${number(people)} người trong bot sẽ bị thay bằng điểm Tatsu, kể cả điểm voice và phần admin đã cộng/trừ.` : ""}`,
      )
    )
      return;
    status("Đang đọc bảng điểm Tatsu, có thể mất vài chục giây…");
    run("/import", {}, (view) => {
      compared = null;
      takeScores(view);
      status(`✅ Đã nhập điểm của ${number(view.result)} người.`, "ok");
    });
  }
  function compareTatsu() {
    status("Đang đọc bảng điểm Tatsu, có thể mất vài chục giây…");
    run("/compare", {}, (view) => {
      compared = view;
      status("");
    });
  }
  function comparison() {
    const { tatsu, bot, since } = compared;
    const box = el("div", "cp-compare");
    box.append(
      ui.tiles([
        ["Tatsu cộng thêm", number(tatsu)],
        ["Bot cộng thêm", number(bot)],
        [
          "Bot so với Tatsu",
          tatsu ? Math.round((bot / tatsu) * 100) + "%" : "—",
        ],
      ]),
      el("p", "muted small-note", `Tính từ lần nhập ${time(since)}.`),
    );
    const ratio = bot ? tatsu / bot : 0;
    const scaled = (value) =>
      Math.min(data.limits.points, Math.max(1, Math.round(value * ratio)));
    if (tatsu < 1000 || !bot)
      box.append(
        el(
          "p",
          "",
          "Chưa đủ dữ liệu để gợi ý. Để bot chạy thử khoảng 1 ngày rồi so lại.",
        ),
      );
    else if (Math.abs(ratio - 1) < 0.1)
      box.append(el("p", "", "Hai bên lệch dưới 10%, giữ mức hiện tại."));
    else {
      const [min, max] = [data.config.min, data.config.max].map(scaled);
      box.append(
        el(
          "p",
          "",
          `Để gần với Tatsu, đặt mỗi lần cộng từ ${number(min)} tới ${number(max)} điểm. Chỉ đúng nếu bạn chưa đổi cách tính từ lần nhập trên.`,
        ),
        button("Dùng mức này", "ghost", () => {
          Object.assign(draft, { min, max });
          render();
        }),
      );
    }
    return box;
  }
  function tatsuCard() {
    const last = data.summary.lastImport;
    const box = ui.card(
      "Nhập từ Tatsu",
      "Chạy thử song song với Tatsu, so mức điểm cho khớp, rồi nhập lại lần cuối trước khi mở để không ai mất điểm.",
    );
    if (!data.hasKey)
      box.append(
        el(
          "div",
          "warn",
          "Bot chưa đọc được TATSU_API_KEY. Thêm khóa vào .env trên máy chủ rồi khởi động lại bot.",
        ),
      );
    box.append(
      el(
        "p",
        "",
        last
          ? `Lần nhập gần nhất: ${time(last.at)}, ${number(last.people)} người, ${number(last.total)} điểm.`
          : "Chưa nhập lần nào.",
      ),
    );
    if (compared) box.append(comparison());
    const actions = el("div", "ga-actions");
    actions.append(
      button(
        last ? "Nhập lại" : "Nhập điểm",
        "ghost",
        importTatsu,
        !data.hasKey,
      ),
      button("So với Tatsu", "ghost", compareTatsu, !data.hasKey || !last),
    );
    box.append(actions);
    return box;
  }

  // ---- Bảng xếp hạng ---------------------------------------------------------------
  async function openPage(page) {
    if (busy) return;
    busy = true;
    try {
      takeScores(await api("/chat-points?page=" + page));
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      render();
    }
  }
  function boardCard() {
    const { board, summary } = data;
    const box = ui.card(
      "Bảng xếp hạng",
      `${number(summary.people)} người · ${number(summary.total)} điểm. Bấm một người để điền vào ô cộng/trừ.`,
    );
    const user = el("input", "ga-input");
    user.placeholder = "ID người dùng";
    user.value = adjust.userId;
    user.disabled = busy;
    user.setAttribute("aria-label", "ID người dùng");
    user.addEventListener("input", () => (adjust.userId = user.value.trim()));
    const delta = el("input", "ga-input");
    delta.type = "number";
    delta.placeholder = "Số điểm, ví dụ 500 hoặc -500";
    delta.value = adjust.delta;
    delta.disabled = busy;
    delta.setAttribute("aria-label", "Số điểm cộng hoặc trừ");
    delta.addEventListener("input", () => (adjust.delta = delta.value));
    const form = el("div", "cp-adjust");
    form.append(
      user,
      delta,
      button("Cộng/trừ", "ghost", () => {
        const userId = adjust.userId.match(/\d{17,20}/)?.[0];
        if (!userId || !Number(adjust.delta))
          return status("Nhập ID người dùng và số điểm khác 0.", "error");
        run("/adjust", { userId, delta: Number(adjust.delta) }, (view) => {
          takeScores(view);
          adjust.userId = adjust.delta = "";
          status(
            `✅ ${view.result.name} hiện có ${number(view.result.total)} điểm.`,
            "ok",
          );
        });
      }),
    );
    box.append(form);
    if (!board.rows.length) box.append(ui.empty("Chưa có ai có điểm."));
    const list = el("ol", "st-users");
    for (const row of board.rows) {
      const item = el("li");
      const line = el("button", "st-user");
      line.type = "button";
      line.append(
        el("span", "st-rank-no", "#" + row.rank),
        ui.avatar(row.person || {}),
        el(
          "span",
          "cp-name" + (row.person ? "" : " muted"),
          row.person?.name || `Đã rời server · ${row.userId}`,
        ),
        ...(row.voice
          ? [el("span", "muted cp-voice", `voice ${number(row.voice)}`)]
          : []),
        el("strong", "cp-total", number(row.total)),
      );
      line.addEventListener("click", () => {
        adjust.userId = row.userId;
        user.value = row.userId;
        delta.focus();
      });
      item.append(line);
      list.append(item);
    }
    box.append(list);
    if (board.pages > 1) {
      const pager = el("div", "ga-actions");
      pager.append(
        button(
          "← Trước",
          "ghost small",
          () => openPage(board.page - 1),
          board.page <= 1,
        ),
        el("span", "muted", `Trang ${board.page}/${board.pages}`),
        button(
          "Sau →",
          "ghost small",
          () => openPage(board.page + 1),
          board.page >= board.pages,
        ),
      );
      box.append(pager);
    }
    return box;
  }

  function save() {
    if (!dirty()) return;
    if (draft.levelUp.enabled && fixedChannel && !draft.levelUp.channelId)
      return status("Hãy chọn kênh gửi tin lên mốc.", "error");
    run("", draft, (view) => {
      take({ ...view, board: data.board });
      status("✅ Đã lưu cấu hình điểm chat.", "ok");
    });
  }
  function render() {
    const body = $("points-body");
    body.replaceChildren(el("h2", "", "Điểm chat"));
    if (!data) return;
    if (!data.canManageRoles && draft.rewards.length)
      body.append(
        el(
          "div",
          "warn",
          "Bot thiếu quyền Quản lý role nên chưa gắn được role cho ai.",
        ),
      );
    const grid = el("div", "cp-grid");
    const left = el("div", "cp-col");
    const right = el("div", "cp-col");
    left.append(
      rulesCard(),
      voiceCard(),
      excludeCard(),
      rewardsCard(),
      levelUpCard(),
    );
    right.append(tatsuCard(), boardCard());
    grid.append(left, right);
    const bar = el("div", "ga-actions ga-bar");
    const submit = button("Lưu", "primary", save);
    submit.id = "cp-save";
    const note = el("span", "muted");
    note.id = "cp-dirty";
    bar.append(submit, note);
    body.append(grid, bar);
    refresh();
  }
  return {
    async show() {
      // Đang sửa dở thì giữ nguyên, không tải đè.
      if (data && dirty()) return render();
      try {
        const view = await api("/chat-points");
        kit.setGuild?.(view.guild);
        take(view);
        status("");
      } catch (error) {
        status(error.message, "error");
      }
      render();
    },
    dirty,
    reset() {
      data = draft = compared = null;
    },
  };
};
