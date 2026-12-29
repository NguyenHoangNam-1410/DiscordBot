"use strict";

// Trang Reaction role: danh sách bảng, soạn emoji → role, đăng, sửa và xóa tin.
// app.js gọi window.AdminReactionRole(kit).
window.AdminReactionRole = (kit) => {
  const icon = window.AdminIcon;
  const { $, el, api, status, ask, rolePicker, roleChip, compose } = kit;
  const { field, radios } = compose;
  const MODES = [
    ["multi", "Nhiều role"],
    ["single", "Chỉ 1 role"],
  ];
  let data = null;
  let current = null; // bảng đang sửa; {} = bảng mới; null = danh sách
  let draft = null;
  let savedJson = "";
  let busy = false;
  let area = null;
  let activeRow = 0; // dòng nhận emoji khi bấm bảng emoji server

  const banner = compose.bannerInput({
    maxBytes: () => data.limits.banner,
    onChange: () => draft && render(),
    onError: (error) => status(error.message, "error"),
  });

  const roleById = (id) => data.roles.find((role) => role.id === id);
  const channelById = (id) => data.channels.find((item) => item.id === id);
  const snapshot = () => JSON.stringify([draft, banner.key()]);
  const dirty = () => Boolean(draft) && snapshot() !== savedJson;
  const text = () => compose.text(data);

  function open(panel, stay = false) {
    current = panel || {};
    draft = {
      channelId: panel && channelById(panel.channelId) ? panel.channelId : null,
      title: panel?.title || "",
      description: panel?.description || "",
      color: panel?.color || "#5865f2",
      mode: panel?.mode || "multi",
      items: panel ? panel.items.map((item) => ({ ...item })) : [row()],
    };
    if (panel?.banner)
      banner.saved(
        `/api/admin/reaction-roles/${panel.id}/banner?v=${panel.banner}`,
      );
    else banner.clear();
    savedJson = snapshot();
    activeRow = 0;
    render();
    if (!stay) scrollTo(0, 0);
  }
  const row = () => ({ emoji: "", roleId: null });
  function close() {
    current = draft = null;
    banner.clear();
    render();
  }

  // ---- Danh sách ---------------------------------------------------------------
  function list(body) {
    const head = el("div", "ga-head");
    const create = el("button", "primary", [icon("plus"), "Tạo bảng"]);
    create.type = "button";
    create.addEventListener("click", () => open(null));
    head.append(el("h2", "", "Reaction role"), create);
    body.append(
      head,
      el(
        "p",
        "muted",
        "Bot đăng một khung liệt kê emoji và role. Thành viên bấm emoji để nhận role, bấm lại để bỏ.",
      ),
    );
    const items = el("div", "ga-list");
    if (!data.panels.length)
      items.append(
        el(
          "p",
          "st-card empty",
          "Chưa có bảng nào. Bấm Tạo bảng để đăng bảng đầu tiên.",
        ),
      );
    for (const panel of data.panels) {
      const item = el("button", "ga-row");
      item.type = "button";
      const info = el("span", "ga-info");
      const channel = channelById(panel.channelId);
      info.append(
        el("span", "ga-title", panel.title.trim() || "Chưa có tiêu đề"),
        el(
          "span",
          "muted ga-meta",
          [
            channel
              ? "#" + channel.name
              : panel.draft && !panel.channelId
                ? "Chưa chọn kênh"
                : "Kênh đã xóa",
            `${panel.items.filter((row) => row.roleId).length} role`,
            panel.mode === "single" ? "chỉ 1 role" : "nhiều role",
          ].join(" · "),
        ),
      );
      item.append(
        info,
        panel.live
          ? el("span", "ga-status running", "Đang dùng")
          : panel.draft
            ? el("span", "ga-status", "Nháp")
            : el("span", "ga-status draft", "Tin đã bị xóa"),
      );
      item.addEventListener("click", () => open(panel));
      items.append(item);
    }
    body.append(items);
  }

  // ---- Xem trước ---------------------------------------------------------------
  function preview() {
    const box = el("section", "ga-preview");
    box.id = "rr-preview";
    box.append(el("div", "ga-preview-label", "Xem trước"));
    const embed = el("div", "ga-embed");
    embed.style.borderLeftColor = draft.color;
    const title = el("div", "ga-embed-title");
    text().inline(title, draft.title.trim() || "Tiêu đề", false);
    embed.append(title);
    if (draft.description.trim()) embed.append(text().rich(draft.description));
    const rows = draft.items.filter((item) => item.emoji || item.roleId);
    if (rows.length) {
      const lines = el("div", "an-text");
      for (const item of rows) {
        const line = el("div");
        text().inline(
          line,
          `${item.emoji || "?"} → ${item.roleId ? `<@&${item.roleId}>` : "…"}`,
          false,
        );
        lines.append(line);
      }
      embed.append(lines);
    }
    if (banner.view()) embed.append(banner.view());
    embed.append(
      el(
        "div",
        "ga-embed-footer",
        draft.mode === "single"
          ? "Bấm emoji để nhận role · chỉ giữ 1 role"
          : "Bấm emoji để nhận role · bấm lại để bỏ",
      ),
    );
    box.append(embed);
    const reactions = el("div", "rr-reactions");
    for (const item of rows.filter((entry) => entry.emoji)) {
      const chip = el("span", "rr-reaction");
      text().inline(chip, item.emoji, false);
      chip.append(el("span", "", "1"));
      reactions.append(chip);
    }
    box.append(reactions);
    return box;
  }
  const ready = () =>
    Boolean(
      draft.channelId &&
      draft.title.trim() &&
      draft.items.length &&
      draft.items.every((item) => item.emoji.trim() && item.roleId),
    );
  function refresh() {
    $("rr-preview")?.replaceWith(preview());
    const save = $("rr-save");
    if (save) save.disabled = busy || !ready() || (current.live && !dirty());
    const keep = $("rr-draft");
    if (keep) keep.disabled = busy || !dirty();
  }

  // ---- Biểu mẫu ----------------------------------------------------------------
  const counted = (input, max, key) =>
    compose.counted(input, max, {
      value: draft[key],
      disabled: busy,
      onInput(value) {
        draft[key] = value;
        refresh();
      },
    });
  function itemRow(item, index) {
    const line = el("div", "rr-row");
    const emoji = el("input", "ga-input rr-emoji");
    emoji.value = item.emoji;
    emoji.maxLength = 64;
    emoji.placeholder = "🎮";
    emoji.disabled = busy;
    emoji.setAttribute("aria-label", `Emoji dòng ${index + 1}`);
    emoji.addEventListener("focus", () => (activeRow = index));
    emoji.addEventListener("input", () => {
      item.emoji = emoji.value.trim();
      refresh();
    });
    const target = el("div", "rr-role");
    if (item.roleId) {
      const role = roleById(item.roleId) || { name: "Role đã xóa" };
      target.append(
        roleChip(role, "role", !busy, () => {
          item.roleId = null;
          render();
        }),
      );
      if (role.problem || !roleById(item.roleId))
        target.append(el("span", "bo-warn", role.problem || "Chọn role khác"));
    } else
      target.append(
        rolePicker("rr-role-" + index, "Role", {
          roles: data.roles
            .filter((role) => !role.problem)
            .map((role) => ({ ...role, note: "" })),
          taken: (role) => draft.items.some((row) => row.roleId === role.id),
          onChoose: (role) => {
            item.roleId = role.id;
            render();
          },
          placeholder: "Chọn role…",
          ariaLabel: `Role dòng ${index + 1}`,
          refocus: false,
        }),
      );
    const remove = el("button", "ghost small", [icon("x")]);
    remove.type = "button";
    remove.disabled = busy;
    remove.setAttribute("aria-label", `Xóa dòng ${index + 1}`);
    remove.addEventListener("click", () => {
      draft.items.splice(index, 1);
      activeRow = 0;
      render();
    });
    line.append(emoji, target, remove);
    return line;
  }
  function itemsField() {
    const rows = el("div", "rr-rows");
    draft.items.forEach((item, index) => rows.append(itemRow(item, index)));
    const nodes = [rows];
    if (draft.items.length < data.limits.items) {
      const add = el("button", "chip rr-add", [icon("plus"), "Thêm dòng"]);
      add.type = "button";
      add.disabled = busy;
      add.addEventListener("click", () => {
        draft.items.push(row());
        activeRow = draft.items.length - 1;
        render();
        $("rr-body").querySelectorAll(".rr-emoji")[activeRow]?.focus();
      });
      nodes.push(add);
    }
    if (data.emojis.length)
      nodes.push(
        compose.emojiPanel(
          data.emojis,
          (code) => {
            // Điền vào dòng đang chọn nếu còn trống, không thì dòng trống đầu tiên hoặc dòng mới.
            let target = draft.items[activeRow];
            if (!target || target.emoji)
              target = draft.items.find((item) => !item.emoji);
            if (!target) {
              if (draft.items.length >= data.limits.items) return;
              draft.items.push((target = row()));
            }
            target.emoji = code;
            emojiOpen = true;
            render();
          },
          "Chọn emoji server cho dòng",
        ),
      );
    const panel = nodes.at(-1);
    if (panel.tagName === "DETAILS") {
      panel.open = emojiOpen;
      panel.addEventListener("toggle", () => (emojiOpen = panel.open));
    }
    return field(
      `Emoji → role (${draft.items.length}/${data.limits.items})`,
      nodes,
      "Gõ emoji thường, :tên: của emoji server hoặc chọn bên dưới. Không chọn được role có quyền quản trị, role được cấp quyền trong bot hoặc role cao hơn bot.",
    );
  }
  let emojiOpen = false;
  function form() {
    const box = el("section", "perm ga-form an-form");
    const title = el("input", "ga-input");
    title.setAttribute("aria-label", "Tiêu đề");
    area = el("textarea", "am-words");
    area.setAttribute("aria-label", "Mô tả");
    const color = el("input", "an-color");
    color.type = "color";
    color.value = draft.color;
    color.setAttribute("aria-label", "Màu viền khung");
    color.addEventListener("input", () => {
      draft.color = color.value;
      refresh();
    });
    box.append(
      compose.channelField("rr-channel", {
        channels: data.channels,
        value: draft.channelId,
        disabled: busy,
        locked: current.live,
        onPick(id) {
          draft.channelId = id;
          render();
        },
      }),
      field("Tiêu đề", counted(title, data.limits.title, "title")),
      field("Mô tả (không bắt buộc)", [
        counted(area, data.limits.description, "description"),
        ...compose.insertTools("rr-ref", data, () => area),
      ]),
      banner.field(busy),
      field("Màu viền", color),
      field(
        "Mỗi người được chọn",
        radios("rr-mode", "Mỗi người được chọn", MODES, draft.mode, (mode) => {
          draft.mode = mode;
          render();
        }),
        draft.mode === "single"
          ? "Chọn role khác thì bot gỡ role cũ trong bảng này."
          : "",
      ),
      itemsField(),
    );
    const actions = el("div", "ga-actions");
    const save = el(
      "button",
      "primary",
      current.live
        ? "Lưu thay đổi"
        : current.id && !current.draft
          ? "Đăng lại"
          : "Đăng bảng",
    );
    save.type = "button";
    save.id = "rr-save";
    save.disabled = busy || !ready() || (current.live && !dirty());
    if (busy) save.setAttribute("aria-busy", "true");
    save.addEventListener("click", () => submit());
    actions.append(save);
    if (!current.live) {
      const keep = el("button", "ghost", "Lưu nháp");
      keep.type = "button";
      keep.id = "rr-draft";
      keep.disabled = busy || !dirty();
      keep.addEventListener("click", () => submit(true));
      actions.append(keep);
    }
    if (current.id) {
      const remove = el(
        "button",
        "ghost",
        current.draft ? "Xóa nháp" : "Xóa bảng",
      );
      remove.type = "button";
      remove.disabled = busy;
      remove.addEventListener("click", removePanel);
      actions.append(remove);
    }
    box.append(actions);
    return box;
  }
  async function run(path, payload, done) {
    busy = true;
    render();
    try {
      const view = await api(path, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      data = view;
      done(view);
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }
  function submit(asDraft = false) {
    if (busy || (asDraft ? !dirty() : !ready())) return;
    const had = current;
    const payload = { ...draft, banner: banner.payload(), asDraft };
    run("/reaction-roles" + (had.id ? "/" + had.id : ""), payload, (view) => {
      open(
        view.panels.find((panel) => panel.id === view.savedId),
        asDraft,
      );
      if (asDraft) status("Đã lưu nháp, chưa đăng lên Discord.", "ok");
      else if (view.warnings.length) status(view.warnings.join(" "), "error");
      else
        status(had.live ? "Đã cập nhật bảng." : "Đã đăng bảng vào kênh.", "ok");
    });
  }
  async function removePanel() {
    const kind = current.draft ? "nháp" : "bảng";
    if (
      busy ||
      !(await ask(`Xóa ${kind} "${current.title || "Chưa có tiêu đề"}"?`, {
        note: current.draft
          ? "Nháp chưa đăng lên Discord nên không ảnh hưởng ai."
          : "Tin trên Discord cũng bị xóa. Role thành viên đã nhận vẫn giữ.",
        ok: `Xóa ${kind}`,
        danger: true,
      }))
    )
      return;
    run(`/reaction-roles/${current.id}/delete`, {}, () => {
      current = draft = null;
      status(`Đã xóa ${kind}.`, "ok");
    });
  }
  function editor(body) {
    const head = el("div", "ga-head");
    const back = el("button", "ghost small", [icon("arrow-left"), "Danh sách"]);
    back.type = "button";
    back.disabled = busy;
    back.addEventListener("click", async () => {
      if (dirty() && !(await kit.askDiscard())) return;
      close();
    });
    head.append(
      back,
      el(
        "h2",
        "",
        current.draft ? "Bảng nháp" : current.id ? "Sửa bảng" : "Bảng mới",
      ),
    );
    if (current.live) {
      const link = el("a", "", "Mở tin trên Discord");
      link.href = `https://discord.com/channels/${data.guild.id}/${current.channelId}/${current.messageId}`;
      link.target = "_blank";
      link.rel = "noreferrer";
      head.append(link);
    }
    body.append(head);
    if (current.id && !current.live && !current.draft)
      body.append(
        el(
          "div",
          "warn",
          "Tin của bảng này đã bị xóa trên Discord. Chọn kênh rồi bấm Đăng lại, hoặc xóa bảng.",
        ),
      );
    const grid = el("div", "ga-grid");
    grid.append(form(), preview());
    body.append(grid);
  }
  function render() {
    const body = $("rr-body");
    body.replaceChildren();
    if (!data) return body.append(el("h2", "", "Reaction role"));
    if (!data.canManageRoles)
      body.append(
        el(
          "div",
          "warn",
          "Bot thiếu quyền Quản lý role nên chưa gắn được role cho ai.",
        ),
      );
    if (draft) editor(body);
    else list(body);
  }
  return {
    async show() {
      // Đang soạn dở thì giữ nguyên, không tải đè.
      if (data && dirty()) return render();
      try {
        data = await api("/reaction-roles");
        kit.setGuild?.(data.guild);
        current = draft = null;
        status("");
      } catch (error) {
        status(error.message, "error");
      }
      render();
    },
    dirty,
    reset() {
      data = current = draft = null;
    },
  };
};
