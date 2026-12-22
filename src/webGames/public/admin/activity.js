"use strict";

// Tab Hoạt động của trang quản trị. app.js gọi window.AdminActivity(kit).
window.AdminActivity = (kit) => {
  const { $, el, api, status } = kit;
  const SVG = "http://www.w3.org/2000/svg";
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
  const WEEKDAYS = [
    "Thứ Hai",
    "Thứ Ba",
    "Thứ Tư",
    "Thứ Năm",
    "Thứ Sáu",
    "Thứ Bảy",
    "Chủ nhật",
  ];
  let data = null;
  const query = { range: "30d", metric: "chat", channel: "" };
  let resizeTimer = null;

  const number = (n) => Number(n || 0).toLocaleString("vi-VN");
  const hours = (minutes) =>
    (minutes / 60).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  const shortDay = (day) => {
    const [, m, d] = day.split("-");
    return `${d}/${m}`;
  };
  const fullDay = (day) => day.split("-").reverse().join("/");
  const metricInfo = () => METRICS.find(([key]) => key === data.metric);
  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, String(value));
    return node;
  }
  function card(title, note) {
    const box = el("section", "st-card");
    const head = el("div", "st-card-head");
    head.append(el("h3", "", title));
    if (note) head.append(el("p", "muted", note));
    box.append(head);
    return box;
  }
  const channelName = (channel) =>
    channel.name
      ? (channel.voice ? "🔊 " : "# ") + channel.name
      : "Kênh đã xóa";

  // ---- Tooltip ---------------------------------------------------------------------
  let tip = null;
  function showTip(event, lines) {
    if (!tip) {
      tip = el("div", "st-tip");
      tip.setAttribute("role", "tooltip");
      document.body.append(tip);
    }
    tip.replaceChildren(
      ...lines.map(([text, strong]) =>
        el(strong ? "strong" : "div", "st-tip-row", text),
      ),
    );
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    let x = event.clientX + 12;
    let y = event.clientY + 12;
    if (x + box.width > window.innerWidth - 8)
      x = event.clientX - box.width - 12;
    if (y + box.height > window.innerHeight - 8)
      y = event.clientY - box.height - 12;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  const hideTip = () => tip && (tip.hidden = true);

  // ---- Bộ lọc ----------------------------------------------------------------------
  function select(label, value, options, onChange) {
    const node = el("select", "st-select");
    node.setAttribute("aria-label", label);
    for (const [optionValue, text] of options) {
      const option = el("option", "", text);
      option.value = optionValue;
      option.selected = optionValue === value;
      node.append(option);
    }
    node.addEventListener("change", () => onChange(node.value));
    return node;
  }
  function set(patch) {
    Object.assign(query, patch);
    load();
  }
  function toolbar() {
    const bar = el("div", "ac-tools");
    bar.append(
      select("Khoảng thời gian", query.range, RANGES, (v) => set({ range: v })),
      select(
        "Kênh",
        query.channel,
        [
          ["", "Tất cả kênh"],
          ...data.channelOptions.map((c) => [c.id, channelName(c)]),
        ],
        (v) => set({ channel: v }),
      ),
      select(
        "Thước đo bản đồ nhiệt",
        query.metric,
        METRICS.map(([key, label]) => [key, label]),
        (v) => set({ metric: v }),
      ),
    );
    return bar;
  }

  // ---- Ô tổng quan -----------------------------------------------------------------
  function tiles() {
    const row = el("div", "st-tiles");
    const tile = (label, value, note) => {
      const box = el("div", "st-tile");
      box.append(
        el("p", "st-tile-label", label),
        el("p", "st-tile-value", value),
      );
      if (note) box.append(el("p", "st-tile-note", note));
      return box;
    };
    row.append(
      tile("Hôm nay", number(data.today), "Người hoạt động"),
      tile(
        "Trung bình mỗi ngày",
        number(data.avgDaily),
        `Trong ${data.range.label.toLowerCase()}`,
      ),
      tile("7 ngày qua", number(data.wau), "Người khác nhau"),
      tile("30 ngày qua", number(data.mau), "Người khác nhau"),
    );
    return row;
  }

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
        showTip(event, [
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

  // ---- Bản đồ nhiệt ------------------------------------------------------------------
  // lines: [{label, title, values: number[24], total?}]
  function heatmap(lines, unitText) {
    const [, , cls] = metricInfo();
    const peak = Math.max(1, ...lines.flatMap((line) => line.values));
    const wrap = el("div", "ac-heat-wrap");
    const grid = el("div", "ac-heat " + cls);
    const head = el("div", "ac-heat-row ac-heat-head");
    head.append(el("span", "ac-heat-label"));
    for (let h = 0; h < 24; h++)
      head.append(el("span", "ac-heat-hour", h % 3 === 0 ? String(h) : ""));
    head.append(el("span", "ac-heat-total", "Tổng"));
    grid.append(head);
    for (const line of lines) {
      const row = el("div", "ac-heat-row");
      const label = el("span", "ac-heat-label", line.label);
      label.title = line.label;
      row.append(label);
      line.values.forEach((value, hour) => {
        const cell = el("span", "ac-cell");
        if (value) {
          const level = 0.14 + (value / peak) * 0.82;
          cell.style.background = `color-mix(in srgb, var(--k) ${Math.round(level * 100)}%, transparent)`;
        }
        cell.title = `${line.title || line.label} · ${String(hour).padStart(2, "0")}:00–${String(hour).padStart(2, "0")}:59 · ${number(value)} ${unitText}`;
        row.append(cell);
      });
      row.append(
        el(
          "span",
          "ac-heat-total",
          number(line.total ?? line.values.reduce((a, b) => a + b, 0)),
        ),
      );
      grid.append(row);
    }
    wrap.append(grid);
    return wrap;
  }
  function legend(box) {
    const [, label, cls] = metricInfo();
    const bar = el("div", "st-legend");
    const item = el("span", "st-legend-item");
    item.append(
      el("span", "st-swatch " + cls),
      el("span", "", `${label} — màu đậm là sôi động hơn, giờ Việt Nam`),
    );
    bar.append(item);
    box.append(bar);
  }
  function channelHeat() {
    const box = card(
      "Bản đồ nhiệt theo kênh",
      `Các kênh sôi động nhất theo giờ trong ngày (${metricInfo()[1].toLowerCase()}, ${data.range.label.toLowerCase()}).`,
    );
    box.dataset.chart = "time";
    legend(box);
    if (!data.channels.length) {
      box.append(el("p", "muted", "Chưa có số liệu trong khoảng này."));
      return box;
    }
    box.append(
      heatmap(
        data.channels.map((channel) => ({
          label: channelName(channel),
          values: channel.hours,
          total: channel.total,
        })),
        metricInfo()[3],
      ),
    );
    return box;
  }
  function weekHeat() {
    const scope = data.channel ? channelName(data.channel) : "cả server";
    const box = card(
      "Giờ cao điểm trong tuần",
      data.peak
        ? `Sôi động nhất: ${WEEKDAYS[data.peak.weekday]} lúc ${String(data.peak.hour).padStart(2, "0")}:00 (${number(data.peak.value)} ${metricInfo()[3]}). Phạm vi: ${scope}.`
        : `Phạm vi: ${scope}.`,
    );
    box.dataset.chart = "time";
    legend(box);
    box.append(
      heatmap(
        data.week.map((values, i) => ({ label: WEEKDAYS[i], values })),
        metricInfo()[3],
      ),
    );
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
      if (person.avatar) {
        const img = el("img", "st-avatar");
        img.src = person.avatar;
        img.alt = "";
        img.loading = "lazy";
        line.append(img);
      } else line.append(el("span", "st-avatar st-avatar-empty"));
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
    const body = $("activity-body");
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(
      el("h2", "", "Hoạt động"),
      el(
        "p",
        "muted",
        "Ai chat, thả reaction và ngồi voice; kênh và giờ nào sôi động. Không tính bot, không lưu nội dung tin, giờ Việt Nam, giữ 180 ngày.",
      ),
    );
    body.append(head);
    if (!data) return;
    body.append(toolbar());
    if (data.since)
      body.append(
        el(
          "div",
          "warn",
          `Số liệu bắt đầu từ ${fullDay(data.since)}; Discord không cho tra lịch sử trước đó.`,
        ),
      );
    else
      body.append(
        el(
          "div",
          "warn",
          "Chưa ghi nhận hoạt động nào kể từ khi bật tính năng.",
        ),
      );
    body.append(tiles());
    const grid = el("div", "st-grid");
    grid.append(usersCard(), channelHeat(), weekHeat());
    body.append(grid);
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
    body.append(people);
  }
  async function load() {
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query))
        if (value) params.set(key, value);
      data = await api("/stats/activity?" + params);
      kit.setGuild?.(data.guild);
      render();
      status("");
    } catch (error) {
      status(error.message, "error");
    }
  }
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!data || $("activity-panel").hidden) return;
      document
        .querySelectorAll("#activity-body .st-card[data-chart]")
        .forEach((box) => box.redraw?.());
    }, 150);
  });

  return {
    async show() {
      if (!data) await load();
      else render();
    },
    reset() {
      data = null;
      hideTip();
    },
  };
};
