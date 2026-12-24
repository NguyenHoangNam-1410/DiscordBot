"use strict";

// Tab Thành viên của trang Điểm chat: tìm người, bảng xếp hạng, ngăn chi tiết, hộp chỉnh điểm,
// lịch sử việc admin đã làm. chatpoints.js gọi window.AdminPointsMembers(ctx).
window.AdminPointsMembers = (ctx) => {
  const icon = window.AdminIcon;
  const { el, api, status, ui, compose, roleChip, button, number, time } = ctx;
  const { field, radios } = compose;
  const OPS = [
    ["add", "Cộng"],
    ["sub", "Trừ"],
    ["set", "Đặt thành"],
  ];
  const ACTIONS = {
    adjust: "Điều chỉnh điểm",
    import: "Nhập từ Tatsu",
    "undo-import": "Hoàn tác lần nhập",
    "clear-voice": "Gỡ điểm voice",
    "sync-roles": "Đồng bộ role",
    reset: "Reset điểm cả server",
    restore: "Khôi phục điểm",
  };
  let board = null;
  let history = null;
  let query = "";
  let page = 1;
  let ticket = 0;
  let drawer = null; // { userId, body, foot } của ngăn đang mở

  const nameOf = (row) => row.person?.name || `Đã rời server · ${row.userId}`;
  const signed = (value) => (value > 0 ? "+" : "") + number(value);

  async function loadBoard(next = 1) {
    page = next;
    const mine = ++ticket;
    const params = new URLSearchParams(
      query.trim() ? { q: query.trim() } : { page },
    );
    try {
      const result = await api("/chat-points/members?" + params);
      if (mine !== ticket) return;
      board = result;
    } catch (error) {
      status(error.message, "error");
    }
    if (ctx.view() === "members") ctx.render();
  }
  async function loadHistory(more = false) {
    try {
      const before = more ? "?before=" + history.rows.at(-1).id : "";
      const next = await api("/chat-points/history" + before);
      history = more
        ? { ...next, rows: [...history.rows, ...next.rows] }
        : next;
    } catch (error) {
      status(error.message, "error");
    }
    if (ctx.view() === "members") ctx.render();
  }

  // ---- Bảng xếp hạng và ô tìm --------------------------------------------------------
  let typing = null;
  function searchBox() {
    const search = el("input", "gc-search");
    search.type = "search";
    search.placeholder = "Tìm thành viên theo tên hoặc ID…";
    search.setAttribute("aria-label", "Tìm thành viên");
    search.autocomplete = "off";
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      page = 1;
      ctx.saveUrl(true);
      clearTimeout(typing);
      typing = setTimeout(() => loadBoard(), 350);
    });
    return search;
  }
  function person(row) {
    const box = el("span", "cp-person");
    const name = el("span", "cp-name" + (row.person ? "" : " muted"));
    name.textContent = nameOf(row);
    box.append(ui.avatar(row.person || {}), name);
    return box;
  }
  function boardCard() {
    const { summary } = ctx.data();
    const box = ui.card(
      "Thành viên",
      `${number(summary.people)} người có điểm. Bấm một người để xem chi tiết và chỉnh điểm.`,
    );
    box.append(searchBox());
    if (!board) return box;
    if (!board.rows.length) {
      box.append(
        ui.empty(
          board.query
            ? "Không tìm thấy ai. Thử phần đầu của tên, hoặc dán ID người dùng."
            : "Chưa có ai có điểm.",
        ),
      );
      return box;
    }
    const { box: list, rows } = ctx.table(
      [
        ["Hạng", "cp-num"],
        ["Thành viên"],
        ["Voice", "cp-num cp-wide"],
        ["Tổng điểm", "cp-num"],
      ],
      "cp-board",
    );
    for (const row of board.rows) {
      const line = el("tr");
      const name = el("td");
      const open = button("", "cp-open", () => openMember(row.userId));
      open.dataset.fid = "member-" + row.userId;
      open.append(person(row));
      name.append(open);
      line.append(
        el("td", "cp-num muted", row.rank ? "#" + row.rank : "–"),
        name,
        el("td", "cp-num cp-wide muted", row.voice ? number(row.voice) : "–"),
        el("td", "cp-num cp-total", number(row.total)),
      );
      line.addEventListener("click", (event) => {
        if (!open.contains(event.target)) open.click();
      });
      rows.append(line);
    }
    box.append(list);
    if (board.pages > 1) {
      const pager = el("div", "ga-actions");
      const step = (label, to, off) => {
        const go = () => {
          const loaded = loadBoard(to);
          ctx.saveUrl();
          return loaded;
        };
        const node = button(label, "ghost small", go, off);
        pager.append(node);
      };
      step([icon("arrow-left"), "Trước"], board.page - 1, board.page <= 1);
      pager.append(el("span", "muted", `Trang ${board.page}/${board.pages}`));
      step(
        ["Sau", icon("arrow-right")],
        board.page + 1,
        board.page >= board.pages,
      );
      box.append(pager);
    }
    return box;
  }

  // ---- Lịch sử ---------------------------------------------------------------------
  function historyList(rows, withPerson) {
    const list = el("ul", "cp-history");
    for (const row of rows) {
      const item = el("li");
      const head = el("div", "cp-history-head");
      const title = el("strong", "", ACTIONS[row.action] || row.action);
      head.append(title);
      if (withPerson && row.userId) {
        const open = button(nameOf(row), "gc-undo", () =>
          openMember(row.userId),
        );
        head.append(open);
      }
      if (row.delta)
        head.append(
          el(
            "span",
            "cp-delta " + (row.delta > 0 ? "cp-up" : "cp-down"),
            signed(row.delta),
          ),
        );
      const parts = [
        time(row.at),
        `bởi ${row.admin || row.adminId}`,
        ...(row.total !== null ? [`còn ${number(row.total)} điểm`] : []),
      ];
      item.append(head, el("p", "muted small-note", parts.join(" · ")));
      if (row.note) item.append(el("p", "cp-note", row.note));
      list.append(item);
    }
    return list;
  }
  function historyCard() {
    const box = ui.card(
      "Lịch sử điều chỉnh",
      "Ai đã sửa điểm, lúc nào, vì sao. Không gồm điểm bot tự cộng.",
    );
    if (!history) return box;
    if (!history.rows.length) {
      box.append(ui.empty("Chưa có lần điều chỉnh nào."));
      return box;
    }
    box.append(historyList(history.rows, true));
    if (history.more) {
      const more = button("Xem thêm", "ghost small", () => loadHistory(true));
      more.classList.add("cp-pick");
      box.append(more);
    }
    return box;
  }

  // ---- Ngăn chi tiết ---------------------------------------------------------------
  async function openMember(userId) {
    if (!drawer) {
      const { dialog, body, foot } = ctx.openDialog(
        "Chi tiết thành viên",
        "cp-drawer",
      );
      const mine = { userId, body, foot, close: () => dialog.close() };
      drawer = mine;
      dialog.addEventListener("close", () => {
        if (drawer === mine) drawer = null;
      });
      body.append(ui.empty("Đang tải…"));
    }
    drawer.userId = userId;
    await fillDrawer();
  }
  async function fillDrawer() {
    const mine = drawer;
    if (!mine) return;
    try {
      const member = await api("/chat-points/members/" + mine.userId);
      if (drawer === mine && mine.userId === member.userId)
        drawMember(mine, member);
    } catch (error) {
      if (drawer === mine) mine.body.replaceChildren(ui.empty(error.message));
    }
  }
  function drawMember({ body, foot }, member) {
    const { data } = ctx;
    const head = el("div", "cp-member");
    const text = el("div");
    text.append(
      el("strong", "", nameOf(member)),
      el(
        "p",
        "muted small-note",
        [
          member.person && "@" + member.person.username,
          member.userId,
          member.joinedAt
            ? `vào server ${time(member.joinedAt)}`
            : member.inServer
              ? ""
              : "không còn trong server",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    head.append(ui.avatar(member.person || {}), text);
    const tiles = ui.tiles([
      ["Tổng điểm", number(member.total)],
      ["Hạng", member.rank ? "#" + number(member.rank) : "–"],
      ["Từ chat", number(member.earned)],
      ["Từ voice", number(member.voice)],
      ["Từ Tatsu", number(member.imported)],
      ["Admin cộng/trừ", signed(member.adjusted)],
    ]);
    const steps = el("ul", "cp-steps");
    for (const row of member.milestones) {
      const item = el("li");
      const [mark, note] = row.has
        ? ["check", row.reached ? "Đã có role" : "Có role dù chưa đủ điểm"]
        : row.reached
          ? member.plan.add.includes(row.roleId)
            ? ["triangle-alert", "Đủ điểm, chưa có role"]
            : ["check", "Đã qua mốc"]
          : ["circle", `Còn thiếu ${number(row.points - member.total)} điểm`];
      const glyph = el("span", "cp-step-mark", [icon(mark)]);
      item.append(
        glyph,
        roleChip(
          ctx.roleById(row.roleId) || { name: "Role đã xóa" },
          "role",
          false,
        ),
        el("span", "cp-total", number(row.points)),
        el("span", "muted small-note", note),
      );
      steps.append(item);
    }
    body.replaceChildren(head, tiles, el("h4", "", "Mốc role"));
    body.append(
      member.milestones.length ? steps : ui.empty("Chưa đặt mốc role nào."),
    );
    const { mode } = data().config;
    const fixes = member.plan.add.length + member.plan.remove.length;
    if (fixes && mode === "live") {
      const sync = button("Gắn role cho đúng mốc", "ghost small", async () => {
        const ok = await ctx.run("/roles/" + member.userId, {});
        if (ok) status(`Đã cập nhật role của ${nameOf(member)}.`, "ok");
        else drawer?.close(); // thông báo lỗi nằm dưới ngăn này
        await fillDrawer();
      });
      sync.classList.add("cp-pick");
      body.append(sync);
    }
    body.append(el("h4", "", "Lịch sử điều chỉnh"));
    body.append(
      member.history.length
        ? historyList(member.history, false)
        : ui.empty("Chưa ai chỉnh điểm của người này."),
    );
    foot.replaceChildren(
      button("Đóng", "ghost", () => drawer?.close()),
      button("Điều chỉnh điểm", "primary", () => openAdjust(member)),
    );
  }

  // ---- Hộp chỉnh điểm ----------------------------------------------------------------
  function openAdjust(member) {
    const { limits, config } = ctx.data();
    const { body, foot, close, dialog } = ctx.openDialog(
      "Điều chỉnh điểm",
      "cp-small-dialog",
    );
    let op = "add";
    const amount = el("input", "ga-input");
    amount.type = "number";
    amount.max = limits.total;
    amount.placeholder = "Số điểm";
    amount.setAttribute("aria-label", "Số điểm");
    const note = el("input", "ga-input");
    note.setAttribute("aria-label", "Lý do");
    note.placeholder = "Ví dụ: thưởng sự kiện";
    const result = el("div", "cp-result");
    result.setAttribute("aria-live", "polite");
    const error = el("p", "gc-error");
    error.setAttribute("role", "alert");
    const ops = el("div");
    const drawOps = () =>
      ops.replaceChildren(
        radios("cp-op", "Kiểu điều chỉnh", OPS, op, (value) => {
          op = value;
          drawOps();
          update();
        }),
      );
    // null = chưa nhập đúng.
    function after() {
      const value = Number(amount.value);
      if (amount.value === "" || !Number.isInteger(value)) return null;
      if (value < (op === "set" ? 0 : 1) || value > limits.total) return null;
      const next = {
        add: member.total + value,
        sub: member.total - value,
        set: value,
      }[op];
      return Math.min(limits.total, Math.max(0, next));
    }
    function update() {
      const next = after();
      result.replaceChildren();
      submit.disabled = next === null || next === member.total;
      if (next === null) {
        result.append(
          el("span", "muted", `Hiện có ${number(member.total)} điểm.`),
        );
        return;
      }
      const line = el("p", "cp-change");
      line.append(
        el("span", "muted", number(member.total)),
        icon("arrow-right"),
        el("strong", "", number(next)),
        el("span", "muted", `(${signed(next - member.total)})`),
      );
      result.append(line);
      const names = (test) =>
        config.rewards
          .filter(test)
          .map((row) => ctx.roleById(row.roleId)?.name || "role đã xóa")
          .join(", ");
      const up = names(
        (row) => row.points > member.total && row.points <= next,
      );
      const down = names(
        (row) => row.points <= member.total && row.points > next,
      );
      if (up)
        result.append(
          el(
            "p",
            "small-note",
            `Lên mốc: ${up}.` +
              (config.mode === "live"
                ? " Bot gắn role ngay, không gửi tin chúc mừng."
                : " Role chỉ được gắn khi trạng thái là Mở."),
          ),
        );
      if (down)
        result.append(
          el(
            "p",
            "small-note",
            `Xuống dưới mốc: ${down}. Role đã nhận vẫn giữ.`,
          ),
        );
    }
    async function send() {
      if (submit.disabled) return;
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      error.textContent = "";
      try {
        const { result: done } = await api("/chat-points/adjust", {
          method: "POST",
          body: JSON.stringify({
            userId: member.userId,
            op,
            amount: Number(amount.value),
            note: note.value,
          }),
        });
        close();
        status(`${nameOf(member)} hiện có ${number(done.total)} điểm.`, "ok");
        await Promise.all([
          fillDrawer(),
          loadBoard(board?.page),
          loadHistory(),
          ctx.reload(),
        ]);
        ctx.render();
      } catch (failed) {
        error.textContent = failed.message;
        submit.disabled = false;
      } finally {
        submit.removeAttribute("aria-busy");
      }
    }
    const submit = button("Lưu điểm", "primary", send);
    amount.addEventListener("input", update);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.matches("input.ga-input"))
        send();
    });
    drawOps();
    body.append(
      el("p", "", nameOf(member)),
      ops,
      field("Số điểm", amount),
      field(
        "Lý do (không bắt buộc)",
        compose.counted(note, limits.note, { value: "", onInput() {} }),
        "Hiện trong lịch sử điều chỉnh, thành viên không thấy.",
      ),
      result,
      error,
    );
    foot.append(button("Hủy", "ghost", close), submit);
    update();
    amount.focus();
  }

  return {
    view: () => [boardCard(), historyCard(), ctx.resets.card()],
    query: () => ({
      q: query.trim(),
      page: query.trim() ? "" : String(page),
    }),
    setQuery(asked) {
      query = asked.q;
      page = Number(asked.page);
    },
    load() {
      loadBoard(page);
      loadHistory();
      ctx.resets.load();
    },
  };
};
