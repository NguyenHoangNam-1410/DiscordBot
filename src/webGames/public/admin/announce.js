"use strict";

// Trang Thông báo: soạn, xem trước và đăng tin vào kênh. app.js gọi window.AdminAnnounce(kit).
window.AdminAnnounce = (kit) => {
  const { $, el, api, status, ask, rolePicker, roleChip, compose } = kit;
  const { field, radios } = compose;
  const PINGS = [
    ["none", "Không ping"],
    ["roles", "Role…"],
    ["here", "@here — người đang online"],
    ["everyone", "@everyone — cả server"],
  ];
  const STYLES = [
    ["message", "Tin thường"],
    ["dialog", "Khung (embed)"],
  ];
  const fresh = () => ({
    channelId: null,
    style: "dialog",
    title: "",
    content: "",
    color: "#5865f2",
    ping: "none",
    pingRoles: [],
  });
  let data = null;
  let draft = fresh();
  let busy = false;
  let area = null; // ô nội dung đang hiện, để chèn role/kênh/emoji tại con trỏ

  const banner = compose.bannerInput({
    maxBytes: () => data.limits.banner,
    onChange: () => data && render(),
    onError: (error) => status(error.message, "error"),
  });

  const roleById = (id) => data.roles.find((role) => role.id === id);
  const channelById = (id) => data.channels.find((item) => item.id === id);
  const dirty = () =>
    Boolean(draft.title.trim() || draft.content.trim() || banner.key());
  const pingText = () =>
    draft.ping === "roles"
      ? draft.pingRoles.map((id) => `<@&${id}>`).join(" ")
      : draft.ping === "none"
        ? ""
        : "@" + draft.ping;

  // ---- Xem trước --------------------------------------------------------------
  function preview() {
    const box = el("section", "ga-preview");
    box.id = "announce-preview";
    box.append(el("div", "ga-preview-label", "Xem trước"));
    const ping = pingText();
    if (ping) {
      const line = el("div", "an-text");
      text().inline(line, ping, true);
      box.append(line);
    }
    if (!dirty()) {
      box.append(el("div", "ga-embed-footer", "Nội dung sẽ hiện ở đây."));
      return box;
    }
    if (draft.style === "message") {
      if (draft.content.trim()) box.append(text().rich(draft.content));
      if (banner.view()) box.append(banner.view());
      return box;
    }
    const embed = el("div", "ga-embed");
    embed.style.borderLeftColor = draft.color;
    if (draft.title.trim()) {
      const title = el("div", "ga-embed-title");
      text().inline(title, draft.title.trim(), false);
      embed.append(title);
    }
    if (draft.content.trim()) embed.append(text().rich(draft.content));
    if (banner.view()) embed.append(banner.view());
    box.append(embed);
    return box;
  }
  function refresh() {
    $("announce-preview")?.replaceWith(preview());
    const send = $("announce-send");
    if (send) send.disabled = busy || !ready();
  }
  const ready = () =>
    Boolean(
      draft.channelId &&
      (draft.content.trim() ||
        banner.key() ||
        (draft.style === "dialog" && draft.title.trim())) &&
      (draft.ping !== "roles" || draft.pingRoles.length),
    );

  // ---- Biểu mẫu ----------------------------------------------------------------
  const text = () => compose.text(data);
  const counted = (input, max, key) =>
    compose.counted(input, max, {
      value: draft[key],
      disabled: busy,
      onInput(value) {
        draft[key] = value;
        refresh();
      },
    });
  const channelField = () =>
    compose.channelField("an-channel", {
      channels: data.channels,
      value: draft.channelId,
      disabled: busy,
      onPick(id) {
        draft.channelId = id;
        render();
      },
    });
  const styleField = () =>
    field(
      "Kiểu",
      radios("an-style", "Kiểu", STYLES, draft.style, (value) => {
        draft.style = value;
        render();
      }),
    );
  function pingField() {
    const select = el("select", "st-select");
    select.setAttribute("aria-label", "Ping");
    for (const [value, label] of PINGS) {
      const option = el("option", "", label);
      option.value = value;
      option.selected = draft.ping === value;
      select.append(option);
    }
    select.addEventListener("change", () => {
      draft.ping = select.value;
      render();
      document.querySelector("#announce-body .st-select")?.focus();
    });
    const nodes = [select];
    if (draft.ping === "roles") {
      const chips = kit.chipRow("an-ping");
      for (const id of draft.pingRoles)
        if (roleById(id))
          chips.append(
            roleChip(roleById(id), "ping", !busy, () => {
              draft.pingRoles = draft.pingRoles.filter((other) => other !== id);
              render();
            }),
          );
      if (chips.children.length) nodes.push(chips);
      if (draft.pingRoles.length < data.limits.roles)
        nodes.push(
          rolePicker("an-ping", "Role ping", {
            roles: data.roles,
            taken: (role) => draft.pingRoles.includes(role.id),
            onChoose: (role) => {
              draft.pingRoles = [...draft.pingRoles, role.id];
              render();
            },
            placeholder: "Tìm role cần ping…",
            ariaLabel: "Thêm role ping",
            refocus: false,
          }),
        );
    }
    return field("Ping", nodes);
  }
  function contentField() {
    area = el("textarea", "am-words an-content");
    area.placeholder = "Nội dung thông báo…";
    area.setAttribute("aria-label", "Nội dung");
    const wrap = counted(
      area,
      draft.style === "dialog" ? data.limits.dialog : data.limits.message,
      "content",
    );
    const nodes = [wrap, ...compose.insertTools("an-ref", data, () => area)];
    return field(
      "Nội dung",
      nodes,
      "Dùng được markdown của Discord. Role chèn trong nội dung chỉ hiện tên, không ping; muốn ping hãy chọn ở mục Ping.",
    );
  }
  function form() {
    const box = el("section", "perm ga-form an-form");
    box.append(channelField(), styleField(), pingField());
    if (draft.style === "dialog") {
      const title = el("input", "ga-input");
      title.setAttribute("aria-label", "Tiêu đề");
      const color = el("input", "an-color");
      color.type = "color";
      color.value = draft.color;
      color.setAttribute("aria-label", "Màu viền khung");
      color.addEventListener("input", () => {
        draft.color = color.value;
        refresh();
      });
      box.append(
        field("Tiêu đề", counted(title, data.limits.title, "title")),
        field("Màu viền", color),
      );
    }
    box.append(contentField(), banner.field(busy));
    const send = el("button", "primary", "Đăng thông báo");
    send.type = "button";
    send.id = "announce-send";
    send.disabled = busy || !ready();
    if (busy) send.setAttribute("aria-busy", "true");
    send.addEventListener("click", submit);
    const actions = el("div", "ga-actions");
    actions.append(send);
    box.append(actions);
    return box;
  }
  async function submit() {
    if (busy || !ready()) return;
    const channel = channelById(draft.channelId);
    const who =
      draft.ping === "roles"
        ? draft.pingRoles
            .map((id) => "@" + (roleById(id)?.name || id))
            .join(", ")
        : pingText();
    if (
      !(await ask(`Đăng vào #${channel?.name || draft.channelId}?`, {
        note: who ? `Tin sẽ ping ${who}.` : "Tin không ping ai.",
        ok: "Đăng",
      }))
    )
      return;
    busy = true;
    render();
    try {
      const result = await api("/announce", {
        method: "POST",
        body: JSON.stringify({ ...draft, banner: banner.payload() }),
      });
      draft = { ...draft, title: "", content: "" };
      banner.clear();
      status(
        `Đã đăng vào #${channel?.name || ""}.` +
          (result.logged ? "" : " Mod log đang tắt nên chưa ghi người gửi."),
        "ok",
      );
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }

  function render() {
    const body = $("announce-body");
    body.replaceChildren();
    const head = el("div", "intro");
    head.append(
      el("h2", "", "Thông báo"),
      el(
        "p",
        "muted",
        "Bot đăng tin vào kênh bạn chọn. Tin không ghi tên người gửi; người gửi chỉ có trong Mod log.",
      ),
    );
    body.append(head);
    if (!data) return;
    if (!data.modLog) {
      const link = kit.pageLink("logs", null, "text-link");
      link.textContent = "Bật Mod log";
      body.append(
        el("div", "warn", [
          el("span", "", "Mod log đang tắt nên sẽ không ghi lại ai đã gửi."),
          link,
        ]),
      );
    }
    const grid = el("div", "ga-grid");
    grid.append(form(), preview());
    body.append(grid);
  }
  return {
    async show() {
      try {
        data = await api("/announce");
        kit.setGuild?.(data.guild);
        // Kênh/role đã bị xóa từ lần soạn trước.
        if (!channelById(draft.channelId)) draft.channelId = null;
        draft.pingRoles = draft.pingRoles.filter(roleById);
        status("");
      } catch (error) {
        status(error.message, "error");
      }
      render();
    },
    dirty,
    reset() {
      data = null;
      draft = fresh();
      banner.clear();
    },
  };
};
