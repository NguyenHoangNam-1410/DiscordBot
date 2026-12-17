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
  function updateBars() {
    const count = changedCount();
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
    $("panel").hidden = false;
    $("logout").hidden = false;
    tickSession();
    render();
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
    draft = new Set(saved);
    render();
  });
  $("save").addEventListener("click", save);
  $("logout").addEventListener("click", async () => {
    await api("/logout", { method: "POST", body: "{}" }).catch(() => {});
    data = null;
    $("panel").hidden = true;
    $("savebar").hidden = true;
    $("logout").hidden = true;
    $("session-info").textContent = "Đã đăng xuất";
    status("Đã đăng xuất. Dùng /admin web trong Discord để mở lại.");
  });
  window.addEventListener("beforeunload", (event) => {
    if (data && changedCount()) event.preventDefault();
  });
  setInterval(tickSession, 30_000);
  start();
})();
