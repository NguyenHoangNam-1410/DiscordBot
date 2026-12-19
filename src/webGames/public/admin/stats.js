"use strict";

// Tab Thống kê (emoji & sticker) của trang quản trị. app.js gọi window.AdminStats(kit).
window.AdminStats = (kit) => {
  const { $, el, api, status } = kit;
  const SVG = "http://www.w3.org/2000/svg";
  const KINDS = [
    ["unicode", "Unicode"],
    ["static", "Tĩnh"],
    ["animated", "Động"],
  ];
  const RANGES = [
    ["today", "Hôm nay"],
    ["7d", "7 ngày"],
    ["30d", "30 ngày"],
    ["90d", "90 ngày"],
    ["all", "Toàn bộ"],
    ["custom", "Tùy chọn"],
  ];
  const PAGE = 20;
  const fresh = () => ({
    type: "emoji",
    range: "30d",
    from: "",
    to: "",
    kind: "",
    source: "",
    order: "most",
    user: "",
    key: "",
  });
  let q = fresh();
  let data = null;
  let shown = PAGE;
  let search = "";
  let loading = 0;
  let resizeTimer = null;

  const number = (value) => Number(value || 0).toLocaleString("vi-VN");
  const day = (value) => (value ? value.split("-").reverse().join("/") : "—");
  const fold = (text) =>
    String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, String(value));
    return node;
  }
  function chipGroup(label, options, value, onPick) {
    const group = el("div", "filters");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    for (const [key, text] of options) {
      const chip = el(
        "button",
        "chip" + (key === value ? " active" : ""),
        text,
      );
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(key === value));
      chip.addEventListener("click", () => onPick(key));
      group.append(chip);
    }
    return group;
  }
  function set(patch) {
    q = { ...q, ...patch };
    shown = PAGE;
    load();
  }

  // ---- Biểu tượng emoji/sticker --------------------------------------------
  function glyph(item, size = "") {
    if (item.url) {
      const img = el("img", "st-glyph" + size);
      img.src = item.url;
      img.alt = item.name;
      img.loading = "lazy";
      img.decoding = "async";
      // Không tải được ảnh (emoji đã bị xóa…): hiện chữ thay thế.
      img.addEventListener("error", () =>
        img.replaceWith(
          el("span", "st-glyph st-glyph-text st-glyph-missing" + size, "?"),
        ),
      );
      return img;
    }
    return el(
      "span",
      "st-glyph st-glyph-text" + size,
      item.key.startsWith("u:") ? item.name : "🏷️",
    );
  }
  function itemLabel(item) {
    return item.key.startsWith("u:") ? item.name : `:${item.name}:`;
  }

  // ---- Tooltip dùng chung ---------------------------------------------------
  let tip = null;
  function showTip(event, lines) {
    if (!tip) {
      tip = el("div", "st-tip");
      tip.setAttribute("role", "tooltip");
      document.body.append(tip);
    }
    tip.replaceChildren(
      ...lines.map(([text, swatch, strong]) => {
        const row = el("div", "st-tip-row");
        if (swatch) row.append(el("span", "st-swatch k-" + swatch));
        row.append(el(strong ? "strong" : "span", "", text));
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
    for (const f of [1, 2, 2.5, 5, 10]) if (f * step >= value) return f * step;
    return 10 * step;
  }
  function columnChart(host, seriesData, kinds) {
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
      "aria-label": "Số lượt dùng theo thời gian",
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
      label.textContent = number(Math.round(max * fraction));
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
        [`Tổng: ${number(point.total)}`, null, true],
      ];
      hit.addEventListener("mousemove", (event) => showTip(event, lines()));
      hit.addEventListener("mouseleave", hideTip);
      chart.append(hit);
    });
    host.append(chart);
  }

  // ---- Thanh tỷ lệ (100%) --------------------------------------------------
  function shareBar(title, parts) {
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    const box = el("div", "st-share");
    box.append(el("p", "st-share-title", title));
    const track = el("div", "st-share-track");
    const legend = el("div", "st-legend");
    for (const part of parts) {
      if (total && part.value) {
        const seg = el("div", "st-share-seg k-" + part.kind);
        seg.style.flexGrow = String(part.value);
        seg.addEventListener("mousemove", (event) =>
          showTip(event, [
            [part.label, part.kind, true],
            [
              `${number(part.value)} lượt · ${Math.round((part.value / total) * 100)}%`,
            ],
          ]),
        );
        seg.addEventListener("mouseleave", hideTip);
        track.append(seg);
      }
      const item = el("span", "st-legend-item");
      item.append(
        el("span", "st-swatch k-" + part.kind),
        el(
          "span",
          "",
          `${part.label} ${number(part.value)}${total ? ` (${Math.round((part.value / total) * 100)}%)` : ""}`,
        ),
      );
      legend.append(item);
    }
    if (!total) track.append(el("div", "st-share-empty"));
    box.append(track, legend);
    return box;
  }

  // ---- Khung chính ----------------------------------------------------------
  function tiles() {
    const t = data.totals;
    const what = data.type === "sticker" ? "sticker" : "emoji";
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
      tile("Tổng lượt dùng", number(t.uses)),
      tile(
        `${what[0].toUpperCase() + what.slice(1)} khác nhau`,
        number(t.distinct),
      ),
      tile("Người dùng", number(t.users)),
    );
    if (!data.userId)
      row.append(
        tile(
          `${what === "emoji" ? "Emoji" : "Sticker"} server chưa dùng`,
          number(t.unusedServerAssets),
          `trên ${number(t.serverAssets)} ${what} của server`,
        ),
      );
    return row;
  }
  // Dropdown gọn cho thanh lọc; giá trị khác mặc định được tô nổi để dễ thấy.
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
  function isDefault() {
    const base = fresh();
    return ["type", "range", "kind", "source", "user", "key"].every(
      (key) => q[key] === base[key],
    );
  }
  function filters() {
    const bar = el("div", "st-toolbar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Bộ lọc thống kê");
    const row = el("div", "st-toolbar-row");
    row.append(
      selectField(
        "Loại",
        [
          ["emoji", "Emoji"],
          ["sticker", "Sticker"],
        ],
        q.type,
        (type) => set({ type, kind: "", source: "", key: "" }),
        "emoji",
      ),
      selectField(
        "Khoảng",
        RANGES,
        q.range,
        (range) => {
          if (range === "custom") {
            const today =
              data?.range?.to || new Date().toISOString().slice(0, 10);
            set({
              range,
              from: q.from || data?.since || today,
              to: q.to || today,
            });
          } else set({ range, from: "", to: "" });
        },
        "30d",
      ),
    );
    if (q.range === "custom") {
      const input = (name, label, value) => {
        const wrap = el("label", "st-field st-field-date");
        wrap.append(el("span", "st-field-label", label));
        const field = el("input", "st-select st-date");
        field.type = "date";
        field.value = value;
        field.addEventListener("change", () => {
          if (field.value) set({ [name]: field.value });
        });
        wrap.append(field);
        return wrap;
      };
      row.append(
        input("from", "Từ ngày", q.from),
        input("to", "Đến ngày", q.to),
      );
    }
    row.append(
      selectField(
        "Kiểu",
        [
          ["", "Mọi kiểu"],
          ...KINDS.filter(([k]) => q.type === "emoji" || k !== "unicode"),
        ],
        q.kind,
        (kind) => set({ kind, key: "" }),
      ),
    );
    if (q.type === "emoji")
      row.append(
        selectField(
          "Nguồn",
          [
            ["", "Tin nhắn + reaction"],
            ["message", "Trong tin nhắn"],
            ["reaction", "Reaction"],
          ],
          q.source,
          (source) => set({ source }),
        ),
      );
    if (!q.user) {
      const form = el("form", "st-field st-user-form");
      const label = el("label", "st-field-label", "Người dùng");
      const field = el("input", "st-select st-user-input");
      field.id = "st-user-input";
      label.htmlFor = field.id;
      field.placeholder = "ID hoặc mention…";
      field.inputMode = "numeric";
      field.enterKeyHint = "search";
      form.append(label, field);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const id = field.value.match(/(\d{17,20})/)?.[1];
        if (id) set({ user: id });
        else status("Nhập ID hoặc mention người dùng (17–20 chữ số).", "error");
      });
      row.append(form);
    }
    if (!isDefault()) {
      const reset = el("button", "st-reset", "Đặt lại");
      reset.type = "button";
      reset.addEventListener("click", () => set(fresh()));
      row.append(reset);
    }
    bar.append(row);
    const active = el("div", "st-active");
    if (q.user) {
      const person = data?.people?.[q.user];
      active.append(
        removable(`Người dùng: ${person?.name || q.user}`, person?.avatar, () =>
          set({ user: "" }),
        ),
      );
    }
    if (q.key)
      active.append(
        removable(
          data?.detail
            ? `Đang xem: ${itemLabel(data.detail)}`
            : "Đang xem 1 mục",
          null,
          () => set({ key: "" }),
        ),
      );
    if (data)
      active.append(
        el(
          "span",
          "st-range muted",
          `${data.range.label}${data.range.from ? ` · ${day(data.range.from)} → ${day(data.range.to)}` : ""}`,
        ),
      );
    bar.append(active);
    return bar;
  }
  function removable(text, avatar, onRemove) {
    const chip = el("span", "st-pill");
    if (avatar) {
      const img = el("img", "st-avatar-sm");
      img.src = avatar;
      img.alt = "";
      chip.append(img);
    }
    chip.append(el("span", "", text));
    const close = el("button", "st-pill-x", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Bỏ lọc");
    close.addEventListener("click", onRemove);
    chip.append(close);
    return chip;
  }
  function card(title, note) {
    const box = el("section", "st-card");
    const head = el("div", "st-card-head");
    head.append(el("h3", "", title));
    if (note) head.append(el("p", "muted", note));
    box.append(head);
    return box;
  }
  function kindsForChart() {
    if (q.key && data.detail)
      return KINDS.filter(([k]) => k === data.detail.kind);
    if (q.kind) return KINDS.filter(([k]) => k === q.kind);
    return data.type === "sticker"
      ? KINDS.filter(([k]) => k !== "unicode")
      : KINDS;
  }
  function timeCard() {
    const box = card(
      "Theo thời gian",
      data.series.bucket === "day"
        ? "Mỗi cột là 1 ngày (giờ Việt Nam)"
        : data.series.bucket === "week"
          ? "Mỗi cột là 1 tuần"
          : "Mỗi cột là 1 tháng",
    );
    const kinds = kindsForChart();
    if (kinds.length > 1) {
      const legend = el("div", "st-legend");
      for (const [kind, label] of kinds) {
        const item = el("span", "st-legend-item");
        item.append(el("span", "st-swatch k-" + kind), el("span", "", label));
        legend.append(item);
      }
      box.append(legend);
    }
    const host = el("div", "st-chart");
    box.append(host);
    requestAnimationFrame(() => columnChart(host, data.series, kinds));
    box.dataset.chart = "time";
    return box;
  }
  function shareCard() {
    const t = data.totals;
    const box = card("Tỷ lệ");
    box.append(
      shareBar(
        "Theo kiểu",
        kindsForChart().map(([kind, label]) => ({
          kind,
          label,
          value: t.byKind[kind],
        })),
      ),
    );
    if (data.type === "emoji" && !q.source)
      box.append(
        shareBar("Theo nguồn", [
          {
            kind: "message",
            label: "Trong tin nhắn",
            value: t.bySource.message,
          },
          { kind: "reaction", label: "Reaction", value: t.bySource.reaction },
        ]),
      );
    return box;
  }
  function rankingCard() {
    const what = data.type === "sticker" ? "sticker" : "emoji";
    const box = card(
      data.order === "least"
        ? `${what} ít dùng nhất`
        : `${what} dùng nhiều nhất`,
      "Bấm một dòng để xem chi tiết: ai dùng và dùng khi nào",
    );
    const tools = el("div", "st-rank-tools");
    tools.append(
      chipGroup(
        "Sắp xếp",
        [
          ["most", "Nhiều nhất"],
          ["least", "Ít nhất"],
        ],
        q.order,
        (order) => set({ order }),
      ),
    );
    const find = el("input", "st-find");
    find.type = "search";
    find.placeholder = `Tìm ${what}…`;
    find.setAttribute("aria-label", `Tìm ${what}`);
    find.value = search;
    find.addEventListener("input", () => {
      search = find.value;
      shown = PAGE;
      renderList(list, more);
    });
    tools.append(find);
    const list = el("ol", "st-rank");
    const more = el("button", "chip st-more", "Xem thêm");
    more.type = "button";
    more.addEventListener("click", () => {
      shown += PAGE * 2;
      renderList(list, more);
    });
    box.append(tools, list, more);
    renderList(list, more);
    return box;
  }
  function renderList(list, more) {
    const query = fold(search.trim());
    const items = data.items.filter(
      (item) => !query || fold(item.name).includes(query),
    );
    const max = Math.max(1, ...data.items.map((item) => item.uses));
    list.replaceChildren();
    if (!items.length)
      list.append(el("li", "st-empty", "Chưa có dữ liệu trong khoảng này."));
    items.slice(0, shown).forEach((item) => {
      const rank = data.items.indexOf(item) + 1;
      const row = el(
        "li",
        "st-rank-row" + (item.key === q.key ? " selected" : ""),
      );
      const button = el("button", "st-rank-btn");
      button.type = "button";
      button.addEventListener("click", () =>
        set({ key: item.key === q.key ? "" : item.key }),
      );
      const name = el("span", "st-rank-name");
      name.append(el("span", "st-rank-title", itemLabel(item)));
      const meta = [];
      const kindLabel = KINDS.find(([k]) => k === item.kind)?.[1] || "";
      meta.push(kindLabel);
      if (!item.server && !item.key.startsWith("u:")) meta.push("ngoài server");
      if (item.type === "emoji" && item.uses)
        meta.push(`💬 ${number(item.messages)} · 👆 ${number(item.reactions)}`);
      if (item.users) meta.push(`${number(item.users)} người`);
      meta.push(item.lastDay ? `gần nhất ${day(item.lastDay)}` : "chưa dùng");
      name.append(el("span", "st-rank-meta", meta.join(" · ")));
      const track = el("span", "st-rank-track");
      const fill = el("span", "st-rank-fill k-" + item.kind);
      fill.style.width = item.uses
        ? Math.max(1, (item.uses / max) * 100) + "%"
        : "0";
      track.append(fill);
      button.append(
        el("span", "st-rank-no", String(rank)),
        glyph(item),
        name,
        track,
        el("span", "st-rank-value", number(item.uses)),
      );
      row.append(button);
      list.append(row);
    });
    more.hidden = items.length <= shown;
  }
  function usersCard() {
    const box = card(
      q.key ? "Ai dùng nhiều nhất" : "Người dùng nhiều nhất",
      "Bấm để xem emoji của người đó",
    );
    const list = el("ol", "st-users");
    if (!data.users.length)
      list.append(el("li", "st-empty", "Chưa có dữ liệu."));
    for (const user of data.users) {
      const person = data.people[user.userId] || { name: user.userId };
      const row = el("li");
      const button = el("button", "st-user");
      button.type = "button";
      if (person.avatar) {
        const img = el("img", "st-avatar");
        img.src = person.avatar;
        img.alt = "";
        img.loading = "lazy";
        button.append(img);
      } else button.append(el("span", "st-avatar st-avatar-empty"));
      const name = el("span", "st-user-name");
      name.append(el("span", "", person.name));
      if (person.username)
        name.append(el("span", "st-rank-meta", "@" + person.username));
      button.append(
        name,
        el(
          "span",
          "st-user-value",
          q.key
            ? number(user.uses)
            : `${number(user.uses)} · ${user.distinct} loại`,
        ),
      );
      button.addEventListener("click", () =>
        set({ user: user.userId, key: "" }),
      );
      row.append(button);
      list.append(row);
    }
    box.append(list);
    return box;
  }
  function detailCard() {
    const item = data.detail;
    const box = el("section", "st-card st-detail");
    box.append(glyph(item, " st-glyph-lg"));
    const info = el("div");
    info.append(el("h3", "", itemLabel(item)));
    const kind = KINDS.find(([k]) => k === item.kind)?.[1] || "";
    const rank = data.items.findIndex((other) => other.key === item.key) + 1;
    const facts = [
      `${number(item.uses)} lượt`,
      `${number(item.users)} người`,
      kind,
      item.lastDay ? `gần nhất ${day(item.lastDay)}` : "chưa dùng",
    ];
    if (rank) facts.push(`hạng #${rank}/${data.itemCount}`);
    info.append(el("p", "muted", facts.join(" · ")));
    if (item.type === "emoji")
      info.append(
        el(
          "p",
          "muted",
          `💬 trong tin ${number(item.messages)} · 👆 reaction ${number(item.reactions)}`,
        ),
      );
    box.append(info);
    return box;
  }

  // Thanh lọc dính ngay dưới thanh tiêu đề trang (cao khác nhau trên điện thoại/máy tính).
  function stickTop() {
    const top = document.querySelector(".top");
    $("stats-body").style.setProperty(
      "--st-top",
      (top ? top.getBoundingClientRect().height : 0) + "px",
    );
  }
  function render() {
    const body = $("stats-body");
    // Giữ chỗ con trỏ trên dropdown vừa đổi sau khi vẽ lại.
    const focused = body.contains(document.activeElement)
      ? document.activeElement.name
      : null;
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(el("h2", "", "Thống kê emoji & sticker"));
    head.append(
      el(
        "p",
        "muted",
        (data?.since
          ? `Ghi nhận từ ${day(data.since)}`
          : "Chưa có dữ liệu — bot bắt đầu đếm từ khi bật tính năng") +
          ". Không tính tin và reaction của bot; mỗi emoji tính 1 lần trong một tin nhắn; reaction trên tin của bot không tính.",
      ),
    );
    body.append(head, filters());
    stickTop();
    if (focused)
      body
        .querySelector(`.st-toolbar [name="${CSS.escape(focused)}"]`)
        ?.focus();
    if (!data) return;
    if (q.key && data.detail) body.append(detailCard());
    else body.append(tiles());
    const grid = el("div", "st-grid" + (q.key || q.user ? " st-grid-one" : ""));
    grid.append(timeCard());
    if (!q.key) grid.append(shareCard());
    if (!q.user) grid.append(usersCard());
    body.append(grid, rankingCard());
  }

  async function load() {
    const ticket = ++loading;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(q)) {
      if (!value || (key === "range" && value === "custom")) continue;
      if ((key === "from" || key === "to") && q.range !== "custom") continue;
      params.set(key, value);
    }
    $("stats-body").classList.add("st-loading");
    try {
      const view = await api("/stats/emoji?" + params.toString());
      if (ticket !== loading) return;
      data = view;
      kit.setGuild?.(view.guild);
      status("");
    } catch (error) {
      if (ticket !== loading) return;
      status(error.message, "error");
    } finally {
      if (ticket === loading) $("stats-body").classList.remove("st-loading");
    }
    if (ticket === loading) render();
  }

  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      stickTop();
      const host = document.querySelector("#stats-body .st-chart");
      if (host && data && !$("stats-panel").hidden)
        columnChart(host, data.series, kindsForChart());
    }, 150);
  });

  return {
    async show() {
      if (!data) await load();
      else render();
    },
    reset() {
      q = fresh();
      data = null;
      search = "";
      shown = PAGE;
      hideTip();
    },
  };
};
