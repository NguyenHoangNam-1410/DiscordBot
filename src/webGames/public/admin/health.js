"use strict";

// Trang Health check: tình trạng máy chủ và bot hiện tại, kèm biểu đồ theo thời gian.
// app.js gọi window.AdminHealth(kit).
window.AdminHealth = (kit) => {
  const { $, el, api, status, ui } = kit;
  const RANGES = [
    ["24h", "24 giờ"],
    ["7d", "7 ngày"],
    ["30d", "30 ngày"],
  ];
  const link = kit.urlState("health");
  const BASE = { range: "24h" };
  const STATES = ["Ổn định", "Cần chú ý", "Nghiêm trọng"];
  const decimal = (value, digits = 0) =>
    Number(value).toLocaleString("vi-VN", { maximumFractionDigits: digits });
  const percent = (value) => decimal(value, 1) + "%";
  const mb = (bytes) => decimal(bytes / 1048576) + " MB";
  const gb = (bytes) => decimal(bytes / 1073741824, 1) + " GB";
  const ms = (value) => decimal(value) + " ms";
  // Mỗi biểu đồ một thước đo; đường là trung bình, chú thích có thêm mức cao nhất.
  const CHARTS = [
    ["cpu", "CPU bot dùng", "% của một lõi.", percent],
    ["memory", "RAM máy chủ", "Gồm cả hệ điều hành.", percent, 100],
    ["rss", "RAM bot dùng", "", mb],
    ["loop", "Độ trễ xử lý của bot", "Càng thấp bot phản hồi càng nhanh.", ms],
    ["ping", "Độ trễ kết nối Discord", "", ms],
  ];
  let data = null;
  let range = "24h";
  let busy = false;
  let draws = [];
  let resizeTimer = null;

  const when = (at, options) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      ...options,
    });
  const clock = (at) => when(at, { hour: "2-digit", minute: "2-digit" });
  const date = (at) =>
    when(at, { day: "2-digit", month: "2-digit" }).replace("-", "/");
  const stamp = (at) => `${clock(at)} ${date(at)}`;
  function duration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const parts = [
      [Math.floor(minutes / 1440), "ngày"],
      [Math.floor(minutes / 60) % 24, "giờ"],
      [minutes % 60, "phút"],
    ].filter(([value]) => value);
    return (
      parts
        .slice(0, 2)
        .map((part) => part.join(" "))
        .join(" ") || "Dưới 1 phút"
    );
  }

  function summary() {
    const { now } = data;
    const box = el("section", "st-card he-state");
    box.dataset.level = now.status;
    box.append(el("h3", "", STATES[now.status]));
    if (now.warnings.length) {
      const list = el("ul", "he-warnings");
      for (const item of now.warnings) list.append(el("li", "", item.message));
      box.append(list);
    } else box.append(el("p", "muted", "Mọi chỉ số trong ngưỡng bình thường."));
    return box;
  }
  function tiles() {
    const { now, backup, errors } = data;
    return ui.tiles([
      [
        "CPU",
        percent(now.process.cpuPercent),
        `Bot dùng, trên một lõi · tải máy ${decimal(now.load.one, 2)}/${now.cores} lõi`,
      ],
      [
        "RAM",
        percent(now.memory.percent),
        `${gb(now.memory.used)}/${gb(now.memory.total)} · bot ${mb(now.process.rss)}`,
      ],
      [
        "Ổ đĩa",
        now.disk ? percent(now.disk.percent) : "—",
        now.disk
          ? `Còn ${gb(now.disk.free)}/${gb(now.disk.total)}`
          : "Không đọc được",
      ],
      [
        "Discord",
        now.discord.ping == null ? "—" : ms(now.discord.ping),
        now.discord.ready ? "Đã kết nối" : "Chưa kết nối",
      ],
      [
        "Chạy liên tục",
        duration(now.process.uptimeSeconds),
        errors ? `${decimal(errors)} lỗi từ lúc bật` : "Chưa ghi nhận lỗi",
      ],
      [
        "Backup gần nhất",
        backup.at ? clock(backup.at) : "—",
        backup.at
          ? `${date(backup.at)} · tổng ${mb(now.backupBytes)}`
          : "Chưa có bản nào",
      ],
    ]);
  }
  function chartCard([key, title, note, format, max]) {
    const box = ui.card(title, note);
    const host = el("div", "st-chart");
    const daily = data.history.bucketMs > 600_000;
    const draw = () =>
      ui.lineChart(host, data.history.points, {
        key,
        title,
        format,
        max,
        axis: daily ? date : clock,
        tip: (point) => [
          [stamp(point.at), null, true],
          ...(point[key] == null
            ? [["Không có số đo"]]
            : [
                [`Trung bình: ${format(point[key])}`],
                [`Cao nhất: ${format(point[key + "Max"])}`],
              ]),
        ],
      });
    box.append(host);
    draws.push(draw);
    return box;
  }
  function interruptions() {
    const { restarts, outages, label } = data.history;
    const box = ui.card(
      "Gián đoạn",
      restarts
        ? `Khởi động lại ${decimal(restarts)} lần trong ${label}.`
        : `Không khởi động lại lần nào trong ${label}.`,
    );
    if (outages.length) {
      const list = el("ul", "home-list");
      for (const { from, to } of outages) {
        const item = el("li", "home-row");
        item.append(
          el("span", "home-text", `${stamp(from)} → ${stamp(to)}`),
          el("span", "muted home-time", duration((to - from) / 1000)),
        );
        list.append(item);
      }
      box.append(list);
    } else box.append(el("p", "muted", "Không có lần nào ngừng quá 10 phút."));
    return box;
  }
  function head() {
    const bar = el("div", "ga-head");
    const tools = el("div", "he-tools");
    const reload = el("button", "ghost small", "Làm mới");
    reload.type = "button";
    reload.disabled = busy;
    reload.addEventListener("click", load);
    tools.append(
      ui.selectField(
        "Khoảng thời gian",
        RANGES,
        range,
        (value) => {
          range = value;
          link.write({ range }, BASE);
          load();
        },
        "24h",
      ),
      reload,
    );
    bar.append(el("h2", "", "Health check"), tools);
    return bar;
  }
  function render() {
    const body = $("health-body");
    draws = [];
    ui.hideTip();
    body.replaceChildren(head());
    if (!data) return;
    body.append(summary(), tiles());
    if (data.history.points.length) {
      const grid = el("div", "he-grid");
      grid.append(...CHARTS.map(chartCard), interruptions());
      body.append(grid);
    } else
      body.append(
        el(
          "p",
          "muted",
          "Biểu đồ sẽ có sau khi bot chạy khoảng 5 phút; số liệu giữ 30 ngày.",
        ),
      );
    for (const draw of draws) draw();
  }
  async function load() {
    busy = true;
    render();
    try {
      data = await api("/health?range=" + range);
    } catch (error) {
      status(error.message, "error");
    }
    busy = false;
    render();
  }
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!$("health-panel").hidden) for (const draw of draws) draw();
    }, 150);
  });
  return {
    show() {
      const asked = link.read(BASE, { range: RANGES });
      if (asked) range = asked.range;
      link.write({ range }, BASE, true);
      return load();
    },
    reset() {
      data = null;
      range = "24h";
    },
  };
};
