"use strict";

// Thành phần dùng chung cho mục Thống kê (Hoạt động, Thành viên, Emoji & sticker):
// thanh lọc, ô số, thẻ, tooltip, định dạng. app.js tạo một lần rồi truyền vào từng trang con qua kit.ui.
window.AdminStatsUi = ({ $, el }) => {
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
  const empty = (text = "Chưa có dữ liệu trong khoảng này.") =>
    el("p", "st-empty", text);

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
  function mount(body, { about, since, bar, content = [] }) {
    const focused = body.contains(document.activeElement)
      ? document.activeElement.name
      : null;
    const text = el("p", "st-about muted", about);
    if (since !== undefined)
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
    avatar,
    empty,
    selectField,
    toolbar,
    mount,
    // Vẽ lại biểu đồ khi đổi kích thước cửa sổ, chỉ với trang con đang mở.
    onResize: (body, draw) => redraws.push([body, draw]),
    shareRange(range) {
      sharedRange = range;
    },
    // Khoảng nên dùng khi mở trang con: khoảng đang chia sẻ nếu trang này hỗ trợ, không thì giữ nguyên.
    pickRange: (options, current) =>
      options.some(([key]) => key === sharedRange && key !== "custom")
        ? sharedRange
        : current,
    resetRange() {
      sharedRange = null;
    },
  };
};
