"use strict";

// Tab Booster của trang quản trị. app.js gọi window.AdminBooster(kit).
window.AdminBooster = (kit) => {
  const { $, el, api, status } = kit;
  const SVG = "http://www.w3.org/2000/svg";
  const RANGES = [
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
  let data = null;
  let days = "90";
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
  function button(text, className, onClick) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;

  // ---- Tooltip -------------------------------------------------------------------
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

  // ---- Thanh mốc level -------------------------------------------------------------
  function tierBar() {
    const box = el("div", "bo-tiers");
    const max = Math.max(data.tiers[3] + 2, data.count + 1);
    const track = el("div", "bo-tier-track");
    const fill = el("div", "bo-tier-fill");
    fill.style.width = Math.min(100, (data.count / max) * 100) + "%";
    track.append(fill);
    data.tiers.slice(1).forEach((need, index) => {
      const mark = el(
        "div",
        "bo-tier-mark" + (data.count >= need ? " reached" : ""),
      );
      mark.style.left = (need / max) * 100 + "%";
      mark.append(el("span", "", `Lv ${index + 1} · ${need}`));
      track.append(mark);
    });
    box.append(track);
    return box;
  }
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
      tile("Boost hiện tại", number(data.count), `Level ${data.tier}`),
      tile(
        "Dư so với mốc",
        data.margin == null ? "—" : number(data.margin),
        data.margin == null
          ? "Chưa đạt Level 1"
          : `Mất ${number(data.margin + 1)} boost sẽ tụt xuống Level ${data.tier - 1}`,
      ),
      tile(
        "Lên level kế",
        data.toNext == null ? "Tối đa" : number(data.toNext),
        data.toNext == null
          ? "Đã đạt Level 3"
          : `boost nữa để lên Level ${data.tier + 1}`,
      ),
      tile(
        "Người đang boost",
        number(data.boosterCount),
        data.complete ? "" : "Danh sách có thể chưa đủ",
      ),
    );
    return row;
  }

  // ---- Biểu đồ số boost theo thời gian ----------------------------------------------
  function chart(host) {
    host.replaceChildren();
    const points = data.series.points;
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
            true,
          ],
          [
            point.estimated
              ? `Ước tính ${number(point.count)} người đang boost`
              : `${number(point.count)} boost`,
          ],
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
  function chartCard() {
    const box = card(
      "Số boost theo thời gian",
      data.firstSnapshot
        ? `Số liệu thực tế từ ${date(data.firstSnapshot)}; đường xám trước đó ước tính từ ngày bắt đầu boost của những người đang boost.`
        : "Chưa có số liệu thực tế; đường xám ước tính từ ngày bắt đầu boost của những người đang boost.",
    );
    const tools = el("div", "bo-chart-tools");
    const legend = el("div", "st-legend");
    for (const [cls, label] of [
      ["k-unicode", "Thực tế (số boost)"],
      ["bo-estimated", "Ước tính (số người)"],
    ]) {
      const item = el("span", "st-legend-item");
      item.append(el("span", "st-swatch " + cls), el("span", "", label));
      legend.append(item);
    }
    const select = el("select", "st-select");
    select.setAttribute("aria-label", "Khoảng thời gian");
    for (const [value, label] of RANGES) {
      const option = el("option", "", label);
      option.value = value;
      option.selected = value === days;
      select.append(option);
    }
    select.addEventListener("change", () => {
      days = select.value;
      load();
    });
    tools.append(legend, select);
    const host = el("div", "st-chart bo-chart");
    box.append(tools, host);
    requestAnimationFrame(() => chart(host));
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
    }
  }
  function boosterRow(booster) {
    const row = el("li", "bo-row" + (booster.boosting ? "" : " bo-lost"));
    if (booster.avatar) {
      const img = el("img", "st-avatar");
      img.src = booster.avatar;
      img.alt = "";
      img.loading = "lazy";
      row.append(img);
    } else row.append(el("span", "st-avatar st-avatar-empty"));
    const main = el("div", "bo-main");
    const name = el("div", "bo-name");
    name.append(el("strong", "", booster.name));
    if (booster.username)
      name.append(el("span", "st-rank-meta", "@" + booster.username));
    main.append(name);
    const meta = [];
    if (booster.boosting && booster.since)
      meta.push(
        `Boost từ ${date(booster.since)} (${number(daysSince(booster.since))} ngày)`,
      );
    else meta.push("Đã ngừng boost");
    if (booster.boostsCounted)
      meta.push(`${booster.boostsCounted} lượt boost ghi nhận`);
    main.append(el("p", "st-rank-meta bo-meta", meta.join(" · ")));
    if (booster.role) {
      const line = el("div", "bo-role-line");
      line.append(roleChip(booster.role));
      if (booster.roleRemovalAt)
        line.append(
          el(
            "span",
            "bo-warn",
            `Gỡ role lúc ${dateTime(booster.roleRemovalAt)} nếu không boost lại`,
          ),
        );
      main.append(line);
      if (booster.role.pendingIcon) {
        const pending = el("div", "bo-pending");
        const img = el("img", "bo-pending-icon");
        img.src = `/api/admin/booster/icons/${booster.id}?t=${booster.role.updatedAt}`;
        img.alt = "Icon chờ duyệt";
        pending.append(
          el("span", "", "Icon chờ duyệt:"),
          img,
          button("Duyệt", "chip", () =>
            act(`/booster/icons/${booster.id}/approve`, "Đã duyệt icon."),
          ),
          button("Từ chối", "chip", () =>
            act(`/booster/icons/${booster.id}/reject`, "Đã từ chối icon."),
          ),
        );
        main.append(pending);
      }
    }
    row.append(main);
    if (booster.role)
      row.append(
        button("Gỡ role", "bo-remove", () => {
          if (
            confirm(
              `Xóa role riêng "${booster.role.name}" của ${booster.name}?`,
            )
          )
            act(`/booster/roles/${booster.id}/remove`, "Đã gỡ role riêng.");
        }),
      );
    return row;
  }
  function boostersCard() {
    const box = card(
      `Booster (${number(data.boosterCount)})`,
      "Sắp xếp theo thời gian boost lâu nhất. Số lượt boost chỉ đếm được từ khi bật tính năng (Discord không cho biết mỗi người boost mấy lượt).",
    );
    const list = el("ol", "bo-list");
    if (!data.boosters.length)
      list.append(el("li", "st-empty", "Chưa có ai boost."));
    for (const booster of data.boosters) list.append(boosterRow(booster));
    box.append(list);
    return box;
  }
  function eventsCard() {
    const box = card("Hoạt động gần đây");
    const list = el("ol", "bo-events");
    if (!data.events.length)
      list.append(el("li", "st-empty", "Chưa có hoạt động."));
    const names = new Map(data.boosters.map((b) => [b.id, b.name]));
    for (const event of data.events) {
      const row = el("li");
      row.append(
        el("span", "bo-event-time", dateTime(event.at)),
        el(
          "span",
          "",
          `${event.userId ? names.get(event.userId) || event.userId : "Ai đó"} ${EVENTS[event.type] || event.type}`,
        ),
      );
      list.append(row);
    }
    box.append(list);
    return box;
  }

  // ---- Cấu hình --------------------------------------------------------------------
  function field(label, control, hint) {
    const wrap = el("label", "bo-field");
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
  // Ô nhập + bảng emoji server: bấm một emoji để chèn <:ten:ID> tại con trỏ.
  function textarea(value, onInput) {
    const area = el("textarea", "bo-textarea");
    area.value = value;
    area.rows = 3;
    area.maxLength = 1500;
    area.addEventListener("input", () => {
      onInput(area.value);
      updateSave();
    });
    const list = data?.emojis || [];
    if (!list.length) return area;
    const wrap = el("div", "bo-compose");
    const panel = el("details", "bo-emojis");
    panel.append(el("summary", "", `Emoji server (${list.length})`));
    const grid = el("div", "bo-emoji-grid");
    for (const emoji of list) {
      const code = `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`;
      const pick = el("button", "bo-emoji");
      pick.type = "button";
      pick.title = `:${emoji.name}:`;
      pick.setAttribute("aria-label", `Chèn emoji ${emoji.name}`);
      const img = el("img");
      img.alt = emoji.name;
      img.loading = "lazy";
      img.src = `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? "gif" : "png"}?size=48`;
      pick.append(img);
      pick.addEventListener("click", () => {
        const start = area.selectionStart ?? area.value.length;
        const end = area.selectionEnd ?? start;
        const next = area.value.slice(0, start) + code + area.value.slice(end);
        if (next.length > area.maxLength) return;
        area.value = next;
        area.focus();
        area.setSelectionRange(start + code.length, start + code.length);
        onInput(area.value);
        updateSave();
      });
      grid.append(pick);
    }
    panel.append(grid);
    wrap.append(area, panel);
    return wrap;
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
  let saveButton = null;
  function updateSave() {
    if (!saveButton) return;
    saveButton.disabled = busy || !dirty();
    if (busy) saveButton.setAttribute("aria-busy", "true");
    else saveButton.removeAttribute("aria-busy");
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
            (v) => (draft.thanks.channelId = v),
            "Không gửi vào kênh",
          ),
        ),
        field(
          "Nội dung",
          textarea(draft.thanks.message, (v) => (draft.thanks.message = v)),
          "Biến: {user} (ping), {name}, {server}, {count} (số boost), {level}. Hỗ trợ markdown Discord; emoji server: chọn ở mục Emoji server hoặc gõ :tên:.",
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
              draft.thanks.dmMessage,
              (v) => (draft.thanks.dmMessage = v),
            ),
            "Người chặn DM sẽ không nhận được.",
          ),
        );
      thanks.append(
        button("Gửi thử với tài khoản của bạn", "chip bo-test", async () => {
          if (dirty())
            return status("Hãy lưu cấu hình trước khi gửi thử.", "error");
          try {
            const result = await api("/booster/test", {
              method: "POST",
              body: "{}",
            });
            status(
              `Đã gửi thử: kênh ${result.channel ? "✓" : "✗"} · DM ${result.dm ? "✓" : "✗ (tắt hoặc bị chặn)"}.`,
              "ok",
            );
          } catch (error) {
            status(error.message, "error");
          }
        }),
      );
    }
    const loss = el("fieldset", "bo-group");
    loss.append(
      el("legend", "", "Báo mất boost"),
      field(
        "Kênh báo",
        channelSelect(
          draft.lossChannelId,
          (v) => (draft.lossChannelId = v),
          "Không báo",
        ),
        data.memberEvents
          ? "Báo khi số boost giảm (kèm cảnh báo tụt level) và khi một người ngừng boost."
          : "Báo khi số boost giảm. Muốn biết ai ngừng boost cần bật Server Members Intent.",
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
          "Hết thời gian này mà chưa boost lại thì bot xóa role riêng.",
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
    saveButton = el("button", "primary", "Lưu cấu hình Booster");
    saveButton.type = "button";
    saveButton.addEventListener("click", save);
    const actions = el("div", "bo-actions");
    actions.append(saveButton);
    host.append(thanks, loss, roles, actions);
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
      status("Đã lưu cấu hình Booster.", "ok");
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
        "Discord không cho biết trước khi nào một boost hết hạn; bot chỉ báo ngay khi số boost giảm và cho thấy còn dư bao nhiêu boost trước khi tụt level.",
      ),
    );
    body.append(head);
    if (!data) return;
    body.append(...warnings(), tiles(), tierBar());
    const grid = el("div", "st-grid");
    const chartBox = chartCard();
    chartBox.dataset.chart = "time";
    grid.append(chartBox, boostersCard(), eventsCard());
    body.append(grid, configCard());
    renderConfig();
  }
  function apply(view) {
    data = view;
    savedJson = JSON.stringify(view.config);
    draft = JSON.parse(savedJson);
    kit.setGuild?.(view.guild);
    render();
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
      status("");
    } catch (error) {
      status(error.message, "error");
    }
  }
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const host = document.querySelector("#booster-body .bo-chart");
      if (host && data && !$("booster-panel").hidden) chart(host);
    }, 150);
  });

  return {
    async show() {
      if (!data) await load();
      else render();
    },
    dirty,
    reset() {
      data = draft = null;
      savedJson = "";
      hideTip();
    },
  };
};
