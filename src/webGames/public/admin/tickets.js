"use strict";

// Trang Phiếu: cài đặt và danh sách phiếu. app.js gọi window.AdminTickets(kit).
window.AdminTickets = (kit) => {
  const { $, el, api, status, rolePicker, roleChip } = kit;
  const { ui, compose } = kit;
  const { field, counted } = compose;
  const TABS = [
    ["settings", "Cài đặt"],
    ["list", "Danh sách"],
  ];
  const BASE = { view: "settings", status: "" };
  const link = kit.urlState("tickets");
  let query = { ...BASE };
  let data = null;
  let draft = null;
  let savedJson = "";
  let busy = false;
  let bar = null;
  let area = null;
  let list = null; // { people, rows, more }
  let ticket = 0;

  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;
  const number = (value) => value.toLocaleString("vi-VN");
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  function button(text, cls, onClick) {
    const node = el("button", cls, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  // ---- Cài đặt -----------------------------------------------------------------
  function toggle(label, key) {
    const wrap = el("label", "bo-toggle");
    const input = el("input");
    input.type = "checkbox";
    input.checked = draft[key];
    input.disabled = busy;
    input.addEventListener("change", () => {
      draft[key] = input.checked;
      render();
    });
    wrap.append(input, el("span", "", label));
    return wrap;
  }
  function textField(label, tag, key) {
    const input = el(tag, tag === "input" ? "ga-input" : "am-words");
    input.setAttribute("aria-label", label);
    // Nút chèn role, kênh, emoji ghi vào ô nội dung vừa dùng gần nhất.
    if (tag === "textarea") {
      area ||= input;
      input.addEventListener("focus", () => (area = input));
    }
    return field(
      label,
      counted(input, data.limits[key], {
        value: draft[key],
        disabled: busy,
        onInput(value) {
          draft[key] = value;
          refresh();
        },
      }),
    );
  }
  function categoryField(id, label, key, hint) {
    return compose.channelField(id, {
      channels: data.categories.map((item) => ({
        ...item,
        kind: "category",
        postable: true,
      })),
      value: draft[key],
      disabled: busy,
      label,
      hint,
      noun: "Danh mục",
      placeholder: "Tìm danh mục…",
      ariaLabel: `Chọn ${label.toLowerCase()}`,
      onPick(value) {
        draft[key] = value;
        render();
      },
    });
  }
  function roleField() {
    const chips = el("div", "chips");
    for (const id of draft.roleIds)
      chips.append(
        roleChip(
          data.roles.find((role) => role.id === id) || {
            id,
            name: "Role đã xóa",
          },
          "role",
          !busy,
          () => {
            draft.roleIds = draft.roleIds.filter((item) => item !== id);
            render();
          },
        ),
      );
    const nodes = draft.roleIds.length ? [chips] : [];
    if (draft.roleIds.length < data.limits.roles)
      nodes.push(
        rolePicker("tk-role", "Role", {
          roles: data.roles.map((role) => ({ ...role, note: "" })),
          taken: (role) => draft.roleIds.includes(role.id),
          onChoose: (role) => {
            draft.roleIds.push(role.id);
            render();
          },
          placeholder: "Thêm role…",
          ariaLabel: "Thêm role phụ trách",
          refocus: false,
        }),
      );
    return field(
      "Role phụ trách",
      nodes,
      "Xem và chat trong mọi phiếu, dùng được lệnh /phieu. Đổi role chỉ áp dụng cho phiếu tạo sau đó.",
    );
  }
  function embedOf(text, title, body) {
    const embed = el("div", "ga-embed");
    embed.style.borderLeftColor = draft.color;
    const head = el("div", "ga-embed-title");
    text.inline(head, title, false);
    embed.append(head);
    if (body.trim()) embed.append(text.rich(body));
    return embed;
  }
  function preview() {
    const text = compose.text(data);
    const box = el("section", "ga-preview");
    box.id = "tk-preview";
    box.append(
      el("div", "ga-preview-label", "Tin tạo phiếu"),
      embedOf(text, draft.title.trim() || "Tiêu đề", draft.description),
      el("span", "nc-button tk-button", draft.button.trim() || "Tạo phiếu"),
      el("div", "ga-preview-label tk-second", "Tin đầu trong phiếu"),
      embedOf(text, "Phiếu #0001", draft.welcome),
    );
    return box;
  }
  function settings() {
    const group = el("div", "bo-group");
    group.append(
      el(
        "p",
        "muted",
        "Thành viên bấm nút, bot mở một kênh riêng chỉ người đó và role phụ trách thấy. Đóng phiếu thì người tạo chỉ còn xem.",
      ),
      toggle("Bật tạo phiếu", "enabled"),
    );
    if (draft.enabled && data.config.enabled && !data.config.messageId) {
      const note = el(
        "div",
        "warn",
        "Tin tạo phiếu đã bị xóa trên Discord nên không ai tạo phiếu được. ",
      );
      note.append(button("Đăng lại", "ghost small", save));
      group.append(note);
    }
    area = null;
    const color = el("input", "an-color");
    color.type = "color";
    color.value = draft.color;
    color.disabled = busy;
    color.setAttribute("aria-label", "Màu viền khung");
    color.addEventListener("input", () => {
      draft.color = color.value;
      refresh();
    });
    const max = el("input", "st-select bo-number");
    [max.min, max.max] = data.limits.maxOpen.map(String);
    max.type = "number";
    max.value = String(draft.maxOpen);
    max.disabled = busy;
    max.setAttribute("aria-label", "Số phiếu mỗi người mở cùng lúc");
    max.addEventListener("input", () => {
      draft.maxOpen = max.value === "" ? "" : Number(max.value);
      refresh();
    });
    const after = el("input", "am-duration");
    after.value = draft.deleteAfter;
    after.placeholder = "7d, 12h, 1d12h…";
    after.maxLength = 40;
    after.disabled = busy;
    after.setAttribute("aria-label", "Tự xóa sau khi đóng");
    after.addEventListener("input", () => {
      draft.deleteAfter = after.value.trim();
      refresh();
    });
    const numbers = el("div", "nc-numbers");
    numbers.append(
      field(
        "Tự xóa sau khi đóng",
        after,
        "Ví dụ 7d, 12h. Để trống = không tự xóa. Áp dụng cho phiếu đóng sau khi lưu.",
      ),
      field("Số phiếu mỗi người mở cùng lúc", max),
    );
    const form = el("div", "nc-form");
    form.append(
      compose.channelField("tk-channel", {
        channels: data.channels,
        value: draft.channelId,
        disabled: busy,
        label: "Kênh đăng nút tạo phiếu",
        hint: "Người cần tạo phiếu phải xem được kênh này và đọc được lịch sử tin nhắn.",
        onPick(id) {
          draft.channelId = id;
          render();
        },
      }),
      categoryField("tk-open", "Danh mục phiếu", "openCategoryId"),
      categoryField(
        "tk-closed",
        "Danh mục phiếu đã đóng",
        "closedCategoryId",
        "Mỗi danh mục chứa tối đa 50 kênh.",
      ),
      compose.channelField("tk-log", {
        channels: data.channels,
        value: draft.logChannelId,
        disabled: busy,
        label: "Kênh ghi log",
        ariaLabel: "Chọn kênh ghi log",
        hint: "Ghi mỗi lần tạo, đóng, mở lại, xóa. Nên chọn kênh chỉ quản trị xem được. Để trống = không ghi.",
        onPick(id) {
          draft.logChannelId = id;
          render();
        },
      }),
      roleField(),
      toggle("Ping role phụ trách khi có phiếu mới", "ping"),
      numbers,
      textField("Tiêu đề", "input", "title"),
      textField("Nội dung", "textarea", "description"),
      textField("Chữ trên nút", "input", "button"),
      textField("Lời nhắn trong phiếu", "textarea", "welcome"),
      ...compose.insertTools("tk-ref", data, () => area),
      field("Màu viền", color),
    );
    const grid = el("div", "ga-grid");
    grid.append(form, preview());
    group.append(grid);
    return group;
  }
  function saveBar() {
    const box = el("div", "savebar gc-savebar");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Thay đổi chưa lưu");
    const actions = el("div", "actions");
    const undo = button("Hoàn tác", "ghost", () => {
      draft = JSON.parse(savedJson);
      render();
    });
    const submit = button("Lưu", "primary", save);
    actions.append(undo, submit);
    box.append(el("span", "gc-dirty", "Cài đặt chưa lưu"), actions);
    bar = { box, undo, submit };
    return box;
  }
  function refresh() {
    $("tk-preview")?.replaceWith(preview());
    if (!bar) return;
    bar.box.hidden = !dirty();
    bar.undo.disabled = bar.submit.disabled = busy;
    bar.submit.setAttribute("aria-busy", String(busy));
    const mark = $("tk-tab-settings")?.querySelector(".gc-count");
    if (mark) mark.hidden = !dirty();
  }
  async function save() {
    if (busy) return;
    busy = true;
    render();
    try {
      const view = await api("/tickets", {
        method: "POST",
        body: JSON.stringify(draft),
      });
      apply(view);
      if (view.warnings.length)
        status("Đã lưu. " + view.warnings.join(" "), "error");
      else status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }

  // ---- Danh sách ------------------------------------------------------------------
  async function loadList(more = false) {
    const mine = ++ticket;
    const next = await api(
      "/tickets/list?" +
        new URLSearchParams({
          status: query.status,
          ...(more ? { before: list.rows.at(-1).seq } : {}),
        }),
    );
    if (mine !== ticket) return;
    list = more
      ? {
          ...next,
          people: { ...list.people, ...next.people },
          rows: [...list.rows, ...next.rows],
        }
      : next;
    drawList();
  }
  const reloadList = (more) =>
    loadList(more).catch((error) => status(error.message, "error"));
  function ticketRow(row) {
    const nameOf = (id) => list.people[id]?.name || `Tài khoản ${id}`;
    const item = el("li", "au-row");
    const main = el("div", "au-main");
    const head = el("div", "au-head");
    const title = el("p", "au-title");
    const name = row.channelId
      ? el("a", "", row.name)
      : el("strong", "", row.name);
    if (row.channelId) {
      name.href = `https://discord.com/channels/${data.guild.id}/${row.channelId}`;
      name.target = "_blank";
      name.rel = "noopener noreferrer";
    }
    title.append(
      el("span", `mo-kind tk-${row.status}`, data.statuses[row.status]),
      " ",
      name,
      ` · ${nameOf(row.userId)}`,
    );
    head.append(title, el("span", "au-meta", timeOf(row.createdAt)));
    main.append(head);
    const notes = [
      row.closedAt &&
        `Đóng ${timeOf(row.closedAt)}${row.closedBy ? ` bởi ${nameOf(row.closedBy)}` : ""}`,
      row.deleteAt && `tự xóa ${timeOf(row.deleteAt)}`,
      row.deletedAt &&
        `${row.closedAt ? "xóa" : "Xóa"} ${timeOf(row.deletedAt)}${row.deletedBy ? ` bởi ${nameOf(row.deletedBy)}` : ""}`,
    ].filter(Boolean);
    if (notes.length) main.append(el("p", "mo-note", notes.join(" · ")));
    item.append(ui.avatar(list.people[row.userId] || {}), main);
    return item;
  }
  function drawList() {
    const host = $("tk-list");
    if (!host || !list) return;
    host.replaceChildren();
    if (list.rows.length) {
      const rows = el("ol", "au-list");
      rows.append(...list.rows.map(ticketRow));
      host.append(rows);
    } else
      host.append(
        ui.empty(
          query.status ? "Không có phiếu nào khớp." : "Chưa có phiếu nào.",
        ),
      );
    if (list.more)
      host.append(button("Xem thêm", "ghost small", () => reloadList(true)));
  }
  function listCard() {
    const card = ui.card("Danh sách phiếu");
    const filter = el("div", "st-toolbar-row au-filters");
    filter.append(
      ui.selectField(
        "Trạng thái",
        [
          ["", "Tất cả"],
          ...Object.entries(data.statuses).map(([key, label]) => [
            key,
            `${label} (${number(data.counts[key] || 0)})`,
          ]),
        ],
        query.status,
        (value) => {
          query.status = value;
          link.write(query, BASE);
          list = null;
          render();
        },
      ),
    );
    const host = el("div");
    host.id = "tk-list";
    card.append(filter, host);
    return card;
  }

  // ---- Khung trang -----------------------------------------------------------------
  function tabs() {
    const box = el("div", "filters gc-tabs");
    box.setAttribute("role", "tablist");
    box.setAttribute("aria-label", "Phiếu");
    TABS.forEach(([key, label], index) => {
      const pick = (view) => {
        query.view = view;
        link.write(query, BASE);
        render();
        $(`tk-tab-${view}`).focus();
      };
      const on = key === query.view;
      const tab = button("", "chip" + (on ? " active" : ""), () => pick(key));
      tab.id = `tk-tab-${key}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(on));
      tab.setAttribute("aria-controls", "tk-panel");
      tab.tabIndex = on ? 0 : -1;
      tab.append(el("span", "", label));
      if (key === "settings") {
        const mark = el("span", "gc-count", "•");
        mark.title = "Có thay đổi chưa lưu";
        tab.append(mark);
      }
      tab.addEventListener("keydown", (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        pick(TABS[(index + step + TABS.length) % TABS.length][0]);
      });
      box.append(tab);
    });
    return kit.glide(box, "tickets");
  }
  function render() {
    const body = $("tickets-body");
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(el("h2", "", "Phiếu"));
    body.append(head);
    bar = null;
    if (!data) return;
    const panel = el("div", "bo-config-panel");
    panel.id = "tk-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `tk-tab-${query.view}`);
    panel.append(query.view === "list" ? listCard() : settings());
    body.append(tabs(), panel, saveBar());
    refresh();
    if (query.view === "list") list ? drawList() : reloadList();
  }
  function apply(view) {
    data = view;
    const { messageId, ...config } = view.config;
    savedJson = JSON.stringify({
      ...config,
      deleteAfter: config.deleteAfter || "",
    });
    draft = JSON.parse(savedJson);
    kit.setGuild?.(view.guild);
  }
  return {
    async show() {
      query = link.read(BASE, { view: TABS, status: /^[a-z]+$/ }) || query;
      link.write(query, BASE, true);
      list = null;
      try {
        const view = await api("/tickets");
        // Đang sửa dở thì giữ bản nháp.
        const keep = dirty() ? draft : null;
        apply(view);
        if (keep) draft = keep;
        render();
      } catch (error) {
        render();
        status(error.message, "error");
      }
    },
    dirty,
    reset() {
      ticket++;
      data = draft = list = null;
      query = { ...BASE };
      $("tickets-body").replaceChildren();
    },
  };
};
