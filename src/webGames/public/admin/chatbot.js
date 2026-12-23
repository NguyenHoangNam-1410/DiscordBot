"use strict";

// Thống kê → Chatbot: lượt hỏi, token, chi phí, model và lỗi. app.js gọi window.AdminChatbot(kit).
window.AdminChatbot = (kit) => {
  const { $, el, api, status, ui } = kit;
  const { number, card } = ui;
  const RANGES = [
    ["today", "Hôm nay"],
    ["7d", "7 ngày"],
    ["30d", "30 ngày"],
    ["90d", "90 ngày"],
    ["all", "Toàn bộ"],
  ];
  const fresh = () => ({ range: "30d", model: "", user: "" });
  const link = kit.urlState("chatbot");
  let query = fresh();
  let data = null;
  let loading = 0;

  const usd = (value) =>
    value == null
      ? "Chưa rõ"
      : "$" +
        value.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: value < 1 ? 4 : 2,
        });
  const body = () => $("chatbot-body");
  function set(patch) {
    query = { ...query, ...patch };
    if (patch.range) ui.shareRange(patch.range);
    link.write(query, fresh());
    load();
  }

  function filters() {
    const base = fresh();
    const models = data?.modelOptions || [];
    // Model đang lọc có thể không còn trong khoảng mới chọn: vẫn hiện để bỏ được.
    if (query.model && !models.includes(query.model)) models.push(query.model);
    const active = [];
    if (query.user) {
      const person = data?.people?.[query.user];
      active.push(
        ui.removable(
          `Người dùng: ${person?.name || query.user}`,
          person?.avatar,
          () => set({ user: "" }),
        ),
      );
    }
    return ui.toolbar({
      fields: [
        ui.selectField(
          "Khoảng",
          RANGES,
          query.range,
          (range) => set({ range }),
          base.range,
        ),
        ui.selectField(
          "Model",
          [["", "Mọi model"], ...models.map((name) => [name, name])],
          query.model,
          (model) => set({ model }),
        ),
      ],
      active,
      range: data?.range,
      onReset: Object.keys(base).every((key) => query[key] === base[key])
        ? null
        : () => set(base),
    });
  }

  function tiles() {
    const t = data.totals;
    const q = data.quota;
    const done = t.successful + t.failed;
    return ui.tiles([
      [
        "Câu hỏi",
        number(t.turns),
        `${number(t.users)} người · ${number(t.calls)} lần gọi API`,
      ],
      [
        "Token",
        number(t.tokens),
        `Vào ${number(t.input)} · ra ${number(t.output)}`,
      ],
      [
        "Chi phí",
        usd(t.cost),
        t.missingCost
          ? `${number(t.missingCost)} lần chưa rõ giá`
          : t.estimatedCost
            ? "Có phần ước tính theo đơn giá"
            : "Theo số API báo",
      ],
      [
        "Lỗi",
        done ? ui.percent(t.failed / done) : "—",
        `${number(t.failed)} lần · ${number(t.fallbacks)} lần dùng model dự phòng`,
      ],
      [
        "Thời gian trả lời",
        t.latencyMs == null
          ? "—"
          : (t.latencyMs / 1000).toLocaleString("vi-VN", {
              maximumFractionDigits: 1,
            }) + " giây",
        "Trung bình mỗi lần gọi",
      ],
      [
        "Lượt hôm nay",
        number(q.used),
        q.exhausted
          ? `${number(q.exhausted)} người đã hết ${number(q.limit)} lượt`
          : `Giới hạn ${number(q.limit)} lượt/người`,
      ],
    ]);
  }

  // ---- Biểu đồ -----------------------------------------------------------------
  function chartCard(title, note, kinds, points, options) {
    const box = card(title, note);
    box.dataset.chart = "time";
    if (kinds.length > 1)
      box.append(ui.legend(kinds.map(([kind, label]) => ["k-" + kind, label])));
    const host = el("div", "st-chart");
    box.append(host);
    box.redraw = () =>
      ui.columnChart(host, { bucket: "day", points }, kinds, options);
    requestAnimationFrame(box.redraw);
    return box;
  }
  function questionsCard() {
    return chartCard(
      "Câu hỏi mỗi ngày",
      "Mỗi câu hỏi tính một lần dù bot phải gọi API nhiều lần. Giờ Việt Nam.",
      [["unicode", "Câu hỏi"]],
      data.series.map((row) => ({
        ...row,
        from: row.day,
        unicode: row.turns,
        total: row.turns,
      })),
      {
        label: "Số câu hỏi chatbot mỗi ngày",
        lines: (row) => [
          [`${number(row.users)} người hỏi`],
          ...(row.failed ? [[`${number(row.failed)} lần gọi lỗi`]] : []),
        ],
      },
    );
  }
  function tokensCard() {
    return chartCard(
      "Token mỗi ngày",
      "Token vào gồm câu hỏi, lịch sử và kiến thức đã dạy; token ra gồm cả phần suy nghĩ.",
      [
        ["unicode", "Vào"],
        ["static", "Ra"],
      ],
      data.series.map((row) => ({
        ...row,
        from: row.day,
        unicode: row.input,
        static: row.output,
        total: row.input + row.output,
      })),
      {
        label: "Số token chatbot dùng mỗi ngày",
        lines: (row) =>
          row.cost == null ? [] : [[`Chi phí: ${usd(row.cost)}`]],
      },
    );
  }
  function weekCard() {
    const box = card(
      "Giờ hay hỏi trong tuần",
      "Cộng dồn các ngày trong khoảng đã chọn; màu đậm là nhiều câu hỏi hơn." +
        (data.since ? ui.weekNote(data) : ""),
    );
    box.dataset.chart = "time";
    box.append(
      ui.heatmap(ui.weekLines(data.week, data), "câu hỏi", "k-unicode"),
    );
    return box;
  }

  // ---- Danh sách model và người dùng ----------------------------------------------
  function rankRow({ title, meta, share, value, selected, lead, onClick }) {
    const row = el("li", "st-rank-row" + (selected ? " selected" : ""));
    const button = el("button", "st-rank-btn");
    button.type = "button";
    button.setAttribute("aria-pressed", String(Boolean(selected)));
    button.addEventListener("click", onClick);
    const name = el("span", "st-rank-name");
    const label = el("span", "st-rank-title", title);
    label.title = title;
    name.append(label, el("span", "st-rank-meta", meta));
    const track = el("span", "st-rank-track");
    const fill = el("span", "st-rank-fill k-unicode");
    fill.style.width = share ? Math.max(1, share * 100) + "%" : "0";
    track.append(fill);
    if (lead) button.append(lead);
    button.append(name, track, el("span", "st-rank-value", value));
    row.append(button);
    return row;
  }
  function rankCard(title, note, rows) {
    const box = card(title, note);
    box.dataset.chart = "time";
    const list = el("ol", "st-rank");
    list.append(...rows);
    box.append(rows.length ? list : ui.empty());
    return box;
  }
  function modelsCard() {
    const max = Math.max(1, ...data.models.map((row) => row.calls));
    return rankCard(
      "Theo model",
      "Số lần gọi API. Bấm một dòng để chỉ xem model đó.",
      data.models.map((row) =>
        rankRow({
          title: row.model,
          meta: [
            row.provider,
            ...(row.kind === "moderation" ? ["kiểm duyệt"] : []),
            `${number(row.tokens)} token`,
            row.missingCost && row.cost == null
              ? "chưa rõ chi phí"
              : usd(row.cost ?? 0),
            ...(row.failed ? [`${number(row.failed)} lỗi`] : []),
            ...(row.fallbacks ? [`${number(row.fallbacks)} dự phòng`] : []),
          ].join(" · "),
          share: row.calls / max,
          value: number(row.calls),
          selected: row.model === query.model,
          onClick: () =>
            set({ model: row.model === query.model ? "" : row.model }),
        }),
      ),
    );
  }
  function usersCard() {
    const max = Math.max(1, ...data.users.map((row) => row.turns));
    return rankCard(
      "Người hỏi nhiều nhất",
      "Số câu hỏi. Bấm một người để xem riêng người đó.",
      data.users.map((row) => {
        const person = data.people[row.userId] || { name: row.userId };
        return rankRow({
          lead: ui.avatar(person),
          title: person.name,
          meta: `${number(row.tokens)} token · ${row.cost == null ? "chưa rõ chi phí" : usd(row.cost)}`,
          share: row.turns / max,
          value: number(row.turns),
          selected: row.userId === query.user,
          onClick: () =>
            set({ user: row.userId === query.user ? "" : row.userId }),
        });
      }),
    );
  }

  function content() {
    const list = [];
    if (data.totals.missingCost)
      list.push(
        el(
          "div",
          "warn",
          "Một số lần gọi chưa tính được chi phí vì API không báo giá và model chưa có đơn giá (hoặc API báo thiếu token). Đặt đơn giá bằng /chatbot dongia; chỉ áp dụng cho lần gọi sau đó.",
        ),
      );
    const grid = el("div", "st-grid");
    grid.append(questionsCard(), tokensCard(), weekCard(), modelsCard());
    if (!query.user) grid.append(usersCard());
    if (data.errors.length) {
      const errors = ui.barsCard(
        "Lỗi khi gọi API",
        "Theo nguyên nhân nhà cung cấp trả về.",
        data.errors,
        "k-static",
      );
      errors.dataset.chart = "time";
      grid.append(errors);
    }
    list.push(tiles(), grid);
    return list;
  }
  function render() {
    ui.mount(body(), {
      about:
        "Ai hỏi chatbot, tốn bao nhiêu token và tiền, model nào hay lỗi. Không lưu nội dung câu hỏi và câu trả lời.",
      since: data ? data.since : undefined,
      range: data?.range,
      bar: filters(),
      content: data ? content() : [],
    });
  }
  async function load() {
    const ticket = ++loading;
    body().classList.add("st-loading");
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query))
        if (value) params.set(key, value);
      const view = await api("/stats/chatbot?" + params);
      if (ticket !== loading) return;
      data = view;
      kit.setGuild?.(data.guild);
      status("");
    } catch (error) {
      if (ticket !== loading) return;
      status(error.message, "error");
    } finally {
      if (ticket === loading) body().classList.remove("st-loading");
    }
    if (ticket === loading) render();
  }
  ui.onResize(body(), () => {
    for (const box of body().querySelectorAll("[data-chart]")) box.redraw?.();
  });

  return {
    async show() {
      const next = ui.openQuery(link, query, fresh(), {
        range: RANGES,
        user: /^\d{17,20}$/,
      });
      const same = JSON.stringify(next) === JSON.stringify(query);
      query = next;
      if (data && same) render();
      else await load();
    },
    reset() {
      data = null;
      query = fresh();
    },
  };
};
