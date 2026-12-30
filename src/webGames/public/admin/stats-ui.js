"use strict";

// Thành phần dùng chung cho mục Thống kê (Hoạt động, Thành viên, Emoji & sticker, Chatbot):
// thanh lọc, ô số, thẻ, biểu đồ, tooltip, định dạng. app.js tạo một lần rồi truyền vào từng trang con qua kit.ui.
window.AdminStatsUi = ({ $, el }) => {
  const icon = window.AdminIcon;
  const SVG = "http://www.w3.org/2000/svg";
  // Khoảng thời gian chọn ở một trang con được giữ khi sang trang khác (nếu trang đó có khoảng này).
  let sharedRange = null;

  const number = (value) => Number(value || 0).toLocaleString("vi-VN");
  const shortDay = (day) => {
    const [, m, d] = day.split("-");
    return `${d}/${m}`;
  };
  const fullDay = (day) => (day ? day.split("-").reverse().join("/") : "—");
  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, String(value));
    return node;
  }

  const percent = (n) =>
    n == null
      ? "—"
      : (n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) + "%";
  const WEEKDAYS = [
    "Thứ Hai",
    "Thứ Ba",
    "Thứ Tư",
    "Thứ Năm",
    "Thứ Sáu",
    "Thứ Bảy",
    "Chủ nhật",
  ];

  // ---- Tooltip: mỗi dòng là [chữ], [chữ, true] (đậm) hoặc [chữ, "kiểu màu", đậm?] ----
  let tip = null;
  function showTip(event, lines) {
    if (!tip) {
      tip = el("div", "st-tip");
      tip.setAttribute("role", "tooltip");
      document.body.append(tip);
    }
    tip.replaceChildren(
      ...lines.map(([text, mark, strong]) => {
        const row = el("div", "st-tip-row");
        if (typeof mark === "string")
          row.append(el("span", "st-swatch k-" + mark));
        row.append(el(strong || mark === true ? "strong" : "span", "", text));
        return row;
      }),
    );
    tip.hidden = false;
    const pad = 12;
    const box = tip.getBoundingClientRect();
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    if (x + box.width > window.innerWidth - 8)
      x = event.clientX - box.width - pad;
    if (y + box.height > window.innerHeight - 8)
      y = event.clientY - box.height - pad;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  function hideTip() {
    if (tip) tip.hidden = true;
  }

  // ---- Thẻ, ô số, chú thích, avatar -------------------------------------------
  function card(title, note) {
    const box = el("section", "st-card");
    const head = el("div", "st-card-head");
    head.append(el("h3", "", title));
    if (note) head.append(el("p", "muted", note));
    box.append(head);
    return box;
  }
  // items: [nhãn, giá trị, ghi chú?]
  function tiles(items) {
    const row = el("div", "st-tiles");
    for (const [label, value, note] of items) {
      const box = el("div", "st-tile");
      box.append(
        el("p", "st-tile-label", label),
        el("p", "st-tile-value", value),
      );
      if (note) box.append(el("p", "st-tile-note", note));
      row.append(box);
    }
    return row;
  }
  // items: [lớp màu, nhãn]
  function legend(items) {
    const bar = el("div", "st-legend");
    for (const [cls, label] of items) {
      const item = el("span", "st-legend-item");
      item.append(el("span", "st-swatch " + cls), el("span", "", label));
      bar.append(item);
    }
    return bar;
  }
  function avatar(person) {
    if (!person.avatar) return el("span", "st-avatar st-avatar-empty");
    const img = el("img", "st-avatar");
    img.src = person.avatar;
    img.alt = "";
    img.loading = "lazy";
    return img;
  }
  // Emoji server lưu dạng <:ten:id>, hiện gọn thành :ten:.
  const plain = (text) => text.replace(/<a?:(\w+):\d+>/g, ":$1:");
  // Một dòng thay đổi cấu hình: trước/sau, hoặc mục thêm/bỏ.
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
  const empty = (text = "Chưa có dữ liệu trong khoảng này.") =>
    el("p", "st-empty", text);

  // Số lớn trên trục: 12.000 → "12 N", 1.200.000 → "1,2 Tr".
  const compact = (value) =>
    value >= 10_000
      ? value.toLocaleString("vi-VN", {
          notation: "compact",
          maximumFractionDigits: 1,
        })
      : number(value);
  // ---- Biểu đồ cột chồng theo thời gian ------------------------------------
  function pointLabel(point, bucket, short) {
    const [y, m, d] = point.from.split("-");
    if (bucket === "month")
      return short ? `${m}/${y.slice(2)}` : `Tháng ${m}/${y}`;
    if (bucket === "week")
      return short ? `${d}/${m}` : `Tuần từ ${d}/${m}/${y}`;
    return short ? `${d}/${m}` : `${d}/${m}/${y}`;
  }
  function niceMax(value) {
    if (value <= 4) return 4;
    const step = Math.pow(10, Math.floor(Math.log10(value)));
    for (const f of [1, 2, 4, 6, 8, 10]) if (f * step >= value) return f * step;
    return 10 * step;
  }
  function columnChart(
    host,
    seriesData,
    kinds,
    { label: title = "Số lượt dùng theo thời gian", lines: extra } = {},
  ) {
    host.replaceChildren();
    const points = seriesData.points;
    const width = Math.max(280, host.clientWidth || 600);
    const height = 220;
    const left = 40,
      right = 8,
      top = 10,
      bottom = 24;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const max = niceMax(Math.max(1, ...points.map((p) => p.total)));
    const chart = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: "st-svg",
      role: "img",
      "aria-label": title,
    });
    for (const fraction of [0, 0.5, 1]) {
      const y = top + plotH - plotH * fraction;
      chart.append(
        svg("line", {
          x1: left,
          x2: width - right,
          y1: y,
          y2: y,
          class: fraction ? "st-gridline" : "st-axis",
        }),
      );
      const label = svg("text", {
        x: left - 6,
        y: y + 4,
        "text-anchor": "end",
        class: "st-tick",
      });
      label.textContent = compact(Math.round(max * fraction));
      chart.append(label);
    }
    const band = plotW / Math.max(1, points.length);
    const barW = Math.max(2, Math.min(28, band * 0.7));
    const labelEvery = Math.max(
      1,
      Math.ceil(points.length / Math.floor(plotW / 56)),
    );
    points.forEach((point, index) => {
      const cx = left + band * index + band / 2;
      let base = top + plotH;
      let first = true;
      for (const [kind] of kinds) {
        const value = point[kind];
        if (!value) continue;
        const h = (value / max) * plotH;
        const gap = first ? 0 : 2;
        if (h - gap > 0.5)
          chart.append(
            svg("rect", {
              x: cx - barW / 2,
              y: base - h,
              width: barW,
              height: h - gap,
              rx: Math.min(2, barW / 3),
              class: "st-bar k-" + kind,
            }),
          );
        base -= h;
        first = false;
      }
      if (index % labelEvery === 0) {
        const label = svg("text", {
          x: cx,
          y: height - 6,
          "text-anchor": "middle",
          class: "st-tick",
        });
        label.textContent = pointLabel(point, seriesData.bucket, true);
        chart.append(label);
      }
      const hit = svg("rect", {
        x: left + band * index,
        y: top,
        width: band,
        height: plotH,
        class: "st-hit",
      });
      const lines = () => [
        [pointLabel(point, seriesData.bucket, false), null, true],
        ...kinds
          .filter(([kind]) => point[kind])
          .map(([kind, label]) => [`${label}: ${number(point[kind])}`, kind]),
        ...(kinds.length > 1
          ? [[`Tổng: ${number(point.total)}`, null, true]]
          : []),
        ...(extra?.(point) || []),
      ];
      hit.addEventListener("mousemove", (event) => showTip(event, lines()));
      hit.addEventListener("mouseleave", hideTip);
      chart.append(hit);
    });
    host.append(chart);
  }

  // ---- Biểu đồ đường ------------------------------------------------------------
  // points: [{at, [key]: số hoặc trống}]; chỗ không có số đo thì đường bị ngắt.
  function lineChart(host, points, { key, title, format, axis, tip, max }) {
    host.replaceChildren();
    const width = Math.max(260, host.clientWidth || 500);
    const height = 170;
    const left = 58,
      right = 8,
      top = 10,
      bottom = 24;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const values = points.map((point) => point[key]).filter((v) => v != null);
    // Chừa phía trên để đường không chạm mép.
    const scale = max || niceMax(Math.max(1, ...values) * 1.05);
    const chart = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: "st-svg",
      role: "img",
      "aria-label": `${title} theo thời gian`,
    });
    const y = (value) => top + plotH - (value / scale) * plotH;
    for (const fraction of [0, 0.5, 1]) {
      const at = y(scale * fraction);
      const label = svg("text", {
        x: left - 6,
        y: at + 4,
        "text-anchor": "end",
        class: "st-tick",
      });
      label.textContent = format(scale * fraction);
      chart.append(
        svg("line", {
          x1: left,
          x2: width - right,
          y1: at,
          y2: at,
          class: fraction ? "st-gridline" : "st-axis",
        }),
        label,
      );
    }
    const band = plotW / Math.max(1, points.length);
    const x = (index) => left + band * index + band / 2;
    const runs = [[]];
    points.forEach((point, index) => {
      if (point[key] == null) runs.push([]);
      else runs.at(-1).push([x(index), y(point[key])]);
    });
    for (const run of runs) {
      if (run.length === 1)
        chart.append(
          svg("circle", {
            cx: run[0][0],
            cy: run[0][1],
            r: 2,
            class: "mb-dot",
          }),
        );
      if (run.length < 2) continue;
      const path = run.map((at) => at.join(",")).join(" ");
      chart.append(
        svg("polygon", {
          points: `${run[0][0]},${y(0)} ${path} ${run.at(-1)[0]},${y(0)}`,
          class: "mb-area",
        }),
        svg("polyline", { points: path, class: "mb-line" }),
      );
    }
    const every = Math.max(
      1,
      Math.ceil(points.length / Math.floor(plotW / 56)),
    );
    points.forEach((point, index) => {
      if (index % every === 0 && x(index) < width - 24) {
        const label = svg("text", {
          x: x(index),
          y: height - 6,
          "text-anchor": "middle",
          class: "st-tick",
        });
        label.textContent = axis(point.at);
        chart.append(label);
      }
      const hit = svg("rect", {
        x: left + band * index,
        y: top,
        width: band,
        height: plotH,
        class: "st-hit",
      });
      hit.addEventListener("mousemove", (event) => showTip(event, tip(point)));
      hit.addEventListener("mouseleave", hideTip);
      chart.append(hit);
    });
    host.append(chart);
  }

  // ---- Độ phủ số liệu ----------------------------------------------------------------
  const DAY = 86_400_000;
  // Số ngày thật sự có số liệu trong khoảng đang chọn; missing: các thứ trong tuần chưa có ngày nào.
  function coverage({ range, since }) {
    const start = !range.from || since > range.from ? since : range.from;
    if (!start) return { days: 0, partial: false, missing: [] };
    const count = (from) =>
      Math.max(0, Math.round((Date.parse(range.to) - Date.parse(from)) / DAY)) +
      1;
    const days = count(start);
    const first = (new Date(Date.parse(start)).getUTCDay() + 6) % 7;
    const seen = new Set(
      Array.from({ length: Math.min(7, days) }, (_, i) => (first + i) % 7),
    );
    return {
      days,
      partial: Boolean(range.from && since > range.from),
      span: range.from ? count(range.from) : days,
      missing: WEEKDAYS.map((_, i) => i).filter((i) => !seen.has(i)),
    };
  }
  // Bảy dòng Thứ Hai–Chủ nhật; thứ chưa có ngày nào được ghi thì báo rõ thay vì hiện 0.
  function weekLines(week, view) {
    const { missing } = coverage(view);
    return week.map((values, i) => ({
      label: WEEKDAYS[i],
      values,
      missing: missing.includes(i),
    }));
  }
  function weekNote(view) {
    const { days, missing } = coverage(view);
    return missing.length && days
      ? ` Mới ghi được ${days} ngày nên chưa đủ để so sánh các thứ trong tuần.`
      : "";
  }

  // ---- Bản đồ nhiệt ------------------------------------------------------------------
  // lines: [{label, title, values: number[24], total?}]
  function heatmap(lines, unitText, cls) {
    const peak = Math.max(1, ...lines.flatMap((line) => line.values));
    // Cuộn ngang trên màn hình hẹp, nên phải focus được bằng bàn phím.
    const wrap = el("div", "ac-heat-wrap");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", "Bản đồ nhiệt theo giờ");
    const grid = el("div", "ac-heat " + cls);
    const head = el("div", "ac-heat-row ac-heat-head");
    head.append(el("span", "ac-heat-label ac-heat-axis", "Giờ trong ngày"));
    for (let h = 0; h < 24; h++)
      head.append(el("span", "ac-heat-hour", h % 3 === 0 ? `${h}h` : ""));
    head.append(el("span", "ac-heat-total", "Tổng"));
    grid.append(head);
    for (const line of lines) {
      const row = el("div", "ac-heat-row");
      const label = el("span", "ac-heat-label", line.label);
      label.title = line.label;
      row.append(label);
      if (line.missing) {
        row.classList.add("ac-heat-missing");
        row.append(
          el("span", "ac-heat-none", "Chưa có số liệu"),
          el("span", "ac-heat-total", "—"),
        );
        grid.append(row);
        continue;
      }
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
  // ---- Thanh ngang (phân bố) --------------------------------------------------------
  function barsCard(title, note, items, cls) {
    const box = card(title, note);
    const total = items.reduce((sum, item) => sum + item.count, 0);
    if (!total) {
      box.append(empty());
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

  // ---- Biểu đồ vòng --------------------------------------------------------------
  // items: [{label, count, cls?, rest?}]. Mặc định là các bậc từ thấp tới cao, càng cao màu càng đậm;
  // cls: màu riêng khi các phần không có thứ tự; rest: phần chưa vào bậc nào (xám).
  function ringCard(title, note, items, unit) {
    const box = card(title, note);
    const total = items.reduce((sum, item) => sum + item.count, 0);
    if (!total) {
      box.append(empty());
      return box;
    }
    const SIZE = 180;
    const R = 76;
    const GAP = 1.6; // độ, khoảng hở giữa hai phần
    const MIN = 3; // độ, để bậc chỉ có vài người vẫn thấy được
    const shown = items.filter((item) => item.count > 0);
    const raw = shown.map((item) => (item.count / total) * 360);
    const small = raw.filter((angle) => angle < MIN);
    const lack = MIN * small.length - small.reduce((sum, a) => sum + a, 0);
    const large = 360 - small.reduce((sum, a) => sum + a, 0);
    const angles = raw.map((a) => (a < MIN ? MIN : a - (lack * a) / large));

    const root = svg("svg", {
      class: "st-ring",
      viewBox: `0 0 ${SIZE} ${SIZE}`,
      role: "img",
      "aria-label": `${title}: ${items.map((item) => `${item.label} ${number(item.count)} ${unit}`).join(", ")}`,
    });
    const list = el("ul", "st-ring-list");
    const steps = items.filter((item) => !item.rest);
    const paint = (node, item) => {
      if (item.cls || item.rest)
        return node.classList.add(item.cls || "k-rest");
      node.classList.add("k-step");
      const at = steps.indexOf(item);
      const share = steps.length > 1 ? at / (steps.length - 1) : 1;
      node.style.setProperty("--step", share * 100 + "%");
    };
    const point = (angle) => {
      const rad = ((angle - 90) * Math.PI) / 180;
      return `${(SIZE / 2 + R * Math.cos(rad)).toFixed(2)} ${(SIZE / 2 + R * Math.sin(rad)).toFixed(2)}`;
    };
    let from = 0;
    for (const item of items) {
      const row = el("li", item.count ? "" : "st-ring-none");
      const swatch = el("span", "st-swatch");
      paint(swatch, item);
      row.append(
        swatch,
        el("span", "st-ring-label", item.label),
        el("span", "st-ring-value", `${number(item.count)} ${unit}`),
      );
      list.append(row);
      if (!item.count) continue;
      const angle = angles[shown.indexOf(item)];
      const arc =
        shown.length === 1
          ? svg("circle", { cx: SIZE / 2, cy: SIZE / 2, r: R })
          : svg("path", {
              d: `M ${point(from + GAP / 2)} A ${R} ${R} 0 ${angle - GAP > 180 ? 1 : 0} 1 ${point(from + angle - GAP / 2)}`,
            });
      from += angle;
      arc.classList.add("st-ring-arc");
      paint(arc, item);
      root.append(arc);
      // Rê vào vòng hoặc vào dòng đều làm nổi đúng cặp phần – dòng.
      const focus = (on) => {
        arc.classList.toggle("on", on);
        row.classList.toggle("on", on);
        root.classList.toggle("focus", on);
      };
      for (const node of [arc, row]) {
        node.addEventListener("mousemove", (event) => {
          focus(true);
          showTip(event, [
            [item.label, true],
            [`${number(item.count)} ${unit} · ${percent(item.count / total)}`],
          ]);
        });
        node.addEventListener("mouseleave", () => {
          focus(false);
          hideTip();
        });
      }
    }
    const middle = el("div", "st-ring-middle");
    middle.append(el("strong", "", number(total)), el("span", "muted", unit));
    const figure = el("div", "st-ring-figure");
    figure.append(root, middle);
    const wrap = el("div", "st-ring-wrap");
    wrap.append(figure, list);
    box.append(wrap);
    return box;
  }

  // ---- Thanh lọc ---------------------------------------------------------------
  // Dropdown có nhãn; giá trị khác mặc định được tô nổi để dễ thấy.
  function selectField(label, options, value, onPick, fallback = "") {
    const wrap = el("label", "st-field");
    wrap.append(el("span", "st-field-label", label));
    const select = el(
      "select",
      "st-select" + (value !== fallback ? " st-select-on" : ""),
    );
    for (const [key, text] of options) {
      const option = el("option", "", text);
      option.value = key;
      option.selected = key === value;
      select.append(option);
    }
    select.name = label;
    select.addEventListener("change", () => onPick(select.value));
    wrap.append(select);
    return wrap;
  }
  // Nhãn của bộ lọc đang bật, bấm × để bỏ.
  function removable(text, avatar, onRemove) {
    const chip = el("span", "st-pill");
    if (avatar) {
      const img = el("img", "st-avatar-sm");
      img.src = avatar;
      img.alt = "";
      chip.append(img);
    }
    chip.append(el("span", "", text));
    const close = el("button", "st-pill-x", [icon("x")]);
    close.type = "button";
    close.setAttribute("aria-label", "Bỏ lọc");
    close.addEventListener("click", onRemove);
    chip.append(close);
    return chip;
  }
  // fields: các ô lọc; onReset: có thì hiện "Đặt lại"; active: nhãn lọc đang bật; range: data.range.
  function toolbar({ fields, onReset, active = [], range }) {
    const bar = el("div", "st-toolbar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Bộ lọc thống kê");
    const row = el("div", "st-toolbar-row");
    row.append(...fields);
    if (onReset) {
      const reset = el("button", "st-reset", "Đặt lại");
      reset.type = "button";
      reset.addEventListener("click", onReset);
      row.append(reset);
    }
    const line = el("div", "st-active");
    line.append(...active);
    if (range)
      line.append(
        el(
          "span",
          "st-range muted",
          range.from
            ? `${range.label} · ${fullDay(range.from)} → ${fullDay(range.to)}`
            : range.label,
        ),
      );
    bar.append(row, line);
    return bar;
  }
  // Thanh lọc dính ngay dưới thanh tiêu đề trang (cao khác nhau trên điện thoại/máy tính).
  function stickTop() {
    const top = document.querySelector(".top");
    $("stats-panel").style.setProperty(
      "--st-top",
      (top ? top.getBoundingClientRect().height : 0) + "px",
    );
  }
  // Vẽ lại một trang con: mô tả → thanh lọc → nội dung; giữ con trỏ ở dropdown vừa đổi.
  // Khoảng đang chọn dài hơn phần đã ghi: báo ngay cạnh khoảng ngày trên thanh lọc.
  function mount(body, { about, since, range, bar, content = [] }) {
    const cover = since && range ? coverage({ range, since }) : null;
    if (cover?.partial)
      bar
        .querySelector(".st-active")
        .append(
          el(
            "span",
            "st-partial",
            `Mới có số liệu ${number(cover.days)}/${number(cover.span)} ngày, từ ${fullDay(since)}`,
          ),
        );
    const focused = body.contains(document.activeElement)
      ? document.activeElement.name
      : null;
    const text = el("p", "st-about muted", about);
    if (since !== undefined && !cover?.partial)
      text.append(
        " ",
        since
          ? `Số liệu có từ ${fullDay(since)}.`
          : "Chưa có dữ liệu, bot đếm từ khi bật tính năng.",
      );
    body.replaceChildren(text, bar, ...content);
    stickTop();
    if (focused)
      body
        .querySelector(`.st-toolbar [name="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  let resizeTimer = null;
  const redraws = [];
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if ($("stats-panel").hidden) return;
      stickTop();
      for (const [body, draw] of redraws) if (!body.hidden) draw();
    }, 150);
  });

  return {
    number,
    shortDay,
    fullDay,
    svg,
    showTip,
    hideTip,
    card,
    tiles,
    legend,
    percent,
    WEEKDAYS,
    columnChart,
    lineChart,
    heatmap,
    coverage,
    weekLines,
    weekNote,
    barsCard,
    ringCard,
    avatar,
    empty,
    selectField,
    toolbar,
    removable,
    mount,
    // Vẽ lại biểu đồ khi đổi kích thước cửa sổ, chỉ với trang con đang mở.
    onResize: (body, draw) => redraws.push([body, draw]),
    shareRange(range) {
      sharedRange = range;
    },
    // Khoảng nên dùng khi mở trang con: khoảng đang chia sẻ nếu trang này hỗ trợ, không thì giữ nguyên.
    plain,
    changeRow,
    pickRange: (options, current) =>
      options.some(([key]) => key === sharedRange && key !== "custom")
        ? sharedRange
        : current,
    // Bộ lọc lúc mở một trang con: theo URL nếu có, không thì bộ lọc đang có và khoảng đang chia sẻ.
    openQuery(link, current, defaults, rules) {
      const asked = link.read(defaults, rules);
      if (asked) sharedRange = asked.range;
      const query = asked || {
        ...current,
        range:
          current.range === "custom"
            ? "custom"
            : this.pickRange(rules.range, current.range),
      };
      link.write(query, defaults, true);
      return query;
    },
    resetRange() {
      sharedRange = null;
    },
  };
};
