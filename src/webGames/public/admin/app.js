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
    const count =
      tab === "perms"
        ? permChangedCount()
        : tab === "mod"
          ? modChangedCount()
          : tab === "logs"
            ? logChangedCount()
            : changedCount();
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
      ? `${view.missing.length} kênh đã bị xóa, sẽ bỏ khi lưu.`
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
  function roleChip(role, key, editable, onRemove) {
    const chip = el("span", "role-chip");
    paintRole(chip, role);
    chip.append(el("span", "dot"), el("span", "role-name", role.name));
    if (editable) {
      const remove = el("button", "remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Bỏ role ${role.name}`);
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
  let pickerFocus = null;
  // options: { roles, taken(role), onChoose(role), placeholder, emptyAll }
  function rolePicker(key, label, options = null) {
    const roles = options?.roles || perms.roles;
    const taken = options?.taken || ((role) => permDraft[key].has(role.id));
    const box = el("div", "role-picker");
    const input = el("input", "picker");
    input.type = "search";
    input.placeholder = options?.placeholder || "＋ Tìm role để thêm…";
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
    box.append(input, list);
    let matches = [],
      active = 0;
    const choose = (role) => {
      pickerFocus = key;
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
      const query = fold(input.value.trim());
      matches = roles.filter(
        (role) => !taken(role) && fold(role.name).includes(query),
      );
      list.replaceChildren();
      if (!matches.length)
        list.append(
          el(
            "li",
            "role-empty",
            roles.every(taken)
              ? options?.emptyAll || "Đã thêm mọi role."
              : "Không có role nào khớp.",
          ),
        );
      matches.forEach((role, index) => {
        const item = el("li", "role-option");
        item.setAttribute("role", "option");
        paintRole(item, role);
        item.append(el("span", "dot"), el("span", "role-name", role.name));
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
        chips.append(el("span", "muted", "Chưa cấp role nào."));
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
      ? `${view.missingRoles} role đã bị xóa, sẽ bỏ khi lưu.`
      : "";
    renderPerms();
  }
  let mod = null,
    modSaved = null,
    modDraft = null;
  const modChangedCount = () => (mod && modDraft !== modSaved ? 1 : 0);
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
          placeholder: role ? "Tìm role khác…" : "＋ Tìm role để chọn…",
          emptyAll: "Không còn role nào dùng được.",
        }),
      );
    if (modChanged()) card.classList.add("changed");
    body.append(card);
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
    const chips = el("div", "chips");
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
        name: "📁 " + category.name,
        color: null,
      })),
      ...logs.channels.map((channel) => ({
        id: channel.id,
        name: (channel.kind === "voice" ? "🔊 " : "#") + channel.name,
        color: null,
      })),
    ];
    card.append(
      ignoreEditor(
        "ignoredChannels",
        "Kênh bị bỏ qua",
        channels,
        "＋ Tìm kênh hoặc danh mục…",
      ),
    );
    card.append(
      ignoreEditor(
        "ignoredRoles",
        "Role bị bỏ qua",
        logs.roles,
        "＋ Tìm role…",
      ),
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
    $("mod-readonly").hidden = view.canEdit;
    renderMod();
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
    $("mod-panel").hidden = name !== "mod";
    $("log-panel").hidden = name !== "logs";
    if (name === "logs" && !logs) {
      try {
        loadLogs(await api("/logs"));
      } catch (error) {
        status(error.message, "error");
      }
    }
    if (name === "mod" && !mod) {
      try {
        loadMod(await api("/moderation"));
      } catch (error) {
        status(error.message, "error");
      }
    }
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
      if (tab === "logs") {
        loadLogs(
          await api("/logs", {
            method: "POST",
            body: JSON.stringify({ config: logDraft }),
          }),
        );
        status("✅ Đã lưu cấu hình nhật ký. Áp dụng ngay.", "ok");
        return;
      }
      if (tab === "mod") {
        loadMod(
          await api("/moderation", {
            method: "POST",
            body: JSON.stringify({ muteRoleId: modDraft }),
          }),
        );
        status("✅ Đã lưu cấu hình kiểm duyệt.", "ok");
        return;
      }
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
    if (tab === "logs") {
      logDraft = JSON.parse(logSaved);
      renderLogs();
      return;
    }
    if (tab === "mod") {
      modDraft = modSaved;
      renderMod();
      return;
    }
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
    $("mod-panel").hidden = true;
    $("log-panel").hidden = true;
    mod = null;
    logs = null;
    $("tabs").hidden = true;
    $("savebar").hidden = true;
    $("logout").hidden = true;
    $("session-info").textContent = "Đã đăng xuất";
    status("Đã đăng xuất. Dùng /admin web trong Discord để mở lại.");
  });
  window.addEventListener("beforeunload", (event) => {
    if (
      (data && changedCount()) ||
      (perms && permChangedCount()) ||
      modChangedCount() ||
      logChangedCount()
    )
      event.preventDefault();
  });
  setInterval(tickSession, 30_000);
  start();
})();
