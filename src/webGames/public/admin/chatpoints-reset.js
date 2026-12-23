"use strict";

// Thẻ Reset và khôi phục ở tab Thành viên của trang Điểm chat. Mỗi lần reset hay khôi phục,
// bot lưu lại bảng điểm ngay trước đó. chatpoints.js gọi window.AdminPointsReset(ctx).
window.AdminPointsReset = (ctx) => {
  const { el, api, status, ui, compose, button, number, time, iconButton } =
    ctx;
  const { field } = compose;
  let list = null;

  async function load() {
    try {
      list = (await api("/chat-points/snapshots")).rows;
    } catch (error) {
      status(error.message, "error");
    }
    if (ctx.view() === "members") ctx.render();
  }
  const line = (text, className = "") => el("p", className, text);
  const adminOf = (row) => row.admin || row.adminId;
  const KINDS = { reset: "Trước khi reset", restore: "Trước khi khôi phục" };

  function card() {
    const box = ui.card(
      "Reset và khôi phục",
      "Reset đưa điểm của cả server về 0. Bot lưu lại bảng điểm ngay trước đó để đối soát hoặc khôi phục.",
    );
    const { summary } = ctx.data();
    const open = button(
      "Reset điểm cả server",
      "ghost danger",
      openReset,
      !summary.people,
    );
    box.append(open);
    if (!list) return box;
    if (!list.length) {
      box.append(ui.empty("Chưa có bản lưu nào."));
      return box;
    }
    const items = el("ul", "cp-history");
    for (const row of list) {
      const item = el("li", "cp-snapshot");
      const text = el("div");
      const title = el("div", "cp-history-head");
      title.append(
        el("strong", "", `#${row.id} · ${KINDS[row.kind]}`),
        el(
          "span",
          "muted",
          `${number(row.people)} người · ${number(row.total)} điểm`,
        ),
      );
      text.append(
        title,
        line(
          [
            time(row.at),
            `bởi ${adminOf(row)}`,
            ...(row.restoredAt ? [`đã khôi phục ${time(row.restoredAt)}`] : []),
          ].join(" · "),
          "muted small-note",
        ),
        line(row.note, "cp-note"),
      );
      item.append(
        text,
        iconButton("eye", "Xem và khôi phục", () => openSnapshot(row.id), {
          label: `Xem bản lưu #${row.id}`,
        }),
      );
      items.append(item);
    }
    box.append(items);
    return box;
  }

  // Ô lý do bắt buộc và nút gửi; send(note) trả về lời báo khi xong.
  function reasonForm({ body, foot, close, dialog }, options) {
    const { limits } = ctx.data();
    const note = el("input", "ga-input");
    note.setAttribute("aria-label", "Lý do");
    note.placeholder = options.placeholder;
    const error = el("p", "gc-error");
    error.setAttribute("role", "alert");
    let sending = false;
    const update = () => {
      submit.disabled = sending || !note.value.trim();
    };
    async function send() {
      if (submit.disabled) return;
      sending = true;
      update();
      submit.setAttribute("aria-busy", "true");
      error.textContent = "";
      try {
        const done = await options.send(note.value);
        close();
        await ctx.reload();
        ctx.openView("members"); // tải lại bảng xếp hạng, lịch sử và bản lưu
        status(done, "ok");
      } catch (failed) {
        error.textContent = failed.message;
      } finally {
        sending = false;
        submit.removeAttribute("aria-busy");
        update();
      }
    }
    const submit = button(options.label, options.className, send);
    note.addEventListener("input", update);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target === note) send();
    });
    body.append(
      field(
        "Lý do",
        compose.counted(note, limits.note, { value: "", onInput() {} }),
        "Bắt buộc. Lưu cùng bản lưu và lịch sử điều chỉnh.",
      ),
      error,
    );
    foot.append(button("Hủy", "ghost", close), submit);
    update();
    return note;
  }

  function openReset() {
    const { summary, config } = ctx.data();
    const box = ctx.openDialog("Reset điểm cả server", "cp-small-dialog");
    box.body.append(
      line(
        `${number(summary.people)} người sẽ về 0 điểm, tổng cộng ${number(summary.total)} điểm, gồm cả điểm voice, điểm nhập từ Tatsu và phần admin cộng/trừ.`,
        "warn",
      ),
      line(
        "Role đã nhận vẫn giữ. " +
          (config.mode === "off"
            ? "Đang tắt cộng điểm."
            : "Thành viên được cộng điểm lại từ 0 ngay sau khi reset."),
      ),
    );
    reasonForm(box, {
      placeholder: "Ví dụ: bắt đầu mùa mới",
      label: "Reset điểm",
      className: "ghost danger",
      async send(note) {
        const { result } = await api("/chat-points/reset", {
          method: "POST",
          body: JSON.stringify({ note }),
        });
        return `Đã reset điểm của ${number(result.people)} người. Bảng điểm cũ nằm ở bản lưu #${result.id}.`;
      },
    }).focus();
  }

  async function openSnapshot(id) {
    const box = ctx.openDialog(`Bản lưu #${id}`, "cp-snapshot-dialog");
    box.body.append(ui.empty("Đang tải…"));
    let saved;
    try {
      saved = await api("/chat-points/snapshots/" + id);
    } catch (error) {
      return box.body.replaceChildren(ui.empty(error.message));
    }
    const summary = saved.now;
    const { box: table, rows } = ctx.table([
      ["Thành viên"],
      ["Bản lưu", "cp-num"],
      ["Hiện tại", "cp-num"],
    ]);
    for (const row of saved.rows) {
      const tr = el("tr");
      const name = el("td");
      const person = el("span", "cp-person");
      person.append(
        ui.avatar(row.person || {}),
        el(
          "span",
          "cp-name" + (row.person ? "" : " muted"),
          row.person?.name || `Đã rời server · ${row.userId}`,
        ),
      );
      name.append(person);
      tr.append(
        name,
        el("td", "cp-num cp-total", number(row.total)),
        el("td", "cp-num muted", number(row.now)),
      );
      rows.append(tr);
    }
    const download = el("a", "", "Tải đủ danh sách (CSV)");
    download.href = `/api/admin/chat-points/snapshots/${id}/csv`;
    download.setAttribute("download", "");
    const foot = el("p", "small-note");
    foot.append(
      saved.people > saved.rows.length
        ? `${saved.rows.length} người nhiều điểm nhất. `
        : "",
      download,
    );
    box.body.replaceChildren(
      line(`${time(saved.at)} · bởi ${adminOf(saved)}`, "muted small-note"),
      line(`Lý do: ${saved.note}`, "cp-note"),
      ui.tiles([
        [
          "Người có điểm",
          number(saved.people),
          `Hiện tại ${number(summary.people)}`,
        ],
        ["Tổng điểm", number(saved.total), `Hiện tại ${number(summary.total)}`],
      ]),
      table,
      foot,
      el("h4", "", "Khôi phục"),
    );
    // Điểm có được sau lần reset này: mặc định giữ, cộng thêm vào bản lưu.
    let add = saved.canAdd && summary.total > 0;
    const effect = line("", "small-note");
    const explain = () => {
      effect.textContent = add
        ? `Tổng điểm sau khi khôi phục: ${number(saved.total + summary.total)}.`
        : summary.total
          ? `Bảng điểm trở về đúng như bản lưu. ${number(summary.total)} điểm hiện tại bị thay, nhưng cũng được lưu lại trước.`
          : "Bảng điểm trở về đúng như bản lưu.";
    };
    if (add)
      box.body.append(
        ctx.check(
          `Cộng thêm ${number(summary.total)} điểm có được sau khi reset`,
          true,
          false,
          (on) => {
            add = on;
            explain();
          },
        ),
      );
    explain();
    box.body.append(effect);
    reasonForm(box, {
      placeholder: "Ví dụ: reset nhầm",
      label: "Khôi phục bản này",
      className: "primary",
      async send(note) {
        const { result } = await api(`/chat-points/snapshots/${id}/restore`, {
          method: "POST",
          body: JSON.stringify({ note, add }),
        });
        return `Đã khôi phục điểm của ${number(result.people)} người từ bản lưu #${id}.`;
      },
    });
  }

  return { card, load };
};
