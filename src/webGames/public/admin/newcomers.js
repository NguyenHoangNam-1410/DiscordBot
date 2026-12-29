"use strict";

// Trang Thành viên mới: xác minh người mới và trả role cho người quay lại server.
// app.js gọi window.AdminNewcomers(kit).
window.AdminNewcomers = (kit) => {
  const { $, el, api, status, ask, iconButton, rolePicker, roleChip } = kit;
  const { ui, compose } = kit;
  const { field, counted } = compose;
  const TABS = [
    ["settings", "Cài đặt"],
    ["people", "Người chưa xác minh"],
    ["log", "Lịch sử"],
    ["access", "Kiểm tra quyền"],
  ];
  const STATES = {
    pending: "Chờ duyệt",
    rejected: "Đã từ chối",
    locked: "Sai nhiều lần",
    muted: "Đang bị mute",
  };
  const BASE = { view: "settings", q: "", result: "" };
  const link = kit.urlState("gate");
  let query = { ...BASE };
  let data = null;
  let draft = null;
  let savedJson = "";
  let busy = false;
  let bar = null;
  let area = null;
  let people = null; // { total, rows }
  let log = null; // { people, rows, more }
  let access = null; // { ready, checked, hasMute, setup, open, mute }
  let ticket = 0;

  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;
  const number = (value) => value.toLocaleString("vi-VN");
  const roleById = (id) =>
    data.roles.find((role) => role.id === id) || { id, name: "Role đã xóa" };
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  function ago(at) {
    const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
    if (minutes < 60) return `${minutes} phút`;
    if (minutes < 2880) return `${Math.floor(minutes / 60)} giờ`;
    const days = Math.floor(minutes / 1440);
    return days < 730
      ? `${number(days)} ngày`
      : `${Math.floor(days / 365)} năm`;
  }
  function button(text, cls, onClick) {
    const node = el("button", cls, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  // ---- Cài đặt -----------------------------------------------------------------
  const toggle = (label, get, set) =>
    kit.switchRow(
      label,
      get(),
      (on) => {
        set(on);
        render();
      },
      busy,
    );
  function numberField(label, key, hint) {
    const input = el("input", "st-select bo-number");
    const [min, max] = data.limits[key];
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.value = String(draft.verify[key]);
    input.disabled = busy;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => {
      draft.verify[key] = input.value === "" ? "" : Number(input.value);
      refresh();
    });
    return field(label, input, hint);
  }
  function textField(label, tag, key) {
    const input = el(tag, tag === "input" ? "ga-input" : "am-words");
    input.setAttribute("aria-label", label);
    const wrap = counted(input, data.limits[key], {
      value: draft.verify[key],
      disabled: busy,
      onInput(value) {
        draft.verify[key] = value;
        refresh();
      },
    });
    return [input, wrap];
  }
  function preview() {
    const { verify } = draft;
    const text = compose.text(data);
    const box = el("section", "ga-preview");
    box.id = "nc-preview";
    const embed = el("div", "ga-embed");
    embed.style.borderLeftColor = verify.color;
    const title = el("div", "ga-embed-title");
    text.inline(title, verify.title.trim() || "Tiêu đề", false);
    embed.append(title);
    if (verify.description.trim()) embed.append(text.rich(verify.description));
    box.append(
      el("div", "ga-preview-label", "Xem trước"),
      embed,
      el("span", "nc-button", verify.button.trim() || "Xác minh"),
    );
    return box;
  }
  function roleField() {
    const { verify } = draft;
    const nodes = [];
    const chosen = verify.roleId && roleById(verify.roleId);
    if (chosen) {
      const chips = el("div", "chips");
      chips.append(
        roleChip(chosen, "role", !busy, () => {
          verify.roleId = null;
          render();
        }),
      );
      if (chosen.problem)
        chips.append(
          el("span", "bo-warn", chosen.problem + ", chọn role khác"),
        );
      nodes.push(chips);
    }
    nodes.push(
      rolePicker("nc-role", "Role", {
        roles: data.roles
          .filter((role) => !role.problem)
          .map((role) => ({ ...role, note: "" })),
        taken: (role) => role.id === verify.roleId,
        onChoose: (role) => {
          verify.roleId = role.id;
          render();
        },
        placeholder: chosen ? "Đổi role…" : "Chọn role…",
        ariaLabel: "Role xác minh",
        refocus: false,
      }),
    );
    return field(
      "Role xác minh",
      nodes,
      "Role cho người mới xem các kênh của server.",
    );
  }
  function verifyGroup() {
    const { verify } = draft;
    const group = el("fieldset", "bo-group");
    group.append(
      el("legend", "", "Xác minh người mới"),
      el(
        "p",
        "muted",
        "Bot đăng một tin có nút. Người mới bấm nút, gõ mã trong ảnh chỉ mình họ thấy, đúng thì nhận role.",
      ),
      toggle(
        "Bật xác minh",
        () => verify.enabled,
        (value) => (verify.enabled = value),
      ),
    );
    if (verify.enabled && data.config.verify.enabled && !data.messageId) {
      const note = el(
        "div",
        "warn",
        "Tin xác minh đã bị xóa trên Discord nên người mới chưa xác minh được. ",
      );
      note.append(button("Đăng lại", "ghost small", save));
      group.append(note);
    }
    const [, title] = textField("Tiêu đề", "input", "title");
    const [description, text] = textField(
      "Nội dung",
      "textarea",
      "description",
    );
    area = description;
    const [, label] = textField("Chữ trên nút", "input", "button");
    const color = el("input", "an-color");
    color.type = "color";
    color.value = verify.color;
    color.disabled = busy;
    color.setAttribute("aria-label", "Màu viền khung");
    color.addEventListener("input", () => {
      verify.color = color.value;
      refresh();
    });
    const form = el("div", "nc-form");
    const numbers = el("div", "nc-numbers");
    numbers.append(
      numberField("Số lần thử", "attempts", "Sai đủ số lần này thì phải chờ."),
      numberField("Chờ khi sai nhiều lần (phút)", "lockMinutes"),
      numberField(
        "Duyệt tay tài khoản dưới (ngày)",
        "minAgeDays",
        "Tài khoản Discord mới hơn số ngày này phải chờ bạn duyệt. 0 = không dùng.",
      ),
      numberField(
        "Kick nếu chưa xác minh sau (giờ)",
        "kickHours",
        "Chỉ tính người vào server sau khi bật xác minh. 0 = không kick.",
      ),
    );
    form.append(
      compose.channelField("nc-channel", {
        channels: data.channels,
        value: verify.channelId,
        disabled: busy,
        label: "Kênh đăng nút xác minh",
        hint: "@everyone phải xem được kênh này và đọc được lịch sử tin nhắn.",
        onPick(id) {
          verify.channelId = id;
          render();
        },
      }),
      roleField(),
      field("Tiêu đề", title),
      field("Nội dung", [
        text,
        ...compose.insertTools("nc-ref", data, () => area),
      ]),
      field("Chữ trên nút", label),
      field("Màu viền", color),
      numbers,
    );
    const grid = el("div", "ga-grid");
    grid.append(form, preview());
    group.append(grid);
    return group;
  }
  // ---- DM dẫn tới tin xác minh ----
  function dmPreview() {
    const box = el("section", "ga-preview");
    box.id = "nc-dm-preview";
    const values = { user: "@Người mới", server: data.guild.name };
    const message = draft.dm.message.replace(
      /\{(user|server)\}/g,
      (_, key) => values[key],
    );
    box.append(
      el("div", "ga-preview-label", "Xem trước"),
      compose.text(data).rich(message.trim() || "Nội dung DM"),
      el("span", "nc-button nc-link", "Đến kênh xác minh"),
    );
    return box;
  }
  async function testDm(node) {
    node.disabled = true;
    try {
      await api("/newcomers/dm-test", {
        method: "POST",
        body: JSON.stringify({ message: draft.dm.message }),
      });
      status("Đã gửi, xem DM của bạn", "ok");
    } catch (error) {
      status(error.message, "error");
    }
    node.disabled = false;
  }
  function dmGroup() {
    const { dm } = draft;
    const group = el("fieldset", "bo-group");
    group.append(
      el("legend", "", "DM cho người mới"),
      el(
        "p",
        "muted",
        "Khoảng 1 phút sau khi vào server, ai chưa bấm xác minh sẽ nhận DM có nút dẫn thẳng tới tin xác minh. Người chặn DM sẽ không nhận được.",
      ),
      toggle(
        "Bật gửi DM",
        () => dm.enabled,
        (value) => (dm.enabled = value),
      ),
    );
    if (!dm.enabled) return group;
    if (!draft.verify.enabled)
      group.append(el("p", "warn", "Chỉ gửi khi xác minh đang bật."));
    if (data.dmPausedUntil)
      group.append(
        el(
          "p",
          "warn",
          `Tạm ngừng gửi tới ${timeOf(data.dmPausedUntil)} vì có nhiều người vào cùng lúc hoặc Discord đang hạn chế.`,
        ),
      );
    const input = el("textarea", "am-words");
    input.setAttribute("aria-label", "Nội dung DM");
    const tokens = el("div", "chips");
    for (const [token, tip] of [
      ["{user}", "Người mới"],
      ["{server}", "Tên server"],
    ]) {
      const chip = button(token, "chip", () =>
        compose.insertText(input, token),
      );
      chip.title = tip;
      tokens.append(chip);
    }
    const form = el("div", "nc-form");
    form.append(
      field("Nội dung", [
        counted(input, data.limits.message, {
          value: dm.message,
          disabled: busy,
          onInput(value) {
            dm.message = value;
            refresh();
          },
        }),
        tokens,
        ...(data.emojis.length
          ? [
              compose.emojiPanel(data.emojis, (code) =>
                compose.insertText(input, code),
              ),
            ]
          : []),
      ]),
    );
    const test = button("Gửi thử cho tôi", "ghost small bo-test", () =>
      testDm(test),
    );
    form.append(test);
    const grid = el("div", "ga-grid");
    grid.append(form, dmPreview());
    group.append(grid);
    return group;
  }
  function stickyGroup() {
    const { sticky } = draft;
    const group = el("fieldset", "bo-group");
    group.append(
      el("legend", "", "Trả role khi quay lại"),
      el(
        "p",
        "muted",
        "Bot nhớ role của người rời server và trả lại khi họ vào lại trong vòng 1 năm. Chỉ nhớ từ lúc bật. Người bị ban không được trả.",
      ),
      toggle(
        "Bật trả role",
        () => sticky.enabled,
        (value) => (sticky.enabled = value),
      ),
      toggle(
        "Trả cả role xác minh, không bắt xác minh lại",
        () => sticky.keepVerified,
        (value) => (sticky.keepVerified = value),
      ),
    );
    if (!sticky.keepVerified)
      group.append(
        el(
          "p",
          "bo-hint",
          "Khi xác minh đang bật, các role khác cũng chờ tới lúc xác minh xong mới trả.",
        ),
      );
    const chips = kit.chipRow("nc-excluded");
    for (const id of sticky.excluded)
      chips.append(
        roleChip(roleById(id), "role", !busy, () => {
          sticky.excluded = sticky.excluded.filter((item) => item !== id);
          render();
        }),
      );
    group.append(
      field(
        "Không trả các role này",
        [
          ...(sticky.excluded.length ? [chips] : []),
          rolePicker("nc-excluded", "Role", {
            roles: data.roles
              .filter((role) => !role.problem)
              .map((role) => ({ ...role, note: "" })),
            taken: (role) => sticky.excluded.includes(role.id),
            onChoose: (role) => {
              sticky.excluded.push(role.id);
              render();
            },
            placeholder: "Thêm role…",
            ariaLabel: "Role không trả",
            refocus: false,
          }),
        ],
        "Role có quyền quản trị, role được cấp quyền trong bot, role mute, role riêng của Booster và role cao hơn bot luôn không được trả.",
      ),
    );
    if (data.saved)
      group.append(
        el("p", "bo-hint", `Đang nhớ role của ${number(data.saved)} người.`),
      );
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
    $("nc-preview")?.replaceWith(preview());
    $("nc-dm-preview")?.replaceWith(dmPreview());
    if (!bar) return;
    bar.box.hidden = !dirty();
    bar.undo.disabled = bar.submit.disabled = busy;
    bar.submit.setAttribute("aria-busy", String(busy));
    const mark = $("nc-tab-settings")?.querySelector(".gc-count");
    if (mark) mark.hidden = !dirty();
  }
  async function save() {
    if (busy) return;
    busy = true;
    render();
    try {
      const view = await api("/newcomers", {
        method: "POST",
        body: JSON.stringify(draft),
      });
      apply(view);
      people = log = access = null;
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

  // ---- Người chưa xác minh ----------------------------------------------------------
  async function act(person, action, done) {
    try {
      await api("/newcomers/action", {
        method: "POST",
        body: JSON.stringify({ userId: person.id, action }),
      });
      status(done, "ok");
    } catch (error) {
      status(error.message, "error");
    }
    log = null;
    // Lỗi cũng tải lại: người này có thể vừa xác minh xong hoặc đã rời.
    await Promise.all([loadPeople(), loadConfig()]).catch((error) =>
      status(error.message, "error"),
    );
  }
  function personRow(person) {
    const item = el("li", "au-row mo-mute");
    const main = el("div", "au-main");
    const title = el("p", "au-title");
    const name = el("strong", "", person.name);
    name.title = "ID: " + person.id;
    title.append(name);
    if (person.state)
      title.append(" ", el("span", "mo-kind", STATES[person.state]));
    const note = el(
      "p",
      "mo-note",
      [
        `@${person.username}`,
        person.joinedAt && `vào ${ago(person.joinedAt)} trước`,
        `tài khoản tạo ${ago(person.createdAt)} trước`,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    note.title = [
      person.joinedAt && `Vào server: ${timeOf(person.joinedAt)}`,
      `Tạo tài khoản: ${timeOf(person.createdAt)}`,
    ]
      .filter(Boolean)
      .join("\n");
    main.append(title, note);
    item.append(ui.avatar(person), main);
    const pending = person.state === "pending";
    if (person.state !== "muted")
      item.append(
        iconButton(
          "check",
          pending ? "Duyệt" : "Gắn role xác minh",
          async () => {
            if (
              pending ||
              (await ask(`Gắn role xác minh cho ${person.name}?`, {
                note: "Người này sẽ không cần gõ mã trong ảnh.",
                ok: "Gắn role",
              }))
            )
              act(person, "grant", `Đã gắn role cho ${person.name}`);
          },
          { label: `${pending ? "Duyệt" : "Gắn role cho"} ${person.name}` },
        ),
      );
    if (pending)
      item.append(
        iconButton(
          "x",
          "Từ chối",
          async () => {
            if (
              await ask(`Từ chối ${person.name}?`, {
                note: "Người này vẫn ở trong server nhưng không tự xác minh được nữa. Bạn vẫn gắn role bằng tay được.",
                ok: "Từ chối",
                danger: true,
              })
            )
              act(person, "reject", `Đã từ chối ${person.name}`);
          },
          { label: `Từ chối ${person.name}`, danger: true },
        ),
      );
    return item;
  }
  async function loadPeople(more = false) {
    const mine = ++ticket;
    const next = await api(
      "/newcomers/members?" +
        new URLSearchParams({
          q: query.q,
          offset: more ? people.rows.length : 0,
        }),
    );
    if (mine !== ticket) return;
    people = more ? { ...next, rows: [...people.rows, ...next.rows] } : next;
    drawPeople();
  }
  const reloadPeople = (more) =>
    loadPeople(more).catch((error) => status(error.message, "error"));
  function drawPeople() {
    const host = $("nc-people");
    if (!host || !people) return;
    host.replaceChildren();
    $("nc-total").textContent = `${number(people.total)} người`;
    if (people.rows.length) {
      const list = el("ul", "au-list");
      list.append(...people.rows.map(personRow));
      host.append(list);
    } else
      host.append(
        ui.empty(
          query.q ? "Không tìm thấy ai." : "Ai cũng đã có role xác minh.",
        ),
      );
    if (people.rows.length < people.total)
      host.append(button("Xem thêm", "ghost small", () => reloadPeople(true)));
  }
  function peopleCard() {
    const card = ui.card("Người chưa xác minh");
    if (!data.config.verify.roleId) {
      card.append(ui.empty("Chọn role xác minh ở tab Cài đặt trước."));
      return card;
    }
    const total = el("p", "muted");
    total.id = "nc-total";
    card.querySelector(".st-card-head").append(total);
    const search = el("input", "st-select nc-search");
    search.type = "search";
    search.placeholder = "Tìm tên hoặc ID…";
    search.value = query.q;
    search.setAttribute("aria-label", "Tìm người chưa xác minh");
    let wait = null;
    search.addEventListener("input", () => {
      clearTimeout(wait);
      wait = setTimeout(() => {
        query.q = search.value.trim();
        link.write(query, BASE, true);
        reloadPeople();
      }, 300);
    });
    const host = el("div");
    host.id = "nc-people";
    card.append(search, host);
    return card;
  }

  // ---- Lịch sử --------------------------------------------------------------------------
  async function loadLog(more = false) {
    const mine = ++ticket;
    const next = await api(
      "/newcomers/log?" +
        new URLSearchParams({
          result: query.result,
          ...(more ? { before: log.rows.at(-1).id } : {}),
        }),
    );
    if (mine !== ticket) return;
    log = more
      ? {
          ...next,
          people: { ...log.people, ...next.people },
          rows: [...log.rows, ...next.rows],
        }
      : next;
    drawLog();
  }
  const reloadLog = (more) =>
    loadLog(more).catch((error) => status(error.message, "error"));
  function logRow(row) {
    const nameOf = (id) => log.people[id]?.name || `Tài khoản ${id}`;
    const item = el("li", "au-row");
    const main = el("div", "au-main");
    const head = el("div", "au-head");
    const title = el("p", "au-title");
    const name = el("strong", "", nameOf(row.userId));
    name.title = "ID: " + row.userId;
    title.append(
      el("span", "mo-kind", data.results[row.result] || row.result),
      " ",
      name,
    );
    head.append(title, el("span", "au-meta", timeOf(row.at)));
    main.append(head);
    if (row.byId) main.append(el("p", "mo-note", `Bởi ${nameOf(row.byId)}`));
    item.append(ui.avatar(log.people[row.userId] || {}), main);
    return item;
  }
  function drawLog() {
    const host = $("nc-log");
    if (!host || !log) return;
    host.replaceChildren();
    if (log.rows.length) {
      const list = el("ol", "au-list");
      list.append(...log.rows.map(logRow));
      host.append(list);
    } else
      host.append(
        ui.empty(query.result ? "Không có dòng nào khớp." : "Chưa có ai."),
      );
    if (log.more)
      host.append(button("Xem thêm", "ghost small", () => reloadLog(true)));
  }
  function logCard() {
    const card = ui.card("Lịch sử xác minh", "Giữ 90 ngày.");
    const filter = el("div", "st-toolbar-row au-filters");
    filter.append(
      ui.selectField(
        "Kết quả",
        [["", "Tất cả"], ...Object.entries(data.results)],
        query.result,
        (result) => {
          query.result = result;
          link.write(query, BASE);
          log = null;
          render();
        },
      ),
    );
    const host = el("div");
    host.id = "nc-log";
    card.append(filter, host);
    return card;
  }

  // ---- Kiểm tra quyền -------------------------------------------------------------------
  async function loadAccess() {
    const mine = ++ticket;
    const next = await api("/newcomers/access");
    if (mine !== ticket) return;
    access = next;
    drawAccess();
  }
  const reloadAccess = () =>
    loadAccess().catch((error) => status(error.message, "error"));
  function accessRow(row) {
    const item = el("li", "au-row");
    const main = el("div", "au-main");
    main.append(el("p", "au-title", row.title), el("p", "mo-note", row.fix));
    if (row.channels.length) {
      const chips = el("div", "chips");
      for (const channel of row.channels) {
        const chip = el("span", "mo-kind nc-channel-name");
        chip.append(
          window.AdminIcon(window.AdminIcon.channel(channel.type)),
          channel.name,
        );
        chips.append(chip);
      }
      // Nhiều kênh thì gập lại.
      if (row.channels.length > 4) {
        const more = el("details", "au-more");
        more.append(el("summary", "", `${row.channels.length} kênh`), chips);
        main.append(more);
      } else main.append(chips);
    }
    item.append(window.AdminIcon("triangle-alert", "nc-bad"), main);
    return item;
  }
  function drawAccess() {
    const host = $("nc-access");
    if (!host || !access) return;
    host.replaceChildren();
    if (!access.ready) {
      host.append(ui.empty("Chọn role xác minh ở tab Cài đặt và lưu trước."));
      return;
    }
    const groups = [
      ["Kênh và role xác minh", access.setup, "Đủ quyền."],
      [
        "Người chưa xác minh chat được",
        access.open,
        "Không có kênh nào.",
        "Tính cả khi họ đã có role khác, ví dụ role game chọn lúc vào server.",
      ],
      [
        "!mute không chặn được",
        access.mute,
        access.hasMute
          ? "Role mute chặn được ở mọi kênh chữ."
          : "Chưa chọn role mute ở trang Kiểm duyệt nên chưa kiểm tra.",
      ],
    ];
    for (const [title, rows, fine, note] of groups) {
      const group = el("section", "nc-access");
      group.append(el("h4", "", title));
      if (note) group.append(el("p", "bo-hint", note));
      if (rows.length) {
        const list = el("ul", "au-list");
        list.append(...rows.map(accessRow));
        group.append(list);
      } else {
        const skipped = rows === access.mute && !access.hasMute;
        const line = el("p", "nc-fine");
        line.append(
          window.AdminIcon(
            skipped ? "circle" : "circle-check",
            skipped ? "" : "nc-good",
          ),
          fine,
        );
        group.append(line);
      }
      host.append(group);
    }
  }
  function accessCard() {
    const card = ui.card(
      "Kiểm tra quyền",
      "Bot chỉ báo, không tự sửa quyền. Không tính quyền đặt riêng cho từng người và role quản lý.",
    );
    const again = iconButton("refresh-cw", "Kiểm tra lại", async () => {
      again.disabled = true;
      await reloadAccess();
      again.disabled = false;
    });
    const head = card.querySelector(".st-card-head");
    head.classList.add("nc-access-head");
    head.append(again);
    const host = el("div");
    host.id = "nc-access";
    card.append(host);
    return card;
  }

  // ---- Khung trang --------------------------------------------------------------------------
  function tabs() {
    const box = el("div", "filters gc-tabs");
    box.setAttribute("role", "tablist");
    box.setAttribute("aria-label", "Thành viên mới");
    TABS.forEach(([key, label], index) => {
      const pick = (view) => {
        query.view = view;
        link.write(query, BASE);
        render();
        $(`nc-tab-${view}`).focus();
      };
      const on = key === query.view;
      const tab = button("", "chip" + (on ? " active" : ""), () => pick(key));
      tab.id = `nc-tab-${key}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(on));
      tab.setAttribute("aria-controls", "nc-panel");
      tab.tabIndex = on ? 0 : -1;
      tab.append(el("span", "", label));
      if (key === "settings") {
        const mark = el("span", "gc-count", "•");
        mark.title = "Có thay đổi chưa lưu";
        tab.append(mark);
      }
      if (key === "people" && data.pending) {
        const mark = el("span", "gc-count", number(data.pending));
        mark.title = `${number(data.pending)} người chờ duyệt`;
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
    return kit.glide(box, "newcomers");
  }
  function render() {
    const body = $("gate-body");
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(el("h2", "", "Thành viên mới"));
    body.append(head);
    bar = null;
    if (!data) return;
    if (!data.memberEvents)
      body.append(
        el(
          "div",
          "warn",
          "Bot chưa nhận sự kiện vào/rời server nên chưa bật được trả role và tự kick: bật Server Members Intent trong Discord Developer Portal và đặt MODERATION_MEMBER_EVENTS=true.",
        ),
      );
    if (!data.canManageRoles)
      body.append(
        el(
          "div",
          "warn",
          "Bot thiếu quyền Quản lý role nên chưa gắn được role cho ai.",
        ),
      );
    const panel = el("div", "bo-config-panel");
    panel.id = "nc-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `nc-tab-${query.view}`);
    if (query.view === "people") panel.append(peopleCard());
    else if (query.view === "log") panel.append(logCard());
    else if (query.view === "access") panel.append(accessCard());
    else panel.append(verifyGroup(), dmGroup(), stickyGroup());
    body.append(tabs(), panel, saveBar());
    refresh();
    if (query.view === "people" && data.config.verify.roleId)
      people ? drawPeople() : reloadPeople();
    if (query.view === "log") log ? drawLog() : reloadLog();
    if (query.view === "access") access ? drawAccess() : reloadAccess();
  }
  function apply(view) {
    data = view;
    savedJson = JSON.stringify(view.config);
    draft = JSON.parse(savedJson);
    kit.setGuild?.(view.guild);
  }
  async function loadConfig() {
    const view = await api("/newcomers");
    // Đang sửa dở thì giữ bản nháp.
    const keep = dirty() ? draft : null;
    apply(view);
    if (keep) draft = keep;
    render();
  }
  return {
    async show() {
      query = link.read(BASE, { view: TABS, result: /^[a-z]+$/ }) || query;
      link.write(query, BASE, true);
      people = log = access = null;
      try {
        await loadConfig();
      } catch (error) {
        render();
        status(error.message, "error");
      }
    },
    dirty,
    reset() {
      ticket++;
      data = draft = people = log = access = null;
      query = { ...BASE };
      $("gate-body").replaceChildren();
    },
  };
};
