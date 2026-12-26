"use strict";

// Khung Phiên bản màu role trong trang Booster: lưu bản, xem khác biệt, áp lại.
// booster.js gọi window.AdminRoleColors(kit).
window.AdminRoleColors = (kit) => {
  const { el, api, status, ask, iconButton, ui } = kit;
  const KINDS = {
    auto: "Tự lưu",
    manual: "Lưu tay",
    before: "Trước khi áp lại",
  };
  const FEW = 5;
  let data = null;
  let open = null; // { id, rows, missing, picked }
  let all = false;
  let note = "";
  let busy = false;
  let timer = null;
  const host = el("div");
  host.id = "role-colors";

  const number = (value) => value.toLocaleString("vi-VN");
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  function button(text, cls, onClick) {
    const node = el("button", cls, text);
    node.type = "button";
    node.disabled = busy || Boolean(data?.job);
    node.addEventListener("click", onClick);
    return node;
  }
  const hex = (value) => "#" + value.toString(16).padStart(6, "0");
  function swatch(colors) {
    const used = colors.filter((color) => color != null).map(hex);
    const node = el("span", "rc-swatch");
    // 0 là "không màu" của Discord.
    const none = colors[0] === 0 && colors[1] == null;
    if (none) node.classList.add("rc-none");
    else
      node.style.background =
        used.length > 1
          ? `linear-gradient(90deg, ${used.join(", ")})`
          : used[0];
    node.title = none
      ? "Không màu"
      : colors[2] != null
        ? "Holographic"
        : used.join(" → ");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", node.title);
    return node;
  }

  function poll() {
    clearTimeout(timer);
    if (!data?.job) return;
    timer = setTimeout(async () => {
      if (!host.isConnected) return;
      await load();
      if (data && !data.job && data.last)
        status(
          `Đã áp lại màu ${number(data.last.applied)} role` +
            (data.last.failed ? `, ${number(data.last.failed)} role lỗi` : ""),
          data.last.failed ? "error" : "ok",
        );
    }, 1500);
  }
  async function load() {
    try {
      data = await api("/booster/colors");
      if (open) await show(open.id, true);
    } catch (error) {
      open = null;
      status(error.message, "error");
    }
    draw();
    poll();
  }
  async function send(payload, done) {
    if (busy) return;
    busy = true;
    draw();
    try {
      data = await api("/booster/colors", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (done) status(done, "ok");
      return true;
    } catch (error) {
      status(error.message, "error");
      return false;
    } finally {
      busy = false;
      draw();
      poll();
    }
  }
  async function show(id, keep = false) {
    const next = await api("/booster/colors/" + id);
    const usable = next.rows.filter((row) => !row.problem).map((row) => row.id);
    open = {
      id,
      ...next,
      picked: new Set(
        keep && open?.id === id
          ? usable.filter((role) => open.picked.has(role))
          : usable,
      ),
    };
  }
  async function toggle(id) {
    if (open?.id === id) open = null;
    else
      try {
        await show(id);
      } catch (error) {
        status(error.message, "error");
      }
    draw();
    host.querySelector(`[data-version="${id}"]`)?.focus();
  }

  function diffRow(row) {
    const line = el("li", "rc-role");
    const label = el("label", "bo-toggle");
    const box = el("input");
    box.type = "checkbox";
    box.disabled = Boolean(row.problem) || busy || Boolean(data.job);
    box.checked = open.picked.has(row.id);
    box.addEventListener("change", () => {
      if (box.checked) open.picked.add(row.id);
      else open.picked.delete(row.id);
      const apply = host.querySelector(".rc-apply");
      apply.disabled = !open.picked.size;
      apply.textContent = applyText();
    });
    label.append(box, el("span", "rc-name", row.name));
    const change = el("span", "rc-change");
    change.append(
      swatch(row.now),
      window.AdminIcon("arrow-right"),
      swatch(row.then),
    );
    line.append(label, change);
    if (row.problem) line.append(el("span", "bo-warn rc-why", row.problem));
    return line;
  }
  const applyText = () => `Áp lại ${number(open.picked.size)} role`;
  function details() {
    const box = el("div", "rc-details");
    if (open.missing)
      box.append(
        el(
          "p",
          "bo-hint",
          `${number(open.missing)} role trong bản này đã bị xóa khỏi server.`,
        ),
      );
    if (!open.rows.length) {
      box.append(ui.empty("Màu hiện tại giống bản này."));
      return box;
    }
    const list = el("ul", "rc-roles");
    list.append(...open.rows.map(diffRow));
    const apply = button(applyText(), "primary small rc-apply", async () => {
      if (
        !(await ask(`${applyText()} về màu của bản này?`, {
          note: "Màu hiện tại được lưu thành một phiên bản riêng để bạn quay lại được.",
          ok: "Áp lại",
        }))
      )
        return;
      if (
        await send({ action: "restore", id: open.id, roles: [...open.picked] })
      ) {
        open = null;
        draw();
      }
    });
    apply.disabled ||= !open.picked.size;
    box.append(el("p", "bo-hint", "Màu hiện tại → màu trong bản này"));
    box.append(list, apply);
    return box;
  }
  function versionRow(version) {
    const item = el("li", "rc-version");
    const head = el("div", "rc-head");
    const main = el("button", "rc-open");
    main.type = "button";
    main.dataset.version = version.id;
    main.setAttribute("aria-expanded", String(open?.id === version.id));
    main.addEventListener("click", () => toggle(version.id));
    const title = el("span", "rc-title");
    title.append(
      window.AdminIcon(
        open?.id === version.id ? "chevron-down" : "chevron-right",
      ),
      el("strong", "", timeOf(version.at)),
      el("span", "mo-kind", KINDS[version.kind] || version.kind),
    );
    if (version.id === data.snapshotId)
      title.append(el("span", "gc-badge", "Chờ áp lại"));
    main.append(
      title,
      el(
        "span",
        "mo-note",
        [
          version.note,
          version.by && `bởi ${version.by}`,
          `${number(version.enhanced)} role gradient/holographic`,
          version.changed
            ? `${number(version.changed)} role khác màu hiện tại`
            : "giống màu hiện tại",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    head.append(main);
    if (version.id !== data.snapshotId) {
      const remove = iconButton(
        "trash-2",
        "Xóa phiên bản",
        async () => {
          if (
            await ask(`Xóa phiên bản lúc ${timeOf(version.at)}?`, {
              note: "Màu role trên server không đổi.",
              ok: "Xóa",
              danger: true,
            })
          ) {
            if (open?.id === version.id) open = null;
            send({ action: "delete", id: version.id }, "Đã xóa phiên bản");
          }
        },
        { label: `Xóa phiên bản lúc ${timeOf(version.at)}`, danger: true },
      );
      remove.disabled = busy || Boolean(data.job);
      head.append(remove);
    }
    item.append(head);
    if (open?.id === version.id) item.append(details());
    return item;
  }
  function draw() {
    host.replaceChildren();
    if (!data) return;
    const card = ui.card(
      "Phiên bản màu role",
      "Bot tự lưu mỗi khi màu role thay đổi lúc server còn ưu đãi màu nâng cao (gradient, holographic), giữ 40 bản gần nhất.",
    );
    if (data.lostAt)
      card.append(
        el(
          "div",
          "warn",
          `Server mất ưu đãi màu nâng cao từ ${timeOf(data.lostAt)}. ` +
            (data.auto
              ? `${number(data.pending)} role sẽ được áp lại màu khi có lại ưu đãi.`
              : `${number(data.pending)} role mất màu nâng cao, tự áp lại đang tắt.`),
        ),
      );
    if (data.job)
      card.append(
        el(
          "p",
          "bo-hint",
          `Đang áp màu ${number(data.job.done)}/${number(data.job.total)} role…`,
        ),
      );
    const auto = el("label", "bo-toggle");
    const box = el("input");
    box.type = "checkbox";
    box.checked = data.auto;
    box.disabled = busy;
    box.addEventListener("change", () =>
      send({ action: "auto", on: box.checked }, "Đã lưu thành công"),
    );
    auto.append(box, el("span", "", "Tự áp lại màu khi có lại ưu đãi"));
    const form = el("form", "rc-save");
    const input = el("input", "st-select rc-note");
    input.placeholder = "Ghi chú (không bắt buộc)";
    input.maxLength = data.noteMax;
    input.value = note;
    input.setAttribute("aria-label", "Ghi chú cho phiên bản");
    input.addEventListener("input", () => (note = input.value));
    const submit = button("Lưu phiên bản", "ghost small", () => {});
    submit.type = "submit";
    form.append(input, submit);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (await send({ action: "save", note }, "Đã lưu thành công")) {
        note = "";
        draw();
      }
    });
    card.append(auto, form);
    if (!data.versions.length) card.append(ui.empty("Chưa có phiên bản nào."));
    else {
      const list = el("ul", "rc-list");
      const shown = all ? data.versions : data.versions.slice(0, FEW);
      list.append(...shown.map(versionRow));
      card.append(list);
      if (shown.length < data.versions.length)
        card.append(
          button(
            `Xem thêm ${number(data.versions.length - shown.length)} bản`,
            "ghost small",
            () => {
              all = true;
              draw();
            },
          ),
        );
    }
    host.append(card);
  }
  return {
    host,
    load,
    reset() {
      clearTimeout(timer);
      data = open = null;
      all = false;
      note = "";
      host.replaceChildren();
    },
  };
};
