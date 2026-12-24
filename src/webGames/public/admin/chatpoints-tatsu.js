"use strict";

// Tab Nhập từ Tatsu (đọc → xem trước → nhập) và thẻ Đồng bộ role của trang Điểm chat.
// Cả hai là việc chạy nền ở bot, trang hỏi tiến độ định kỳ. chatpoints.js gọi
// window.AdminPointsTatsu(ctx).
window.AdminPointsTatsu = (ctx) => {
  const icon = window.AdminIcon;
  const { $, el, api, status, ask, ui, roleChip, button, number, time } = ctx;
  const POLL_MS = 1_500;
  const VIEWS = ["tatsu", "rewards"];
  let jobs = null;
  let keep = true; // giữ điểm voice và phần admin đã cộng/trừ
  let scan = null; // kết quả kiểm tra role
  let scanning = false;
  let timer = null;

  const shown = () => VIEWS.includes(ctx.view()) && !$("points-panel").hidden;
  async function poll() {
    clearTimeout(timer);
    const before = jobs;
    try {
      jobs = await api("/chat-points/jobs");
    } catch (error) {
      return status(error.message, "error");
    }
    if (!shown()) return;
    // Đồng bộ role vừa xong: số "còn thiếu role" đã cũ.
    if (before?.sync?.running && !jobs.sync?.running) scan = null;
    if (jobs.tatsu.reading || jobs.sync?.running)
      timer = setTimeout(poll, POLL_MS);
    if (JSON.stringify(jobs) !== JSON.stringify(before)) redraw();
  }
  // Ở tab Role chỉ vẽ lại thẻ đồng bộ, để không làm phiền ô đang gõ.
  function redraw() {
    if (ctx.view() === "rewards") $("cp-sync")?.replaceWith(syncCard());
    else if (ctx.view() === "tatsu") ctx.render();
  }
  function progress(value, max, text) {
    const box = el("div", "cp-progress");
    const bar = el("progress");
    bar.setAttribute("aria-label", text);
    if (max) {
      bar.max = max;
      bar.value = value;
    }
    box.append(bar, el("span", "muted", text));
    return box;
  }
  const action = async (path, payload, done) => {
    if (await ctx.run(path, payload, done)) await poll();
  };

  // ---- Các bước nhập -----------------------------------------------------------------
  function step(no, title, state, nodes) {
    const box = el("li", "cp-flow-step cp-flow-" + state);
    const mark = el(
      "span",
      "cp-flow-no",
      state === "done" ? [icon("check")] : String(no),
    );
    mark.setAttribute("aria-hidden", "true");
    const body = el("div", "cp-flow-body");
    body.append(el("h4", "", title), ...nodes.filter(Boolean));
    box.append(mark, body);
    if (state === "now") box.setAttribute("aria-current", "step");
    return box;
  }
  const line = (text, className = "") => el("p", className, text);
  function readStep(tatsu) {
    const { reading, count, error, snapshot, hasKey } = tatsu;
    const nodes = [];
    if (!hasKey)
      nodes.push(
        line(
          "Bot chưa đọc được TATSU_API_KEY. Tạo khóa bằng t!apikey create, thêm vào .env trên máy chủ rồi khởi động lại bot.",
          "warn",
        ),
      );
    if (error) nodes.push(line(error, "gc-error"));
    if (reading)
      nodes.push(progress(0, 0, `Đang đọc, được ${number(count)} người…`));
    else if (snapshot)
      nodes.push(
        line(
          `Đã đọc ${number(snapshot.people)} người lúc ${time(snapshot.at)}. Bản này dùng được trong 15 phút.`,
        ),
      );
    else
      nodes.push(
        line(
          "Chỉ đọc, chưa thay đổi gì trong bot. Có thể mất vài chục giây.",
          "muted",
        ),
      );
    const read = button(
      snapshot ? "Đọc lại" : "Đọc bảng điểm Tatsu",
      snapshot ? "ghost small" : "primary",
      () => action("/tatsu/read", {}),
      !hasKey || reading,
    );
    nodes.push(read);
    return step(1, "Đọc bảng điểm Tatsu", snapshot ? "done" : "now", nodes);
  }
  function previewStep(tatsu) {
    const { snapshot } = tatsu;
    if (!snapshot)
      return step(2, "Xem trước", "later", [
        line("Hiện sau khi đọc xong.", "muted"),
      ]);
    const { preview } = snapshot;
    const now = ctx.data().summary;
    const mode = keep ? "keep" : "plain";
    const next = preview[mode];
    const option = ctx.check(
      `Giữ điểm voice và phần admin đã cộng/trừ (${number(preview.extra)} điểm)`,
      keep,
      false,
      (on) => {
        keep = on;
        ctx.render();
      },
    );
    const { box: list, rows } = ctx.table([
      ["Thành viên"],
      ["Hiện tại", "cp-num"],
      ["Sau khi nhập", "cp-num"],
    ]);
    for (const row of preview.rows) {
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
        el("td", "cp-num muted", number(row.before)),
        el("td", "cp-num cp-total", number(row[mode])),
      );
      rows.append(tr);
    }
    return step(2, "Xem trước", "done", [
      ...(preview.extra ? [option] : []),
      ui.tiles([
        ["Tổng điểm", number(next.total), `Hiện tại ${number(now.total)}`],
        ["Người mới", number(preview.added), "Chưa có điểm trong bot"],
        [
          "Bị giảm điểm",
          number(next.lower),
          next.lower ? `Mất ${number(next.lost)} điểm` : "Không ai",
        ],
      ]),
      next.lower
        ? line(
            "Có người đang nhiều điểm hơn ở bot so với Tatsu. Nếu bot đã chạy chính thức hoặc Tatsu đã tắt, đừng nhập nữa: họ sẽ mất phần điểm đó.",
            "warn",
          )
        : null,
      list,
      line(`${preview.rows.length} người nhiều điểm nhất.`, "muted small-note"),
    ]);
  }
  function importStep(tatsu) {
    const { snapshot, lastImport, undo } = tatsu;
    const nodes = [
      line(
        lastImport
          ? `Lần nhập gần nhất: ${time(lastImport.at)}, ${number(lastImport.people)} người, ${number(lastImport.total)} điểm.`
          : "Chưa nhập lần nào.",
        "muted",
      ),
    ];
    const actions = el("div", "ga-actions");
    actions.append(
      button(
        "Nhập điểm",
        "primary",
        async () => {
          const next = snapshot.preview[keep ? "keep" : "plain"];
          if (
            !(await ask(
              `Nhập điểm của ${number(snapshot.people)} người từ Tatsu?`,
              {
                note:
                  (next.lower
                    ? `${number(next.lower)} người sẽ mất tổng cộng ${number(next.lost)} điểm. `
                    : "") + "Có thể hoàn tác sau khi nhập.",
                ok: "Nhập điểm",
              },
            ))
          )
            return;
          action(
            "/tatsu/import",
            { keep, at: snapshot.at },
            async ({ result }) => {
              await ctx.reload();
              status(`Đã nhập điểm của ${number(result)} người.`, "ok");
            },
          );
        },
        !snapshot,
      ),
    );
    if (undo)
      actions.append(
        button("Hoàn tác lần nhập", "ghost", async () => {
          if (
            !(await ask("Hoàn tác lần nhập từ Tatsu?", {
              note:
                `Bảng điểm trở về như trước lần nhập ${time(undo.at)}. Mọi điểm thay đổi từ lúc đó sẽ mất` +
                (undo.earned
                  ? `, gồm ${number(undo.earned)} điểm chat bot đã cộng.`
                  : "."),
              ok: "Hoàn tác",
              danger: true,
            }))
          )
            return;
          action("/tatsu/undo", {}, async ({ result }) => {
            await ctx.reload();
            status(
              `Đã trả lại điểm của ${number(result)} người như trước lần nhập.`,
              "ok",
            );
          });
        }),
      );
    nodes.push(actions);
    return step(
      3,
      "Nhập vào bot",
      snapshot ? "now" : lastImport ? "done" : "later",
      nodes,
    );
  }
  function compareStep(tatsu) {
    const compared = tatsu.snapshot?.compare;
    const title = "So mức điểm với Tatsu";
    if (!compared)
      return step(4, title, "later", [
        line(
          "Sau khi nhập, để bot chạy thử khoảng 1 ngày rồi đọc lại bảng điểm. Trang sẽ gợi ý mức điểm cho khớp.",
          "muted",
        ),
      ]);
    const { limits, config } = ctx.data();
    const { tatsu: theirs, bot, since } = compared;
    const nodes = [
      ui.tiles([
        ["Tatsu cộng thêm", number(theirs)],
        ["Bot cộng thêm", number(bot)],
        [
          "Bot so với Tatsu",
          theirs ? Math.round((bot / theirs) * 100) + "%" : "–",
        ],
      ]),
      line(`Tính từ lần nhập ${time(since)}.`, "muted small-note"),
    ];
    const ratio = bot ? theirs / bot : 0;
    const scaled = (value) =>
      Math.min(limits.points, Math.max(1, Math.round(value * ratio)));
    if (theirs < 1000 || !bot)
      nodes.push(
        line(
          "Chưa đủ dữ liệu để gợi ý. Để bot chạy thử khoảng 1 ngày rồi đọc lại.",
        ),
      );
    else if (Math.abs(ratio - 1) < 0.1)
      nodes.push(line("Hai bên lệch dưới 10%, giữ mức hiện tại."));
    else {
      const [min, max] = [config.min, config.max].map(scaled);
      nodes.push(
        line(
          `Để gần với Tatsu, đặt mỗi lần cộng từ ${number(min)} tới ${number(max)} điểm. Chỉ đúng nếu bạn chưa đổi cách tính từ lần nhập trên.`,
        ),
        button("Dùng mức này", "ghost small", () => ctx.suggest({ min, max })),
      );
    }
    return step(4, title, "now", nodes);
  }
  function openStep(tatsu) {
    const { mode } = ctx.data().config;
    const live = mode === "live";
    return step(5, "Mở chính thức", live ? "done" : "later", [
      line(
        live
          ? "Bot đang mở. Nhớ tắt điểm của Tatsu để thành viên không thấy hai bảng điểm."
          : "Khi mức điểm đã khớp: đọc và nhập lại lần cuối, tắt điểm của Tatsu, rồi chuyển trạng thái sang Mở.",
        "muted",
      ),
      live || !tatsu.lastImport
        ? null
        : button("Đổi trạng thái", "ghost small", () => ctx.openView("rules")),
    ]);
  }
  function view() {
    const box = ui.card(
      "Chuyển từ Tatsu sang bot",
      "Làm lần lượt từng bước. Có thể rời trang trong lúc bot đang đọc.",
    );
    if (!jobs) return [box];
    const { tatsu } = jobs;
    const flow = el("ol", "cp-flow");
    flow.append(
      readStep(tatsu),
      previewStep(tatsu),
      importStep(tatsu),
      compareStep(tatsu),
      openStep(tatsu),
    );
    box.append(flow);
    return [box];
  }

  // ---- Đồng bộ role hàng loạt ---------------------------------------------------------
  async function runScan() {
    scanning = true;
    redraw();
    try {
      scan = (
        await api("/chat-points/roles/scan", { method: "POST", body: "{}" })
      ).result;
    } catch (error) {
      status(error.message, "error");
    } finally {
      scanning = false;
      redraw();
    }
  }
  function syncCard() {
    const box = ui.card(
      "Đồng bộ role",
      "Gắn role cho mọi người đã đủ điểm mà chưa có, không cần chờ họ chat. Bot không gỡ role của người chưa đủ điểm và không gửi tin chúc mừng.",
    );
    box.id = "cp-sync";
    const { config } = ctx.data();
    const job = jobs?.sync;
    if (job?.running) {
      box.append(
        progress(
          job.done,
          job.total,
          `Đã xét ${number(job.done)}/${number(job.total)} người, cập nhật ${number(job.changed)}${job.failed ? `, lỗi ${number(job.failed)}` : ""}`,
        ),
        button(
          job.stopping ? "Đang dừng…" : "Dừng",
          "ghost small",
          () => action("/roles/stop", {}),
          job.stopping,
        ),
      );
      return box;
    }
    if (job)
      box.append(
        line(
          `Lần chạy gần nhất ${time(job.finishedAt)}: cập nhật ${number(job.changed)} người` +
            (job.failed ? `, lỗi ${number(job.failed)} người` : "") +
            (job.stopping ? ", đã dừng giữa chừng" : "") +
            ".",
          "muted",
        ),
      );
    if (job?.error) box.append(line(job.error, "gc-error"));
    const unsaved = ctx
      .changed("rewards")
      .some((key) => ["rewards", "stack"].includes(key));
    if (!config.rewards.length || unsaved) {
      box.append(
        line(
          unsaved
            ? "Lưu các mốc đang sửa trước khi đồng bộ."
            : "Lưu ít nhất một mốc role trước khi đồng bộ.",
          "muted",
        ),
      );
      return box;
    }
    if (scan) {
      const { people, reached, left, add, remove } = scan;
      box.append(
        line(
          `${number(reached)} người đủ mốc${left ? `, ${number(left)} người đã rời server` : ""}. ` +
            (people
              ? `${number(people)} người cần cập nhật: gắn ${number(add)} role` +
                (remove ? `, gỡ ${number(remove)} role mốc thấp hơn.` : ".")
              : "Role của mọi người đã đúng."),
        ),
      );
      if (people || scan.roles.some((row) => row.problem)) {
        const { box: list, rows } = ctx.table([
          ["Role"],
          ["Gắn", "cp-num"],
          ["Gỡ", "cp-num"],
        ]);
        for (const row of scan.roles) {
          if (!row.add && !row.remove && !row.problem) continue;
          const tr = el("tr");
          const name = el("td");
          const chips = el("div", "chips");
          chips.append(
            roleChip(
              ctx.roleById(row.roleId) || { name: "Role đã xóa" },
              "role",
              false,
            ),
          );
          if (row.problem) chips.append(el("span", "bo-warn", row.problem));
          name.append(chips);
          tr.append(
            name,
            el("td", "cp-num", number(row.add)),
            el("td", "cp-num", number(row.remove)),
          );
          rows.append(tr);
        }
        box.append(list);
      }
      if (people && config.mode !== "live")
        box.append(
          line("Chuyển trạng thái sang Mở rồi lưu để phát role.", "warn"),
        );
    }
    const actions = el("div", "ga-actions");
    if (scan?.people)
      actions.append(
        button(
          `Đồng bộ ${number(scan.people)} người`,
          "primary",
          async () => {
            const seconds = scan.add + scan.remove;
            if (
              !(await ask(`Cập nhật role của ${number(scan.people)} người?`, {
                note: `Mất ít nhất khoảng ${Math.max(1, Math.ceil(seconds / 60))} phút. Bot vẫn hoạt động bình thường và có thể dừng bất cứ lúc nào.`,
                ok: "Đồng bộ",
              }))
            )
              return;
            scan = null;
            action("/roles/start", {});
          },
          config.mode !== "live",
        ),
      );
    actions.append(
      button(
        scanning ? "Đang kiểm tra…" : scan ? "Kiểm tra lại" : "Kiểm tra trước",
        "ghost",
        runScan,
        scanning,
      ),
    );
    box.append(actions);
    return box;
  }

  return { view, syncCard, poll };
};
