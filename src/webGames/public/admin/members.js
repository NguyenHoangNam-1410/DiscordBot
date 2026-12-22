"use strict";

// Thống kê → Thành viên. app.js gọi window.AdminMembers(kit); phần dùng chung nằm ở stats-ui.js.
window.AdminMembers = (kit) => {
  const { $, el, api, status, ui } = kit;
  const { number, shortDay, fullDay, svg, showTip, hideTip, card } = ui;
  const RANGES = [
    ["7d", "7 ngày"],
    ["30d", "30 ngày"],
    ["90d", "90 ngày"],
    ["365d", "1 năm"],
    ["all", "Toàn bộ"],
  ];
  let data = null;
  let range = "30d";
  let loading = 0;

  const signed = (n) =>
    n == null ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + number(Math.abs(n));
  const percent = (n) =>
    n == null
      ? "—"
      : (n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) + "%";
  // ---- Khung biểu đồ dùng chung ----------------------------------------------------
  const nice = (value) => {
    if (value <= 0) return 1;
    const pow = 10 ** Math.floor(Math.log10(value));
    const unit = value / pow;
    return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
  };
  function frame(host, { height = 220, label }) {
    host.replaceChildren();
    const width = Math.max(280, host.clientWidth || 600);
    const m = { left: 44, right: 10, top: 12, bottom: 26 };
    const root = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: "st-svg",
      role: "img",
      "aria-label": label,
    });
    host.append(root);
    return {
      root,
      width,
      height,
      m,
      plotW: width - m.left - m.right,
      plotH: height - m.top - m.bottom,
    };
  }
  function ticks(f, y, values, format = number) {
    for (const value of values) {
      f.root.append(
        svg("line", {
          x1: f.m.left,
          x2: f.width - f.m.right,
          y1: y(value),
          y2: y(value),
          class: value === 0 ? "st-axis" : "st-gridline",
        }),
      );
      const text = svg("text", {
        x: f.m.left - 6,
        y: y(value) + 4,
        "text-anchor": "end",
        class: "st-tick",
      });
      text.textContent = format(value);
      f.root.append(text);
    }
  }
  function dayLabels(f, rows, x) {
    const every = Math.max(
      1,
      Math.ceil(rows.length / Math.floor(f.plotW / 56)),
    );
    rows.forEach((row, index) => {
      if (index % every) return;
      const text = svg("text", {
        x: x(index),
        y: f.height - 7,
        "text-anchor": "middle",
        class: "st-tick",
      });
      text.textContent = shortDay(row.day);
      f.root.append(text);
    });
  }
  function dayTip(row, extra) {
    return [
      [fullDay(row.day), true],
      ...extra,
      ...(row.gap
        ? [
            [
              `Chênh lệch chưa ghi nhận: ${signed(row.gap)} (bot offline lúc đó)`,
            ],
          ]
        : []),
    ];
  }

  // ---- Biểu đồ tổng thành viên ----------------------------------------------------
  function totalChart(host) {
    const rows = data.series;
    const f = frame(host, { label: "Tổng thành viên theo ngày" });
    const known = rows.filter((row) => row.total != null);
    if (!known.length) {
      host.replaceChildren(ui.empty());
      return;
    }
    const lo = Math.min(...known.map((row) => row.total));
    const hi = Math.max(...known.map((row) => row.total));
    const step = nice(Math.max(1, hi - lo) / 4);
    const min = Math.max(
      0,
      Math.floor(lo / step) * step - (hi === lo ? step : 0),
    );
    const max = Math.max(min + step, Math.ceil(hi / step) * step);
    const y = (v) => f.m.top + f.plotH - ((v - min) / (max - min)) * f.plotH;
    const band = f.plotW / rows.length;
    const x = (i) => f.m.left + band * i + band / 2;
    const values = [];
    for (let v = min; v <= max + 1e-9; v += step) values.push(v);
    ticks(f, y, values);
    dayLabels(f, rows, x);
    const points = rows
      .map((row, i) => (row.total == null ? null : [x(i), y(row.total)]))
      .filter(Boolean);
    if (points.length > 1) {
      const line = points.map(([px, py]) => `${px},${py}`).join(" ");
      const baseY = f.m.top + f.plotH;
      f.root.append(
        svg("polygon", {
          points: `${points[0][0]},${baseY} ${line} ${points.at(-1)[0]},${baseY}`,
          class: "mb-area",
        }),
        svg("polyline", { points: line, class: "mb-line" }),
      );
    }
    for (const [px, py] of points.length < 40 ? points : [points.at(-1)])
      f.root.append(svg("circle", { cx: px, cy: py, r: 3, class: "mb-dot" }));
    rows.forEach((row, i) => {
      const hit = svg("rect", {
        x: f.m.left + band * i,
        y: f.m.top,
        width: band,
        height: f.plotH,
        class: "st-hit",
      });
      hit.addEventListener("mousemove", (event) =>
        showTip(
          event,
          dayTip(row, [
            [
              row.total == null
                ? "Chưa có số liệu"
                : `${number(row.total)} thành viên`,
            ],
            ...(row.total != null && (row.joins || row.leaves)
              ? [[`+${number(row.joins)} vào · −${number(row.leaves)} rời`]]
              : []),
          ]),
        ),
      );
      hit.addEventListener("mouseleave", hideTip);
      f.root.append(hit);
    });
  }

  // ---- Biểu đồ vào/rời mỗi ngày -----------------------------------------------------
  function flowChart(host) {
    const rows = data.series;
    const f = frame(host, { label: "Thành viên vào và rời mỗi ngày" });
    const maxUp = Math.max(1, ...rows.map((row) => row.joins));
    const maxDown = Math.max(1, ...rows.map((row) => row.leaves));
    const step = nice(Math.max(maxUp, maxDown) / 3);
    const upTop = Math.ceil(maxUp / step) * step;
    const downTop = Math.ceil(maxDown / step) * step;
    const unit = f.plotH / (upTop + downTop);
    const zero = f.m.top + upTop * unit;
    const y = (v) => zero - v * unit;
    const values = [];
    for (let v = -downTop; v <= upTop; v += step) values.push(v);
    ticks(f, y, values, (v) => number(Math.abs(v)));
    const band = f.plotW / rows.length;
    const barW = Math.max(2, Math.min(22, band * 0.7));
    const x = (i) => f.m.left + band * i + band / 2;
    dayLabels(f, rows, x);
    rows.forEach((row, i) => {
      if (row.joins)
        f.root.append(
          svg("rect", {
            x: x(i) - barW / 2,
            y: y(row.joins),
            width: barW,
            height: row.joins * unit,
            rx: Math.min(2, barW / 3),
            class: "st-bar k-animated",
          }),
        );
      if (row.leaves)
        f.root.append(
          svg("rect", {
            x: x(i) - barW / 2,
            y: zero,
            width: barW,
            height: row.leaves * unit,
            rx: Math.min(2, barW / 3),
            class: "st-bar k-static",
          }),
        );
      const hit = svg("rect", {
        x: f.m.left + band * i,
        y: f.m.top,
        width: band,
        height: f.plotH,
        class: "st-hit",
      });
      hit.addEventListener("mousemove", (event) =>
        showTip(
          event,
          dayTip(row, [
            [`Vào: ${number(row.joins)}`],
            [`Rời: ${number(row.leaves)}`],
            [`Ròng: ${signed(row.net)}`],
            ...(row.kicks || row.bans
              ? [
                  [
                    `Trong đó kick ${number(row.kicks)} · ban ${number(row.bans)}`,
                  ],
                ]
              : []),
          ]),
        ),
      );
      hit.addEventListener("mouseleave", hideTip);
      f.root.append(hit);
    });
  }

  // ---- Thanh ngang (phân bố) --------------------------------------------------------
  function barsCard(title, note, items, cls) {
    const box = card(title, note);
    const total = items.reduce((sum, item) => sum + item.count, 0);
    if (!total) {
      box.append(ui.empty());
      return box;
    }
    const max = Math.max(...items.map((item) => item.count));
    const list = el("div", "mb-bars");
    for (const item of items) {
      const row = el("div", "mb-bar-row");
      const track = el("div", "mb-bar-track");
      const fill = el("div", "mb-bar-fill " + cls);
      fill.style.width = (item.count / max) * 100 + "%";
      track.append(fill);
      row.append(
        el("span", "mb-bar-label", item.label),
        track,
        el(
          "span",
          "mb-bar-value",
          `${number(item.count)} · ${percent(item.count / total)}`,
        ),
      );
      list.append(row);
    }
    box.append(list);
    return box;
  }

  // ---- Ô tổng quan ------------------------------------------------------------------
  const tiles = () =>
    ui.tiles([
      [
        "Tổng thành viên",
        number(data.total),
        data.humans == null
          ? "Chưa phân biệt được bot"
          : `${number(data.humans)} người · ${number(data.bots)} bot`,
      ],
      ["7 ngày qua", signed(data.net7), "Biến động ròng"],
      ["30 ngày qua", signed(data.net30), "Biến động ròng"],
      [
        "Rời trong 24 giờ",
        percent(data.quickLeaveRate),
        data.humanJoins
          ? `${number(data.quickLeaves)}/${number(data.humanJoins)} người vào (${data.range.label.toLowerCase()})`
          : "Chưa có lượt vào nào",
      ],
    ]);
  // Chỉ cảnh báo khi admin cần làm gì đó; ngày bắt đầu có số liệu nằm ở dòng mô tả.
  function notices() {
    if (!data.memberEvents)
      return [
        el(
          "div",
          "warn",
          "Bot chưa nhận sự kiện vào/rời: hãy bật Server Members Intent trong Discord Developer Portal và đặt MODERATION_MEMBER_EVENTS=true. Hiện chỉ có tổng thành viên theo ngày.",
        ),
      ];
    return [];
  }
  function setRange(value) {
    range = value;
    ui.shareRange(value);
    load();
  }
  const filters = () =>
    ui.toolbar({
      fields: [ui.selectField("Khoảng", RANGES, range, setRange, "30d")],
      range: data?.range,
      onReset: range === "30d" ? null : () => setRange("30d"),
    });
  function chartCard(title, note, draw, legend) {
    const box = card(title, note);
    box.dataset.chart = "time";
    if (legend) box.append(ui.legend(legend));
    const host = el("div", "st-chart mb-chart");
    box.append(host);
    requestAnimationFrame(() => draw(host));
    box.drawers = draw;
    return box;
  }

  function render() {
    ui.mount($("members-body"), {
      about:
        "Tổng thành viên, người vào/rời mỗi ngày và cơ cấu người rời. Giờ Việt Nam; không lưu mã người dùng.",
      since: data ? data.since : undefined,
      bar: filters(),
      content: data ? [...notices(), tiles(), charts()] : [],
    });
  }
  function charts() {
    const grid = el("div", "st-grid");
    grid.append(
      chartCard(
        "Tổng thành viên",
        `${data.range.label}, chụp mỗi giờ và mỗi khi có người vào/rời.`,
        totalChart,
      ),
      chartCard(
        "Vào và rời mỗi ngày",
        data.peak
          ? `Ngày đông nhất: ${fullDay(data.peak.day)} (+${number(data.peak.joins)}).`
          : "Cột lên là người vào, cột xuống là người rời.",
        flowChart,
        [
          ["k-animated", "Vào"],
          ["k-static", "Rời"],
        ],
      ),
      barsCard(
        "Người rời đã ở lại bao lâu",
        "Không tính bot. Rời quá nhanh sau khi vào thường là spam hoặc raid.",
        data.tenure,
        "k-static",
      ),
      barsCard(
        "Tuổi tài khoản lúc vào",
        "Không tính bot. Nhiều tài khoản mới tạo là dấu hiệu đáng ngờ.",
        data.accountAge,
        "k-unicode",
      ),
      barsCard(
        "Người rời đi như thế nào",
        "Kick/ban nhận diện qua nhật ký kiểm tra; không có quyền xem thì tính là tự rời.",
        data.causes,
        "k-static",
      ),
    );
    return grid;
  }
  async function load() {
    const ticket = ++loading;
    const body = $("members-body");
    body.classList.add("st-loading");
    try {
      const view = await api(`/stats/members?range=${range}`);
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
  ui.onResize($("members-body"), () => {
    for (const box of $("members-body").querySelectorAll("[data-chart]"))
      box.drawers?.(box.querySelector(".mb-chart"));
  });

  return {
    async show() {
      const next = ui.pickRange(RANGES, range);
      if (!data || next !== range) {
        range = next;
        await load();
      } else render();
    },
    reset() {
      data = null;
      range = "30d";
      hideTip();
    },
  };
};
