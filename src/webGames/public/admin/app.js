"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const ICONS = {
    text: "#",
    announcement: "📢",
    voice: "🔊",
    stage: "🎙️",
    forum: "💬",
    media: "🖼️",
  };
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
  let tab = "channels";
  let perms = null;
  let permSaved = {};
  let permDraft = {};

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function status(text, kind = "") {
    const box = $("status");
    box.textContent = text || "";
    box.className = "notice" + (kind ? " " + kind : "");
  }
  async function api(path, options = {}) {
    const response = await fetch("/api/admin" + path, {
      credentials: "same-origin",
      headers: options.body ? { "Content-Type": "application/json" } : {},
      ...options,
    });
    let body = {};
    try {
      body = await response.json();
    } catch {}
    if (!response.ok)
      throw Object.assign(new Error(body.error || "Có lỗi máy chủ."), {
        status: response.status,
      });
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
    for (const key of Object.keys(permDraft)) {
      const a = permDraft[key],
        b = permSaved[key] || new Set();
      for (const id of a) if (!b.has(id)) count++;
      for (const id of b) if (!a.has(id)) count++;
    }
    return count;
  }
  function updateBars() {
    const count = tab === "perms" ? permChangedCount() : changedCount();
    $("savebar").hidden = count === 0;
    $("dirty-text").textContent = `${count} thay đổi chưa lưu`;
    const total = data ? data.channels.length : 0;
    $("counts").textContent =
      `Đang chặn ${draft.size}/${total} kênh · bot được chat ở ${total - draft.size} kênh`;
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
    item.append(el("span", "icon", ICONS[channel.kind] || "#"));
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
    item.append(el("span", "state", blocked ? "Đã chặn" : "Bot được chat"));
    const toggle = el("span", "switch");
    const input = el("input");
    input.type = "checkbox";
    input.checked = blocked;
    input.setAttribute("aria-label", `Chặn bot chat ở kênh ${channel.name}`);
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
    $("guild-name").textContent = view.guild.name;
    document.title = `Quản trị · ${view.guild.name}`;
    const missing = $("missing");
    missing.hidden = !view.missing?.length;
    missing.textContent = view.missing?.length
      ? `${view.missing.length} kênh trong danh sách chặn đã bị xóa khỏi server; lần lưu kế tiếp sẽ bỏ chúng khỏi danh sách.`
      : "";
    $("panel").hidden = tab !== "channels";
    $("tabs").hidden = false;
    $("logout").hidden = false;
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
  function roleChip(role, key, editable) {
    const chip = el("span", "role-chip");
    paintRole(chip, role);
    chip.append(el("span", "dot"), el("span", "role-name", role.name));
    if (editable) {
      const remove = el("button", "remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Bỏ role ${role.name}`);
      remove.addEventListener("click", () => {
        permDraft[key].delete(role.id);
        renderPerms();
      });
      chip.append(remove);
    }
    return chip;
  }
  let pickerFocus = null;
  function rolePicker(key, label) {
    const box = el("div", "role-picker");
    const input = el("input", "picker");
    input.type = "search";
    input.placeholder = "＋ Tìm role để thêm…";
    input.autocomplete = "off";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-label", `Thêm role cho quyền ${label}`);
    const list = el("ul", "role-options");
    list.setAttribute("role", "listbox");
    list.hidden = true;
    box.append(input, list);
    let options = [],
      active = 0;
    const choose = (role) => {
      permDraft[key].add(role.id);
      pickerFocus = key;
      renderPerms();
    };
    const highlight = (index) => {
      active = Math.max(0, Math.min(options.length - 1, index));
      [...list.children].forEach((item, i) => {
        item.classList.toggle("active", i === active);
        item.setAttribute("aria-selected", String(i === active));
        if (i === active) item.scrollIntoView({ block: "nearest" });
      });
    };
    const open = () => {
      const query = fold(input.value.trim());
      options = perms.roles.filter(
        (role) =>
          !permDraft[key].has(role.id) && fold(role.name).includes(query),
      );
      list.replaceChildren();
      if (!options.length)
        list.append(
          el(
            "li",
            "role-empty",
            perms.roles.every((role) => permDraft[key].has(role.id))
              ? "Đã thêm mọi role."
              : "Không có role nào khớp.",
          ),
        );
      options.forEach((role, index) => {
        const item = el("li", "role-option");
        item.setAttribute("role", "option");
        paintRole(item, role);
        item.append(el("span", "dot"), el("span", "role-name", role.name));
        if (role.administrator)
          item.append(el("span", "badge", "Administrator"));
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
        if (!list.hidden && options[active]) choose(options[active]);
      } else if (event.key === "Escape") {
        close();
        input.value = "";
      }
    });
    if (pickerFocus === key) queueMicrotask(() => input.focus());
    return box;
  }
  function renderPerms() {
    if (!perms) return;
    const list = $("perm-list");
    list.replaceChildren();
    const roles = new Map(perms.roles.map((role) => [role.id, role]));
    let group = null;
    for (const permission of perms.catalog) {
      if (permission.group !== group) {
        group = permission.group;
        list.append(el("h3", "perm-group", group));
      }
      const key = permission.key;
      const card = el("section", "perm" + (key === "admin" ? " admin" : ""));
      const head = el("div", "perm-head");
      head.append(el("div", "perm-title", permission.label));
      head.append(el("code", "perm-key", key));
      card.append(head);
      card.append(el("p", "muted", permission.description));
      const chips = el("div", "chips");
      const selected = [...permDraft[key]]
        .map((id) => roles.get(id))
        .filter(Boolean)
        .sort((a, b) => b.position - a.position);
      for (const role of selected)
        chips.append(roleChip(role, key, perms.canEdit));
      if (!selected.length)
        chips.append(
          el(
            "span",
            "muted",
            key === "admin"
              ? "Chưa cấp role nào — chỉ người có quyền Administrator."
              : "Chưa cấp role nào — chỉ nhóm admin dùng được.",
          ),
        );
      card.append(chips);
      if (perms.canEdit) card.append(rolePicker(key, permission.label));
      if (permChanged(key)) card.classList.add("changed");
      list.append(card);
    }
    pickerFocus = null;
    updateBars();
  }
  function permChanged(key) {
    const a = permDraft[key],
      b = permSaved[key];
    return a.size !== b.size || [...a].some((id) => !b.has(id));
  }
  function loadPerms(view) {
    perms = view;
    permSaved = {};
    permDraft = {};
    for (const { key } of view.catalog) {
      permSaved[key] = new Set(view.grants[key] || []);
      permDraft[key] = new Set(permSaved[key]);
    }
    $("perm-readonly").hidden = view.canEdit;
    $("perm-missing").hidden = !view.missingRoles;
    $("perm-missing").textContent = view.missingRoles
      ? `${view.missingRoles} role đã cấp quyền không còn trong server (đã xóa hoặc thành role của bot); lần lưu kế tiếp sẽ bỏ chúng.`
      : "";
    renderPerms();
  }
  async function showTab(name) {
    tab = name;
    for (const button of document.querySelectorAll("[data-tab]")) {
      const active = button.dataset.tab === name;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    $("panel").hidden = name !== "channels";
    $("perm-panel").hidden = name !== "perms";
    if (name === "perms" && !perms) {
      try {
        loadPerms(await api("/permissions"));
      } catch (error) {
        status(error.message, "error");
      }
    }
    updateBars();
  }
  function tickSession() {
    if (!expiresAt) return;
    const minutes = Math.max(0, Math.ceil((expiresAt - Date.now()) / 60000));
    $("session-info").textContent = minutes
      ? `Phiên quản trị còn khoảng ${minutes} phút`
      : "Phiên đã hết hạn — dùng /admin web để lấy link mới";
  }
  async function save() {
    const button = $("save");
    button.disabled = true;
    try {
      if (tab === "perms") {
        const grants = {};
        for (const key of Object.keys(permDraft))
          grants[key] = [...permDraft[key]];
        loadPerms(
          await api("/permissions", {
            method: "POST",
            body: JSON.stringify({ grants }),
          }),
        );
        status("✅ Đã lưu phân quyền. Áp dụng ngay cho mọi lệnh.", "ok");
        return;
      }
      const view = await api("/channels", {
        method: "POST",
        body: JSON.stringify({ blocked: [...draft] }),
      });
      load(view);
      status("✅ Đã lưu. Bot áp dụng ngay, không cần khởi động lại.", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }
  async function start() {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
    if (ticket) history.replaceState(null, "", location.pathname);
    try {
      if (ticket)
        await api("/login", {
          method: "POST",
          body: JSON.stringify({ ticket }),
        });
      load(await api("/channels"));
      status("");
    } catch (error) {
      $("session-info").textContent = "Chưa đăng nhập";
      status(error.message, "error");
    }
  }

  $("search").addEventListener("input", render);
  for (const chip of document.querySelectorAll("[data-filter]"))
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter;
      for (const other of document.querySelectorAll("[data-filter]"))
        other.classList.toggle("active", other === chip);
      render();
    });
  $("reset").addEventListener("click", () => {
    if (tab === "perms") {
      for (const key of Object.keys(permSaved))
        permDraft[key] = new Set(permSaved[key]);
      renderPerms();
      return;
    }
    draft = new Set(saved);
    render();
  });
  for (const button of document.querySelectorAll("[data-tab]"))
    button.addEventListener("click", () => showTab(button.dataset.tab));
  $("save").addEventListener("click", save);
  $("logout").addEventListener("click", async () => {
    await api("/logout", { method: "POST", body: "{}" }).catch(() => {});
    data = null;
    perms = null;
    $("panel").hidden = true;
    $("perm-panel").hidden = true;
    $("tabs").hidden = true;
    $("savebar").hidden = true;
    $("logout").hidden = true;
    $("session-info").textContent = "Đã đăng xuất";
    status("Đã đăng xuất. Dùng /admin web trong Discord để mở lại.");
  });
  window.addEventListener("beforeunload", (event) => {
    if ((data && changedCount()) || (perms && permChangedCount()))
      event.preventDefault();
  });
  setInterval(tickSession, 30_000);
  start();
})();
