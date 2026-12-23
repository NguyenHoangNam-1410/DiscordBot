"use strict";

// Màn hình đăng nhập: nút "Đăng nhập bằng Discord" và bước chọn server khi có quyền ở nhiều server.
window.AdminLogin = (kit) => {
  const { $, el, api, status } = kit;
  const MESSAGES = {
    "oauth-off": "Đăng nhập bằng Discord chưa được bật trên bot này.",
    "oauth-state": "Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Hãy thử lại.",
    "oauth-denied": "Bạn đã hủy đăng nhập Discord.",
    "oauth-failed": "Không đăng nhập được bằng Discord. Hãy thử lại sau.",
    noaccess:
      "Tài khoản Discord này không có quyền quản trị ở server nào có bot. Nhờ admin cấp quyền Admin web hoặc Giveaway.",
    busy: "Máy chủ đang bận. Hãy thử lại sau.",
  };
  const panel = () => $("login-panel");

  function discordButton() {
    const link = el("a", "primary login-discord", "Đăng nhập bằng Discord");
    link.href = "/api/admin/oauth/start";
    // Đăng nhập xong quay lại đúng mục đang mở.
    link.addEventListener("click", () =>
      sessionStorage.setItem("admin-next", location.pathname),
    );
    return link;
  }
  function frame(title, ...children) {
    const box = panel();
    box.replaceChildren(el("h2", "", title), ...children);
    box.hidden = false;
    return box;
  }

  return {
    // reason: mã lỗi từ #error=… sau khi quay về từ Discord (nếu có).
    async show(reason) {
      let enabled = false;
      try {
        enabled = Boolean((await api("/oauth/config")).enabled);
      } catch {}
      if (reason && MESSAGES[reason]) status(MESSAGES[reason], "error");
      if (!enabled) {
        frame(
          "Đăng nhập quản trị",
          el(
            "p",
            "muted",
            "Dùng lệnh /admin web trong Discord để lấy link đăng nhập. Mỗi link dùng một lần.",
          ),
        );
        return;
      }
      if (!reason) status("");
      frame(
        "Đăng nhập quản trị",
        el(
          "p",
          "muted",
          "Dùng tài khoản Discord để vào trang quản trị. Chỉ server có bot mà bạn có quyền Admin web hoặc Giveaway mới hiện ra. Bot chỉ đọc ID và danh sách server của bạn, không lưu token. Cách khác: dùng lệnh /admin web trong Discord để lấy link một lần.",
        ),
        discordButton(),
      );
    },
    // Không tải được trang vì lý do khác ngoài đăng nhập.
    retry(message) {
      status("");
      const again = el("button", "primary", "Thử lại");
      again.type = "button";
      again.addEventListener("click", () => location.reload());
      frame("Chưa tải được trang", el("p", "muted", message), again);
    },
    async pick() {
      let view;
      try {
        view = await api("/oauth/guilds");
      } catch (error) {
        status(error.message, "error");
        return this.show();
      }
      $("session-info").textContent = view.name;
      status("");
      const list = el("div", "login-guilds");
      for (const guild of view.guilds) {
        const button = el("button", "ghost login-guild");
        button.type = "button";
        const icon = el("span", "login-icon");
        if (guild.icon) {
          const image = el("img");
          image.src = guild.icon;
          image.alt = "";
          image.width = 32;
          image.height = 32;
          icon.append(image);
        } else icon.textContent = guild.name.slice(0, 1).toUpperCase();
        const text = el("span", "login-guild-name", guild.name);
        const role = el(
          "span",
          "muted",
          guild.scope === "full" ? "Quản trị" : "Chỉ Giveaway",
        );
        button.append(icon, text, role);
        button.addEventListener("click", async () => {
          for (const other of list.querySelectorAll("button"))
            other.disabled = true;
          try {
            await api("/oauth/select", {
              method: "POST",
              body: JSON.stringify({ guildId: guild.guildId }),
            });
            location.replace("/admin/");
          } catch (error) {
            status(error.message, "error");
            for (const other of list.querySelectorAll("button"))
              other.disabled = false;
          }
        });
        list.append(button);
      }
      frame(
        "Chọn server để quản trị",
        el(
          "p",
          "muted",
          `Xin chào ${view.name}. Bạn có quyền ở các server sau:`,
        ),
        list,
      );
    },
  };
};
