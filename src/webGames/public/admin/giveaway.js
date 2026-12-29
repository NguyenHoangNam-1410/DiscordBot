"use strict";

// Tab Giveaway của trang quản trị. app.js gọi window.AdminGiveaway(kit) với các hàm dùng chung.
window.AdminGiveaway = (kit) => {
  const icon = window.AdminIcon;
  const { $, el, api, status, ask, rolePicker, roleChip, fold } = kit;
  const LIMITS = {
    title: 255,
    content: 700,
    prize: 50,
    winners: 20,
    roles: 10,
  };
  const STATUS = {
    draft: ["Nháp", "draft"],
    running: ["Đang chạy", "running"],
    ended: ["Đã kết thúc", "ended"],
    cancelled: ["Đã hủy", "cancelled"],
  };
  let list = null; // dữ liệu chung: kênh, role, cấu hình, danh sách
  let current = null; // giveaway đang mở (null = trang danh sách)
  let draft = null;
  let savedJson = "";
  let configDraft = null;
  let busy = false;

  // ---- Cú pháp Discord: <#id>, <@&id>, <@id>, @id, #id, ID thô ----------------
  function refIds(text) {
    const ids = [];
    for (const match of String(text || "").matchAll(
      /<(?:#|@&|@!?)(\d{17,20})>|[@#]?(\d{17,20})/g,
    ))
      ids.push(match[1] || match[2]);
    return ids;
  }
  const vnParts = (ms) => {
    const date = new Date(ms + 7 * 3_600_000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
  };
  const fromVn = (value) => {
    const match = String(value || "").match(
      /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/,
    );
    if (!match) return null;
    const [y, mo, d, h, mi] = match.slice(1).map(Number);
    return Date.UTC(y, mo - 1, d, h - 7, mi);
  };
  const vnText = (ms) =>
    new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      dateStyle: "short",
      timeStyle: "short",
    }).format(ms);
  const roleById = (id) => list.roles.find((role) => role.id === id);
  const channelItems = () =>
    list.channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      icon: icon.channel(channel.kind),
      color: null,
    }));

  function badge(state) {
    const [text, kind] = STATUS[state] || [state, ""];
    return el("span", `ga-status ${kind}`, text);
  }
  function dirty() {
    return Boolean(current && draft && JSON.stringify(draft) !== savedJson);
  }

  // ---- Danh sách -----------------------------------------------------------
  function renderList() {
    const body = $("giveaway-body");
    body.replaceChildren();
    const head = el("div", "ga-head");
    head.append(el("h2", "", "Giveaway"));
    const create = el("button", "primary", [icon("plus"), "Tạo giveaway"]);
    create.type = "button";
    create.addEventListener("click", () => open("new"));
    head.append(create);
    body.append(head);
    body.append(
      el(
        "p",
        "muted",
        "Tạo nhanh bằng /giveaway tao trong Discord hoặc bấm Tạo giveaway. Người dùng bấm nút trên hộp giveaway để tham gia; bot tự công bố kết quả khi hết giờ.",
      ),
    );
    if (list.canConfigure) body.append(configCard());
    const items = el("div", "ga-list");
    if (!list.giveaways.length)
      items.append(
        el(
          "p",
          "st-card empty",
          "Chưa có giveaway nào. Bấm Tạo giveaway để bắt đầu.",
        ),
      );
    for (const item of list.giveaways) {
      const row = el("button", "ga-row");
      row.type = "button";
      row.append(el("span", "ga-seq", `#${item.seq}`));
      const info = el("span", "ga-info");
      info.append(el("span", "ga-title", item.title || "Chưa có tiêu đề"));
      const meta = [];
      if (item.prize) meta.push(["gift", item.prize]);
      if (item.status === "running")
        meta.push(
          ["clock", vnText(item.endsAt)],
          ["users", `${item.entries} người tham gia`],
        );
      if (item.status === "ended")
        meta.push(
          ["trophy", `${item.winnerIds.length}/${item.winners} người thắng`],
          ["users", `${item.entries} người tham gia`],
        );
      info.append(
        el(
          "span",
          "muted ga-meta",
          meta.map(([glyph, text]) => el("span", "", [icon(glyph), text])),
        ),
      );
      row.append(info, badge(item.status));
      row.addEventListener("click", () => open(item.seq));
      items.append(row);
    }
    body.append(items);
  }

  function configCard() {
    const saved = JSON.stringify(list.config);
    configDraft = configDraft || JSON.parse(saved);
    const card = el("section", "perm");
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", "Cấu hình chung"));
    card.append(head);
    card.append(
      el(
        "p",
        "muted",
        "Lời nhắn gửi kèm hộp giveaway khi bắt đầu. {ping} = role đề cập (mặc định là role ping này), {title} = tiêu đề, {prize} = phần thưởng.",
      ),
    );
    card.append(
      singleRole("Role ping", configDraft.pingRoleId, (id) => {
        configDraft.pingRoleId = id;
        renderList();
      }),
    );
    const area = el("textarea", "am-words ga-announce");
    area.maxLength = 500;
    area.value = configDraft.announce;
    area.setAttribute("aria-label", "Lời nhắn khi bắt đầu");
    area.addEventListener("input", () => {
      configDraft.announce = area.value;
      save.disabled = JSON.stringify(configDraft) === saved;
    });
    card.append(area);
    const save = el("button", "primary", "Lưu cấu hình chung");
    save.type = "button";
    save.disabled = JSON.stringify(configDraft) === saved;
    save.addEventListener("click", async () => {
      save.disabled = true;
      save.setAttribute("aria-busy", "true");
      try {
        list.config = await api("/giveaway-config", {
          method: "POST",
          body: JSON.stringify({ config: configDraft }),
        });
        configDraft = null;
        status("Đã lưu thành công", "ok");
        renderList();
      } catch (error) {
        status(error.message, "error");
        save.disabled = false;
      } finally {
        save.removeAttribute("aria-busy");
      }
    });
    const row = el("div", "ga-actions");
    row.append(save);
    card.append(row);
    if (JSON.stringify(configDraft) !== saved) card.classList.add("changed");
    return card;
  }

  // ---- Ô chọn role/kênh (gõ tên hoặc dán <@&id>, <#id>) ------------------------
  function pickerWithRefs(key, label, options) {
    const box = rolePicker(key, label, options);
    const input = box.querySelector("input");
    // Dán cú pháp Discord rồi Enter: thêm thẳng theo ID.
    input.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Enter") return;
        const ids = refIds(input.value);
        if (!ids.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const items = options.roles.filter(
          (item) => ids.includes(item.id) && !options.taken(item),
        );
        if (!items.length) {
          status(
            `Không tìm thấy ${label.toLowerCase()} theo ID đã nhập.`,
            "error",
          );
          return;
        }
        if (options.onChooseMany) options.onChooseMany(items);
        else options.onChoose(items[0]);
      },
      true,
    );
    return box;
  }
  function singleRole(label, value, set, disabled = false) {
    const wrap = el("div");
    const row = el("div", "log-row");
    row.append(el("span", "", label));
    wrap.append(row);
    const chips = el("div", "chips");
    const role = value && roleById(value);
    if (role) chips.append(roleChip(role, label, !disabled, () => set(null)));
    else chips.append(el("span", "muted", "Chưa chọn."));
    wrap.append(chips);
    if (!disabled)
      wrap.append(
        pickerWithRefs("ga-" + label, label, {
          roles: list.roles,
          taken: (item) => item.id === value,
          onChoose: (item) => set(item.id),
          placeholder: "Tìm role hoặc dán <@&ID>…",
          ariaLabel: label,
        }),
      );
    return wrap;
  }
  function multiRole(label, ids, set, { exclude = [], hint = "" } = {}) {
    const wrap = el("div");
    const row = el("div", "log-row");
    row.append(el("span", "", `${label} (${ids.length}/${LIMITS.roles})`));
    wrap.append(row);
    if (hint) wrap.append(el("p", "muted small-note", hint));
    const chips = kit.chipRow("ga-" + label);
    for (const id of ids) {
      const role = roleById(id);
      if (role)
        chips.append(
          roleChip(role, label, true, () =>
            set(ids.filter((other) => other !== id)),
          ),
        );
    }
    if (!ids.length) chips.append(el("span", "muted", "Không có."));
    wrap.append(chips);
    if (ids.length < LIMITS.roles)
      wrap.append(
        pickerWithRefs("ga-" + label, label, {
          roles: list.roles,
          taken: (item) => ids.includes(item.id) || exclude.includes(item.id),
          onChoose: (item) => set([...ids, item.id].sort()),
          onChooseMany: (items) =>
            set(
              [...new Set([...ids, ...items.map((item) => item.id)])]
                .slice(0, LIMITS.roles)
                .sort(),
            ),
          placeholder: "Tìm role hoặc dán <@&ID>…",
          ariaLabel: `Thêm ${label.toLowerCase()}`,
        }),
      );
    return wrap;
  }

  // ---- Trình sửa -------------------------------------------------------------
  function toDraft(giveaway) {
    return {
      channelId: giveaway.channelId || null,
      title: giveaway.title || "",
      content: giveaway.content || "",
      prize: giveaway.prize || "",
      winners: giveaway.winners || 1,
      timeMode: giveaway.duration || !giveaway.endsAt ? "duration" : "at",
      duration: giveaway.duration || "",
      at: giveaway.endsAt ? vnParts(giveaway.endsAt) : "",
      emoji: giveaway.emoji || "🎉",
      requiredRoles: giveaway.requiredRoles || [],
      bannedRoles: giveaway.bannedRoles || [],
      mentionRoles: giveaway.mentionRoles ?? null,
      rewardRoleId: giveaway.rewardRoleId || null,
      sponsorId: giveaway.sponsorId || null,
      sponsor: giveaway.sponsor || null,
    };
  }
  function payload() {
    const out = {
      channelId: draft.channelId,
      title: draft.title,
      content: draft.content,
      prize: draft.prize,
      winners: Number(draft.winners),
      emoji: draft.emoji,
      requiredRoles: draft.requiredRoles,
      bannedRoles: draft.bannedRoles,
      mentionRoles: draft.mentionRoles,
      rewardRoleId: draft.rewardRoleId,
      sponsorId: draft.sponsorId,
    };
    const timingChanged =
      !current.id ||
      current.status === "draft" ||
      JSON.stringify([draft.timeMode, draft.duration, draft.at]) !==
        JSON.stringify(
          (({ timeMode, duration, at }) => [timeMode, duration, at])(
            JSON.parse(savedJson),
          ),
        );
    if (timingChanged) {
      if (draft.timeMode === "at") out.endsAt = fromVn(draft.at);
      else out.duration = draft.duration.trim();
    }
    if (current.status === "running") delete out.channelId;
    return out;
  }
  function field(label, node, note) {
    const wrap = el("label", "ga-field");
    const head = el("span", "ga-label", label);
    wrap.append(head, node);
    if (note) wrap.append(el("span", "muted small-note", note));
    return wrap;
  }
  function counter(input, max) {
    const count = el("span", "ga-count", `${input.value.length}/${max}`);
    input.addEventListener("input", () => {
      count.textContent = `${input.value.length}/${max}`;
    });
    return count;
  }
  function textInput(key, max, { area = false, placeholder = "" } = {}) {
    const input = el(
      area ? "textarea" : "input",
      area ? "am-words" : "ga-input",
    );
    input.maxLength = max;
    input.value = draft[key];
    input.placeholder = placeholder;
    input.disabled = locked();
    input.addEventListener("input", () => {
      draft[key] = input.value;
      changed();
    });
    const wrap = el("div", "ga-text");
    wrap.append(input, counter(input, max));
    return wrap;
  }
  const locked = () =>
    current.status === "ended" || current.status === "cancelled";

  function renderEditor() {
    const body = $("giveaway-body");
    body.replaceChildren();
    const back = el("button", "ghost small", [icon("arrow-left"), "Danh sách"]);
    back.type = "button";
    back.addEventListener("click", async () => {
      if (dirty() && !(await kit.askDiscard())) return;
      close();
    });
    const head = el("div", "ga-head");
    const title = el(
      "h2",
      "",
      current.id ? `Giveaway #${current.seq}` : "Giveaway mới",
    );
    head.append(back, title);
    if (current.id) head.append(badge(current.status));
    body.append(head);
    if (current.status === "running")
      body.append(
        el(
          "p",
          "muted",
          `Đang chạy · ${current.entries} người tham gia · kết thúc ${vnText(current.endsAt)} (giờ VN). Sửa nội dung sẽ cập nhật ngay hộp giveaway.`,
        ),
      );
    if (current.status === "ended") {
      const won = (current.winnerUsers || []).filter(Boolean);
      body.append(
        el(
          "p",
          "muted",
          `Đã kết thúc ${vnText(current.endedAt)} · ${current.entries} người tham gia · người thắng: ${
            won.length ? won.map((user) => user.name).join(", ") : "không có"
          }`,
        ),
      );
    }

    const grid = el("div", "ga-grid");
    const form = el("section", "perm ga-form");
    // Kênh
    const channelWrap = el("div");
    const chosen = channelItems().find((item) => item.id === draft.channelId);
    const chips = el("div", "chips");
    if (chosen)
      chips.append(
        roleChip(
          chosen,
          "kênh",
          !locked() && current.status !== "running",
          () => {
            draft.channelId = null;
            changed(true);
          },
        ),
      );
    else chips.append(el("span", "muted", "Chưa chọn kênh."));
    channelWrap.append(chips);
    if (!locked() && current.status !== "running")
      channelWrap.append(
        pickerWithRefs("ga-channel", "Kênh", {
          roles: channelItems(),
          taken: (item) => item.id === draft.channelId,
          onChoose: (item) => {
            draft.channelId = item.id;
            changed(true);
          },
          placeholder: chosen
            ? "Đổi kênh: tìm tên hoặc dán <#ID>…"
            : "Tìm kênh hoặc dán <#ID>…",
          ariaLabel: "Chọn kênh giveaway",
        }),
      );
    form.append(
      field(
        "Kênh",
        channelWrap,
        current.status === "running"
          ? "Giveaway đang chạy, không đổi kênh được."
          : "",
      ),
    );
    form.append(
      field(
        "Tiêu đề",
        textInput("title", LIMITS.title, {
          placeholder: "Ví dụ: Quà Giáng sinh",
        }),
        "Hiện in hoa, in đậm trên cùng hộp.",
      ),
    );
    form.append(
      field(
        "Nội dung",
        textInput("content", LIMITS.content, {
          area: true,
          placeholder: "Mô tả, luật chơi, cách nhận thưởng…",
        }),
      ),
    );
    form.append(
      field(
        "Phần thưởng",
        textInput("prize", LIMITS.prize, {
          placeholder: "Ví dụ: Nitro 1 tháng",
        }),
      ),
    );

    const winners = el("input", "am-number");
    winners.type = "number";
    winners.min = 1;
    winners.max = LIMITS.winners;
    winners.value = draft.winners;
    winners.disabled = locked();
    winners.addEventListener("input", () => {
      draft.winners = winners.value;
      changed();
    });
    form.append(
      field(
        "Số người thắng",
        winners,
        `1–${LIMITS.winners} người, không trùng nhau.`,
      ),
    );

    // Thời gian: thời lượng hoặc chọn thời điểm trên lịch.
    const timing = el("div", "ga-timing");
    const modes = el("div", "ga-modes");
    for (const [mode, text] of [
      ["duration", "Thời lượng"],
      ["at", "Chọn thời điểm"],
    ]) {
      const option = el("label", "ga-mode");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "ga-time";
      radio.checked = draft.timeMode === mode;
      radio.disabled = locked();
      radio.addEventListener("change", () => {
        draft.timeMode = mode;
        changed(true);
      });
      option.append(radio, el("span", "", text));
      modes.append(option);
    }
    timing.append(modes);
    if (draft.timeMode === "duration") {
      const input = el("input", "am-duration");
      input.value = draft.duration;
      input.placeholder = "1d12h";
      input.disabled = locked();
      input.setAttribute("aria-label", "Thời lượng");
      input.addEventListener("input", () => {
        draft.duration = input.value;
        changed();
      });
      timing.append(input);
    } else {
      const input = el("input", "ga-input ga-datetime");
      input.type = "datetime-local";
      input.value = draft.at;
      input.min = vnParts(Date.now() + 60_000);
      input.disabled = locked();
      input.setAttribute("aria-label", "Thời điểm kết thúc (giờ Việt Nam)");
      input.addEventListener("input", () => {
        draft.at = input.value;
        changed();
      });
      timing.append(input);
    }
    form.append(
      field(
        "Kết thúc",
        timing,
        locked()
          ? ""
          : draft.timeMode === "duration"
            ? current.status === "running"
              ? "Tính lại từ lúc lưu. Ví dụ 30m, 2h, 1d12h."
              : "Tính từ lúc bấm Bắt đầu. Ví dụ 30m, 2h, 1d12h."
            : "Giờ Việt Nam (UTC+7).",
      ),
    );

    const emoji = el("input", "ga-input ga-emoji");
    emoji.value = draft.emoji;
    emoji.maxLength = 64;
    emoji.disabled = locked();
    emoji.placeholder = "🎉";
    emoji.addEventListener("input", () => {
      // :ten: → emoji của server.
      const named = emoji.value.trim().match(/^:([\w~]{2,32}):$/);
      const found = named && list.emojis.find((item) => item.name === named[1]);
      draft.emoji = found
        ? `<${found.animated ? "a" : ""}:${found.name}:${found.id}>`
        : emoji.value.trim();
      changed();
    });
    form.append(
      field(
        "Emoji nút tham gia",
        emoji,
        "Emoji thường (🎉) hoặc emoji server: :tên: hoặc <:tên:ID>.",
      ),
    );
    grid.append(form);

    // Xem trước hộp giveaway.
    grid.append(preview());
    body.append(grid);

    // Nâng cao
    const advanced = el("details", "perm ga-advanced");
    advanced.open =
      draft.requiredRoles.length ||
      draft.bannedRoles.length ||
      draft.mentionRoles ||
      draft.rewardRoleId ||
      draft.sponsorId
        ? true
        : false;
    advanced.append(
      el("summary", "perm-title", "Cấu hình nâng cao (không bắt buộc)"),
    );
    const inner = el("div", "ga-advanced-body");
    if (!locked()) {
      inner.append(
        multiRole(
          "Role chỉ định",
          draft.requiredRoles,
          (ids) => {
            draft.requiredRoles = ids;
            changed(true);
          },
          {
            exclude: draft.bannedRoles,
            hint: "Có chọn thì chỉ người có ít nhất một role này được tham gia.",
          },
        ),
      );
      inner.append(
        multiRole(
          "Role cấm",
          draft.bannedRoles,
          (ids) => {
            draft.bannedRoles = ids;
            changed(true);
          },
          {
            exclude: draft.requiredRoles,
            hint: "Có role này thì không được tham gia, kể cả khi có role chỉ định.",
          },
        ),
      );
      inner.append(mentionEditor());
      const reward = singleRole("Role thưởng", draft.rewardRoleId, (id) => {
        draft.rewardRoleId = id;
        changed(true);
      });
      reward.append(
        el(
          "p",
          "muted small-note",
          "Người thắng được bot cấp role này (bot cần quyền Quản lý role, role bot phải cao hơn).",
        ),
      );
      inner.append(reward);
      inner.append(sponsorEditor());
    } else inner.append(el("p", "muted", "Giveaway đã kết thúc."));
    advanced.append(inner);
    body.append(advanced);

    body.append(actions());
  }

  function mentionEditor() {
    const wrap = el("div");
    const auto = draft.mentionRoles === null;
    const defaults = draft.requiredRoles.length
      ? draft.requiredRoles
      : list.config.pingRoleId
        ? [list.config.pingRoleId]
        : [];
    const row = el("label", "perm-above");
    const toggle = el("span", "switch toggle");
    const input = el("input");
    input.type = "checkbox";
    input.checked = auto;
    input.setAttribute("aria-label", "Role đề cập tự động");
    input.addEventListener("change", () => {
      draft.mentionRoles = input.checked ? null : [...defaults];
      changed(true);
    });
    toggle.append(input, el("span"));
    row.append(
      toggle,
      el(
        "span",
        "",
        "Role đề cập tự động: role chỉ định, nếu không có thì role ping chung",
      ),
    );
    if (auto) {
      const head = el("div", "log-row");
      head.append(el("span", "", "Role đề cập"));
      wrap.append(head);
      const chips = kit.chipRow("ga-mentions");
      for (const id of defaults) {
        const role = roleById(id);
        if (role) chips.append(roleChip(role, "mention", false));
      }
      if (!defaults.length) chips.append(el("span", "muted", "Không ping ai."));
      wrap.append(chips, row);
      return wrap;
    }
    wrap.append(
      multiRole("Role đề cập", draft.mentionRoles, (ids) => {
        draft.mentionRoles = ids;
        changed(true);
      }),
      row,
    );
    return wrap;
  }

  function sponsorEditor() {
    const wrap = el("div");
    const head = el("div", "log-row");
    head.append(el("span", "", "Tài trợ bởi"));
    wrap.append(head);
    const chips = el("div", "chips");
    if (draft.sponsorId) {
      const user = draft.sponsor || {
        id: draft.sponsorId,
        name: draft.sponsorId,
      };
      const chip = el("span", "role-chip plain user-chip");
      if (user.avatar) {
        const img = el("img", "avatar");
        img.src = user.avatar;
        img.alt = "";
        chip.append(img);
      }
      chip.append(el("span", "role-name", user.name));
      const remove = el("button", "remove", [icon("x")]);
      remove.type = "button";
      remove.setAttribute("aria-label", "Bỏ nhà tài trợ");
      remove.addEventListener("click", () => {
        draft.sponsorId = null;
        draft.sponsor = null;
        changed(true);
      });
      chip.append(remove);
      chips.append(chip);
    } else chips.append(el("span", "muted", "Không có."));
    wrap.append(chips);
    const input = el("input", "picker");
    input.placeholder = "Dán <@ID>, @ID hoặc ID người dùng rồi Enter";
    input.setAttribute("aria-label", "Nhà tài trợ");
    const lookup = async () => {
      const [id] = refIds(input.value);
      if (!id) return;
      try {
        draft.sponsor = await api(`/users/${id}`);
        draft.sponsorId = draft.sponsor.id;
        changed(true);
      } catch (error) {
        status(error.message, "error");
      }
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        lookup();
      }
    });
    input.addEventListener("change", lookup);
    const box = el("div", "role-picker");
    box.append(input);
    wrap.append(box);
    return wrap;
  }

  // Bản xem trước gần giống hộp trong Discord.
  function preview() {
    const box = el("section", "ga-preview");
    box.append(el("div", "ga-preview-label", "Xem trước"));
    const roles =
      draft.mentionRoles ??
      (draft.requiredRoles.length
        ? draft.requiredRoles
        : list.config.pingRoleId
          ? [list.config.pingRoleId]
          : []);
    const ping = roles.map((id) => "@" + (roleById(id)?.name || id)).join(" ");
    const announce = list.config.announce
      .replaceAll("{ping}", ping)
      .replaceAll("{title}", draft.title)
      .replaceAll("{prize}", draft.prize)
      .trim();
    if (announce && current.status !== "ended")
      box.append(el("p", "ga-announce-text", announce));
    const embed = el(
      "div",
      "ga-embed" +
        (current.status === "running" || current.status === "draft"
          ? ""
          : " done"),
    );
    embed.append(
      el("div", "ga-embed-title", (draft.title || "Giveaway").toUpperCase()),
    );
    if (draft.content) embed.append(el("div", "ga-embed-desc", draft.content));
    const fields = el("div", "ga-embed-fields");
    const add = (name, value, wide = false) => {
      const item = el("div", "ga-embed-field" + (wide ? " wide" : ""));
      item.append(el("div", "ga-embed-name", name), el("div", "", value));
      fields.append(item);
    };
    // Cùng thứ tự với hộp trên Discord: ô nhỏ theo cặp (tối đa 2 cột), ô rộng ở cuối.
    const wide = [];
    if (draft.prize) add("Phần thưởng", draft.prize);
    if (current.status === "ended") {
      const won = (current.winnerUsers || []).filter(Boolean);
      add("Tham gia", `${current.entries} người`);
      wide.push([
        "Người thắng",
        won.length
          ? won.map((user) => "@" + user.name).join(", ")
          : "Không có ai đủ điều kiện",
      ]);
    } else {
      add("Số người thắng", String(draft.winners || 1));
      let ends = "";
      if (draft.timeMode === "at" && fromVn(draft.at))
        ends = vnText(fromVn(draft.at));
      else if (draft.duration) ends = `sau ${draft.duration} kể từ lúc bắt đầu`;
      if (current.status === "running" && savedJson === JSON.stringify(draft))
        ends = vnText(current.endsAt);
      add("Kết thúc", ends || "chưa đặt");
    }
    if (draft.sponsorId)
      add("Tài trợ bởi", "@" + (draft.sponsor?.name || draft.sponsorId));
    if (draft.rewardRoleId)
      add(
        "Role thưởng",
        "@" + (roleById(draft.rewardRoleId)?.name || draft.rewardRoleId),
      );
    const rules = [];
    const names = (ids) =>
      ids.map((id) => "@" + (roleById(id)?.name || id)).join(" ");
    if (draft.requiredRoles.length)
      rules.push("Chỉ dành cho " + names(draft.requiredRoles));
    if (draft.bannedRoles.length)
      rules.push("Không dành cho " + names(draft.bannedRoles));
    if (rules.length && current.status !== "ended")
      wide.push(["Điều kiện", rules.join("\n")]);
    for (const [name, value] of wide) add(name, value, true);
    embed.append(fields);
    embed.append(
      el(
        "div",
        "ga-embed-footer",
        `Giveaway #${current.seq || "?"} · ${current.status === "ended" ? "Đã kết thúc" : current.status === "cancelled" ? "Đã hủy" : "Kết thúc"}`,
      ),
    );
    box.append(embed);
    const button = el(
      "span",
      "ga-embed-button" +
        (current.status === "running" || current.status === "draft"
          ? ""
          : " done"),
    );
    const emoji = /^<a?:/.test(draft.emoji) ? "🙂" : draft.emoji || "🎉";
    button.textContent =
      current.status === "ended"
        ? `${emoji} Đã kết thúc · ${current.entries} người tham gia`
        : current.status === "cancelled"
          ? `${emoji} Đã hủy`
          : `${emoji} Tham gia (${current.entries || 0})`;
    box.append(button);
    return box;
  }

  function actions() {
    const bar = el("div", "ga-actions ga-bar");
    // question(): hỏi xác nhận trước khi chạy handler; trả về false thì thôi.
    const button = (text, kind, handler, question = null) => {
      const node = el("button", kind, text);
      node.type = "button";
      node.disabled = busy;
      // Đang chờ máy chủ: khóa cả thanh, nút vừa bấm hiện con trỏ chờ.
      node.addEventListener("click", async (event) => {
        if (question && !(await question())) return;
        const started = !busy;
        const result = handler(event);
        if (started && busy) {
          node.setAttribute("aria-busy", "true");
          for (const other of bar.querySelectorAll("button"))
            other.disabled = true;
        }
        try {
          await result;
        } finally {
          node.removeAttribute("aria-busy");
        }
      });
      bar.append(node);
      return node;
    };
    const state = current.status || "draft";
    if (state === "draft" || state === "running") {
      const save = button(current.id ? "Lưu" : "Lưu nháp", "primary", () =>
        saveDraft(),
      );
      save.disabled = busy || (current.id && !dirty());
    }
    if (state === "draft")
      button(
        [icon("rocket"), "Bắt đầu ngay"],
        "primary go",
        async () => {
          if (dirty() || !current.id) {
            if (!(await saveDraft({ quiet: true }))) return;
          }
          await act("start", "Đã bắt đầu giveaway.");
        },
        () => {
          const channel = channelItems().find(
            (item) => item.id === draft.channelId,
          );
          return ask("Bắt đầu giveaway ngay?", {
            note: `Đăng vào ${channel ? "#" + channel.name : "kênh đã chọn"} và ping role đề cập.`,
            ok: "Bắt đầu",
          });
        },
      );
    if (state === "running") {
      button(
        "Kết thúc ngay",
        "ghost",
        () => act("end", "Đã kết thúc và công bố kết quả."),
        () => {
          if (dirty()) return status("Hãy lưu thay đổi trước.", "error");
          return ask("Kết thúc giveaway ngay?", {
            note: "Bot chọn và công bố người thắng luôn.",
            ok: "Kết thúc",
            danger: true,
          });
        },
      );
      button(
        "Hủy giveaway",
        "ghost danger",
        () => act("cancel", "Đã hủy giveaway."),
        () =>
          // Nút "Hủy" của hộp thoại dễ nhầm với hủy giveaway nên nút đồng ý ghi rõ.
          ask("Hủy giveaway này?", {
            note: "Không ai thắng, hộp giveaway chuyển sang Đã hủy.",
            ok: "Hủy giveaway",
            cancel: "Quay lại",
            danger: true,
          }),
      );
    }
    if (state === "draft" && current.id)
      button(
        "Xóa nháp",
        "ghost danger",
        () => act("cancel", "Đã xóa nháp."),
        () => ask("Xóa giveaway nháp này?", { ok: "Xóa nháp", danger: true }),
      );
    if (state === "ended") {
      const count = el("input", "am-number");
      count.type = "number";
      count.min = 1;
      count.max = LIMITS.winners;
      count.value = current.winners || 1;
      count.setAttribute("aria-label", "Số người reroll");
      bar.append(el("span", "muted", "Reroll"), count);
      button(
        [icon("refresh-cw"), "Reroll"],
        "primary",
        () =>
          act("reroll", "Đã reroll, kết quả đăng ở kênh giveaway.", {
            count: Number(count.value),
          }),
        () =>
          ask(`Chọn thêm ${count.value} người thắng mới?`, {
            note: "Không trùng người đã thắng. Kết quả đăng ở kênh giveaway.",
            ok: "Reroll",
          }),
      );
    }
    return bar;
  }

  async function saveDraft({ quiet = false } = {}) {
    busy = true;
    try {
      const view = await api(`/giveaways/${current.id ? current.seq : "new"}`, {
        method: "POST",
        body: JSON.stringify({ giveaway: payload() }),
      });
      setCurrent(view);
      if (!quiet) status("Đã lưu thành công", "ok");
      return true;
    } catch (error) {
      status(error.message, "error");
      return false;
    } finally {
      busy = false;
      renderEditor();
    }
  }
  async function act(action, message, body = {}) {
    busy = true;
    try {
      const view = await api(`/giveaways/${current.seq}/${action}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      status(message, "ok");
      if (view.deleted) {
        close();
        return;
      }
      setCurrent(view);
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (current) renderEditor();
    }
  }

  function setCurrent(view) {
    current = view;
    draft = toDraft(view);
    savedJson = JSON.stringify(draft);
    kit.setPath(view.seq);
  }
  function changed(rerender = false) {
    if (rerender) renderEditor();
    else {
      // Cập nhật xem trước và nút Lưu mà không vẽ lại ô đang gõ.
      const old = document.querySelector(".ga-preview");
      if (old) old.replaceWith(preview());
      const bar = document.querySelector(".ga-bar");
      if (bar) bar.replaceWith(actions());
    }
  }
  async function refreshList() {
    list = await api("/giveaways");
    kit.setGuild?.(list.guild);
  }
  async function open(ref) {
    try {
      if (!list) await refreshList();
      if (ref === "new") {
        current = { status: "draft", entries: 0, winnerUsers: [] };
        draft = toDraft({ channelId: null, winners: 1 });
        savedJson = JSON.stringify(draft);
        kit.setPath(null);
      } else setCurrent(await api(`/giveaways/${ref}`));
      renderEditor();
    } catch (error) {
      status(error.message, "error");
    }
  }
  async function close() {
    current = null;
    draft = null;
    kit.setPath(null);
    try {
      await refreshList();
    } catch (error) {
      status(error.message, "error");
    }
    renderList();
  }
  async function show(ref = null) {
    // Đang sửa dở thì giữ nguyên trang soạn, kể cả khi bấm Quay lại.
    const same = current && String(current.seq) === String(ref);
    if (current && (same || dirty())) {
      kit.setPath(current.seq ?? null, true);
      return renderEditor();
    }
    if (ref) return open(ref);
    current = draft = null;
    try {
      await refreshList();
      renderList();
    } catch (error) {
      status(error.message, "error");
    }
  }
  return {
    show,
    dirty,
    reset() {
      list = current = draft = configDraft = null;
    },
    fold,
  };
};
