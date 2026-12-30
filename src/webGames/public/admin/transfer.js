"use strict";

// Trang Xuất / nhập cấu hình. app.js gọi window.AdminTransfer(kit).
window.AdminTransfer = (kit) => {
  const { $, el, api, status, ask, ui, rolePicker, roleChip } = kit;
  const icon = window.AdminIcon;
  const MAX_FILE = 1_000_000;
  const KIND_ICONS = { text: "text", voice: "voice", category: "category" };
  let data = null;
  let picked = null; // mục sẽ xuất
  let source = null; // { file } hoặc { snapshotId } đang xem trước
  let view = null; // bản xem trước
  let choices = {}; // role/kênh người dùng tự ghép, "" = bỏ qua
  let toggled = new Map(); // mục người dùng tự bật/tắt khi nhập
  let report = null; // kết quả lần áp dụng vừa xong
  let busy = false;

  function button(text, cls, onClick, name = null) {
    const node = el("button", cls, name ? [icon(name), text] : text);
    node.type = "button";
    node.disabled = busy;
    node.addEventListener("click", onClick);
    return node;
  }
  function check(text, checked, onChange, disabled = false) {
    const row = el("label", "tf-check");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.disabled = busy || disabled;
    input.addEventListener("change", () => onChange(input.checked));
    row.append(input, el("span", "", text));
    return row;
  }
  const timeOf = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      dateStyle: "short",
      timeStyle: "short",
    });
  async function run(job) {
    if (busy) return;
    busy = true;
    render();
    try {
      await job();
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }

  // ---- Trang chính -------------------------------------------------------------------
  function exportCard() {
    const box = ui.card(
      "Xuất cấu hình",
      "Tải về một file để cất giữ hoặc mang sang server khác. File không có khóa API, điểm hay dữ liệu thành viên.",
    );
    const grid = el("div", "tf-grid");
    for (const { key, label } of data.sections)
      grid.append(
        check(label, picked.has(key), (on) => {
          on ? picked.add(key) : picked.delete(key);
          render();
        }),
      );
    const all = picked.size === data.sections.length;
    const actions = el("div", "ga-actions");
    // Link tải thật để trình duyệt tự lưu file.
    const save = el("a", "primary tf-link", [icon("download"), "Tải file"]);
    if (picked.size) {
      save.href = "/api/admin/transfer/export?sections=" + [...picked].join();
      save.setAttribute("download", "");
    } else save.setAttribute("aria-disabled", "true");
    actions.append(
      save,
      button(all ? "Bỏ chọn hết" : "Chọn hết", "ghost", () => {
        picked = new Set(all ? [] : data.sections.map((item) => item.key));
        render();
      }),
    );
    box.append(grid, actions);
    return box;
  }
  async function readFile(file) {
    if (file.size > MAX_FILE) throw new Error("File quá lớn (tối đa 1 MB).");
    let content = null;
    try {
      content = JSON.parse(await file.text());
    } catch {
      throw new Error("Không đọc được file. Hãy chọn file .json đã xuất.");
    }
    await open({ file: content });
  }
  function importCard() {
    const box = ui.card(
      "Nhập cấu hình",
      "Chọn file đã xuất để xem trước. Chưa có gì thay đổi cho tới khi bạn bấm Áp dụng.",
    );
    const input = el("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.hidden = true;
    input.addEventListener("change", () => {
      const [file] = input.files;
      if (file) run(() => readFile(file));
    });
    const actions = el("div", "ga-actions");
    actions.append(
      button("Chọn file", "primary", () => input.click(), "upload"),
      input,
    );
    box.append(actions);
    return box;
  }
  function backupCard() {
    const box = ui.card(
      "Bản sao lưu",
      `Bot tự lưu cấu hình cũ trước mỗi lần nhập, giữ ${data.keep} bản gần nhất.`,
    );
    if (!data.snapshots.length) {
      box.append(ui.empty("Chưa có bản nào."));
      return box;
    }
    const list = el("ul", "au-list");
    for (const row of data.snapshots) {
      const item = el("li", "au-row");
      const main = el("div", "au-main");
      const labels = row.labels.slice(0, 3).join(", ");
      const rest = row.labels.length - 3;
      main.append(
        el("p", "au-title", `#${row.id} · ${row.source}`),
        el(
          "span",
          "au-meta",
          `${timeOf(row.at)} · ${row.person?.name || "Không rõ"} · ${labels}${rest > 0 ? ` và ${rest} mục khác` : ""}`,
        ),
      );
      const restore = button(
        "Xem và khôi phục",
        "ghost small",
        () => run(() => open({ snapshotId: row.id })),
        "rotate-ccw",
      );
      restore.setAttribute("aria-label", `Xem và khôi phục bản #${row.id}`);
      item.append(main, restore);
      list.append(item);
    }
    box.append(list);
    return box;
  }
  function reportCard() {
    const failed = report.filter((item) => item.error);
    const box = el(
      "div",
      failed.length ? "warn tf-report" : "tf-report st-card",
    );
    const done = report.length - failed.length;
    box.append(
      el(
        "strong",
        "",
        failed.length
          ? `Đã áp dụng ${done}/${report.length} mục.`
          : `Đã áp dụng ${done} mục.`,
      ),
    );
    const list = el("ul", "tf-notes");
    for (const item of report) {
      if (item.error)
        list.append(el("li", "", `${item.label} chưa đổi: ${item.error}`));
      for (const text of item.warnings)
        list.append(el("li", "", `${item.label}: ${text}`));
    }
    if (list.children.length) box.append(list);
    return box;
  }
  function main(body) {
    const intro = el("div", "intro");
    intro.append(
      el("h2", "", "Xuất / nhập cấu hình"),
      el(
        "p",
        "muted",
        "Sao lưu cấu hình bot hoặc dùng lại cho server khác. Tin bot đã đăng không nằm trong file.",
      ),
    );
    body.append(intro);
    if (report) body.append(reportCard());
    const pair = el("div", "tf-pair");
    pair.append(exportCard(), importCard());
    body.append(pair, backupCard());
  }

  // ---- Xem trước ----------------------------------------------------------------------
  async function load() {
    view = await api("/transfer/preview", {
      method: "POST",
      body: JSON.stringify({ ...source, choices }),
    });
  }
  async function open(next) {
    const old = [source, choices];
    source = next;
    choices = {};
    try {
      await load();
    } catch (error) {
      [source, choices] = old;
      throw error;
    }
    toggled = new Map();
    report = null;
    status("");
    scrollTo(0, 0);
  }
  function close() {
    source = view = null;
    choices = {};
    render();
  }
  const usable = (item) => !item.error && item.changes.length > 0;
  const chosen = (item) =>
    usable(item) &&
    (toggled.get(item.key) ?? (view.restoring || !item.careful));
  const looks = (kind, item) => ({
    ...item,
    note: "",
    ...(kind === "role" ? {} : { icon: icon.channel(KIND_ICONS[kind]) }),
  });
  const nounOf = (kind) =>
    ({ role: "role", category: "danh mục" })[kind] || "kênh";
  function refRow(id, ref) {
    const row = el("li", "tf-ref");
    const from = el("div", "tf-from");
    from.append(roleChip(looks(ref.kind, { name: ref.name }), "", false));
    const used = view.sections
      .filter((item) => item.refs.includes(id))
      .map((item) => item.label);
    from.append(
      el(
        "span",
        "au-meta",
        (ref.parent ? `trong ${ref.parent} · ` : "") + used.join(", "),
      ),
    );
    const target = el("div", "tf-target");
    const choose = (value) => {
      choices[id] = value;
      run(load);
    };
    const found =
      ref.match && view.options[ref.kind].find((item) => item.id === ref.match);
    if (found)
      target.append(
        roleChip(looks(ref.kind, found), "", !busy, () => choose("")),
      );
    else {
      const noun = nounOf(ref.kind);
      target.append(
        rolePicker("tf-" + id, ref.name, {
          roles: view.options[ref.kind].map((item) => ({
            ...looks(ref.kind, item),
            note: item.parent || "",
          })),
          taken: () => false,
          onChoose: (item) => choose(item.id),
          placeholder:
            ref.status === "many"
              ? `Nhiều ${noun} trùng tên, chọn một…`
              : ref.status === "skip"
                ? `Đang bỏ qua, chọn ${noun}…`
                : `Không thấy, chọn ${noun}…`,
          ariaLabel: `Ghép ${noun} ${ref.name}`,
          emptyAll: `Server chưa có ${noun} nào.`,
          refocus: false,
        }),
      );
    }
    row.append(from, icon("arrow-right"), target);
    return row;
  }
  let matchedOpen = false;
  function refsCard() {
    const ids = new Set(
      view.sections.filter((item) => !item.error).flatMap((item) => item.refs),
    );
    const rows = [...ids]
      .map((id) => [id, view.refs[id]])
      .filter(([, ref]) => ref.status !== "same");
    if (!rows.length) return null;
    const missing = rows.filter(([, ref]) => !ref.match);
    const matched = rows.filter(([, ref]) => ref.match);
    const box = ui.card(
      "Ghép role và kênh",
      missing.length
        ? `Còn ${missing.length} mục chưa ghép. Để trống thì bot bỏ qua mục đó.`
        : "Bot đã ghép hết theo tên. Mở ra để kiểm tra lại.",
    );
    const listOf = (items) => {
      const list = el("ul", "tf-refs");
      list.append(...items.map(([id, ref]) => refRow(id, ref)));
      return list;
    };
    if (missing.length) box.append(listOf(missing));
    if (matched.length) {
      const more = el("details", "au-more");
      more.open = matchedOpen;
      more.addEventListener("toggle", () => (matchedOpen = more.open));
      more.append(
        el("summary", "", `${matched.length} mục đã ghép`),
        listOf(matched),
      );
      box.append(more);
    }
    return box;
  }
  const opened = new Set();
  function sectionRow(item) {
    const row = el("li", "tf-section");
    row.append(
      check(
        item.label,
        chosen(item),
        (on) => {
          toggled.set(item.key, on);
          render();
        },
        !usable(item),
      ),
    );
    if (item.error) row.append(el("p", "tf-error", item.error));
    else if (!item.changes.length)
      row.append(el("p", "au-meta", "Giống cấu hình đang dùng."));
    if (item.careful && usable(item) && !view.restoring)
      row.append(
        el(
          "p",
          "tf-error",
          "Mục này trao quyền cho role. Xem kỹ thay đổi trước khi chọn.",
        ),
      );
    if (item.notes.length) {
      const notes = el("ul", "tf-notes");
      notes.append(...item.notes.map((text) => el("li", "", text)));
      row.append(notes);
    }
    if (item.changes.length) {
      const more = el("details", "au-more");
      more.open = opened.has(item.key);
      more.addEventListener("toggle", () =>
        more.open ? opened.add(item.key) : opened.delete(item.key),
      );
      const list = el("ul", "au-changes");
      list.append(...item.changes.map(ui.changeRow));
      more.append(el("summary", "", `${item.changes.length} thay đổi`), list);
      row.append(more);
    }
    return row;
  }
  async function apply() {
    const items = view.sections.filter(chosen);
    if (!items.length || busy) return;
    const word = view.restoring ? "Khôi phục" : "Áp dụng";
    // Các trang khác phải tải lại cấu hình mới nên bản sửa dở ở đó sẽ mất.
    const loses = kit.unsaved();
    const ok = await ask(`${word} ${items.length} mục?`, {
      note:
        "Cấu hình hiện tại được lưu vào Bản sao lưu trước khi đổi." +
        (loses ? " Thay đổi chưa lưu ở các trang khác sẽ mất." : ""),
      ok: word,
      danger: loses,
    });
    if (!ok) return;
    await run(async () => {
      try {
        const result = await api("/transfer/apply", {
          method: "POST",
          body: JSON.stringify({
            ...source,
            choices,
            sections: Object.fromEntries(
              items.map((item) => [item.key, item.stamp]),
            ),
          }),
        });
        const keep = picked;
        kit.forgetPages(); // gọi cả reset() của trang này
        picked = keep;
        report = result.results;
      } catch (error) {
        // Có người vừa đổi cấu hình: tải lại bản xem trước rồi mới báo.
        await load().catch(() => {});
        throw error;
      }
      source = view = null;
      choices = {};
      data = await api("/transfer");
      const failed = report.some((item) => item.error);
      status(
        failed ? "Có mục chưa áp dụng được." : "Đã áp dụng cấu hình.",
        failed ? "error" : "ok",
      );
      scrollTo(0, 0);
    });
  }
  function previewPage(body) {
    const head = el("div", "ga-head");
    head.append(
      button("Quay lại", "ghost small", close, "arrow-left"),
      el(
        "h2",
        "",
        view.restoring ? `Khôi phục ${view.name}` : "Xem trước khi nhập",
      ),
    );
    body.append(head);
    if (!view.restoring)
      body.append(
        el(
          "p",
          "muted",
          [
            `Từ ${view.name}${view.sameGuild ? " (server này)" : ""}`,
            view.exportedAt && `xuất lúc ${timeOf(view.exportedAt)}`,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
    const refs = refsCard();
    if (refs) body.append(refs);
    const box = ui.card("Mục sẽ thay đổi");
    const list = el("ul", "tf-sections");
    // Mục giống hệt đang dùng gom vào một dòng, trừ khi có điều cần báo.
    const same = view.sections.filter(
      (item) => !item.error && !item.changes.length && !item.notes.length,
    );
    list.append(
      ...view.sections.filter((item) => !same.includes(item)).map(sectionRow),
    );
    if (same.length)
      list.append(
        el(
          "li",
          "tf-section au-meta",
          `Giống cấu hình đang dùng: ${same.map((item) => item.label).join(", ")}.`,
        ),
      );
    const count = view.sections.filter(chosen).length;
    const actions = el("div", "ga-actions");
    const save = button(
      `${view.restoring ? "Khôi phục" : "Áp dụng"} ${count} mục`,
      "primary",
      apply,
    );
    save.id = "tf-apply";
    save.disabled = busy || !count;
    if (busy) save.setAttribute("aria-busy", "true");
    actions.append(save, button("Hủy", "ghost", close));
    box.append(list, actions);
    body.append(box);
  }
  function render() {
    const body = $("transfer-body");
    body.replaceChildren();
    if (!data) return body.append(el("h2", "", "Xuất / nhập cấu hình"));
    if (view) previewPage(body);
    else main(body);
  }
  return {
    async show() {
      if (view) return render(); // đang xem trước thì giữ nguyên
      try {
        data = await api("/transfer");
        picked ||= new Set(data.sections.map((item) => item.key));
        kit.setGuild?.(data.guild);
      } catch (error) {
        status(error.message, "error");
      }
      render();
    },
    reset() {
      data = picked = source = view = report = null;
      choices = {};
    },
  };
};
