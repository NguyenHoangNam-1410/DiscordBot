"use strict";

// Thống kê → Hoạt động. app.js gọi window.AdminActivity(kit); phần dùng chung nằm ở stats-ui.js.
window.AdminActivity = (kit) => {
  const { $, el, api, status, ui } = kit;
  const { number, shortDay, fullDay, svg, showTip, hideTip, card } = ui;
  const RANGES = [
    ["7d", "7 ngày"],
    ["30d", "30 ngày"],
    ["90d", "90 ngày"],
    ["180d", "180 ngày"],
  ];
  const METRICS = [
    ["chat", "Tin nhắn", "k-unicode", "tin"],
    ["react", "Reaction", "k-static", "reaction"],
    ["voice", "Voice (phút)", "k-animated", "phút"],
  ];
  let data = null;
  const fresh = () => ({ range: "30d", metric: "chat", channel: "" });
  const link = kit.urlState("activity");
  let query = fresh();
  let loading = 0;

  const hours = (minutes) =>
    (minutes / 60).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  const metricInfo = () => METRICS.find(([key]) => key === data.metric);
  const channelName = (channel) =>
    channel.name
      ? channel.voice
        ? `${channel.name} (voice)`
        : "#" + channel.name
      : "Kênh đã xóa";

  // ---- Bộ lọc ----------------------------------------------------------------------
  function set(patch) {
    query = { ...query, ...patch };
    if (patch.range) ui.shareRange(patch.range);
    link.write(query, fresh());
    load();
  }
  function filters() {
    const base = fresh();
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
          "Kênh",
          [
            ["", "Tất cả kênh"],
            ...(data?.channelOptions || []).map((c) => [c.id, channelName(c)]),
          ],
          query.channel,
          (channel) => set({ channel }),
        ),
        ui.selectField(
          "Bản đồ nhiệt theo",
          METRICS.map(([key, label]) => [key, label]),
          query.metric,
          (metric) => set({ metric }),
          base.metric,
        ),
      ],
      range: data?.range,
      onReset: Object.keys(base).every((key) => query[key] === base[key])
        ? null
        : () => set(base),
    });
  }

  // ---- Ô tổng quan -----------------------------------------------------------------
  const tiles = () =>
    ui.tiles([
      ["Hôm nay", number(data.today), "Người hoạt động"],
      [
        "Trung bình mỗi ngày",
        number(data.avgDaily),
        data.since && ui.coverage(data).partial
          ? `Trong ${number(ui.coverage(data).days)} ngày có số liệu`
          : `Trong ${data.range.label.toLowerCase()}`,
      ],
      ["7 ngày qua", number(data.wau), "Người khác nhau"],
      ["30 ngày qua", number(data.mau), "Người khác nhau"],
    ]);

  const nice = (value) => {
    const pow = 10 ** Math.floor(Math.log10(Math.max(1, value)));
    const unit = value / pow;
    return Math.max(
      1,
      (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow,
    );
  };

  // ---- Biểu đồ người hoạt động mỗi ngày ------------------------------------------
  function usersChart(host) {
    host.replaceChildren();
    const rows = data.series;
    const width = Math.max(280, host.clientWidth || 600);
    const height = 210;
    const m = { left: 40, right: 8, top: 10, bottom: 26 };
    const plotW = width - m.left - m.right;
    const plotH = height - m.top - m.bottom;
    const peak = Math.max(4, ...rows.map((row) => row.users));
    const step = nice(peak / 4);
    const max = Math.ceil(peak / step) * step;
    const root = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: "st-svg",
      role: "img",
      "aria-label": "Số người hoạt động mỗi ngày",
    });
    const y = (v) => m.top + plotH - (v / max) * plotH;
    for (let v = 0; v <= max; v += step) {
      root.append(
        svg("line", {
          x1: m.left,
          x2: width - m.right,
          y1: y(v),
          y2: y(v),
          class: v ? "st-gridline" : "st-axis",
        }),
      );
      const text = svg("text", {
        x: m.left - 6,
        y: y(v) + 4,
        "text-anchor": "end",
        class: "st-tick",
      });
      text.textContent = number(v);
      root.append(text);
    }
    const band = plotW / rows.length;
    const barW = Math.max(2, Math.min(22, band * 0.7));
    const every = Math.max(1, Math.ceil(rows.length / Math.floor(plotW / 56)));
    // Các ngày trước khi bot bắt đầu ghi: đánh dấu để không nhầm với ngày vắng người.
    const unknown = data.since
      ? rows.filter((row) => row.day < data.since).length
      : 0;
    if (unknown) {
      root.append(
        svg("rect", {
          x: m.left,
          y: m.top,
          width: band * unknown,
          height: plotH,
          class: "ac-unknown",
        }),
      );
      if (band * unknown > 110) {
        const text = svg("text", {
          x: m.left + (band * unknown) / 2,
          y: m.top + plotH / 2,
          "text-anchor": "middle",
          class: "st-tick",
        });
        text.textContent = "Chưa có số liệu";
        root.append(text);
      }
    }
    rows.forEach((row, i) => {
      const cx = m.left + band * i + band / 2;
      if (row.users)
        root.append(
          svg("rect", {
            x: cx - barW / 2,
            y: y(row.users),
            width: barW,
            height: m.top + plotH - y(row.users),
            rx: Math.min(2, barW / 3),
            class: "st-bar k-unicode",
          }),
        );
      if (i % every === 0) {
        const text = svg("text", {
          x: cx,
          y: height - 7,
          "text-anchor": "middle",
          class: "st-tick",
        });
        text.textContent = shortDay(row.day);
        root.append(text);
      }
      const hit = svg("rect", {
        x: m.left + band * i,
        y: m.top,
        width: band,
        height: plotH,
        class: "st-hit",
      });
      hit.addEventListener("mousemove", (event) =>
        i < unknown
          ? showTip(event, [[fullDay(row.day), true], ["Chưa có số liệu"]])
          : showTip(event, [
              [fullDay(row.day), true],
              [`${number(row.users)} người hoạt động`],
              [
                `Chat ${number(row.chatUsers)} · react ${number(row.reactUsers)} · voice ${number(row.voiceUsers)}`,
              ],
              [
                `${number(row.messages)} tin · ${number(row.reactions)} reaction · ${hours(row.voiceMinutes)} giờ voice`,
              ],
            ]),
      );
      hit.addEventListener("mouseleave", hideTip);
      root.append(hit);
    });
    host.append(root);
  }
  function usersCard() {
    const t = data.totals;
    const u = data.unique;
    const box = card(
      "Người hoạt động mỗi ngày",
      `${number(u.users)} người khác nhau trong ${data.range.label.toLowerCase()} (chat ${number(u.chat)} · react ${number(u.react)} · voice ${number(u.voice)}). Tổng ${number(t.messages)} tin, ${number(t.reactions)} reaction, ${hours(t.voiceMinutes)} giờ voice.`,
    );
    box.dataset.chart = "time";
    const host = el("div", "st-chart ac-chart");
    box.append(host);
    requestAnimationFrame(() => usersChart(host));
    box.redraw = () => usersChart(host);
    return box;
  }

  // ---- Tin nhắn mỗi ngày -------------------------------------------------------------
  let poll = null;
  async function fetchPast() {
    try {
      data.history = await api("/stats/activity/history", {
        method: "POST",
        body: "{}",
      });
    } catch (error) {
      status(error.message, "error");
    }
    drawMessages();
  }
  function drawMessages() {
    $("activity-messages")?.replaceWith(messagesCard());
  }
  // Đang lấy số cũ: hỏi lại tiến độ, chỉ vẽ lại thẻ này để không giật cả trang.
  function follow() {
    clearTimeout(poll);
    if (!data?.history?.running) return;
    poll = setTimeout(async () => {
      if ($("activity-body").hidden || $("stats-panel").hidden) return;
      const ticket = loading;
      try {
        const view = await api("/stats/activity?" + requestParams());
        if (ticket !== loading) return;
        data = view;
        drawMessages();
      } catch {
        follow(); // mất mạng tạm thời: lần sau hỏi lại
      }
    }, 4000);
  }
  function messagesCard() {
    const { history } = data;
    const old = data.series.some((row) => row.pastMessages !== null);
    const box = card(
      "Tin nhắn mỗi ngày",
      old
        ? "Cột “Lấy từ Discord” là số gần đúng của những ngày trước khi bot bắt đầu ghi."
        : "Không tính bot. Giờ Việt Nam.",
    );
    box.id = "activity-messages";
    box.dataset.chart = "time";
    const kinds = [
      ["message", "Bot đếm"],
      ...(old ? [["past", "Lấy từ Discord"]] : []),
    ];
    if (old)
      box.append(ui.legend(kinds.map(([k, label]) => ["k-" + k, label])));
    const host = el("div", "st-chart");
    box.append(host);
    box.redraw = () =>
      ui.columnChart(
        host,
        {
          bucket: "day",
          points: data.series.map((row) => ({
            from: row.day,
            message: row.messages,
            past: row.pastMessages,
            total: row.messages + (row.pastMessages || 0),
          })),
        },
        kinds,
        {
          label: "Số tin nhắn mỗi ngày",
          lines: (point) =>
            !point.message && point.past === null && point.from < data.since
              ? [["Chưa có số liệu"]]
              : [],
        },
      );
    requestAnimationFrame(box.redraw);
    if (!data.channel) {
      const line = el("div", "ac-past");
      if (history.running)
        line.append(
          el(
            "span",
            "muted",
            `Đang lấy số tin cũ: ${number(history.done)}/${number(history.total)} ngày`,
          ),
        );
      else if (history.missing) {
        const button = el("button", "ghost small", "Lấy số tin cũ");
        button.type = "button";
        button.addEventListener("click", () => {
          button.disabled = true;
          fetchPast();
        });
        line.append(
          button,
          el(
            "span",
            "muted",
            history.error ||
              `Lấy tổng tin của ${number(history.missing)} ngày trước khi bot ghi.`,
          ),
        );
      }
      if (line.childElementCount) box.append(line);
    }
    follow();
    return box;
  }

  // ---- Bản đồ nhiệt ------------------------------------------------------------------
  const heatmap = (lines) =>
    ui.heatmap(lines, metricInfo()[3], metricInfo()[2]);
  function legend(box) {
    const [, label, cls] = metricInfo();
    box.append(
      ui.legend([[cls, `${label} — màu đậm là sôi động hơn, giờ Việt Nam`]]),
    );
  }
  function channelHeat() {
    const box = card(
      "Bản đồ nhiệt theo kênh",
      `Mỗi ô là một giờ trong ngày, cộng dồn ${ui.coverage(data).days || data.series.length} ngày; không phải từng ngày riêng.`,
    );
    box.dataset.chart = "time";
    legend(box);
    if (!data.channels.length) {
      box.append(ui.empty());
      return box;
    }
    box.append(
      heatmap(
        data.channels.map((channel) => ({
          label: channelName(channel),
          values: channel.hours,
          total: channel.total,
        })),
      ),
    );
    return box;
  }
  function weekHeat() {
    const scope = data.channel ? channelName(data.channel) : "cả server";
    const box = card(
      "Giờ cao điểm trong tuần",
      (data.peak
        ? `Sôi động nhất: ${ui.WEEKDAYS[data.peak.weekday]} lúc ${String(data.peak.hour).padStart(2, "0")}:00 (${number(data.peak.value)} ${metricInfo()[3]}). Phạm vi: ${scope}.`
        : `Phạm vi: ${scope}.`) + (data.since ? ui.weekNote(data) : ""),
    );
    box.dataset.chart = "time";
    legend(box);
    box.append(heatmap(ui.weekLines(data.week, data)));
    return box;
  }

  // ---- Người năng động ----------------------------------------------------------------
  function usersList(title, key, valueText) {
    const box = card(title);
    const list = el("ol", "st-users");
    const rows = data.top[key];
    if (!rows.length) list.append(el("li", "st-empty", "Chưa có dữ liệu."));
    for (const user of rows) {
      const person = data.people[user.userId] || { name: user.userId };
      const row = el("li");
      const line = el("div", "st-user ac-user");
      line.append(ui.avatar(person));
      const name = el("span", "st-user-name");
      name.append(el("span", "", person.name));
      if (person.username)
        name.append(
          el(
            "span",
            "st-rank-meta",
            `@${person.username} · ${number(user.activeDays)} ngày`,
          ),
        );
      line.append(name, el("span", "st-user-value", valueText(user)));
      row.append(line);
      list.append(row);
    }
    box.append(list);
    return box;
  }

  function render() {
    ui.mount($("activity-body"), {
      about:
        "Ai chat, thả reaction và ngồi voice; kênh và giờ nào sôi động. Không tính bot, không lưu nội dung tin, giờ Việt Nam, giữ 180 ngày.",
      since: data ? data.since : undefined,
      range: data?.range,
      bar: filters(),
      content: data ? [tiles(), ...charts()] : [],
    });
  }
  function charts() {
    const grid = el("div", "st-grid");
    grid.append(usersCard(), messagesCard(), channelHeat(), weekHeat());
    const people = el("div", "ac-people");
    people.append(
      usersList("Chat nhiều nhất", "chat", (u) => `${number(u.messages)} tin`),
      usersList(
        "Reaction nhiều nhất",
        "react",
        (u) => `${number(u.reactions)}`,
      ),
      usersList(
        "Voice nhiều nhất",
        "voice",
        (u) => `${hours(u.voiceMinutes)} giờ`,
      ),
    );
    return [grid, people];
  }
  function requestParams() {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value) params.set(key, value);
    return params;
  }
  async function load() {
    const ticket = ++loading;
    const body = $("activity-body");
    body.classList.add("st-loading");
    try {
      const view = await api("/stats/activity?" + requestParams());
      if (ticket !== loading) return;
      data = view;
      kit.setGuild?.(data.guild);
      status("");
    } catch (error) {
      if (ticket !== loading) return;
      status(error.message, "error");
    } finally {
      if (ticket === loading) body.classList.remove("st-loading");
    }
    if (ticket === loading) render();
  }
  ui.onResize($("activity-body"), () => {
    for (const box of $("activity-body").querySelectorAll("[data-chart]"))
      box.redraw?.();
  });

  return {
    async show() {
      const next = ui.openQuery(link, query, fresh(), {
        range: RANGES,
        metric: METRICS,
        channel: /^\d{17,20}$/,
      });
      const same = JSON.stringify(next) === JSON.stringify(query);
      query = next;
      if (data && same) render();
      else await load();
    },
    reset() {
      clearTimeout(poll);
      data = null;
      query = fresh();
      hideTip();
    },
  };
};
