"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const icon = window.AdminIcon;
  const KIND_LABELS = {
    announcement: "Thông báo",
    voice: "Kênh thoại",
    stage: "Sân khấu",
    forum: "Forum",
    media: "Media",
  };
  let data = null;
  let saved = new Set();
  let draft = new Set();
  let filter = "all";
  let expiresAt = 0;
  let tab = "home";
  let perms = null;
  let permSaved = {};
  let permDraft = {};
  let aboveSaved = new Set();
  let aboveDraft = new Set();

  // content: chữ, hoặc mảng gồm icon và chữ (chữ được bọc span để có khoảng cách với icon).
  function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (Array.isArray(content))
      node.append(
        ...content.map((part) =>
          typeof part === "string" ? el("span", "", part) : part,
        ),
      );
    else if (content !== undefined) node.textContent = content;
    return node;
  }
  // Nút chỉ có icon. tip: chữ ngắn hiện khi rê chuột hoặc focus; label: tên đầy đủ cho trình đọc màn hình.
  function iconButton(glyph, tip, onClick, { label = tip, danger } = {}) {
    const node = el("button", "icon-btn" + (danger ? " danger" : ""), [
      icon(glyph),
    ]);
    node.type = "button";
    node.dataset.tip = tip;
    node.setAttribute("aria-label", label);
    node.addEventListener("click", onClick);
    return node;
  }
  // Công tắc bật/tắt kèm chữ. Ô tích chỉ dùng khi chọn nhiều mục trong danh sách.
  function switchRow(label, checked, onChange, disabled = false) {
    const row = el("label", "switch-row");
    const input = el("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.checked = checked;
    input.disabled = disabled;
    input.addEventListener("change", () => onChange(input.checked));
    const track = el("span", "switch toggle");
    track.append(input, el("span"));
    row.append(track, el("span", "", label));
    return row;
  }
  // Hộp thoại xác nhận, trả về Promise<boolean>. title: câu hỏi; note: hệ quả (không bắt buộc);
  // ok: chữ trên nút đồng ý; danger: việc khó hoàn tác, nút màu đỏ và chọn sẵn "Hủy".
  // Esc, bấm ra ngoài, chuyển trang bằng nút lùi/tới của trình duyệt đều tính là hủy.
  function ask(
    title,
    { note = "", ok = "Đồng ý", cancel: no = "Hủy", danger = false } = {},
  ) {
    return new Promise((resolve) => {
      const dialog = el("dialog", "gc-dialog ask-dialog");
      dialog.setAttribute("role", "alertdialog");
      const heading = el("h3", "", title);
      heading.id = "ask-title";
      dialog.setAttribute("aria-labelledby", heading.id);
      dialog.append(heading);
      if (note) {
        const text = el("p", "ask-note", note);
        text.id = "ask-note";
        dialog.setAttribute("aria-describedby", text.id);
        dialog.append(text);
      }
      const cancel = el("button", "ghost", no);
      const accept = el("button", danger ? "ghost danger" : "primary", ok);
      cancel.type = accept.type = "button";
      let agreed = false;
      const close = () => dialog.close();
      cancel.addEventListener("click", close);
      accept.addEventListener("click", () => {
        agreed = true;
        close();
      });
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        const outside =
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom;
        if (outside) close();
      });
      window.addEventListener("popstate", close);
      dialog.addEventListener("close", () => {
        window.removeEventListener("popstate", close);
        dialog.remove();
        resolve(agreed);
      });
      const actions = el("div", "actions");
      actions.append(cancel, accept);
      dialog.append(actions);
      document.body.append(dialog);
      dialog.showModal();
      (danger ? cancel : accept).focus();
    });
  }
  const askDiscard = (title = "Bỏ các thay đổi chưa lưu?") =>
    ask(title, {
      note: "Những gì bạn vừa sửa sẽ mất.",
      ok: "Bỏ thay đổi",
      danger: true,
    });
  // Nền của mục đang chọn (.active) trượt sang mục mới thay vì nhảy. box: thanh tab hoặc menu.
  // key: tên thanh, cần khi thanh bị dựng lại mỗi lần đổi tab, để trượt tiếp từ chỗ cũ.
  // Đổi cỡ (xoay máy, tải xong font, thanh vừa hiện) thì đặt lại ngay, không trượt.
  const glideSpots = new Map();
  function glide(box, key = "") {
    let spot = "";
    const put = (next) => {
      spot = next;
      next.split(" ").forEach((size, i) => {
        box.style.setProperty(`--glide-${"xywh"[i]}`, `${size}px`);
      });
    };
    const putStill = (next) => {
      box.classList.add("glide-still");
      put(next);
      box.getBoundingClientRect(); // chốt vị trí trước khi bật lại chuyển động
      box.classList.remove("glide-still");
    };
    const move = (animate) => {
      const item = box.querySelector(":scope > .active");
      if (!item?.offsetWidth) {
        // Không có mục nào được chọn, hoặc thanh đang ẩn.
        spot = "";
        box.classList.remove("glide-on");
        return;
      }
      const {
        offsetLeft: x,
        offsetTop: y,
        offsetWidth: w,
        offsetHeight: h,
      } = item;
      const next = [x, y, w, h].join(" ");
      if (next === spot) return;
      // Vừa dựng lại: đặt ở chỗ cũ trước rồi mới trượt.
      const from = spot ? "" : glideSpots.get(key);
      box.classList.add("glide-on"); // nền phải có trước thì mới trượt được
      if (from) putStill(from);
      if (from || (animate && spot)) put(next);
      else putStill(next);
      if (key) glideSpots.set(key, next);
    };
    box.classList.add("glide");
    // Chỉ theo dõi các mục, không theo dõi box: move() đổi class của box nên sẽ tự gọi lại mãi.
    const picks = new MutationObserver(() => move(true));
    for (const item of box.children)
      picks.observe(item, { attributeFilter: ["class"] });
    const sizes = new ResizeObserver(() => move(false));
    for (const node of [box, ...box.children]) sizes.observe(node);
    return box;
  }
  // Một ô tooltip chung cho mọi phần tử có data-tip; đặt fixed nên không bị bảng cuộn cắt mất.
  function setupTips() {
    const tip = el("div", "ui-tip");
    tip.setAttribute("aria-hidden", "true");
    tip.hidden = true;
    document.body.append(tip);
    const hide = () => (tip.hidden = true);
    const show = (event) => {
      const target = event.target.closest?.("[data-tip]");
      if (!target) return hide();
      // Bấm chuột cũng focus nút: chỉ hiện khi focus bằng bàn phím.
      if (event.type === "focusin" && !target.matches(":focus-visible")) return;
      tip.textContent = target.dataset.tip;
      tip.hidden = false;
      const at = target.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const left = at.left + (at.width - width) / 2;
      const top = at.top - height - 6;
      tip.style.left =
        Math.max(8, Math.min(innerWidth - width - 8, left)) + "px";
      tip.style.top = (top < 8 ? at.bottom + 6 : top) + "px";
    };
    document.addEventListener("pointerover", (event) => {
      if (event.pointerType !== "touch") show(event);
    });
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide);
    // Bấm xong trang có thể vẽ lại, nút cũ không còn để rời chuột.
    document.addEventListener("click", hide);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
    });
  }
  setupTips();
  setupSnackbar();
  // Thông báo nổi dưới thanh trên cùng, không đẩy nội dung. Tin báo xong tự tắt; lỗi ở lại tới
  // khi người dùng tắt, có tin mới hoặc sang mục khác.
  const SNACK_MS = 5_000;
  const SNACK_CHAR_MS = 70; // tin dài thì để lâu hơn cho kịp đọc
  let snackTimer = null;
  let snackMs = 0;
  function waitSnack() {
    clearTimeout(snackTimer);
    const held = $("snackbar").matches(":hover, :focus-within");
    if (snackMs && !held) snackTimer = setTimeout(() => status(""), snackMs);
  }
  function status(text, kind = "") {
    const bar = $("snackbar");
    $("status").replaceChildren(
      ...(text && kind
        ? [icon(kind === "ok" ? "circle-check" : "triangle-alert")]
        : []),
      ...(text ? [el("span", "", text)] : []),
    );
    $("snackbar-close").hidden = !text;
    bar.className = "snackbar";
    if (text) {
      void bar.offsetWidth; // tin mới thay tin cũ thì chạy lại hiệu ứng
      bar.classList.add("open", ...(kind ? [kind] : []));
    }
    snackMs =
      text && kind === "ok"
        ? Math.max(SNACK_MS, text.length * SNACK_CHAR_MS)
        : 0;
    waitSnack();
  }
  function setupSnackbar() {
    const close = $("snackbar-close");
    close.append(icon("x"));
    close.addEventListener("click", () => status(""));
    // Đang rê chuột hoặc focus vào thì chưa tắt.
    for (const type of ["mouseenter", "mouseleave", "focusin"])
      $("snackbar").addEventListener(type, waitSnack);
    $("snackbar").addEventListener("focusout", () => setTimeout(waitSnack));
  }
  // Vệt chạy ngang dưới thanh trên cùng khi còn việc đang tải hoặc đang lưu.
  // Chờ 150 ms mới hiện để không nhấp nháy với yêu cầu nhanh.
  let loadingJobs = 0;
  let loadingTimer = null;
  let guildId = null;
  let leaving = false;
  async function withLoading(job) {
    if (!loadingJobs++)
      loadingTimer = setTimeout(() => ($("loadbar").hidden = false), 150);
    try {
      return await job();
    } finally {
      if (!--loadingJobs) {
        clearTimeout(loadingTimer);
        $("loadbar").hidden = true;
      }
    }
  }
  const api = (path, options) => withLoading(() => request(path, options));
  async function request(path, options = {}) {
    const response = await fetch("/api/admin" + path, {
      credentials: "same-origin",
      headers: {
        ...(options.body && { "Content-Type": "application/json" }),
        // Máy chủ từ chối nếu tab khác đã đổi sang server khác.
        ...(guildId && { "X-Admin-Guild": guildId }),
      },
      ...options,
    });
    let body = {};
    try {
      body = await response.json();
    } catch {}
    if (!response.ok)
      throw Object.assign(
        new Error(
          body.error ||
            (response.status === 413
              ? "Dữ liệu quá nặng so với giới hạn của máy chủ web. Hãy dùng ảnh nhỏ hơn."
              : "Có lỗi máy chủ."),
        ),
        {
          status: response.status,
        },
      );
    return body;
  }

  function changedCount() {
    let count = 0;
    for (const id of draft) if (!saved.has(id)) count++;
    for (const id of saved) if (!draft.has(id)) count++;
    return count;
  }
  function permChangedCount() {
    let count = 0;
    const keys = new Set([
      ...Object.keys(permDraft),
      ...Object.keys(permSaved),
    ]);
    for (const key of keys) {
      const a = permDraft[key] || new Set(),
        b = permSaved[key] || new Set();
      for (const id of a) if (!b.has(id)) count++;
      for (const id of b) if (!a.has(id)) count++;
      // Cờ chỉ có nghĩa khi quyền còn role.
      if (a.size && aboveDraft.has(key) !== aboveSaved.has(key)) count++;
    }
    return count;
  }
  function updateBars() {
    const count =
      tab === "perms"
        ? permChangedCount()
        : tab === "mod"
          ? modChangedCount()
          : tab === "logs"
            ? logChangedCount()
            : tab === "automod"
              ? amChangedCount()
              : tab === "channels"
                ? changedCount()
                : 0;
    $("savebar").hidden = count === 0;
    $("dirty-text").textContent = `${count} thay đổi chưa lưu`;
    const total = data ? data.channels.length : 0;
    $("counts").textContent =
      `Đang chặn ${draft.size}/${total} kênh · bot trả lời ở ${total - draft.size} kênh`;
  }
  function matches(channel, query) {
    if (filter === "blocked" && !draft.has(channel.id)) return false;
    if (filter === "allowed" && draft.has(channel.id)) return false;
    return !query || channel.name.toLowerCase().includes(query);
  }
  function setBlocked(ids, blocked) {
    for (const id of ids) blocked ? draft.add(id) : draft.delete(id);
    render();
  }
  function row(channel) {
    const blocked = draft.has(channel.id);
    const item = el(
      "label",
      "row" +
        (blocked ? " blocked" : "") +
        (blocked !== saved.has(channel.id) ? " changed" : ""),
    );
    item.append(el("span", "icon", [icon(icon.channel(channel.kind))]));
    const info = el("span", "info");
    info.append(el("div", "name", channel.name));
    const badges = el("div", "badges");
    if (KIND_LABELS[channel.kind])
      badges.append(el("span", "badge", KIND_LABELS[channel.kind]));
    for (const game of channel.games || [])
      badges.append(el("span", "badge game", "Kênh game: " + game));
    if (channel.botCanView === false)
      badges.append(el("span", "badge", "Bot không thấy kênh"));
    if (badges.childNodes.length) info.append(badges);
    item.append(info);
    item.append(el("span", "state", blocked ? "Đã chặn" : "Bot trả lời"));
    const toggle = el("span", "switch");
    const input = el("input");
    input.type = "checkbox";
    input.checked = blocked;
    input.setAttribute("aria-label", `Chặn bot trả lời ở kênh ${channel.name}`);
    input.addEventListener("change", () =>
      setBlocked([channel.id], input.checked),
    );
    toggle.append(input, el("span"));
    item.append(toggle);
    return item;
  }
  function render() {
    if (!data) return;
    const query = $("search").value.trim().toLowerCase();
    const groups = $("groups");
    groups.replaceChildren();
    const sections = [
      { id: null, name: "Không có danh mục" },
      ...data.categories,
    ];
    let shown = 0;
    for (const section of sections) {
      const members = data.channels.filter(
        (channel) => (channel.parentId || null) === section.id,
      );
      if (!members.length) continue;
      const visible = members.filter((channel) => matches(channel, query));
      if (!visible.length) continue;
      shown += visible.length;
      const box = el("section", "group");
      const head = el("div", "group-head");
      head.append(el("h3", "", section.name));
      const actions = el("div", "group-actions");
      const ids = visible.map((channel) => channel.id);
      const blockAll = el("button", "small", "Chặn cả nhóm");
      blockAll.type = "button";
      blockAll.addEventListener("click", () => setBlocked(ids, true));
      const openAll = el("button", "small", "Mở cả nhóm");
      openAll.type = "button";
      openAll.addEventListener("click", () => setBlocked(ids, false));
      actions.append(blockAll, openAll);
      head.append(actions);
      box.append(head);
      for (const channel of visible) box.append(row(channel));
      groups.append(box);
    }
    if (!shown)
      groups.append(el("p", "empty", "Không có kênh nào khớp bộ lọc."));
    updateBars();
  }
  function load(view) {
    data = view;
    saved = new Set(view.channels.filter((c) => c.blocked).map((c) => c.id));
    draft = new Set(saved);
    expiresAt = view.session?.expiresAt || expiresAt;
    setGuild(view.guild);
    const missing = $("missing");
    missing.hidden = !view.missing?.length;
    missing.textContent = view.missing?.length
      ? `${view.missing.length} kênh đã bị xóa, sẽ bỏ khi lưu.`
      : "";
    $("panel").hidden = tab !== "channels";
    tickSession();
    render();
  }
  // Tìm không dấu: "quan ly" khớp "Quản lý".
  const fold = (text) =>
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();
  function paintRole(node, role) {
    if (role.color) node.style.setProperty("--role", role.color);
    else node.classList.add("plain");
  }
  // Kênh và danh mục có icon riêng, role có chấm màu.
  const roleMark = (role) => (role.icon ? icon(role.icon) : el("span", "dot"));
  function roleChip(role, key, editable, onRemove) {
    const chip = el("span", "role-chip");
    paintRole(chip, role);
    chip.append(roleMark(role), el("span", "role-name", role.name));
    if (editable) {
      const remove = el("button", "remove", [icon("x")]);
      remove.type = "button";
      remove.setAttribute(
        "aria-label",
        `Bỏ ${role.icon ? "" : "role "}${role.name}`,
      );
      remove.addEventListener(
        "click",
        onRemove ||
          (() => {
            permDraft[key].delete(role.id);
            renderPerms();
          }),
      );
      chip.append(remove);
    }
    return chip;
  }
  // Dòng chip của ô chọn nhiều: luôn một dòng, phần tràn gom vào nút "+n" mở danh sách đầy đủ.
  // Dùng như một div thường: append các roleChip vào. key: tên riêng của ô trên trang.
  const chipWidths = new ResizeObserver((entries) => {
    for (const { target } of entries) target.fitChips();
  });
  let chipReopen = null; // bỏ một mục trong danh sách thì vẽ lại xong mở tiếp
  function chipRow(key) {
    const row = el("div", "chips chip-row");
    const more = el("button", "role-chip plain chip-more");
    more.type = "button";
    const pop = el("div", "chip-pop");
    pop.popover = "auto";
    pop.tabIndex = -1;
    pop.setAttribute("role", "dialog");
    more.popoverTargetElement = pop;
    let width = 0;
    let chips = [];
    row.fitChips = () => {
      if (!row.clientWidth || row.clientWidth === width) return;
      width = row.clientWidth;
      if (pop.matches(":popover-open")) pop.hidePopover();
      more.remove();
      pop.remove();
      chips = [...row.children];
      for (const chip of chips) chip.hidden = false;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      // Đo bề rộng thật, không để chip bị bóp lại.
      row.classList.add("measuring");
      const sizes = chips.map((chip) => chip.offsetWidth + gap);
      more.textContent = `+${chips.length}`;
      row.append(more);
      const moreWidth = more.offsetWidth + gap;
      more.remove();
      row.classList.remove("measuring");
      const total = sizes.reduce((sum, size) => sum + size, 0);
      if (total <= width + gap) return;
      let shown = 0;
      let used = moreWidth;
      while (used + sizes[shown] <= width + gap) used += sizes[shown++];
      shown = Math.max(1, shown);
      // Một mục quá dài thì tự cắt chữ, không cần danh sách.
      if (shown >= chips.length) return;
      chips.forEach((chip, index) => (chip.hidden = index >= shown));
      more.textContent = `+${chips.length - shown}`;
      more.setAttribute("aria-label", `Xem tất cả ${chips.length} mục`);
      pop.setAttribute("aria-label", `Tất cả ${chips.length} mục`);
      row.append(more, pop);
      if (chipReopen === key) {
        chipReopen = null;
        pop.showPopover();
        pop.focus();
      }
    };
    pop.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      pop.replaceChildren(
        ...chips.map((chip) => {
          const copy = chip.cloneNode(true);
          copy.hidden = false;
          copy.querySelector(".remove")?.addEventListener("click", () => {
            chipReopen = key;
            chip.querySelector(".remove").click();
            // Không vẽ lại ngay thì thôi, tránh tự mở ở lần sau.
            setTimeout(() => (chipReopen = null), 500);
          });
          return copy;
        }),
      );
      // Mở phía dưới nút, hết chỗ thì mở lên trên.
      const at = more.getBoundingClientRect();
      const page = document.documentElement;
      const wide = Math.min(320, page.clientWidth - 24);
      const left = Math.min(at.left, page.clientWidth - wide - 12);
      pop.style.left = `${Math.max(12, left)}px`;
      const up = page.clientHeight - at.bottom < 300 && at.top > 300;
      pop.style.top = up ? "auto" : `${at.bottom + scrollY + 6}px`;
      pop.style.bottom = up
        ? `${page.clientHeight - at.top - scrollY + 6}px`
        : "auto";
    });
    chipWidths.observe(row);
    return row;
  }
  let pickerFocus = null;
  // options: { roles, taken(role), onChoose(role), placeholder, emptyAll, refocus }
  // refocus: false = chọn xong không tự đưa con trỏ về lại ô tìm.
  function rolePicker(key, label, options = null) {
    const roles = options?.roles || perms.roles;
    const noun = roles[0]?.icon ? "kênh" : "role";
    const taken = options?.taken || ((role) => permDraft[key].has(role.id));
    const box = el("div", "role-picker");
    const input = el("input", "picker");
    input.type = "search";
    input.placeholder = options?.placeholder || "Tìm role để thêm…";
    input.autocomplete = "off";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute(
      "aria-label",
      options?.ariaLabel || `Thêm role cho quyền ${label}`,
    );
    const list = el("ul", "role-options");
    list.setAttribute("role", "listbox");
    list.hidden = true;
    box.append(icon("search", "picker-icon"), input, list);
    let matches = [],
      active = 0;
    const choose = (role) => {
      pickerFocus = options?.refocus === false ? null : key;
      if (options?.onChoose) return options.onChoose(role);
      permDraft[key].add(role.id);
      renderPerms();
    };
    const highlight = (index) => {
      active = Math.max(0, Math.min(matches.length - 1, index));
      [...list.children].forEach((item, i) => {
        item.classList.toggle("active", i === active);
        item.setAttribute("aria-selected", String(i === active));
        if (i === active) item.scrollIntoView({ block: "nearest" });
      });
    };
    const open = () => {
      // Gõ tên (bỏ @/# đầu) hoặc dán <@&ID>, <#ID>, ID.
      const raw = input.value.trim();
      const id = raw.match(/(\d{17,20})/)?.[1];
      const query = fold(raw.replace(/^[@#]/, ""));
      matches = roles.filter(
        (role) =>
          !taken(role) &&
          (id ? role.id === id : fold(role.name).includes(query)),
      );
      list.replaceChildren();
      if (!matches.length)
        list.append(
          el(
            "li",
            "role-empty",
            roles.every(taken)
              ? options?.emptyAll || `Đã thêm mọi ${noun}.`
              : `Không có ${noun} nào khớp.`,
          ),
        );
      matches.forEach((role, index) => {
        const item = el("li", "role-option");
        item.setAttribute("role", "option");
        paintRole(item, role);
        item.append(roleMark(role), el("span", "role-name", role.name));
        if (role.administrator)
          item.append(el("span", "badge", "Administrator"));
        if (role.note) item.append(el("span", "badge", role.note));
        // mousedown để chọn trước khi ô tìm kiếm mất focus.
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          choose(role);
        });
        item.addEventListener("mouseenter", () => highlight(index));
        list.append(item);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      highlight(0);
    };
    const close = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
    };
    input.addEventListener("focus", open);
    input.addEventListener("input", open);
    input.addEventListener("blur", close);
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) open();
        else highlight(active + (event.key === "ArrowDown" ? 1 : -1));
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (!list.hidden && matches[active]) choose(matches[active]);
      } else if (event.key === "Escape") {
        close();
        input.value = "";
      }
    });
    if (pickerFocus === key) queueMicrotask(() => input.focus());
    return box;
  }
  const commandName = (key) => key.slice(4);
  // Cờ "mọi role cao hơn": người có role cao hơn role thấp nhất được cấp cũng được dùng.
  function aboveToggle(key, label, selected) {
    const row = el("label", "perm-above");
    const toggle = el("span", "switch toggle");
    const input = el("input");
    input.type = "checkbox";
    input.checked = aboveDraft.has(key);
    input.disabled = !perms.canEdit || !selected.length;
    input.setAttribute("aria-label", `Áp dụng cho mọi role cao hơn — ${label}`);
    input.addEventListener("change", () => {
      input.checked ? aboveDraft.add(key) : aboveDraft.delete(key);
      renderPerms();
    });
    toggle.append(input, el("span"));
    const lowest = selected[selected.length - 1];
    row.append(
      toggle,
      el(
        "span",
        "",
        lowest && aboveDraft.has(key)
          ? `Mọi role từ ${lowest.name} trở lên đều được dùng`
          : "Áp dụng cho mọi role cao hơn role được chọn",
      ),
    );
    return row;
  }
  function permCard(key, title, description, extra = {}) {
    const roles = new Map(perms.roles.map((role) => [role.id, role]));
    const card = el(
      "section",
      "perm" + (key === "admin" || key === "admin.web" ? " admin" : ""),
    );
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", title));
    head.append(el("code", "perm-key", extra.code || key));
    if (extra.onRemove && perms.canEdit) {
      const remove = el("button", "small", "Bỏ lệnh");
      remove.type = "button";
      remove.setAttribute("aria-label", `Bỏ giới hạn ${title}`);
      remove.addEventListener("click", extra.onRemove);
      head.append(remove);
    }
    card.append(head);
    if (description) card.append(el("p", "muted", description));
    const chips = chipRow("perm-" + key);
    const selected = [...permDraft[key]]
      .map((id) => roles.get(id))
      .filter(Boolean)
      .sort((a, b) => b.position - a.position);
    for (const role of selected)
      chips.append(roleChip(role, key, perms.canEdit));
    if (!selected.length)
      chips.append(el("span", "muted", extra.empty || "Chưa cấp role nào."));
    card.append(chips);
    if (perms.canEdit) card.append(rolePicker(key, title));
    card.append(aboveToggle(key, title, selected));
    if (permChanged(key)) card.classList.add("changed");
    return card;
  }
  function renderPerms() {
    if (!perms) return;
    const list = $("perm-list");
    list.replaceChildren();
    let group = null;
    for (const permission of perms.catalog) {
      if (permission.group !== group) {
        group = permission.group;
        list.append(el("h3", "perm-group", group));
      }
      list.append(
        permCard(permission.key, permission.label, permission.description),
      );
    }
    list.append(el("h3", "perm-group", "Lệnh tự chọn"));
    list.append(
      el(
        "p",
        "muted perm-note",
        "Giới hạn slash command hoặc lệnh chữ (gõ bằng prefix cũng bị giới hạn) cho role chọn sẵn. Lệnh chưa cấp role nào thì ai cũng dùng được; nhóm admin luôn dùng được.",
      ),
    );
    const catalog = new Map(
      (perms.commands || []).map((command) => [command.name, command]),
    );
    const display = (name) => `${catalog.get(name)?.text ? "!" : "/"}${name}`;
    const keys = Object.keys(permDraft)
      .filter((key) => key.startsWith("cmd:"))
      .sort();
    for (const key of keys)
      list.append(
        permCard(
          key,
          display(commandName(key)),
          catalog.get(commandName(key))?.description,
          {
            code: "lệnh",
            empty: "Chưa cấp role nào — ai cũng dùng được.",
            onRemove: () => {
              delete permDraft[key];
              aboveDraft.delete(key);
              renderPerms();
            },
          },
        ),
      );
    if (perms.canEdit) {
      const free = (perms.commands || []).filter(
        (command) => !(`cmd:${command.name}` in permDraft),
      );
      const select = el("select", "log-select perm-add");
      select.setAttribute("aria-label", "Thêm lệnh cần giới hạn");
      const first = el(
        "option",
        "",
        free.length ? "Thêm lệnh cần giới hạn…" : "Đã thêm mọi lệnh",
      );
      first.value = "";
      select.append(first);
      for (const command of free) {
        const option = el(
          "option",
          "",
          `${display(command.name)} — ${command.description}`,
        );
        option.value = command.name;
        select.append(option);
      }
      select.disabled = !free.length;
      select.addEventListener("change", () => {
        if (!select.value) return;
        const key = `cmd:${select.value}`;
        permDraft[key] = new Set();
        pickerFocus = key;
        renderPerms();
      });
      list.append(select);
    }
    pickerFocus = null;
    updateBars();
  }
  function permChanged(key) {
    const a = permDraft[key] || new Set(),
      b = permSaved[key] || new Set();
    if (a.size && aboveDraft.has(key) !== aboveSaved.has(key)) return true;
    return a.size !== b.size || [...a].some((id) => !b.has(id));
  }
  function loadPerms(view) {
    perms = view;
    permSaved = {};
    permDraft = {};
    const keys = [
      ...view.catalog.map(({ key }) => key),
      ...Object.keys(view.grants).filter((key) => key.startsWith("cmd:")),
    ];
    for (const key of keys) {
      permSaved[key] = new Set(view.grants[key] || []);
      permDraft[key] = new Set(permSaved[key]);
    }
    aboveSaved = new Set(view.above || []);
    aboveDraft = new Set(aboveSaved);
    $("perm-readonly").hidden = view.canEdit;
    $("perm-missing").hidden = !view.missingRoles;
    $("perm-missing").textContent = view.missingRoles
      ? `${view.missingRoles} role đã bị xóa, sẽ bỏ khi lưu.`
      : "";
    renderPerms();
  }
  let mod = null,
    modSaved = null,
    modDraft = null,
    modDefaults = null; // bản nháp của mod.defaults
  const muteTimeChanged = () => modDefaults.mute !== mod.defaults.mute;
  const banDaysChanged = () => modDefaults.banDays !== mod.defaults.banDays;
  const modChangedCount = () =>
    mod
      ? [modChanged(), muteTimeChanged(), banDaysChanged()].filter(Boolean)
          .length
      : 0;
  function modDefaultsCard() {
    const card = el("section", "perm");
    const mark = () => {
      card.classList.toggle("changed", muteTimeChanged() || banDaysChanged());
      updateBars();
    };
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", "Giá trị mặc định"));
    const muteRow = el("label", "log-row");
    const time = el("input", "am-duration");
    time.value = modDefaults.mute;
    time.placeholder = "2h, 30m, 1d…";
    time.maxLength = 40;
    time.disabled = !mod.canEdit;
    time.addEventListener("input", () => {
      modDefaults.mute = time.value.trim();
      mark();
    });
    muteRow.append(el("span", "", "Mute khi không ghi thời gian"), time);
    const banRow = el("label", "log-row");
    const days = el("select", "log-select am-action");
    for (let n = 0; n <= 7; n++) {
      const option = el("option", "", n ? `${n} ngày gần nhất` : "Không xóa");
      option.value = n;
      days.append(option);
    }
    days.value = modDefaults.banDays;
    days.disabled = !mod.canEdit;
    days.addEventListener("change", () => {
      modDefaults.banDays = Number(days.value);
      mark();
    });
    banRow.append(el("span", "", "Xóa tin khi !ban / !hardban"), days);
    card.append(
      head,
      el(
        "p",
        "muted",
        "Thời gian viết như 2h10m, 1d (d ngày, h giờ, m phút). Automod dùng cài đặt riêng.",
      ),
      muteRow,
      banRow,
    );
    mark();
    return card;
  }
  function renderMod() {
    if (!mod) return;
    const body = $("mod-body");
    body.replaceChildren();
    const card = el("section", "perm");
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", "Role mute"));
    card.append(head);
    card.append(
      el(
        "p",
        "muted",
        "Gắn khi !mute / !hardmute; nhớ chặn Send Messages của role này ở các kênh.",
      ),
    );
    const chips = el("div", "chips");
    const role = mod.roles.find((item) => item.id === modDraft);
    if (role)
      chips.append(
        roleChip(role, "mute-role", mod.canEdit, () => {
          modDraft = null;
          renderMod();
        }),
      );
    else chips.append(el("span", "muted", "Chưa chọn role."));
    card.append(chips);
    if (mod.canEdit)
      card.append(
        rolePicker("mute-role", "Role mute", {
          roles: mod.roles.filter((item) => item.eligible),
          taken: (item) => item.id === modDraft,
          onChoose: (item) => {
            modDraft = item.id;
            renderMod();
          },
          placeholder: role ? "Tìm role khác…" : "Tìm role để chọn…",
          emptyAll: "Không còn role nào dùng được.",
        }),
      );
    if (modChanged()) card.classList.add("changed");
    body.append(card, modDefaultsCard());
    const events = el(
      "p",
      "muted",
      mod.memberEvents
        ? "Trả role / áp lại mute khi vào lại server: đang bật."
        : "Trả role / áp lại mute khi vào lại server: tắt (cần MODERATION_MEMBER_EVENTS).",
    );
    body.append(events);
    pickerFocus = null;
    updateBars();
  }
  const modChanged = () => modDraft !== modSaved;

  // ---- Automod ----
  const AM_ACTIONS = [
    ["delete", "Chỉ xóa tin"],
    ["warn", "Xóa tin + cảnh cáo"],
    ["mute", "Xóa tin + mute"],
    ["kick", "Xóa tin + kick"],
    ["ban", "Xóa tin + ban (xóa tin 7 ngày)"],
  ];
  let am = null,
    amSaved = "",
    amDraft = null;
  const amChangedCount = () =>
    am && JSON.stringify(amDraft) !== amSaved ? 1 : 0;
  function amCard(title, description, section, toggleable = true) {
    const card = el("section", "perm");
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", title));
    if (toggleable) {
      const toggle = el("label", "switch toggle");
      const input = el("input");
      input.type = "checkbox";
      input.checked = amDraft[section].enabled;
      input.disabled = section === "honeypot" && !amDraft.honeypot.channelId;
      input.setAttribute("aria-label", `Bật ${title}`);
      input.addEventListener("change", () => {
        amDraft[section].enabled = input.checked;
        renderAutomod();
      });
      toggle.append(input, el("span"));
      head.append(toggle);
    }
    card.append(head);
    card.append(el("p", "muted", description));
    const saved = JSON.parse(amSaved);
    if (JSON.stringify(amDraft[section]) !== JSON.stringify(saved[section]))
      card.classList.add("changed");
    return card;
  }
  // target: tên mục ("spam", "honeypot") hoặc chính đối tượng luật.
  function amAction(target) {
    const value = typeof target === "string" ? amDraft[target] : target;
    const row = el("div", "log-row");
    row.append(el("span", "", "Hành động"));
    const select = el("select", "log-select am-action");
    select.setAttribute("aria-label", "Hành động");
    for (const [key, label] of AM_ACTIONS) {
      const option = el("option", "", label);
      option.value = key;
      select.append(option);
    }
    select.value = value.action;
    select.addEventListener("change", () => {
      value.action = select.value;
      renderAutomod();
    });
    row.append(select);
    if (value.action === "mute") {
      row.append(el("span", "", "trong"));
      const duration = el("input", "am-duration");
      duration.value = value.duration;
      duration.placeholder = "1h, 30m, 1d…";
      duration.setAttribute("aria-label", "Thời gian mute");
      duration.addEventListener("input", () => {
        value.duration = duration.value.trim();
        updateBars();
      });
      row.append(duration);
    }
    const box = el("div");
    box.append(row);
    if (value.action === "warn")
      box.append(
        amWarning(value, typeof target === "string" ? target : "words"),
      );
    if (value.action === "mute" && !am.muteRole)
      box.append(
        el("p", "log-note", [
          "Chưa có role mute nên bot sẽ dùng timeout của Discord. ",
          inlineLink("mod", "Chọn role mute"),
        ]),
      );
    return box;
  }
  // Nội dung cảnh cáo; để trống thì bot dùng câu mặc định (hiện mờ trong ô).
  function amWarning(value, kind) {
    const { counted, emojiPanel, field, insertText } = withCompose().compose;
    const area = el("textarea", "am-words am-warning");
    area.placeholder = am.warnings[kind];
    area.setAttribute(
      "aria-label",
      `Nội dung cảnh cáo ${value.name || { spam: "chống spam", honeypot: "kênh bẫy" }[kind]}`,
    );
    const tokens = el("div", "chips");
    const user = el("button", "chip", "{user}");
    user.type = "button";
    user.title = "Nhắc người vi phạm";
    user.addEventListener("click", () => insertText(area, "{user}"));
    tokens.append(user);
    const nodes = [
      counted(area, am.maxWarning, {
        value: value.warning,
        onInput(text) {
          value.warning = text.trim();
          updateBars();
        },
      }),
      tokens,
    ];
    if (am.emojis.length)
      nodes.push(emojiPanel(am.emojis, (code) => insertText(area, code)));
    return field(
      "Nội dung cảnh cáo",
      nodes,
      "Để trống = câu mặc định. {user} là người vi phạm. Tin tự xóa sau 8 giây.",
    );
  }
  function amPickList(
    label,
    items,
    list,
    setList,
    placeholder,
    empty,
    rerender = renderAutomod,
  ) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const wrap = el("div");
    const head = el("div", "log-row");
    head.append(el("span", "", label));
    wrap.append(head);
    const chips = chipRow("am-" + label);
    for (const id of list) {
      const item = byId.get(id);
      if (item)
        chips.append(
          roleChip(item, label, true, () => {
            setList(list.filter((other) => other !== id));
            rerender();
          }),
        );
    }
    if (!list.length) chips.append(el("span", "muted", empty));
    wrap.append(chips);
    wrap.append(
      rolePicker("am-" + label, label, {
        roles: items,
        taken: (item) => list.includes(item.id),
        onChoose: (item) => {
          setList([...list, item.id].sort());
          rerender();
        },
        placeholder,
        ariaLabel: `Thêm vào ${label.toLowerCase()}`,
        emptyAll: "Đã chọn tất cả.",
      }),
    );
    return wrap;
  }
  const amChannels = () =>
    am.channels
      .filter((channel) => channel.kind !== "voice" && channel.kind !== "stage")
      .map((channel) => ({
        id: channel.id,
        name: channel.name,
        icon: icon.channel(channel.kind),
        color: null,
      }));
  function renderAutomod() {
    if (!am) return;
    const body = $("automod-body");
    body.replaceChildren();
    if (am.missing.length)
      body.append(
        el(
          "div",
          "warn",
          `Bot đang thiếu quyền: ${am.missing.join(", ")}. Một số hành động sẽ thất bại.`,
        ),
      );

    body.append(el("h3", "perm-group", "Từ cấm"));
    body.append(
      el(
        "p",
        "muted",
        "Mỗi luật có danh sách và hành động riêng; tin khớp nhiều luật thì áp dụng hình phạt nặng nhất. Mỗi dòng một từ: từ* = bắt đầu bằng, *từ = kết thúc bằng, *từ* = chứa. Từ không dấu bắt cả chữ có dấu.",
      ),
    );
    const savedRules = new Map(
      JSON.parse(amSaved).wordRules.map((rule) => [rule.id, rule]),
    );
    amDraft.wordRules.forEach((rule, index) => {
      const card = el("section", "perm");
      const head = el("div", "perm-head");
      const name = el("input", "am-name");
      name.value = rule.name;
      name.maxLength = 40;
      name.placeholder = `Luật ${index + 1}`;
      name.setAttribute("aria-label", "Tên luật");
      name.addEventListener("input", () => {
        rule.name = name.value;
        updateBars();
      });
      const toggle = el("label", "switch toggle");
      const input = el("input");
      input.type = "checkbox";
      input.checked = rule.enabled;
      input.setAttribute("aria-label", `Bật luật ${rule.name}`);
      input.addEventListener("change", () => {
        rule.enabled = input.checked;
        renderAutomod();
      });
      toggle.append(input, el("span"));
      const remove = el("button", "small", "Xóa luật");
      remove.type = "button";
      remove.addEventListener("click", () => {
        amDraft.wordRules.splice(index, 1);
        renderAutomod();
      });
      head.append(name, remove, toggle);
      card.append(head);
      const area = el("textarea", "am-words");
      area.value = rule.list.join("\n");
      area.placeholder = "vd:\ndit\nđịt mẹ\n*discord.gg*";
      area.setAttribute("aria-label", `Danh sách từ của luật ${rule.name}`);
      area.addEventListener("input", () => {
        rule.list = area.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        updateBars();
      });
      card.append(area, amAction(rule));
      if (JSON.stringify(rule) !== JSON.stringify(savedRules.get(rule.id)))
        card.classList.add("changed");
      body.append(card);
    });
    if (!amDraft.wordRules.length)
      body.append(el("p", "muted", "Chưa có luật nào."));
    if (amDraft.wordRules.length < 20) {
      const add = el("button", "ghost am-add", [icon("plus"), "Thêm luật"]);
      add.type = "button";
      add.addEventListener("click", () => {
        const next =
          Math.max(
            0,
            ...amDraft.wordRules.map((rule) => Number(rule.id) || 0),
          ) + 1;
        amDraft.wordRules.push({
          id: String(next),
          name: `Luật ${amDraft.wordRules.length + 1}`,
          enabled: false,
          list: [],
          action: "warn",
          duration: "10m",
          warning: "",
        });
        renderAutomod();
      });
      body.append(add);
    }
    body.append(el("h3", "perm-group", "Chống spam & kênh bẫy"));

    const spam = amCard(
      "Chống spam",
      "Cùng một người gửi cùng nội dung ở nhiều kênh trong thời gian ngắn: xóa hết các bản.",
      "spam",
    );
    const rule = el("div", "log-row");
    const number = (key, min, max, label) => {
      const input = el("input", "am-number");
      input.type = "number";
      input.min = min;
      input.max = max;
      input.value = amDraft.spam[key];
      input.setAttribute("aria-label", label);
      input.addEventListener("input", () => {
        amDraft.spam[key] = Number(input.value);
        updateBars();
      });
      return input;
    };
    rule.append(
      el("span", "", "Từ"),
      number("threshold", 2, 10, "Số kênh"),
      el("span", "", "kênh trở lên trong"),
      number("windowSeconds", 5, 600, "Số giây"),
      el("span", "", "giây"),
    );
    spam.append(rule);
    spam.append(
      amPickList(
        "Kênh theo dõi",
        amChannels(),
        amDraft.spam.channels,
        (list) => (amDraft.spam.channels = list),
        "Tìm kênh…",
        "Để trống = mọi kênh.",
      ),
    );
    spam.append(amAction("spam"));
    body.append(spam);

    const trap = amCard(
      "Kênh bẫy",
      "Ai chat vào kênh này (kể cả admin, trừ role Miễn trừ) sẽ bị xử lý ngay. Ghi rõ trong kênh: không chat ở đây.",
      "honeypot",
    );
    const pick = el("div", "log-row");
    pick.append(el("span", "", "Kênh"));
    const select = el("select", "log-select");
    select.setAttribute("aria-label", "Kênh bẫy");
    const none = el("option", "", "— Chọn kênh bẫy —");
    none.value = "";
    select.append(none);
    for (const channel of amChannels()) {
      const option = el("option", "", channel.name);
      option.value = channel.id;
      select.append(option);
    }
    select.value = amDraft.honeypot.channelId || "";
    select.addEventListener("change", () => {
      if (!amDraft.honeypot.channelId && select.value)
        amDraft.honeypot.enabled = true;
      amDraft.honeypot.channelId = select.value || null;
      if (!select.value) amDraft.honeypot.enabled = false;
      renderAutomod();
    });
    pick.append(select);
    trap.append(pick, amAction("honeypot"));
    trap.append(
      el("p", "log-note", [
        icon("triangle-alert"),
        "Chỉ chọn kênh trống, không ai dùng. Mọi tin nhắn của người thường ở kênh này đều bị xử lý.",
      ]),
    );
    body.append(trap);

    const exempt = el("section", "perm");
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", "Miễn trừ"));
    exempt.append(head);
    exempt.append(
      el(
        "p",
        "muted",
        "Người có role này không bị automod xử lý. Admin không được miễn tự động: phải thêm role của họ vào đây.",
      ),
    );
    exempt.append(
      amPickList(
        "Role được miễn",
        am.roles,
        amDraft.exemptRoles,
        (list) => (amDraft.exemptRoles = list),
        "Tìm role…",
        "Chưa có role nào.",
      ),
    );
    if (
      JSON.stringify(amDraft.exemptRoles) !==
      JSON.stringify(JSON.parse(amSaved).exemptRoles)
    )
      exempt.classList.add("changed");
    body.append(exempt);
    pickerFocus = null;
    updateBars();
  }
  function loadAutomod(view) {
    am = view;
    amSaved = JSON.stringify(view.config);
    amDraft = JSON.parse(amSaved);
    renderAutomod();
  }

  const LOG_TYPES = [
    [
      "chat",
      "Chat log",
      "Tin bị sửa/xóa ở mọi kênh (trừ kênh bị bỏ qua); nội dung lưu 7 ngày.",
    ],
    [
      "mod",
      "Mod log",
      "Ban, kick, timeout, mute; tạo/sửa/xóa kênh và quyền riêng của kênh.",
    ],
    ["role", "Role log", "Tạo/sửa/xóa role, thêm/gỡ role của thành viên."],
    ["voice", "Voice log", "Vào, rời, chuyển kênh thoại."],
    [
      "automod",
      "Automod log",
      "Từ cấm, spam, kênh bẫy: tin bị xóa và hình phạt.",
    ],
    ["member", "Member log", "Vào/rời server, đổi biệt danh."],
  ];
  let logs = null,
    logSaved = "",
    logDraft = null;
  const logChangedCount = () =>
    logs && JSON.stringify(logDraft) !== logSaved ? 1 : 0;
  function channelSelect(type) {
    const select = el("select", "log-select");
    select.setAttribute("aria-label", "Kênh nhận log");
    const none = el("option", "", "— Chọn kênh nhận log —");
    none.value = "";
    select.append(none);
    const sections = [
      { id: null, name: "Không có danh mục" },
      ...logs.categories,
    ];
    for (const section of sections) {
      const options = logs.channels.filter(
        (channel) =>
          channel.logTarget && (channel.parentId || null) === section.id,
      );
      if (!options.length) continue;
      const group = el("optgroup");
      group.label = section.name;
      for (const channel of options) {
        const option = el(
          "option",
          "",
          "#" +
            channel.name +
            (channel.missing.length
              ? ` — bot thiếu: ${channel.missing.join(", ")}`
              : ""),
        );
        option.value = channel.id;
        // Kênh thiếu quyền vẫn hiện để biết, nhưng không chọn mới được.
        option.disabled =
          !channel.canLog && channel.id !== logDraft[type].channelId;
        group.append(option);
      }
      select.append(group);
    }
    select.value = logDraft[type].channelId || "";
    select.addEventListener("change", () => {
      // Chọn kênh lần đầu thì bật luôn; bỏ chọn kênh thì tắt.
      if (!logDraft[type].channelId && select.value)
        logDraft[type].enabled = true;
      logDraft[type].channelId = select.value || null;
      if (!select.value) logDraft[type].enabled = false;
      renderLogs();
    });
    return select;
  }
  // Kênh/role bị bỏ qua: dùng chung cho mọi loại log, giống Dyno.
  function ignoreEditor(key, label, items, placeholder) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const wrap = el("div");
    const head = el("div", "log-row");
    head.append(el("span", "", label));
    wrap.append(head);
    const chips = chipRow("log-" + key);
    for (const id of logDraft[key]) {
      const item = byId.get(id);
      if (item)
        chips.append(
          roleChip(item, key, true, () => {
            logDraft[key] = logDraft[key].filter((other) => other !== id);
            renderLogs();
          }),
        );
    }
    if (!logDraft[key].length)
      chips.append(el("span", "muted", "Chưa bỏ qua mục nào."));
    wrap.append(chips);
    wrap.append(
      rolePicker(key, label, {
        roles: items,
        taken: (item) => logDraft[key].includes(item.id),
        onChoose: (item) => {
          logDraft[key] = [...logDraft[key], item.id].sort();
          renderLogs();
        },
        placeholder,
        ariaLabel: `Thêm vào ${label.toLowerCase()}`,
        emptyAll: "Đã bỏ qua tất cả.",
      }),
    );
    return wrap;
  }
  function ignoreCard(saved) {
    const card = el("section", "perm");
    const head = el("div", "perm-head");
    head.append(el("div", "perm-title", "Bỏ qua"));
    card.append(head);
    card.append(
      el(
        "p",
        "muted",
        "Áp dụng cho mọi loại log. Bỏ qua danh mục là bỏ qua cả kênh bên trong; kênh gồm cả luồng.",
      ),
    );
    const channels = [
      ...logs.categories.map((category) => ({
        id: category.id,
        name: category.name,
        icon: "folder",
        color: null,
      })),
      ...logs.channels.map((channel) => ({
        id: channel.id,
        name: channel.name,
        icon: icon.channel(channel.kind),
        color: null,
      })),
    ];
    card.append(
      ignoreEditor(
        "ignoredChannels",
        "Kênh bị bỏ qua",
        channels,
        "Tìm kênh hoặc danh mục…",
      ),
    );
    card.append(
      ignoreEditor("ignoredRoles", "Role bị bỏ qua", logs.roles, "Tìm role…"),
    );
    if (
      JSON.stringify([logDraft.ignoredChannels, logDraft.ignoredRoles]) !==
      JSON.stringify([saved.ignoredChannels, saved.ignoredRoles])
    )
      card.classList.add("changed");
    return card;
  }
  function renderLogs() {
    if (!logs) return;
    const body = $("log-body");
    body.replaceChildren();
    const saved = JSON.parse(logSaved);
    body.append(ignoreCard(saved));
    for (const [type, label, description] of LOG_TYPES) {
      const value = logDraft[type];
      const card = el("section", "perm");
      const head = el("div", "perm-head");
      head.append(el("div", "perm-title", label));
      const toggle = el("label", "switch toggle");
      const input = el("input");
      input.type = "checkbox";
      input.checked = value.enabled;
      input.disabled = !value.channelId;
      input.setAttribute("aria-label", `Bật ${label}`);
      input.addEventListener("change", () => {
        value.enabled = input.checked;
        renderLogs();
      });
      toggle.append(input, el("span"));
      head.append(toggle);
      card.append(head);
      card.append(el("p", "muted", description));
      const row = el("div", "log-row");
      row.append(el("span", "", "Gửi vào"), channelSelect(type));
      card.append(row);
      const target = logs.channels.find(
        (channel) => channel.id === value.channelId,
      );
      if (target?.missing.length)
        card.append(
          el(
            "p",
            "log-note",
            `Bot thiếu quyền ở #${target.name}: ${target.missing.join(", ")}. Log sẽ không gửi được.`,
          ),
        );
      if (type === "member" && !logs.memberEvents)
        card.append(
          el(
            "p",
            "log-note",
            "Vào/rời server cần Server Members Intent (đang tắt); đổi biệt danh vẫn được ghi.",
          ),
        );
      if (JSON.stringify(value) !== JSON.stringify(saved[type]))
        card.classList.add("changed");
      body.append(card);
    }
    pickerFocus = null;
    updateBars();
  }
  function loadLogs(view) {
    logs = view;
    logSaved = JSON.stringify(view.config);
    logDraft = JSON.parse(logSaved);
    renderLogs();
  }
  function loadMod(view) {
    mod = view;
    modSaved = view.muteRoleId || null;
    modDraft = modSaved;
    modDefaults = { ...view.defaults };
    $("mod-readonly").hidden = view.canEdit;
    renderMod();
  }
  // ---- Trang và URL -------------------------------------------------------------
  // Mỗi mục có URL riêng và chỉ tải file, dữ liệu của mình khi được mở.
  const PAGES = {
    home: { path: "", label: "Tổng quan", panel: "home-panel" },
    channels: { path: "channels", label: "Kênh chặn bot", panel: "panel" },
    perms: { path: "permissions", label: "Phân quyền", panel: "perm-panel" },
    commands: {
      path: "commands",
      label: "Cấu hình lệnh",
      panel: "commands-panel",
    },
    mod: { path: "moderation", label: "Kiểm duyệt", panel: "mod-panel" },
    automod: { path: "automod", label: "Automod", panel: "automod-panel" },
    logs: { path: "logs", label: "Nhật ký server", panel: "log-panel" },
    audit: {
      path: "history",
      label: "Lịch sử cấu hình",
      panel: "audit-panel",
    },
    transfer: {
      path: "transfer",
      label: "Xuất / nhập cấu hình",
      panel: "transfer-panel",
    },
    announce: { path: "announce", label: "Thông báo", panel: "announce-panel" },
    gate: { path: "newcomers", label: "Thành viên mới", panel: "gate-panel" },
    tickets: { path: "tickets", label: "Phiếu", panel: "tickets-panel" },
    tv: {
      path: "temp-voice",
      label: "Phòng thoại tạm",
      panel: "tv-panel",
    },
    rr: { path: "reaction-roles", label: "Reaction role", panel: "rr-panel" },
    giveaway: { path: "giveaway", label: "Giveaway", panel: "giveaway-panel" },
    points: { path: "chat-points", label: "Điểm chat", panel: "points-panel" },
    booster: { path: "booster", label: "Booster", panel: "booster-panel" },
    health: { path: "health", label: "Health check", panel: "health-panel" },
    stats: { path: "stats", label: "Thống kê", panel: "stats-panel" },
  };
  const STATS_VIEWS = ["activity", "members", "emoji", "chatbot"];
  let limited = false; // chỉ có quyền Giveaway
  let guildName = "";
  const pathOf = (name, sub) =>
    "/admin/" + PAGES[name].path + (sub ? "/" + sub : "");
  function pageAt(pathname) {
    const [, , path = "", sub = null] = pathname.split("/");
    const name = Object.keys(PAGES).find((key) => PAGES[key].path === path);
    return { name: name || "home", sub };
  }
  // Cùng mục thì giữ nguyên bộ lọc sau dấu "?"; keepQuery: mở từ link nên mang theo bộ lọc.
  function setPath(path, replace = false, keepQuery = false) {
    if (location.pathname === path) return;
    history[replace ? "replaceState" : "pushState"](
      null,
      "",
      path + (keepQuery ? location.search : ""),
    );
  }
  // Bộ lọc, ô tìm và tab con nằm trên URL để gửi link, tải lại, Quay lại/Tiến tới được.
  let fromUrl = false; // đang mở bằng URL (gõ, tải lại, Quay lại), không phải bấm menu
  const urlState = (name) => ({
    // Giá trị trên URL, thiếu hoặc sai thì dùng mặc định. null: mở từ menu, giữ bộ lọc đang có.
    // rules: danh sách [mã, nhãn] được phép hoặc biểu thức chính quy.
    read(defaults, rules = {}) {
      if (!fromUrl) return null;
      const params = new URLSearchParams(location.search);
      const result = {};
      for (const [key, fallback] of Object.entries(defaults)) {
        const value = params.get(key)?.slice(0, 100);
        const rule = rules[key];
        const fits =
          value &&
          (!rule ||
            (Array.isArray(rule)
              ? rule.some(([option]) => option === value)
              : rule.test(value)));
        result[key] = fits ? value : fallback;
      }
      return result;
    },
    // Chỉ ghi giá trị khác mặc định. replace: không thêm bước Quay lại (đang gõ, mở trang).
    write(values, defaults, replace = false) {
      if ((tab === "stats" ? statsView : tab) !== name) return;
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(values))
        if (value && value !== defaults[key]) params.set(key, value);
      const search = params.size ? "?" + params : "";
      if (search === location.search) return;
      history[replace ? "replaceState" : "pushState"](
        null,
        "",
        location.pathname + search,
      );
    },
  });
  function setTitle() {
    document.title = [PAGES[tab].label, guildName || "Quản trị"].join(" · ");
  }
  function setGuild(guild) {
    guildName = guild.name;
    $("guild-name").textContent = guild.name;
    setTitle();
  }
  // Một dòng server trong danh sách chọn; dùng chung cho lúc đăng nhập và lúc đổi server.
  function guildButton(guild, onPick) {
    const button = el("button", "ghost login-guild");
    button.type = "button";
    const face = el("span", "login-icon");
    if (guild.icon) {
      const image = el("img");
      image.src = guild.icon;
      image.alt = "";
      face.append(image);
    } else face.textContent = [...guild.name][0]?.toUpperCase() || "?";
    button.append(face, el("span", "login-guild-name", guild.name));
    if (guild.scope !== "full")
      button.append(el("span", "muted", "Chỉ Giveaway"));
    button.addEventListener("click", async () => {
      const all = button.parentElement.querySelectorAll("button");
      for (const other of all) other.disabled = true;
      try {
        await onPick(guild);
      } catch (error) {
        status(error.message, "error");
      }
      for (const other of all) other.disabled = false;
    });
    return button;
  }
  // Có quyền ở nhiều server: bấm vào tên server để đổi. Một server thì không hiện gì thêm.
  async function loadGuilds() {
    const { guilds } = await request("/guilds");
    if (guilds.length < 2) return;
    const menu = $("guild-menu");
    menu.replaceChildren(
      ...guilds.map((guild) => {
        const current = guild.guildId === guildId;
        const button = guildButton(guild, () => switchGuild(guild, menu));
        if (current) {
          button.setAttribute("aria-current", "true");
          button.append(icon("check"));
        }
        return button;
      }),
    );
    $("guild-switch").replaceChildren(icon("chevron-down"));
    $("guild-switch").hidden = false;
  }
  async function switchGuild(guild, menu) {
    menu.hidePopover();
    if (guild.guildId === guildId) return;
    if (
      unsaved() &&
      !(await askDiscard(
        `Chuyển sang ${guild.name} và bỏ các thay đổi chưa lưu?`,
      ))
    )
      return;
    await api("/guilds/switch", {
      method: "POST",
      body: JSON.stringify({ guildId: guild.guildId }),
    });
    // Tải lại cả trang để không sót dữ liệu của server cũ; giữ mục đang mở.
    leaving = true;
    location.assign(pathOf(tab));
  }
  // Avatar server; không có hoặc tải lỗi thì giữ biểu tượng mặc định.
  function showIcon(url) {
    if (!url) return;
    const image = el("img");
    image.alt = "";
    image.addEventListener("load", () => {
      const logo = document.querySelector(".logo");
      logo.classList.add("has-icon");
      logo.replaceChildren(image);
    });
    image.src = url;
  }
  // Link tới một mục: bấm thường thì chuyển tại chỗ, Ctrl/chuột giữa vẫn mở tab mới.
  function onPageLink(link, go) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      go();
    });
  }
  function pageLink(name, sub, className) {
    const link = el("a", className);
    link.href = pathOf(name, sub);
    onPageLink(link, () => {
      showTab(name, { sub });
      scrollTo(0, 0);
    });
    return link;
  }

  function inlineLink(name, text) {
    const link = pageLink(name, null, "text-link");
    link.textContent = text;
    return link;
  }

  const scripts = new Map();
  function script(name) {
    if (!scripts.has(name))
      scripts.set(
        name,
        new Promise((resolve, reject) => {
          const node = el("script");
          node.src = `/admin/${name}.js`;
          node.addEventListener("load", resolve);
          node.addEventListener("error", () => {
            scripts.delete(name);
            node.remove();
            reject(
              new Error("Không tải được trang. Kiểm tra mạng rồi thử lại."),
            );
          });
          document.head.append(node);
        }),
      );
    return scripts.get(name);
  }
  const kit = {
    $,
    el,
    api,
    status,
    ask,
    askDiscard,
    glide,
    iconButton,
    switchRow,
    rolePicker,
    roleChip,
    chipRow,
    setGuild,
    guildButton,
    urlState,
  };
  let statsUi = null;
  let compose = null;
  const withUi = () => ({
    ...kit,
    ui: (statsUi ||= window.AdminStatsUi({ $, el })),
  });
  const withCompose = () => ({
    ...kit,
    compose: (compose ||= window.AdminCompose({ el, rolePicker, roleChip })),
  });
  // Tên module → file cần tải và cách tạo.
  const MODULES = {
    login: [["login"], () => window.AdminLogin(kit)],
    home: [["home"], () => window.AdminHome({ ...kit, pageLink })],
    mod: [["stats-ui", "moderation"], () => window.AdminModeration(withUi())],
    audit: [["stats-ui", "audit"], () => window.AdminAudit(withUi())],
    transfer: [
      ["stats-ui", "transfer"],
      () => window.AdminTransfer({ ...withUi(), unsaved, forgetPages }),
    ],
    health: [["stats-ui", "health"], () => window.AdminHealth(withUi())],
    commands: [
      ["gameconfig"],
      () =>
        window.AdminGameConfig({
          ...kit,
          fold,
          setPath(view, replace) {
            if (tab === "commands") setPath(pathOf("commands", view), replace);
          },
        }),
    ],
    announce: [
      ["compose", "announce"],
      () => window.AdminAnnounce({ ...withCompose(), pageLink }),
    ],
    gate: [
      ["stats-ui", "compose", "newcomers"],
      () => window.AdminNewcomers({ ...withCompose(), ...withUi() }),
    ],
    tickets: [
      ["stats-ui", "compose", "tickets"],
      () => window.AdminTickets({ ...withCompose(), ...withUi() }),
    ],
    tv: [["compose", "tempvoice"], () => window.AdminTempVoice(withCompose())],
    rr: [
      ["compose", "reactionrole"],
      () => window.AdminReactionRole(withCompose()),
    ],
    points: [
      [
        "stats-ui",
        "compose",
        "chatpoints",
        "chatpoints-members",
        "chatpoints-tatsu",
        "chatpoints-reset",
      ],
      () =>
        window.AdminChatPoints({
          ...withCompose(),
          ...withUi(),
          fold,
          setPath(view, replace) {
            if (tab === "points") setPath(pathOf("points", view), replace);
          },
        }),
    ],
    booster: [
      ["stats-ui", "compose", "rolecolors", "booster"],
      () => window.AdminBooster({ ...withCompose(), ...withUi(), fold }),
    ],
    giveaway: [
      ["giveaway"],
      () =>
        window.AdminGiveaway({
          ...kit,
          fold,
          setPath(ref, replace) {
            if (tab === "giveaway") setPath(pathOf("giveaway", ref), replace);
          },
        }),
    ],
    activity: [["stats-ui", "activity"], () => window.AdminActivity(withUi())],
    members: [["stats-ui", "members"], () => window.AdminMembers(withUi())],
    emoji: [["stats-ui", "stats"], () => window.AdminStats(withUi())],
    chatbot: [["stats-ui", "chatbot"], () => window.AdminChatbot(withUi())],
  };
  const modules = {};
  async function use(name) {
    const [files, create] = MODULES[name];
    await withLoading(() => Promise.all(files.map(script)));
    return (modules[name] ||= create());
  }
  // Các mục nằm sẵn trong app.js: dữ liệu tải một lần, giữ bản nháp khi chuyển mục.
  const VIEWS = {
    channels: [() => data, "/channels", (view) => load(view)],
    perms: [() => perms, "/permissions", (view) => loadPerms(view)],
    mod: [() => mod, "/moderation", (view) => loadMod(view)],
    automod: [
      () => am,
      "/automod",
      async (view) => {
        await script("compose");
        if (!am) loadAutomod(view);
      },
    ],
    logs: [() => logs, "/logs", (view) => loadLogs(view)],
  };

  // sub: số giveaway hoặc trang thống kê. replace: không thêm vào lịch sử trình duyệt.
  // Màn hình hẹp: menu là một hàng cuộn ngang, đưa mục đang mở vào giữa.
  function showNavItem(link) {
    const nav = $("tabs");
    const box = link.getBoundingClientRect();
    const frame = nav.getBoundingClientRect();
    // Màn hình rộng: menu cuộn dọc riêng, chỉ cuộn khi mục đang mở bị khuất.
    if (nav.scrollHeight > nav.clientHeight) {
      const over = Math.max(0, box.bottom + 12 - frame.bottom);
      const under = Math.min(0, box.top - 12 - frame.top);
      nav.scrollTop += over || under;
    }
    if (nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft += box.left + box.width / 2 - (frame.left + frame.width / 2);
  }
  // Menu ngắn hơn khung thì không có gì để cuộn, trình duyệt sẽ cuộn nội dung thay: chặn lại.
  $("tabs").addEventListener(
    "wheel",
    (event) => {
      const nav = event.currentTarget;
      if (event.ctrlKey || !matchMedia("(min-width: 900px)").matches) return;
      if (nav.scrollHeight <= nav.clientHeight) event.preventDefault();
    },
    { passive: false },
  );
  async function showTab(
    name,
    { sub = null, replace = false, url = false } = {},
  ) {
    fromUrl = url;
    if (limited) name = "giveaway";
    if (name === "stats") sub = STATS_VIEWS.includes(sub) ? sub : statsView;
    else if (
      !["commands", "points"].includes(name) &&
      (name !== "giveaway" || !/^\d+$/.test(sub || ""))
    )
      sub = null;
    // Lỗi của mục trước không theo sang mục mới.
    if (name !== tab && $("snackbar").classList.contains("error")) status("");
    tab = name;
    if (name === "stats") statsView = sub;
    setPath(pathOf(name, sub), replace, url);
    if (name === "channels") openChannelFilter();
    setTitle();
    for (const link of document.querySelectorAll("[data-tab]")) {
      const active = link.dataset.tab === name;
      link.classList.toggle("active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
        showNavItem(link);
      } else link.removeAttribute("aria-current");
    }
    for (const [key, page] of Object.entries(PAGES))
      $(page.panel).hidden = key !== name;
    if (name === "stats") markStatsView();
    statsUi?.hideTip();
    updateBars();
    loadBotPerms();
    const here = () => tab === name && (name !== "stats" || statsView === sub);
    try {
      const jobs = [];
      const module = name === "stats" ? sub : name;
      if (MODULES[module])
        jobs.push(
          use(module).then((view) => {
            if (here()) return view.show(sub);
          }),
        );
      if (VIEWS[name]) {
        const [has, path, put] = VIEWS[name];
        if (!has())
          jobs.push(
            api(path).then((view) => {
              if (!has()) return put(view);
            }),
          );
      }
      await Promise.all(jobs);
    } catch (error) {
      if (here()) status(error.message, "error");
    }
    updateBars();
  }
  // Mục Thống kê gồm bốn trang con; nhớ trang đang xem trong phiên.
  let statsView = "activity";
  function markStatsView() {
    for (const button of document.querySelectorAll("[data-stats-view]")) {
      const active = button.dataset.statsView === statsView;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      $(`${button.dataset.statsView}-body`).hidden = !active;
    }
  }
  const showStats = (view) => showTab("stats", { sub: view });
  function tickSession() {
    const left = $("account-left");
    if (!expiresAt || !left) return;
    const minutes = Math.max(0, Math.ceil((expiresAt - Date.now()) / 60000));
    left.textContent = minutes
      ? `Phiên còn ${minutes} phút`
      : "Phiên đã hết hạn";
    left.classList.toggle("low", minutes <= 5);
  }
  // ---- Quyền của bot cho trang đang mở -------------------------------------------
  const PERMISSION_PAGES = new Set(
    "home gate mod automod tickets logs announce giveaway points rr booster tv commands stats".split(
      " ",
    ),
  );
  let permTicket = 0;
  async function loadBotPerms() {
    const mine = ++permTicket;
    const page = tab;
    const button = $("bot-perms");
    if (!PERMISSION_PAGES.has(page)) {
      button.hidden = true;
      $("bot-perms-menu").hidePopover?.();
      return;
    }
    try {
      const view = await request("/bot-permissions?page=" + page);
      if (mine === permTicket) drawBotPerms(view, page);
    } catch {
      // Phần phụ: lỗi thì ẩn nút, không che thông báo của trang.
      if (mine === permTicket) button.hidden = true;
    }
  }
  function drawBotPerms({ bot, modules }, page) {
    const button = $("bot-perms");
    const all = page === "home";
    const bad = modules.filter((item) => item.missing);
    const count = all ? bad.length : modules[0].missing;
    const text = count ? `Bot thiếu quyền (${count})` : "Bot đủ quyền";
    button.replaceChildren(
      icon(count ? "triangle-alert" : "shield-check"),
      el("span", "", text),
    );
    button.classList.toggle("bad", count > 0);
    button.setAttribute("aria-label", `${text}, xem danh sách quyền`);
    button.hidden = false;

    const line = (ok, label, note, optional = false) => {
      const row = el("li", ok ? "bp-ok" : optional ? "bp-optional" : "bp-bad", [
        icon(ok ? "check" : "x"),
      ]);
      const body = el("span", "", label);
      if (note) body.append(el("span", "muted bp-note", note));
      body.append(el("span", "au-sr", ok ? " (đã có)" : " (chưa có)"));
      row.append(body);
      return row;
    };
    const section = (title, rows) => {
      if (!rows.length) return [];
      const list = el("ul", "bp-list");
      list.append(...rows);
      return [el("h4", "", title), list];
    };
    const details = (item) => [
      ...section(
        "Cần có",
        item.needs.map((row) => line(row.ok, row.label)),
      ),
      ...section(
        "Chỉ cần khi dùng",
        item.extras.map((row) =>
          line(row.ok, row.label, `Để ${row.why}`, true),
        ),
      ),
      ...section(
        "Kênh đang thiếu quyền",
        item.channels.map((row) =>
          line(false, row.name, row.missing.join(", ")),
        ),
      ),
      ...section(
        "Role nằm ngang hoặc cao hơn role của bot",
        item.roles.map((name) =>
          line(false, name, "Kéo role của bot lên trên role này"),
        ),
      ),
    ];
    const menu = $("bot-perms-menu");
    const head = el("div", "bp-head");
    const again = iconButton("refresh-cw", "Kiểm tra lại", loadBotPerms);
    head.append(
      el("h3", "", all ? "Quyền của bot" : `Quyền cho ${modules[0].label}`),
      again,
    );
    const nodes = [head];
    if (all)
      for (const item of [...bad, ...modules.filter((row) => !row.missing)]) {
        const box = el("details", "bp-module");
        box.append(
          el("summary", item.missing ? "bp-bad" : "bp-ok", [
            icon(item.missing ? "x" : "check"),
            item.label,
          ]),
          ...details(item),
        );
        nodes.push(box);
      }
    else nodes.push(...details(modules[0]));
    nodes.push(
      el(
        "p",
        "muted bp-note bp-foot",
        `Cấp quyền ở Cài đặt máy chủ → Vai trò${bot.role ? ` → ${bot.role}` : ""}. Quyền của một kênh thì sửa trong cài đặt kênh đó.`,
      ),
    );
    if (
      modules.some((item) => item.extras.some((row) => row.intent && !row.ok))
    )
      nodes.push(
        el(
          "p",
          "muted bp-note",
          "Server Members Intent do chủ bot bật ở Discord Developer Portal, kèm MODERATION_MEMBER_EVENTS=true trong .env.",
        ),
      );
    menu.replaceChildren(...nodes);
  }
  // Mở ra thì đọc lại, vì có thể vừa cấp quyền bên Discord.
  $("bot-perms-menu").addEventListener("toggle", (event) => {
    if (event.newState === "open") loadBotPerms();
  });
  // Tài khoản đang đăng nhập và thời gian còn lại của phiên, ở góc phải thanh trên cùng.
  function showAccount(session) {
    const { name, username, avatar } = session.user || {
      name: "Quản trị viên",
    };
    const face = avatar
      ? el("img", "account-face")
      : el("span", "account-face", [...name][0].toUpperCase());
    if (avatar) {
      face.src = avatar;
      face.alt = "";
    }
    const text = el("div", "account-text");
    const left = el("span", "account-left");
    left.id = "account-left";
    text.append(el("strong", "", name), left);
    const box = $("account");
    box.replaceChildren(face, text);
    box.dataset.tip = username ? `${name} (@${username})` : name;
    box.hidden = false;
    $("session-info").textContent = "Trang quản trị";
    tickSession();
  }
  // Chọn nhầm kênh đông người làm kênh bẫy sẽ phạt cả server: hỏi lại trước khi lưu.
  async function confirmTrap() {
    const before = JSON.parse(amSaved).honeypot;
    const trap = amDraft.honeypot;
    if (
      !trap.enabled ||
      (trap.channelId === before.channelId && before.enabled)
    )
      return true;
    const channel = am.channels.find((item) => item.id === trap.channelId);
    return ask(`Đặt #${channel?.name || "?"} làm kênh bẫy?`, {
      note: `Mọi người chat ở đây sẽ bị ${trap.action === "ban" ? "ban" : "xử lý"}, kể cả admin, trừ role được miễn. Hãy chắc chắn đây là kênh trống.`,
      ok: "Lưu kênh bẫy",
      danger: true,
    });
  }
  async function save() {
    if (tab === "automod" && !(await confirmTrap())) return;
    const button = $("save");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      if (tab === "automod") {
        loadAutomod(
          await api("/automod", {
            method: "POST",
            body: JSON.stringify({ config: amDraft }),
          }),
        );
        status("Đã lưu thành công", "ok");
        return;
      }
      if (tab === "logs") {
        loadLogs(
          await api("/logs", {
            method: "POST",
            body: JSON.stringify({ config: logDraft }),
          }),
        );
        status("Đã lưu thành công", "ok");
        return;
      }
      if (tab === "mod") {
        loadMod(
          await api("/moderation", {
            method: "POST",
            body: JSON.stringify({
              muteRoleId: modDraft,
              defaults: modDefaults,
            }),
          }),
        );
        status("Đã lưu thành công", "ok");
        return;
      }
      if (tab === "perms") {
        const grants = {};
        for (const key of Object.keys(permDraft)) {
          const roles = [...permDraft[key]];
          grants[key] = {
            roles,
            above: roles.length > 0 && aboveDraft.has(key),
          };
        }
        loadPerms(
          await api("/permissions", {
            method: "POST",
            body: JSON.stringify({ grants }),
          }),
        );
        status("Đã lưu thành công", "ok");
        return;
      }
      const view = await api("/channels", {
        method: "POST",
        body: JSON.stringify({ blocked: [...draft] }),
      });
      load(view);
      status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
  async function start() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const ticket = hash.get("ticket");
    const loginError = hash.get("error");
    const picking = hash.has("pick");
    if (location.hash)
      history.replaceState(null, "", location.pathname + location.search);
    if (picking) {
      $("session-info").textContent = "Chọn server";
      await use("login")
        .then((login) => login.pick())
        .catch((error) => status(error.message, "error"));
      return;
    }
    const next = sessionStorage.getItem("admin-next");
    sessionStorage.removeItem("admin-next");
    try {
      if (ticket)
        await api("/login", {
          method: "POST",
          body: JSON.stringify({ ticket }),
        });
      const session = await api("/session");
      expiresAt = session.expiresAt || expiresAt;
      guildId = session.guildId;
      limited = session.scope === "giveaway";
      // Chỉ có quyền giveaway: ẩn các mục quản trị khác.
      for (const link of document.querySelectorAll("[data-tab]"))
        link.hidden = limited && link.dataset.tab !== "giveaway";
      for (const label of document.querySelectorAll(".nav-label"))
        label.hidden = limited;
      if (session.guild) {
        setGuild(session.guild);
        showIcon(session.guild.icon);
      }
      $("tabs").hidden = false;
      showAccount(session);
      status("");
    } catch (error) {
      // Máy chủ bận hoặc mất mạng: phiên có thể vẫn còn, cho thử lại thay vì bắt đăng nhập.
      const signedOut = [401, 403].includes(error.status);
      $("session-info").textContent = signedOut
        ? "Chưa đăng nhập"
        : "Chưa kết nối được";
      status(error.message, "error");
      await use("login")
        .then((login) =>
          signedOut ? login.show(loginError) : login.retry(error.message),
        )
        .catch(() => {});
      return;
    }
    const home = !ticket && location.pathname === "/admin/";
    if (home && next?.startsWith("/admin/"))
      history.replaceState(null, "", next);
    const { name, sub } = pageAt(location.pathname);
    await showTab(name, { sub, replace: true, url: true });
    // Chỉ là tiện ích thêm: không lấy được danh sách thì trang vẫn dùng bình thường.
    loadGuilds().catch(() => {});
  }

  const channelUrl = urlState("channels");
  const CHANNEL_FILTER = { q: "", show: "all" };
  const saveChannelFilter = (replace) =>
    channelUrl.write(
      { q: $("search").value.trim(), show: filter },
      CHANNEL_FILTER,
      replace,
    );
  function markChannelFilter() {
    for (const chip of document.querySelectorAll("[data-filter]"))
      chip.classList.toggle("active", chip.dataset.filter === filter);
  }
  function openChannelFilter() {
    const asked = channelUrl.read(CHANNEL_FILTER, {
      show: /^(all|blocked|allowed)$/,
    });
    if (asked) {
      filter = asked.show;
      $("search").value = asked.q;
      markChannelFilter();
      render();
    }
    saveChannelFilter(true);
  }
  $("search").addEventListener("input", () => {
    saveChannelFilter(true);
    render();
  });
  for (const chip of document.querySelectorAll("[data-filter]"))
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter;
      markChannelFilter();
      saveChannelFilter();
      render();
    });
  $("reset").addEventListener("click", () => {
    if (tab === "automod") {
      amDraft = JSON.parse(amSaved);
      renderAutomod();
      return;
    }
    if (tab === "logs") {
      logDraft = JSON.parse(logSaved);
      renderLogs();
      return;
    }
    if (tab === "mod") {
      modDraft = modSaved;
      modDefaults = { ...mod.defaults };
      renderMod();
      return;
    }
    if (tab === "perms") {
      permDraft = {};
      for (const key of Object.keys(permSaved))
        permDraft[key] = new Set(permSaved[key]);
      aboveDraft = new Set(aboveSaved);
      renderPerms();
      return;
    }
    draft = new Set(saved);
    render();
  });
  for (const link of document.querySelectorAll("[data-tab]"))
    onPageLink(link, () => showTab(link.dataset.tab));
  window.addEventListener("popstate", () => {
    if ($("tabs").hidden) return;
    const { name, sub } = pageAt(location.pathname);
    showTab(name, { sub, replace: true, url: true });
  });
  glide($("tabs"));
  glide(document.querySelector(".st-views"));
  const statsTabs = [...document.querySelectorAll("[data-stats-view]")];
  statsTabs.forEach((button, index) => {
    button.addEventListener("click", () => showStats(button.dataset.statsView));
    button.addEventListener("keydown", (event) => {
      const last = statsTabs.length - 1;
      const next = {
        ArrowRight: index === last ? 0 : index + 1,
        ArrowLeft: index ? index - 1 : last,
        Home: 0,
        End: last,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      statsTabs[next].focus();
      showStats(statsTabs[next].dataset.statsView);
    });
  });
  $("save").addEventListener("click", save);
  const unsaved = () =>
    Boolean(
      (data && changedCount()) ||
      (perms && permChangedCount()) ||
      modChangedCount() ||
      logChangedCount() ||
      amChangedCount() ||
      Object.values(modules).some((module) => module.dirty?.()),
    );
  // Bỏ dữ liệu mọi trang đang giữ để lần mở sau tải lại (vừa nhập cấu hình, đăng xuất).
  function forgetPages() {
    data = null;
    perms = null;
    mod = null;
    logs = null;
    am = null;
    for (const module of Object.values(modules)) module.reset?.();
  }
  $("logout").addEventListener("click", async () => {
    if (
      unsaved() &&
      !(await askDiscard("Đăng xuất và bỏ các thay đổi chưa lưu?"))
    )
      return;
    await api("/logout", { method: "POST", body: "{}" }).catch(() => {});
    for (const page of Object.values(PAGES)) $(page.panel).hidden = true;
    forgetPages();
    statsUi?.resetRange();
    $("tabs").hidden = true;
    $("savebar").hidden = true;
    $("account").hidden = true;
    permTicket++;
    $("bot-perms").hidden = true;
    $("guild-switch").hidden = true;
    guildId = null;
    $("session-info").textContent = "Đã đăng xuất";
    status(
      "Đã đăng xuất. Đăng nhập bằng Discord hoặc dùng /admin web để mở lại.",
    );
    await use("login")
      .then((login) => login.show())
      .catch(() => {});
  });
  window.addEventListener("beforeunload", (event) => {
    if (!leaving && unsaved()) event.preventDefault();
  });
  setInterval(tickSession, 30_000);
  withLoading(start);
})();
