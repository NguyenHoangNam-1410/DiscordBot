"use strict";

// Trang Lịch sử chỉnh sửa (chỉ đọc). app.js gọi window.AdminAudit(kit).
window.AdminAudit = (kit) => {
  const { $, el, api, status, ui } = kit;
  const RANGES = [
    ["7", "7 ngày"],
    ["30", "30 ngày"],
    ["90", "90 ngày"],
    ["180", "180 ngày"],
  ];
  const SHORT = 90;
  const fresh = () => ({ user: "", section: "", range: "30" });
  const link = kit.urlState("audit");
  let query = fresh();
  let view = null;
  let rows = [];
  let ticket = 0;

  async function load(more = false) {
    const mine = ++ticket;
    const params = new URLSearchParams({
      ...query,
      ...(more ? { before: rows.at(-1).id } : {}),
    });
    try {
      const next = await api("/audit?" + params);
      if (mine !== ticket) return;
      view = { ...next, people: { ...view?.people, ...next.people } };
      rows = more ? [...rows, ...next.rows] : next.rows;
      render();
    } catch (error) {
      if (mine === ticket) status(error.message, "error");
    }
  }
  function set(patch) {
    query = { ...query, ...patch };
    link.write(query, fresh());
    load();
  }
  const nameOf = (id) => view.people[id]?.name || "Tài khoản đã xóa";
  // Emoji server lưu dạng <:ten:id>, hiện gọn thành :ten:.
  const plain = (text) => text.replace(/<a?:(\w+):\d+>/g, ":$1:");
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  function changeRow(change) {
    const item = el("li", "au-change");
    item.append(el("span", "au-label", change.label));
    const value = el("div", "au-value");
    const side = (text, cls, hidden) => {
      const node = el(
        "span",
        "au-side " + (text === null ? "au-none" : cls),
        text === null ? "Trống" : plain(text),
      );
      node.prepend(el("span", "au-sr", hidden));
      return node;
    };
    if (change.added || change.removed) {
      for (const text of change.removed || [])
        value.append(side(text, "au-old", "Bỏ: "));
      for (const text of change.added || [])
        value.append(side(text, "au-new", "Thêm: "));
    } else {
      if (change.before !== null)
        value.append(side(change.before, "au-old", "Trước: "));
      value.append(side(change.after, "au-new", "Sau: "));
    }
    item.append(value);
    return item;
  }
  const isLong = (change) =>
    [
      change.before,
      change.after,
      ...(change.added || []),
      ...(change.removed || []),
    ].join("").length > SHORT;

  function entry(row) {
    const item = el("li", "au-row");
    const person = view.people[row.userId];
    const head = el("div", "au-head");
    const text = el("p", "au-title");
    const who = el("strong", "", nameOf(row.userId));
    who.title = "ID: " + row.userId;
    text.append(
      who,
      ` ${row.action} · `,
      el("span", "au-section", view.sections[row.section] || row.section),
    );
    if (row.target) text.append(" · ", plain(row.target));
    head.append(
      text,
      el(
        "span",
        "au-meta",
        `${timeOf(row.at)} · ${row.source === "web" ? "Web" : "Lệnh Discord"}`,
      ),
    );
    const main = el("div", "au-main");
    main.append(head);
    if (row.changes.length) {
      const list = el("ul", "au-changes");
      list.append(...row.changes.map(changeRow));
      if (row.changes.length <= 2 && !row.changes.some(isLong))
        main.append(list);
      else {
        // Nhiều thay đổi hoặc nội dung dài: gập lại, chỉ hiện tên các mục đã đổi.
        const box = el("details", "au-more");
        const names = row.changes.map((change) => change.label);
        const rest = names.length - 3;
        const summary = el(
          "summary",
          "",
          names.slice(0, 3).join(", ") +
            (rest > 0 ? ` và ${rest} mục khác` : ""),
        );
        box.append(summary, list);
        main.append(box);
      }
    }
    item.append(ui.avatar(person || {}), main);
    return item;
  }

  function render() {
    const body = $("audit-body");
    const focused = body.contains(document.activeElement)
      ? document.activeElement.name
      : null;
    const open = new Set(
      [...body.querySelectorAll("details[open]")].map(
        (node) => node.closest("li").dataset.id,
      ),
    );
    const intro = el("div", "intro");
    intro.append(
      el("h2", "", "Lịch sử chỉnh sửa"),
      el(
        "p",
        "muted",
        "Ai đã đổi gì trên admin web và bằng lệnh cấu hình trong Discord. Lưu 180 ngày, không sửa hay xóa được từ đây.",
      ),
    );
    const base = fresh();
    const bar = el("div", "st-toolbar-row au-filters");
    bar.append(
      ui.selectField(
        "Người sửa",
        [
          ["", "Tất cả mọi người"],
          ...view.editors.map((id) => [id, nameOf(id)]),
        ],
        query.user,
        (user) => set({ user }),
      ),
      ui.selectField(
        "Mục",
        [["", "Tất cả mục"], ...Object.entries(view.sections)],
        query.section,
        (section) => set({ section }),
      ),
      ui.selectField(
        "Khoảng thời gian",
        RANGES,
        query.range,
        (range) => set({ range }),
        base.range,
      ),
    );
    const list = el("ol", "au-list");
    for (const row of rows) {
      const node = entry(row);
      node.dataset.id = row.id;
      const details = node.querySelector("details");
      if (details && open.has(String(row.id))) details.open = true;
      list.append(node);
    }
    const card = el("section", "st-card");
    card.append(
      rows.length
        ? list
        : ui.empty(
            view.editors.length
              ? "Không có thay đổi nào khớp bộ lọc."
              : "Chưa có thay đổi nào. Lịch sử được ghi từ khi có tính năng này.",
          ),
    );
    if (view.more) {
      const more = el("button", "ghost small", "Xem thêm");
      more.type = "button";
      more.addEventListener("click", () => load(true));
      card.append(more);
    }
    body.replaceChildren(intro, bar, card);
    if (focused) body.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus();
  }
  return {
    show() {
      query =
        link.read(fresh(), {
          user: /^\d{17,20}$/,
          section: /^[\w-]+$/,
          range: RANGES,
        }) || query;
      link.write(query, fresh(), true);
      return load();
    },
    reset() {
      ticket++;
      query = fresh();
      view = null;
      rows = [];
      $("audit-body").replaceChildren();
    },
  };
};
