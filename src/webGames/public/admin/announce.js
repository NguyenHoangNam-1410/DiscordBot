"use strict";

// Trang Thông báo: soạn, xem trước và đăng tin vào kênh. app.js gọi window.AdminAnnounce(kit).
window.AdminAnnounce = (kit) => {
  const { $, el, api, status, rolePicker, roleChip, emojiPanel, insertText } =
    kit;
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

  const roleById = (id) => data.roles.find((role) => role.id === id);
  const channelById = (id) => data.channels.find((item) => item.id === id);
  const channelItem = (channel) => ({
    id: channel.id,
    name: (channel.kind === "announcement" ? "📢 " : "#") + channel.name,
    color: null,
    note: channel.blocked
      ? "Đang chặn bot"
      : channel.botCanSend === false
        ? "Bot không gửi được"
        : "",
  });
  const dirty = () => Boolean(draft.title.trim() || draft.content.trim());
  const pingText = () =>
    draft.ping === "roles"
      ? draft.pingRoles.map((id) => `<@&${id}>`).join(" ")
      : draft.ping === "none"
        ? ""
        : "@" + draft.ping;

  // ---- Xem trước --------------------------------------------------------------
  // Markdown cơ bản của Discord, emoji server, <@&role>, <#kênh>. Chỉ tạo node, không dùng HTML.
  const INLINE =
    /<(a?):(\w{2,32}):(\d{17,20})>|:([\w~]{2,32}):|<@&(\d{17,20})>|<#(\d{17,20})>|<@!?(\d{17,20})>|(@everyone|@here)|\*\*([^\n]+?)\*\*|__([^\n]+?)__|~~([^\n]+?)~~|\*([^*\n]+?)\*|`([^`\n]+)`/g;
  function emojiImage(id, animated, name) {
    const img = el("img", "an-emoji");
    img.src = `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=48`;
    img.alt = `:${name}:`;
    return img;
  }
  function inline(host, text, pings) {
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      host.append(text.slice(last, m.index));
      last = m.index + m[0].length;
      const nest = (tag, value) => {
        const node = el(tag);
        inline(node, value, pings);
        host.append(node);
      };
      if (m[3]) host.append(emojiImage(m[3], m[1], m[2]));
      else if (m[4]) {
        const emoji = data.emojis.find((item) => item.name === m[4]);
        host.append(
          emoji ? emojiImage(emoji.id, emoji.animated, emoji.name) : m[0],
        );
      } else if (m[5])
        host.append(
          el("span", "an-ref", "@" + (roleById(m[5])?.name || "role đã xóa")),
        );
      else if (m[6])
        host.append(
          el(
            "span",
            "an-ref",
            "#" + (channelById(m[6])?.name || "kênh đã xóa"),
          ),
        );
      else if (m[7]) host.append(el("span", "an-ref", "@" + m[7]));
      else if (m[8]) host.append(pings ? el("span", "an-ref", m[8]) : m[8]);
      else if (m[9]) nest("strong", m[9]);
      else if (m[10]) nest("u", m[10]);
      else if (m[11]) nest("s", m[11]);
      else if (m[12]) nest("em", m[12]);
      else if (m[13]) host.append(el("code", "", m[13]));
    }
    host.append(text.slice(last));
  }
  function rich(text) {
    const box = el("div", "an-text");
    for (const line of text.trim().split("\n")) {
      const heading = line.match(/^(#{1,3}) +(.+)$/);
      const quote = line.match(/^> (.*)$/);
      const row = el(
        "div",
        heading ? `an-h${heading[1].length}` : quote ? "an-quote" : "",
      );
      const value = heading ? heading[2] : quote ? quote[1] : line;
      if (value) inline(row, value, false);
      else row.append(el("br"));
      box.append(row);
    }
    return box;
  }
  function preview() {
    const box = el("section", "ga-preview");
    box.id = "announce-preview";
    box.append(el("div", "ga-preview-label", "Xem trước"));
    const ping = pingText();
    if (ping) {
      const line = el("div", "an-text");
      inline(line, ping, true);
      box.append(line);
    }
    if (!dirty()) {
      box.append(el("div", "ga-embed-footer", "Nội dung sẽ hiện ở đây."));
      return box;
    }
    if (draft.style === "message") {
      if (draft.content.trim()) box.append(rich(draft.content));
      return box;
    }
    const embed = el("div", "ga-embed");
    embed.style.borderLeftColor = draft.color;
    if (draft.title.trim()) {
      const title = el("div", "ga-embed-title");
      inline(title, draft.title.trim(), false);
      embed.append(title);
    }
    if (draft.content.trim()) embed.append(rich(draft.content));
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
        (draft.style === "dialog" && draft.title.trim())) &&
      (draft.ping !== "roles" || draft.pingRoles.length),
    );

  // ---- Biểu mẫu ----------------------------------------------------------------
  function field(label, nodes, hint) {
    const wrap = el("div", "ga-field");
    wrap.append(el("span", "ga-label", label), ...[nodes].flat());
    if (hint) wrap.append(el("span", "muted small-note", hint));
    return wrap;
  }
  function counted(input, max, key) {
    input.maxLength = max;
    input.value = draft[key];
    input.disabled = busy;
    const count = el("span", "ga-count");
    const update = () => (count.textContent = `${input.value.length}/${max}`);
    update();
    input.addEventListener("input", () => {
      draft[key] = input.value;
      update();
      refresh();
    });
    const wrap = el("div", "ga-text");
    wrap.append(input, count);
    return wrap;
  }
  function channelField() {
    const chosen = draft.channelId && channelById(draft.channelId);
    const nodes = [];
    if (chosen) {
      const chips = el("div", "chips");
      chips.append(
        roleChip(channelItem(chosen), "kênh", !busy, () => {
          draft.channelId = null;
          render();
        }),
      );
      nodes.push(chips);
    }
    nodes.push(
      rolePicker("an-channel", "Kênh", {
        roles: data.channels.filter((item) => item.postable).map(channelItem),
        taken: (item) => item.id === draft.channelId,
        onChoose: (item) => {
          draft.channelId = item.id;
          render();
        },
        placeholder: chosen ? "Đổi kênh…" : "Tìm kênh hoặc dán <#ID>…",
        ariaLabel: "Chọn kênh đăng",
        refocus: false,
      }),
    );
    return field("Kênh đăng", nodes);
  }
  function styleField() {
    const row = el("div", "ga-modes");
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-label", "Kiểu");
    for (const [value, label] of STYLES) {
      const item = el("label", "ga-mode");
      const input = el("input");
      input.type = "radio";
      input.name = "an-style";
      input.checked = draft.style === value;
      input.addEventListener("change", () => {
        draft.style = value;
        render();
        document.querySelector('[name="an-style"]:checked')?.focus();
      });
      item.append(input, el("span", "", label));
      row.append(item);
    }
    return field("Kiểu", row);
  }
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
      const chips = el("div", "chips");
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
    const insert = (code) => insertText(area, code);
    const tools = el("div", "an-tools");
    tools.append(
      rolePicker("an-ref-role", "Role", {
        roles: data.roles,
        taken: () => false,
        onChoose: (role) => insert(`<@&${role.id}>`),
        placeholder: "＋ Chèn role…",
        ariaLabel: "Chèn role vào nội dung",
        refocus: false,
      }),
      rolePicker("an-ref-channel", "Kênh", {
        roles: data.channels.map((item) => ({
          ...channelItem(item),
          note: "",
        })),
        taken: () => false,
        onChoose: (channel) => insert(`<#${channel.id}>`),
        placeholder: "＋ Chèn kênh…",
        ariaLabel: "Chèn kênh vào nội dung",
        refocus: false,
      }),
    );
    // Chèn xong thì xóa chữ đã gõ trong ô tìm.
    for (const input of tools.querySelectorAll("input"))
      input.addEventListener("blur", () => (input.value = ""));
    const nodes = [wrap, tools];
    if (data.emojis.length) nodes.push(emojiPanel(data.emojis, insert));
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
    box.append(contentField());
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
      !confirm(
        `Đăng vào #${channel?.name || draft.channelId}${who ? ` và ping ${who}` : ""}?`,
      )
    )
      return;
    busy = true;
    render();
    try {
      const result = await api("/announce", {
        method: "POST",
        body: JSON.stringify(draft),
      });
      draft = { ...draft, title: "", content: "" };
      status(
        `✅ Đã đăng vào #${channel?.name || ""}.` +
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
    if (!data.modLog)
      body.append(
        el(
          "div",
          "warn",
          "Mod log đang tắt nên sẽ không ghi lại ai đã gửi. Bật ở mục Nhật ký.",
        ),
      );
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
    },
  };
};
