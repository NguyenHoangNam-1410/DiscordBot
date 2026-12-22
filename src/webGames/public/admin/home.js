"use strict";

// Trang Tổng quan (/admin/): số liệu chính, việc cần chú ý và lối tắt tới các mục.
// app.js gọi window.AdminHome(kit).
window.AdminHome = (kit) => {
  const { $, el, api, status, pageLink } = kit;
  const ACTIONS = {
    ban: "ban",
    hardban: "hardban",
    softban: "softban",
    unban: "gỡ ban",
    kick: "kick",
    mute: "mute",
    hardmute: "hardmute",
    unmute: "gỡ mute",
    timeout: "timeout",
    untimeout: "gỡ timeout",
  };
  let data = null;
  const number = (value) => Number(value).toLocaleString("vi-VN");
  const when = (at) =>
    new Date(at).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    });

  function tile(tab, sub, label, value, note) {
    const link = pageLink(tab, sub, "st-tile home-tile");
    link.append(
      el("p", "st-tile-label", label),
      el("p", "st-tile-value", value),
      el("p", "st-tile-note", note),
    );
    return link;
  }
  function tiles() {
    const { members, activity, boost, giveaways, chatbot } = data.stats;
    const none = ["—", "Không đọc được số liệu"];
    const net = members?.net7;
    const row = el("div", "st-tiles");
    row.append(
      tile(
        "stats",
        "members",
        "Thành viên",
        ...(members
          ? [
              number(members.total),
              net == null
                ? "Chưa đủ dữ liệu 7 ngày"
                : `${net > 0 ? "+" : ""}${number(net)} trong 7 ngày`,
            ]
          : none),
      ),
      tile(
        "stats",
        "activity",
        "Hoạt động hôm nay",
        ...(activity
          ? [
              `${number(activity.today)} người`,
              `${number(activity.messagesToday)} tin · 7 ngày: ${number(activity.week)} người`,
            ]
          : none),
      ),
      tile(
        "stats",
        "chatbot",
        "Chatbot hôm nay",
        ...(chatbot
          ? [
              `${number(chatbot.today)} câu hỏi`,
              `${number(chatbot.users)} người dùng`,
            ]
          : none),
      ),
      tile(
        "booster",
        null,
        "Boost",
        number(boost.count),
        boost.tier ? `Cấp ${boost.tier}` : "Chưa có cấp",
      ),
      tile(
        "giveaway",
        null,
        "Giveaway đang chạy",
        ...(giveaways
          ? [
              number(giveaways.running),
              giveaways.nextEnd
                ? `Sớm nhất kết thúc ${when(giveaways.nextEnd)}`
                : "Không có giveaway nào",
            ]
          : none),
      ),
    );
    return row;
  }
  function card(title, rows, empty) {
    const box = el("section", "st-card");
    const head = el("div", "st-card-head");
    head.append(el("h3", "", title));
    box.append(head);
    if (rows.length) {
      const list = el("ul", "home-list");
      for (const row of rows) {
        const item = el("li");
        item.append(row);
        list.append(item);
      }
      box.append(list);
    } else box.append(el("p", "muted", empty));
    return box;
  }
  function warningRow({ tab, text }) {
    const link = pageLink(tab, null, "home-row");
    link.append(el("span", "home-text", text), el("span", "home-go", "Xem"));
    return link;
  }
  function featureRow({ tab, name, on, detail }) {
    const link = pageLink(tab, null, "home-row");
    const text = el("span", "home-text");
    text.append(el("strong", "", name), el("span", "muted", detail));
    link.append(
      text,
      el("span", "ga-status " + (on ? "running" : "ended"), on ? "Bật" : "Tắt"),
    );
    return link;
  }
  function recentRow({ action, target, moderator, at }) {
    const row = el("div", "home-row");
    const text = el("span", "home-text");
    text.append(
      el("strong", "", target),
      el("span", "muted", `${ACTIONS[action] || action} bởi ${moderator}`),
    );
    row.append(text, el("span", "muted home-time", when(at)));
    return row;
  }
  function render() {
    const body = $("home-body");
    body.replaceChildren();
    const intro = el("div", "intro");
    intro.append(el("h2", "", "Tổng quan"));
    body.append(intro);
    if (!data) return;
    if (data.failed.length)
      body.append(
        el(
          "div",
          "warn",
          `Không đọc được: ${data.failed.map((item) => item.name).join(", ")}.`,
        ),
      );
    const grid = el("div", "home-grid");
    grid.append(
      card(
        `Cần chú ý${data.warnings.length ? ` (${data.warnings.length})` : ""}`,
        data.warnings.map(warningRow),
        "Không có gì cần xử lý.",
      ),
      card("Tính năng", data.features.map(featureRow), ""),
      card(
        "Kiểm duyệt gần đây",
        data.recent.map(recentRow),
        "Chưa có lần xử lý nào.",
      ),
    );
    body.append(tiles(), grid);
  }
  return {
    // Luôn lấy số mới; số cũ vẫn hiện trong lúc chờ.
    async show() {
      render();
      try {
        data = await api("/overview");
        kit.setGuild(data.guild);
      } catch (error) {
        status(error.message, "error");
      }
      render();
    },
    reset() {
      data = null;
    },
  };
};
