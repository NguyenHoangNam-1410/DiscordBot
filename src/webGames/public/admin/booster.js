"use strict";

// Tab Booster của trang quản trị. app.js gọi window.AdminBooster(kit).
window.AdminBooster = (kit) => {
  const { $, el, api, status, ask, iconButton, fold, ui } = kit;
  const { emojiPanel, insertText } = kit.compose;
  const { svg, card, showTip, hideTip } = ui;
  const colors = window.AdminRoleColors(kit);
  const RANGES = [
    ["7", "7 ngày"],
    ["30", "30 ngày"],
    ["90", "90 ngày"],
    ["365", "1 năm"],
    ["0", "Toàn bộ"],
  ];
  const EVENTS = {
    boost: "đã boost",
    unboost: "ngừng boost",
    thanks: "được gửi thư cảm ơn",
    role_created: "tạo role riêng",
    role_updated: "sửa role riêng",
    role_removed: "bị gỡ role riêng",
    icon_approved: "được duyệt icon",
    icon_rejected: "bị từ chối icon",
  };
  const EVENT_FILTERS = [
    ["", "Tất cả"],
    ["boost", "Boost"],
    ["unboost", "Ngừng boost"],
    ["thanks", "Thư cảm ơn"],
    ["role", "Role riêng"],
    ["icon", "Icon"],
  ];
  const SORTS = [
    ["longest", "Boost lâu nhất"],
    ["newest", "Mới boost nhất"],
    ["count", "Nhiều lượt nhất"],
    ["name", "Tên A–Z"],
  ];
  const CONFIG_VIEWS = [
    ["notice", "Thông báo"],
    ["roles", "Role riêng"],
  ];
  const LIST_SIZE = 12;
  let data = null;
  let days = "30";
  let showEstimated = true;
  const list = { query: "", sort: "longest", role: "", limit: LIST_SIZE };
  const log = { type: "", rows: null, more: false, ticket: 0 };
  let configView = "notice";
  const link = kit.urlState("booster");
  const BASE = {
    range: "30",
    q: "",
    sort: "longest",
    role: "",
    log: "",
    config: "notice",
  };
  const saveUrl = (replace) =>
    link.write(
      {
        range: days,
        q: list.query.trim(),
        sort: list.sort,
        role: list.role,
        log: log.type,
        config: configView,
      },
      BASE,
      replace,
    );
  let draft = null;
  let savedJson = "";
  let busy = false;
  let resizeTimer = null;

  const number = (n) => Number(n || 0).toLocaleString("vi-VN");
  const date = (ms) =>
    ms
      ? new Date(ms).toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        })
      : "—";
  // "19/12 15:53" giờ Việt Nam.
  const dateTime = (ms) => {
    const d = new Date(ms + 7 * 3_600_000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  };
  const daysSince = (ms) =>
    Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
  function button(text, className, onClick) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;

  // Nhóm nút chọn một: options [[giá trị, nhãn]].
  function chips(label, options, value, onPick) {
    const row = el("div", "filters");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", label);
    for (const [key, text] of options) {
      const chip = button(text, "chip", () => {
        for (const other of row.children) {
          other.classList.toggle("active", other === chip);
          other.setAttribute("aria-pressed", String(other === chip));
        }
        onPick(key);
      });
      chip.classList.toggle("active", key === value);
      chip.setAttribute("aria-pressed", String(key === value));
      row.append(chip);
    }
    return row;
  }

  // ---- Level -----------------------------------------------------------------------
  // [mức, tiêu đề, giải thích] về nguy cơ tụt Level.
  function risk() {
    const { tier, earned, short, margin, dropAt, toNext } = data;
    if (short)
      return [
        "danger",
        `Thiếu ${number(short)} boost để giữ Level ${tier}`,
        "Khi thiếu boost, Discord vẫn giữ Level cũ thêm khoảng 72 giờ. " +
          (dropAt
            ? dropAt > Date.now()
              ? `Dự kiến tụt xuống Level ${earned} vào khoảng ${dateTime(dropAt)} nếu không có thêm boost.`
              : `Đã quá thời gian đó, server có thể tụt xuống Level ${earned} bất cứ lúc nào.`
            : `Sau đó server tụt xuống Level ${earned}.`),
      ];
    if (margin === 0)
      return [
        "warn",
        `Vừa đủ Level ${tier}, không còn boost dự phòng`,
        "Mất 1 boost là thiếu, server chỉ còn giữ Level thêm khoảng 72 giờ.",
      ];
    if (margin === 1)
      return [
        "warn",
        `Level ${tier} chỉ còn dư 1 boost`,
        "Mất 2 boost là không đủ giữ Level.",
      ];
    if (margin !== null)
      return [
        "ok",
        `Level ${tier} đang an toàn, dư ${number(margin)} boost`,
        `Mất ${number(margin + 1)} boost mới bắt đầu thiếu.`,
      ];
    return ["quiet", "Chưa đạt Level 1", `Cần thêm ${number(toNext)} boost.`];
  }
  // Mỗi Level chiếm một phần ba thanh, để mốc nhỏ vẫn đọc được.
  function place(count) {
    const { tiers } = data;
    for (let i = 1; i < tiers.length; i++)
      if (count < tiers[i])
        return (
          ((i - 1 + (count - tiers[i - 1]) / (tiers[i] - tiers[i - 1])) / 3) *
          100
        );
    return 100;
  }
  function tierBar() {
    const { count, tier, tiers, short } = data;
    const box = el("div", "bo-tiers");
    const track = el("div", "bo-tier-track");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "Tiến trình Level");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(tiers[3]));
    track.setAttribute("aria-valuenow", String(Math.min(count, tiers[3])));
    track.setAttribute("aria-valuetext", `${count} boost, Level ${tier}`);
    const fill = el("div", "bo-tier-fill");
    fill.style.width = place(count) + "%";
    track.append(fill);
    if (short) {
      const gap = el("div", "bo-tier-gap");
      gap.style.left = place(count) + "%";
      gap.style.width = place(tiers[tier]) - place(count) + "%";
      track.append(gap);
    }
    tiers.slice(1).forEach((need, index) => {
      const mark = el(
        "div",
        "bo-tier-mark" + (count >= need ? " reached" : ""),
      );
      mark.style.left = place(need) + "%";
      const label = el("span", "", `Level ${index + 1} · ${need}`);
      label.append(el("i", "", " boost"));
      mark.append(label);
      track.append(mark);
    });
    box.append(track);
    return box;
  }
  function levelCard() {
    const [level, title, note] = risk();
    const { tier, toNext } = data;
    const box = el("section", "st-card bo-level");
    const head = el("div", "bo-level-head");
    head.append(el("h3", "", `Level ${tier}`));
    if (toNext !== null)
      head.append(
        el(
          "p",
          "muted",
          `Còn ${number(toNext)} boost để lên Level ${tier + 1}`,
        ),
      );
    const alert = el("div", `bo-risk bo-risk-${level}`);
    const text = el("div");
    text.append(el("strong", "", title), el("p", "", note));
    alert.append(text);
    if (level !== "quiet" && !data.config.lossChannelId)
      alert.append(
        button("Bật báo mất boost", "ghost small", () => {
          configView = "notice";
          renderConfig();
          $("booster-config").scrollIntoView({ block: "start" });
          $("bo-loss-channel").focus({ preventScroll: true });
        }),
      );
    box.append(head, tierBar(), alert);
    return box;
  }
  function tiles() {
    const { count, tier, short, margin, toNext, boosterCount } = data;
    const roles = data.boosters.filter((booster) => booster.role).length;
    return ui.tiles([
      ["Boost hiện tại", number(count), `Level ${tier}`],
      short
        ? ["Thiếu để giữ Level", number(short), `Đang giữ tạm Level ${tier}`]
        : [
            "Boost dự phòng",
            margin === null ? "–" : number(margin),
            margin === null ? "Chưa đạt Level 1" : `So với mốc Level ${tier}`,
          ],
      [
        "Lên Level kế",
        toNext === null ? "Tối đa" : number(toNext),
        toNext === null
          ? "Level 3 là cao nhất"
          : `Boost nữa để lên Level ${tier + 1}`,
      ],
      [
        "Người đang boost",
        number(boosterCount),
        data.complete ? "" : "Danh sách có thể chưa đủ",
      ],
      ["Role riêng", number(roles), "Đang có trên server"],
    ]);
  }

  // ---- Biểu đồ số boost theo thời gian ----------------------------------------------
  function chart(host) {
    host.replaceChildren();
    const points = chartPoints();
    const width = Math.max(280, host.clientWidth || 600);
    const height = 200;
    const left = 36,
      right = 8,
      top = 10,
      bottom = 24;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const peak = Math.max(
      4,
      data.tiers[Math.min(3, data.tier + 1)],
      ...points.map((p) => p.count),
    );
    const max = Math.ceil(peak / 5) * 5;
    const root = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: "st-svg",
      role: "img",
      "aria-label": "Số boost theo thời gian",
    });
    const y = (value) => top + plotH - (value / max) * plotH;
    for (const value of [0, max]) {
      root.append(
        svg("line", {
          x1: left,
          x2: width - right,
          y1: y(value),
          y2: y(value),
          class: value ? "st-gridline" : "st-axis",
        }),
      );
      const label = svg("text", {
        x: left - 6,
        y: y(value) + 4,
        "text-anchor": "end",
        class: "st-tick",
      });
      label.textContent = number(value);
      root.append(label);
    }
    const band = plotW / Math.max(1, points.length);
    // Phần ước tính nằm trên nền khác màu, có vạch chia chỗ bắt đầu số liệu thật.
    const cut = points.filter((point) => point.estimated).length;
    if (cut) {
      root.append(
        svg("rect", {
          x: left,
          y: top,
          width: band * cut,
          height: plotH,
          class: "bo-estimated-zone",
        }),
      );
      if (cut < points.length)
        root.append(
          svg("line", {
            x1: left + band * cut,
            x2: left + band * cut,
            y1: top,
            y2: top + plotH,
            class: "bo-cut-line",
          }),
        );
    }
    const x = (index) => left + band * index + band / 2;
    // Hai đường tách rời: phần ước tính đếm số người, phần thực tế đếm số boost.
    for (const estimated of [true, false]) {
      const line = points
        .map((point, index) => ({ ...point, at: [x(index), y(point.count)] }))
        .filter((point) => point.estimated === estimated)
        .map((point) => point.at);
      if (!line.length) continue;
      const path = line.map((at) => at.join(",")).join(" ");
      if (!estimated && line.length > 1)
        root.append(
          svg("polygon", {
            points: `${line[0][0]},${y(0)} ${path} ${line.at(-1)[0]},${y(0)}`,
            class: "mb-area",
          }),
        );
      if (line.length > 1)
        root.append(
          svg("polyline", {
            points: path,
            class: estimated ? "bo-estimated-line" : "mb-line",
          }),
        );
      // Ít điểm thì chấm từng điểm; nhiều điểm chỉ chấm giá trị mới nhất.
      const dots = estimated
        ? line.length === 1
          ? line
          : []
        : line.length < 40
          ? line
          : [line.at(-1)];
      for (const [cx, cy] of dots)
        root.append(
          svg("circle", {
            cx,
            cy,
            r: 3,
            class: estimated ? "bo-estimated" : "mb-dot",
          }),
        );
    }
    const every = Math.max(
      1,
      Math.ceil(points.length / Math.floor(plotW / 56)),
    );
    points.forEach((point, index) => {
      if (index % every === 0) {
        const label = svg("text", {
          x: x(index),
          y: height - 6,
          "text-anchor": "middle",
          class: "st-tick",
        });
        const [, m, d] = point.day.split("-");
        label.textContent = `${d}/${m}`;
        root.append(label);
      }
      const hit = svg("rect", {
        x: left + band * index,
        y: top,
        width: band,
        height: plotH,
        class: "st-hit",
      });
      const [yy, m, d] = point.day.split("-");
      hit.addEventListener("mousemove", (event) =>
        showTip(event, [
          [
            `${data.series.bucket === "week" ? "Tuần từ " : ""}${d}/${m}/${yy}`,
            null,
            true,
          ],
          point.estimated
            ? [`Ước tính: ${number(point.count)} người đang boost`, null]
            : [`Thực tế: ${number(point.count)} boost`, "unicode"],
        ]),
      );
      hit.addEventListener("mouseleave", hideTip);
      root.append(hit);
    });
    // Đường mốc level (nét đứt) để thấy còn cách bao xa.
    data.tiers.slice(1).forEach((need, index) => {
      if (need > max) return;
      root.append(
        svg("line", {
          x1: left,
          x2: width - right,
          y1: y(need),
          y2: y(need),
          class: "bo-tier-line",
        }),
      );
      const label = svg("text", {
        x: width - right - 2,
        y: y(need) - 3,
        "text-anchor": "end",
        class: "st-tick bo-tier-label",
      });
      label.textContent = `Level ${index + 1}`;
      root.append(label);
    });
    host.append(root);
  }
  const chartPoints = () =>
    data.series.points.filter((point) => showEstimated || !point.estimated);
  function chartCard() {
    const estimated = data.series.points.some((point) => point.estimated);
    const real = data.series.points.filter((point) => !point.estimated);
    const box = card(
      "Số boost theo thời gian",
      data.firstSnapshot
        ? `Bot ghi số thật từ ${date(data.firstSnapshot)}.`
        : "Bot chưa ghi được số thật nào.",
    );
    box.dataset.chart = "time";
    const tools = el("div", "bo-chart-tools");
    tools.append(
      chips("Khoảng thời gian", RANGES, days, (value) => {
        days = value;
        saveUrl();
        load();
      }),
    );
    if (real.length > 1) {
      const diff = real.at(-1).count - real[0].count;
      tools.append(
        el(
          "p",
          "bo-diff",
          diff
            ? `${diff > 0 ? "Tăng" : "Giảm"} ${number(Math.abs(diff))} boost (${number(real[0].count)} → ${number(real.at(-1).count)})`
            : "Không đổi trong khoảng này",
        ),
      );
    }
    const host = el("div", "st-chart bo-chart");
    box.append(
      tools,
      ui.legend([
        ["k-unicode", "Thực tế: số boost"],
        ...(estimated && showEstimated
          ? [["bo-estimated", "Ước tính: số người đang boost"]]
          : []),
      ]),
      host,
    );
    if (estimated)
      box.append(
        toggle(
          "Hiện phần ước tính",
          () => showEstimated,
          (on) => {
            showEstimated = on;
            box.replaceWith(chartCard());
          },
        ),
        el(
          "p",
          "bo-hint",
          "Ước tính dựa trên ngày bắt đầu boost của những người còn đang boost, nên thường thấp hơn thực tế: thiếu người đã ngừng và không tính người boost nhiều lượt.",
        ),
      );
    requestAnimationFrame(() => {
      if (chartPoints().length) chart(host);
      else host.append(ui.empty("Chưa có số liệu thật trong khoảng này."));
    });
    return box;
  }

  // ---- Danh sách Booster -----------------------------------------------------------
  function roleChip(role) {
    const chip = el("span", "bo-role");
    const swatch = el("span", "bo-swatch");
    if (role.mode === "holographic")
      swatch.style.background = `linear-gradient(135deg, ${role.primary}, ${role.secondary}, ${role.tertiary})`;
    else if (role.mode === "gradient")
      swatch.style.background = `linear-gradient(135deg, ${role.primary}, ${role.secondary})`;
    else
      swatch.style.background =
        role.primary && role.primary !== "#000000"
          ? role.primary
          : "var(--muted)";
    chip.append(swatch);
    if (role.icon) {
      const img = el("img", "bo-role-icon");
      img.src = role.icon;
      img.alt = "";
      img.addEventListener("error", () => img.remove());
      chip.append(img);
    } else if (role.emoji) chip.append(el("span", "", role.emoji));
    chip.append(el("span", "bo-role-name", role.name));
    return chip;
  }
  async function act(path, message) {
    if (busy) return;
    busy = true;
    try {
      await api(path, { method: "POST", body: "{}" });
      status(message, "ok");
      await load();
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      updateSave();
    }
  }
  function avatar(person) {
    if (person.avatar) return ui.avatar(person);
    const box = ui.avatar({});
    box.textContent = [...(person.name || "?")][0].toUpperCase();
    box.setAttribute("aria-hidden", "true");
    return box;
  }
  function personLine(person) {
    const name = el("div", "bo-name");
    name.append(el("strong", "", person.name));
    if (person.username)
      name.append(el("span", "st-rank-meta", "@" + person.username));
    return name;
  }
  function boosterRow(booster) {
    const row = el("li", "bo-row");
    const main = el("div", "bo-main");
    const meta = [
      booster.since
        ? `Boost từ ${date(booster.since)} (${number(daysSince(booster.since))} ngày)`
        : "Đang boost",
    ];
    if (booster.boostsCounted)
      meta.push(`${number(booster.boostsCounted)} lượt ghi nhận`);
    main.append(
      personLine(booster),
      el("p", "st-rank-meta bo-meta", meta.join(" · ")),
    );
    row.append(avatar(booster), main);
    row.append(
      booster.role
        ? roleChip(booster.role)
        : el("span", "st-rank-meta", "Chưa có role riêng"),
    );
    return row;
  }
  function boostersCard() {
    const box = card(
      `Danh sách Booster (${number(data.boosterCount)})`,
      "Số lượt chỉ đếm từ khi bật tính năng, vì Discord không cho biết mỗi người boost mấy lượt.",
    );
    const search = el("input", "gc-search");
    search.type = "search";
    search.placeholder = "Tìm theo tên, ID hoặc tên role…";
    search.setAttribute("aria-label", "Tìm Booster");
    search.value = list.query;
    const tools = el("div", "bo-list-tools");
    const host = el("div");
    const draw = () => {
      const word = fold(list.query.trim().replace(/^@/, ""));
      const rows = data.boosters
        .filter(
          (booster) =>
            booster.boosting &&
            (!list.role || Boolean(booster.role) === (list.role === "yes")) &&
            [
              booster.name,
              booster.username,
              booster.id,
              booster.role?.name,
            ].some((text) => text && fold(text).includes(word)),
        )
        .sort(
          {
            longest: (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity),
            newest: (a, b) => (b.since ?? 0) - (a.since ?? 0),
            count: (a, b) => b.boostsCounted - a.boostsCounted,
            name: (a, b) => a.name.localeCompare(b.name, "vi"),
          }[list.sort],
        );
      const items = el("ol", "bo-list");
      for (const booster of rows.slice(0, list.limit))
        items.append(boosterRow(booster));
      host.replaceChildren(
        rows.length
          ? items
          : ui.empty(
              data.boosterCount ? "Không có ai khớp." : "Chưa có ai boost.",
            ),
      );
      if (rows.length > list.limit)
        host.append(
          button(
            `Xem thêm ${number(rows.length - list.limit)} người`,
            "ghost small",
            () => {
              list.limit = Infinity;
              draw();
            },
          ),
        );
    };
    search.addEventListener("input", () => {
      list.query = search.value;
      saveUrl(true);
      draw();
    });
    tools.append(
      ui.selectField(
        "Sắp xếp",
        SORTS,
        list.sort,
        (value) => {
          list.sort = value;
          saveUrl();
          draw();
        },
        "longest",
      ),
      ui.selectField(
        "Role riêng",
        [
          ["", "Tất cả"],
          ["yes", "Đã có"],
          ["no", "Chưa có"],
        ],
        list.role,
        (value) => {
          list.role = value;
          saveUrl();
          draw();
        },
      ),
    );
    box.append(search, tools, host);
    draw();
    return box;
  }

  // ---- Role riêng đang có -------------------------------------------------------------
  const remaining = (ms) => {
    const hours = Math.floor(ms / 3_600_000);
    if (hours >= 48) return `${Math.floor(hours / 24)} ngày`;
    return hours
      ? `${hours} giờ`
      : `${Math.max(1, Math.ceil(ms / 60_000))} phút`;
  };
  // [lớp nhãn, nhãn, ghi chú]
  function roleState(booster) {
    if (booster.boosting) return ["", "Đang boost", ""];
    const label = booster.left ? "Đã rời server" : "Đã ngừng boost";
    const until = booster.roleRemovalAt;
    if (!until) return ["off", label, "Bot sẽ bắt đầu tính thời gian ân hạn."];
    const left = until - Date.now();
    return [
      "off",
      label,
      left > 0
        ? `Còn ${remaining(left)} ân hạn, xóa role sau ${dateTime(until)}`
        : "Hết ân hạn, bot xóa role trong vòng 30 phút",
    ];
  }
  function roleRow(booster) {
    const { role } = booster;
    const row = el("li", "bo-row");
    const main = el("div", "bo-main");
    const [cls, label, note] = roleState(booster);
    const line = el("div", "bo-role-line");
    line.append(
      roleChip(role),
      el("span", "gc-badge" + (cls ? " gc-badge-" + cls : ""), label),
    );
    main.append(
      line,
      el(
        "p",
        "st-rank-meta bo-meta",
        `${booster.name} · tạo ngày ${date(role.createdAt)}`,
      ),
    );
    if (note) main.append(el("p", "st-rank-meta bo-meta bo-warn", note));
    if (role.pendingIcon) {
      const pending = el("div", "bo-pending");
      const img = el("img", "bo-pending-icon");
      img.src = `/api/admin/booster/icons/${booster.id}?t=${role.updatedAt}`;
      img.alt = "Icon chờ duyệt";
      pending.append(
        el("span", "", "Icon chờ duyệt:"),
        img,
        button("Duyệt", "ghost small", () =>
          act(`/booster/icons/${booster.id}/approve`, "Đã duyệt icon."),
        ),
        button("Từ chối", "ghost small", () =>
          act(`/booster/icons/${booster.id}/reject`, "Đã từ chối icon."),
        ),
      );
      main.append(pending);
    }
    row.append(
      avatar(booster),
      main,
      iconButton(
        "trash-2",
        "Xóa role",
        async () => {
          if (
            await ask(`Xóa role riêng "${role.name}" của ${booster.name}?`, {
              ok: "Xóa role",
              danger: true,
            })
          )
            act(`/booster/roles/${booster.id}/remove`, "Đã xóa role riêng.");
        },
        { label: `Xóa role ${role.name} của ${booster.name}`, danger: true },
      ),
    );
    return row;
  }
  function rolesCard() {
    const { roles } = data.config;
    const rows = data.boosters
      .filter((booster) => booster.role)
      // Việc cần để ý lên trước: icon chờ duyệt, rồi role sắp bị xóa.
      .sort(
        (a, b) =>
          Number(b.role.pendingIcon) - Number(a.role.pendingIcon) ||
          Number(a.boosting) - Number(b.boosting) ||
          (a.roleRemovalAt ?? 0) - (b.roleRemovalAt ?? 0) ||
          a.role.name.localeCompare(b.role.name, "vi"),
      );
    const box = card(
      `Role riêng (${number(rows.length)})`,
      `Ngừng boost quá ${number(roles.graceHours)} giờ thì bot xóa role; boost lại trong thời gian đó thì giữ.`,
    );
    if (!rows.length) {
      box.append(
        ui.empty(
          roles.enabled
            ? "Chưa ai tạo role riêng. Người đang boost dùng /booster role để tạo."
            : "Role riêng đang tắt. Bật ở phần Cấu hình bên dưới.",
        ),
      );
      return box;
    }
    const items = el("ol", "bo-list bo-scroll");
    for (const booster of rows) items.append(roleRow(booster));
    box.append(items);
    return box;
  }

  // ---- Nhật ký -----------------------------------------------------------------------
  async function loadEvents(more = false) {
    const mine = ++log.ticket;
    const params = new URLSearchParams({
      type: log.type,
      ...(more ? { before: log.rows.at(-1).id } : {}),
    });
    try {
      const next = await api("/booster/events?" + params);
      if (mine !== log.ticket) return;
      log.rows = more ? [...log.rows, ...next.rows] : next.rows;
      log.more = next.more;
    } catch (error) {
      return status(error.message, "error");
    }
    $("bo-events")?.replaceWith(eventList());
  }
  function eventList() {
    const host = el("div");
    host.id = "bo-events";
    if (!log.rows) return host;
    if (!log.rows.length) {
      host.append(ui.empty("Chưa có hoạt động nào."));
      return host;
    }
    const items = el("ol", "bo-events");
    for (const event of log.rows) {
      const row = el("li");
      const text = el("span", "bo-event-text");
      const name = el(
        "strong",
        "",
        event.person?.name ||
          (event.userId ? "Tài khoản đã xóa" : "Không rõ ai"),
      );
      if (event.userId) name.title = "ID: " + event.userId;
      text.append(name, " " + (EVENTS[event.type] || event.type));
      if (event.boosts > 1) text.append(` ${number(event.boosts)} lượt`);
      if (event.sinceAt) {
        const span = Math.floor((event.at - event.sinceAt) / 86_400_000);
        const total = el(
          "span",
          "muted",
          ` · đã boost ${span > 0 ? `${number(span)} ngày` : "chưa tới 1 ngày"}`,
        );
        total.title = "Boost từ " + date(event.sinceAt);
        text.append(total);
      }
      row.append(
        avatar(event.person || {}),
        text,
        el("span", "bo-event-time", dateTime(event.at)),
      );
      items.append(row);
    }
    host.append(items);
    if (log.more)
      host.append(button("Xem thêm", "ghost small", () => loadEvents(true)));
    return host;
  }
  function eventsCard() {
    const box = card("Nhật ký", "Boost, thư cảm ơn và thay đổi role riêng.");
    box.append(
      chips("Loại sự kiện", EVENT_FILTERS, log.type, (type) => {
        log.type = type;
        saveUrl();
        loadEvents();
      }),
      eventList(),
    );
    return box;
  }

  // ---- Cấu hình --------------------------------------------------------------------
  // Ô nội dung có nhiều nút bên trong nên không bọc bằng <label>.
  function field(label, control, hint) {
    const wrap = el(
      control.matches("select, input") ? "label" : "div",
      "bo-field",
    );
    wrap.append(el("span", "bo-label", label), control);
    if (hint) wrap.append(el("span", "bo-hint", hint));
    return wrap;
  }
  function toggle(label, get, setValue) {
    const wrap = el("label", "bo-toggle");
    const input = el("input");
    input.type = "checkbox";
    input.checked = get();
    input.addEventListener("change", () => {
      setValue(input.checked);
      renderConfig();
    });
    wrap.append(input, el("span", "", label));
    return wrap;
  }
  function channelSelect(value, onPick, empty) {
    const select = el("select", "st-select");
    const none = el("option", "", empty);
    none.value = "";
    select.append(none);
    for (const channel of data.channels) {
      const option = el(
        "option",
        "",
        "#" +
          channel.name +
          (channel.botCanSend === false ? " (bot không gửi được)" : ""),
      );
      option.value = channel.id;
      option.selected = channel.id === value;
      select.append(option);
    }
    select.addEventListener("change", () => {
      onPick(select.value || null);
      updateSave();
    });
    return select;
  }
  const VARIABLES = [
    ["{user}", "Ping người boost"],
    ["{name}", "Tên người boost"],
    ["{server}", "Tên server"],
    ["{count}", "Số boost hiện tại"],
    ["{level}", "Level của server"],
    ["{boosts}", "Số lượt vừa boost"],
  ];
  // Ô nhập kèm nút chèn biến và bảng emoji server, chèn tại con trỏ.
  function textarea(label, value, onInput) {
    const area = el("textarea", "bo-textarea");
    area.rows = 3;
    area.setAttribute("aria-label", label);
    const input = kit.compose.counted(area, 1500, {
      value,
      onInput(text) {
        onInput(text);
        drawPreviews();
        updateSave();
      },
    });
    const wrap = el("div", "bo-compose");
    const tokens = el("div", "chips");
    for (const [token, meaning] of VARIABLES) {
      const chip = button(meaning, "ghost small", () =>
        insertText(area, token),
      );
      chip.title = token;
      tokens.append(chip);
    }
    wrap.append(input, tokens);
    if (data.emojis.length)
      wrap.append(emojiPanel(data.emojis, (code) => insertText(area, code)));
    return wrap;
  }
  // ---- Xem trước tin nhắn ----
  const SAMPLE = "10000000000000000"; // ID giả cho người trong bản xem trước
  function rich(message) {
    const values = {
      user: `<@&${SAMPLE}>`,
      name: "Thành viên",
      server: data.guild.name,
      count: number(data.count),
      boosts: "1",
      level: data.tier,
    };
    return kit.compose
      .text({
        ...data,
        roles: [...data.roles, { id: SAMPLE, name: "Thành viên" }],
      })
      .rich(
        message.replace(
          /\{(user|name|server|count|level|boosts)\}/g,
          (_, key) => values[key],
        ),
      );
  }
  function preview(id, title) {
    const box = el("div", "ga-preview bo-preview");
    box.id = id;
    box.append(el("div", "ga-preview-label", title), el("div", "bo-message"));
    return box;
  }
  function drawPreviews() {
    const channel = $("bo-preview-channel")?.lastChild;
    if (channel) {
      const embed = el("div", "ga-embed bo-embed");
      const face = el("span", "bo-embed-face", "T");
      face.setAttribute("aria-hidden", "true");
      embed.append(rich(draft.thanks.message || " "), face);
      channel.replaceChildren(rich("{user}"), embed);
    }
    $("bo-preview-dm")?.lastChild.replaceChildren(
      rich(draft.thanks.dmMessage || " "),
    );
  }
  function numberInput(value, max, onInput) {
    const input = el("input", "st-select bo-number");
    input.type = "number";
    input.min = "0";
    input.max = String(max);
    input.value = String(value);
    input.addEventListener("input", () => {
      onInput(input.value === "" ? "" : Number(input.value));
      updateSave();
    });
    return input;
  }
  let bar = null;
  const changed = (view) => {
    if (!draft) return false;
    const saved = JSON.parse(savedJson);
    const pick = ({ thanks, lossChannelId, roles }) =>
      JSON.stringify(view === "roles" ? roles : [thanks, lossChannelId]);
    return pick(saved) !== pick(draft);
  };
  function updateSave() {
    if (!bar) return;
    bar.box.hidden = !dirty();
    bar.save.disabled = bar.undo.disabled = busy;
    bar.save.setAttribute("aria-busy", String(busy));
    for (const [key] of CONFIG_VIEWS) {
      const mark = $(`bo-tab-${key}`)?.querySelector(".gc-count");
      if (mark) mark.hidden = !changed(key);
    }
  }
  function saveBar() {
    const box = el("div", "savebar gc-savebar");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Thay đổi chưa lưu");
    const actions = el("div", "actions");
    const undo = button("Hoàn tác", "ghost", () => {
      draft = JSON.parse(savedJson);
      renderConfig();
    });
    const submit = button("Lưu", "primary", save);
    actions.append(undo, submit);
    box.append(el("span", "gc-dirty", "Cấu hình Booster chưa lưu"), actions);
    bar = { box, undo, save: submit };
    return box;
  }
  function configTabs() {
    const tabs = el("div", "filters gc-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Cấu hình Booster");
    CONFIG_VIEWS.forEach(([key, label], index) => {
      const pick = (next) => {
        configView = next;
        saveUrl();
        renderConfig();
        $(`bo-tab-${next}`).focus();
      };
      const tab = button("", "chip", () => pick(key));
      const on = key === configView;
      tab.id = `bo-tab-${key}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(on));
      tab.setAttribute("aria-controls", "bo-config-panel");
      tab.classList.toggle("active", on);
      tab.tabIndex = on ? 0 : -1;
      const mark = el("span", "gc-count", "•");
      mark.title = "Có thay đổi chưa lưu";
      tab.append(el("span", "", label), mark);
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        pick(CONFIG_VIEWS[1 - index][0]);
      });
      tabs.append(tab);
    });
    return kit.glide(tabs, "booster");
  }
  function renderConfig() {
    const host = $("booster-config");
    if (!host || !draft) return;
    host.replaceChildren();
    const thanks = el("fieldset", "bo-group");
    thanks.append(el("legend", "", "Thư cảm ơn khi có người boost"));
    thanks.append(
      toggle(
        "Bật thư cảm ơn",
        () => draft.thanks.enabled,
        (v) => (draft.thanks.enabled = v),
      ),
    );
    if (draft.thanks.enabled) {
      thanks.append(
        field(
          "Kênh gửi",
          channelSelect(
            draft.thanks.channelId,
            (v) => {
              draft.thanks.channelId = v;
              renderConfig();
            },
            "Không gửi vào kênh",
          ),
        ),
        field(
          "Nội dung",
          textarea(
            "Nội dung thư cảm ơn",
            draft.thanks.message,
            (v) => (draft.thanks.message = v),
          ),
          "Hỗ trợ markdown Discord. Emoji server có thể gõ :tên:.",
        ),
        toggle(
          "Gửi thêm DM cho người boost",
          () => draft.thanks.dm,
          (v) => (draft.thanks.dm = v),
        ),
      );
      if (draft.thanks.dm)
        thanks.append(
          field(
            "Nội dung DM",
            textarea(
              "Nội dung DM",
              draft.thanks.dmMessage,
              (v) => (draft.thanks.dmMessage = v),
            ),
            "Người chặn DM sẽ không nhận được.",
          ),
        );
      thanks.append(
        button(
          "Gửi thử với tài khoản của bạn",
          "ghost small bo-test",
          async () => {
            if (dirty())
              return status("Hãy lưu cấu hình trước khi gửi thử.", "error");
            try {
              const result = await api("/booster/test", {
                method: "POST",
                body: "{}",
              });
              status(
                `Kết quả gửi thử: kênh ${result.channel ? "đã gửi" : "không gửi"} · DM ${result.dm ? "đã gửi" : "không gửi (tắt hoặc bị chặn)"}.`,
                "ok",
              );
            } catch (error) {
              status(error.message, "error");
            }
          },
        ),
      );
    }
    if (draft.thanks.enabled) {
      const side = el("div", "bo-previews");
      if (draft.thanks.channelId)
        side.append(
          preview(
            "bo-preview-channel",
            `Xem trước trong #${data.channels.find((item) => item.id === draft.thanks.channelId)?.name || "kênh đã xóa"}`,
          ),
        );
      if (draft.thanks.dm)
        side.append(preview("bo-preview-dm", "Xem trước DM"));
      if (!side.children.length)
        side.append(
          ui.empty("Chọn kênh gửi hoặc bật DM để xem trước tin nhắn."),
        );
      thanks.append(side);
    }
    const loss = el("fieldset", "bo-group");
    const lossSelect = channelSelect(
      draft.lossChannelId,
      (v) => (draft.lossChannelId = v),
      "Không báo",
    );
    lossSelect.id = "bo-loss-channel";
    loss.append(
      el("legend", "", "Báo mất boost và tụt Level"),
      field(
        "Kênh báo",
        lossSelect,
        data.memberEvents
          ? "Báo khi số boost giảm, khi không đủ boost giữ Level, khi server tụt Level và khi một người ngừng boost."
          : "Báo khi số boost giảm, khi không đủ boost giữ Level và khi server tụt Level. Muốn biết ai ngừng boost cần bật Server Members Intent.",
      ),
    );
    const roles = el("fieldset", "bo-group");
    roles.append(el("legend", "", "Role riêng cho Booster"));
    roles.append(
      toggle(
        "Cho người đang boost tự tạo role riêng (/booster role)",
        () => draft.roles.enabled,
        (v) => (draft.roles.enabled = v),
      ),
    );
    if (draft.roles.enabled) {
      const anchor = el("select", "st-select");
      const def = el("option", "", "Mặc định: ngay dưới role cao nhất của bot");
      def.value = "";
      anchor.append(def);
      for (const role of data.roles.filter((r) => r.belowBot)) {
        const option = el("option", "", role.name);
        option.value = role.id;
        option.selected = role.id === draft.roles.anchorRoleId;
        anchor.append(option);
      }
      anchor.addEventListener("change", () => {
        draft.roles.anchorRoleId = anchor.value || null;
        updateSave();
      });
      roles.append(
        field(
          "Role mốc",
          anchor,
          "Role riêng được đặt ngay dưới role này. Đặt trên các role màu khác để màu riêng hiện ra.",
        ),
        field(
          "Ân hạn sau khi ngừng boost (giờ)",
          numberInput(
            draft.roles.graceHours,
            720,
            (v) => (draft.roles.graceHours = v),
          ),
          "Hết thời gian này mà chưa boost lại thì bot xóa role riêng. Đổi số này áp dụng cả cho người đang trong thời gian ân hạn.",
        ),
        field(
          "Thời gian chờ giữa 2 lần sửa (giây)",
          numberInput(
            draft.roles.cooldownSeconds,
            86400,
            (v) => (draft.roles.cooldownSeconds = v),
          ),
        ),
        toggle(
          "Duyệt icon ảnh trước khi áp dụng",
          () => draft.roles.approveIcons,
          (v) => (draft.roles.approveIcons = v),
        ),
      );
    }
    const panel = el("div", "bo-config-panel");
    panel.id = "bo-config-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `bo-tab-${configView}`);
    panel.append(...(configView === "roles" ? [roles] : [thanks, loss]));
    host.append(configTabs(), panel);
    drawPreviews();
    updateSave();
  }
  async function save() {
    if (busy) return;
    busy = true;
    updateSave();
    try {
      const view = await api(`/booster?days=${days}`, {
        method: "POST",
        body: JSON.stringify({ config: draft }),
      });
      apply(view);
      status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      updateSave();
    }
  }
  function configCard() {
    const box = card("Cấu hình");
    const host = el("div");
    host.id = "booster-config";
    box.append(host);
    return box;
  }
  function warnings() {
    const list = [];
    if (!data.memberEvents)
      list.push(
        "Danh sách Booster có thể chưa đủ và bot chưa biết ai ngừng boost: hãy bật Server Members Intent trong Discord Developer Portal và đặt MODERATION_MEMBER_EVENTS=true.",
      );
    if (data.config.roles.enabled && !data.botCanManageRoles)
      list.push("Bot thiếu quyền Manage Roles nên chưa tạo được role riêng.");
    if (data.roleSlots.used >= data.roleSlots.max - 10)
      list.push(
        `Server đã dùng ${data.roleSlots.used}/${data.roleSlots.max} role.`,
      );
    return list.map((text) => el("div", "warn", text));
  }

  function render() {
    const body = $("booster-body");
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(
      el("h2", "", "Booster"),
      el(
        "p",
        "muted",
        "Discord không cho biết trước khi nào một boost hết hạn, bot chỉ báo được ngay khi số boost giảm.",
      ),
    );
    body.append(head);
    if (!data) return;
    const grid = el("div", "st-grid bo-grid");
    const side = el("div", "bo-side");
    side.append(rolesCard(), eventsCard());
    grid.append(chartCard(), boostersCard(), side);
    body.append(
      ...warnings(),
      tiles(),
      levelCard(),
      grid,
      colors.host,
      configCard(),
      saveBar(),
    );
    renderConfig();
  }
  function apply(view) {
    data = view;
    savedJson = JSON.stringify(view.config);
    draft = JSON.parse(savedJson);
    kit.setGuild?.(view.guild);
    render();
    loadEvents();
    colors.load();
  }
  async function load() {
    try {
      const view = await api(`/booster?days=${days}`);
      const keep = dirty() ? draft : null;
      apply(view);
      if (keep) {
        draft = keep;
        renderConfig();
      }
    } catch (error) {
      status(error.message, "error");
    }
  }
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const host = document.querySelector("#booster-body .bo-chart");
      if (host && data && !$("booster-panel").hidden && chartPoints().length)
        chart(host);
    }, 150);
  });

  return {
    async show() {
      const asked = link.read(BASE, {
        range: RANGES,
        sort: SORTS,
        role: /^(yes|no)$/,
        log: EVENT_FILTERS,
        config: CONFIG_VIEWS,
      });
      const before = { days, type: log.type };
      if (asked) {
        days = asked.range;
        list.query = asked.q;
        list.sort = asked.sort;
        list.role = asked.role;
        log.type = asked.log;
        configView = asked.config;
      }
      saveUrl(true);
      if (!data || days !== before.days) return load();
      render();
      if (log.type !== before.type) await loadEvents();
    },
    dirty,
    reset() {
      data = draft = null;
      savedJson = "";
      log.rows = null;
      colors.reset();
      hideTip();
    },
  };
};
