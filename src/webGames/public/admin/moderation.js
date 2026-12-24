"use strict";

// Trang Kiểm duyệt: danh sách đang bị mute và lịch sử xử lý. Phần cài đặt nằm trong app.js.
// app.js gọi window.AdminModeration(kit).
window.AdminModeration = (kit) => {
  const { $, el, api, status, ask, iconButton, ui } = kit;
  const RANGES = [
    ["7", "7 ngày"],
    ["30", "30 ngày"],
    ["90", "90 ngày"],
    ["365", "1 năm"],
    ["all", "Tất cả"],
  ];
  const fresh = () => ({ user: "", by: "", action: "", range: "30" });
  const link = kit.urlState("mod");
  let query = fresh();
  let mutes = null;
  let view = null;
  let rows = [];
  let ticket = 0;
  let muteTicket = 0;

  const nameIn = (people, id) => people[id]?.name || `Tài khoản ${id}`;
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  function left(ms) {
    const minutes = Math.ceil(ms / 60_000);
    if (minutes <= 0) return "Sắp được gỡ";
    const [d, h, m] = [
      Math.floor(minutes / 1440),
      Math.floor(minutes / 60) % 24,
      minutes % 60,
    ];
    const parts = d
      ? [`${d} ngày`, h && `${h} giờ`]
      : [h && `${h} giờ`, m && `${m} phút`];
    return "Còn " + parts.filter(Boolean).join(" ");
  }

  // ---- Đang bị mute ----
  async function loadMutes() {
    const mine = ++muteTicket;
    const next = await api("/moderation/mutes");
    if (mine !== muteTicket) return;
    mutes = next;
    renderMutes();
  }
  async function unmute(button, mute) {
    const name = nameIn(mutes.people, mute.userId);
    if (!(await ask(`Gỡ ${mute.kind} cho ${name}?`, { ok: "Gỡ" }))) return;
    button.disabled = true;
    try {
      await api("/moderation/unmute", {
        method: "POST",
        body: JSON.stringify({ userId: mute.userId }),
      });
      status(`Đã gỡ ${mute.kind} cho ${name}`, "ok");
    } catch (error) {
      status(error.message, "error");
    }
    // Lỗi cũng tải lại: người này có thể vừa được gỡ ở nơi khác.
    await Promise.all([loadMutes(), load()]).catch((error) =>
      status(error.message, "error"),
    );
  }
  function muteRow(mute) {
    const item = el("li", "au-row mo-mute");
    const main = el("div", "au-main");
    const title = el("p", "au-title");
    const name = el("strong", "", nameIn(mutes.people, mute.userId));
    name.title = "ID: " + mute.userId;
    title.append(name);
    if (mute.kind === "hardmute")
      title.append(" ", el("span", "mo-kind", "Hardmute"));
    const head = el("div", "au-head");
    const time = el("span", "au-meta", left(mute.expiresAt - Date.now()));
    time.title = "Tới " + timeOf(mute.expiresAt);
    head.append(title, time);
    main.append(
      head,
      el(
        "p",
        "mo-note",
        `Bởi ${nameIn(mutes.people, mute.moderatorId)} · ${mute.reason || "Không ghi lý do"}`,
      ),
    );
    item.append(ui.avatar(mutes.people[mute.userId] || {}), main);
    if (mute.canUnmute)
      item.append(
        iconButton(
          "volume-2",
          "Gỡ mute",
          (event) => unmute(event.currentTarget, mute),
          { label: `Gỡ mute ${name.textContent}` },
        ),
      );
    return item;
  }
  function renderMutes() {
    const card = ui.card(
      mutes.total ? `Đang bị mute (${mutes.total})` : "Đang bị mute",
      mutes.total > mutes.mutes.length
        ? `Hiện ${mutes.mutes.length} người sắp hết hạn trước.`
        : "",
    );
    if (mutes.mutes.length) {
      const list = el("ul", "au-list");
      list.append(...mutes.mutes.map(muteRow));
      card.append(list);
    } else card.append(ui.empty("Không có ai đang bị mute."));
    $("mod-mutes").replaceChildren(card);
  }

  // ---- Lịch sử xử lý ----
  async function load(more = false) {
    const mine = ++ticket;
    const params = new URLSearchParams({
      ...query,
      ...(more ? { before: rows.at(-1).id } : {}),
    });
    const next = await api("/moderation/history?" + params);
    if (mine !== ticket) return;
    view = { ...next, people: { ...view?.people, ...next.people } };
    rows = more ? [...rows, ...next.rows] : next.rows;
    renderHistory();
  }
  const reload = (more) =>
    load(more).catch((error) => status(error.message, "error"));
  function set(patch) {
    query = { ...query, ...patch };
    link.write(query, fresh());
    return reload();
  }
  function historyRow(row) {
    const item = el("li", "au-row");
    const main = el("div", "au-main");
    const target = nameIn(view.people, row.targetId);
    const title = el("p", "au-title");
    const who = el("button", "mo-person", target);
    who.type = "button";
    who.title = "ID: " + row.targetId;
    who.setAttribute("aria-label", `Lọc lịch sử của ${target}`);
    who.addEventListener("click", () => set({ user: row.targetId }));
    title.append(
      el("span", "mo-kind", view.actions[row.action] || row.action),
      " ",
      who,
    );
    const head = el("div", "au-head");
    head.append(title, el("span", "au-meta", timeOf(row.at)));
    main.append(
      head,
      el(
        "p",
        "mo-note",
        [
          `Bởi ${nameIn(view.people, row.moderatorId)}`,
          row.expiresAt && `tới ${timeOf(row.expiresAt)}`,
          row.reason || "Không ghi lý do",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    item.append(ui.avatar(view.people[row.targetId] || {}), main);
    return item;
  }
  function userField() {
    const form = el("form", "st-field st-user-form");
    const label = el("label", "st-field-label", "Người bị xử lý");
    const field = el("input", "st-select st-user-input");
    field.id = field.name = "mod-user";
    label.htmlFor = field.id;
    field.placeholder = "ID hoặc mention…";
    field.enterKeyHint = "search";
    form.append(label, field);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const id = field.value.match(/(\d{17,20})/)?.[1];
      if (id) set({ user: id });
      else status("Nhập ID hoặc mention người dùng (17–20 chữ số).", "error");
    });
    return form;
  }
  function renderHistory() {
    const box = $("mod-history");
    const focused = box.contains(document.activeElement)
      ? document.activeElement.name
      : null;
    const card = ui.card(
      "Lịch sử xử lý",
      "Các lần xử lý qua bot, gồm cả automod. Ban/kick bấm trực tiếp trong Discord không có ở đây.",
    );
    const bar = el("div", "st-toolbar-row au-filters");
    bar.append(
      ui.selectField(
        "Loại",
        [["", "Tất cả"], ...Object.entries(view.actions)],
        query.action,
        (action) => set({ action }),
      ),
      ui.selectField(
        "Người thực hiện",
        [
          ["", "Tất cả mọi người"],
          ...view.moderators.map((id) => [id, nameIn(view.people, id)]),
        ],
        query.by,
        (by) => set({ by }),
      ),
      ui.selectField(
        "Khoảng thời gian",
        RANGES,
        query.range,
        (range) => set({ range }),
        fresh().range,
      ),
    );
    if (!query.user) bar.append(userField());
    card.append(bar);
    if (query.user) {
      const active = el("div", "mo-active");
      active.append(
        ui.removable(
          `Người bị xử lý: ${nameIn(view.people, query.user)}`,
          view.people[query.user]?.avatar,
          () => set({ user: "" }),
        ),
      );
      card.append(active);
    }
    if (rows.length) {
      const list = el("ol", "au-list");
      list.append(...rows.map(historyRow));
      card.append(list);
    } else
      card.append(
        ui.empty(
          view.moderators.length
            ? "Không có lần xử lý nào khớp bộ lọc."
            : "Chưa có lần xử lý nào.",
        ),
      );
    if (view.more) {
      const more = el("button", "ghost small", "Xem thêm");
      more.type = "button";
      more.addEventListener("click", () => reload(true));
      card.append(more);
    }
    box.replaceChildren(card);
    if (focused) box.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus();
  }

  return {
    show() {
      query =
        link.read(fresh(), {
          user: /^\d{17,20}$/,
          by: /^\d{17,20}$/,
          action: /^[a-z]+$/,
          range: RANGES,
        }) || query;
      link.write(query, fresh(), true);
      return Promise.all([loadMutes(), load()]);
    },
    reset() {
      ticket++;
      muteTicket++;
      query = fresh();
      mutes = view = null;
      rows = [];
      $("mod-mutes").replaceChildren();
      $("mod-history").replaceChildren();
    },
  };
};
