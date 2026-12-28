"use strict";

// Dùng chung cho các trang soạn tin (Thông báo, Reaction role, thư Booster):
// ô nhập, chọn kênh, chèn role/kênh/emoji và xem trước kiểu Discord.
window.AdminCompose = ({ el, rolePicker, roleChip }) => {
  const icon = window.AdminIcon;
  // Chèn chữ tại con trỏ rồi báo như người dùng vừa gõ.
  function insertText(area, text) {
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? start;
    const next = area.value.slice(0, start) + text + area.value.slice(end);
    if (area.maxLength > 0 && next.length > area.maxLength) return;
    area.value = next;
    area.focus();
    area.setSelectionRange(start + text.length, start + text.length);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // Bảng emoji server: bấm một emoji thì gọi onPick("<:ten:ID>").
  function emojiPanel(list, onPick, label = "Emoji server") {
    const panel = el("details", "bo-emojis");
    panel.append(el("summary", "", `${label} (${list.length})`));
    const grid = el("div", "bo-emoji-grid");
    for (const emoji of list) {
      const pick = el("button", "bo-emoji");
      pick.type = "button";
      pick.title = `:${emoji.name}:`;
      pick.setAttribute("aria-label", `Chèn emoji ${emoji.name}`);
      const img = el("img");
      img.alt = emoji.name;
      img.loading = "lazy";
      img.src = `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? "gif" : "png"}?size=48`;
      pick.append(img);
      pick.addEventListener("click", () =>
        onPick(`<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`),
      );
      grid.append(pick);
    }
    panel.append(grid);
    return panel;
  }
  const channelItem = (channel) => ({
    id: channel.id,
    name: channel.name,
    icon: icon.channel(channel.kind),
    color: null,
    note: channel.botCanSend === false ? "Bot không gửi được" : "",
  });

  // ---- Ô nhập ------------------------------------------------------------------
  function field(label, nodes, hint) {
    const wrap = el("div", "ga-field");
    wrap.append(el("span", "ga-label", label), ...[nodes].flat());
    if (hint) wrap.append(el("span", "muted small-note", hint));
    return wrap;
  }
  // Ô chữ kèm bộ đếm ký tự.
  function counted(input, max, { value, disabled = false, onInput }) {
    input.maxLength = max;
    input.value = value;
    input.disabled = disabled;
    const count = el("span", "ga-count");
    const update = () => (count.textContent = `${input.value.length}/${max}`);
    update();
    input.addEventListener("input", () => {
      update();
      onInput(input.value);
    });
    const wrap = el("div", "ga-text");
    wrap.append(input, count);
    return wrap;
  }
  function radios(name, label, options, value, onPick) {
    const row = el("div", "ga-modes");
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-label", label);
    for (const [key, text] of options) {
      const item = el("label", "ga-mode");
      const input = el("input");
      input.type = "radio";
      input.name = name;
      input.checked = value === key;
      input.addEventListener("change", () => {
        onPick(key);
        document.querySelector(`[name="${name}"]:checked`)?.focus();
      });
      item.append(input, el("span", "", text));
      row.append(item);
    }
    return row;
  }
  // locked: kênh đã cố định (tin đang có trên Discord), chỉ hiện tên.
  function channelField(
    key,
    {
      channels,
      value,
      disabled = false,
      locked = false,
      label = "Kênh đăng",
      hint,
      noun = "Kênh",
      placeholder = "Tìm kênh hoặc dán <#ID>…",
      ariaLabel = "Chọn kênh đăng",
      onPick,
    },
  ) {
    const chosen = value && channels.find((item) => item.id === value);
    const nodes = [];
    if (chosen) {
      const chips = el("div", "chips");
      chips.append(
        roleChip(
          channelItem(chosen),
          noun.toLowerCase(),
          !disabled && !locked,
          () => onPick(null),
        ),
      );
      nodes.push(chips);
    }
    if (!locked)
      nodes.push(
        rolePicker(key, noun, {
          roles: channels.filter((item) => item.postable).map(channelItem),
          taken: (item) => item.id === value,
          onChoose: (item) => onPick(item.id),
          placeholder: chosen ? `Đổi ${noun.toLowerCase()}…` : placeholder,
          ariaLabel,
          refocus: false,
        }),
      );
    return field(label, nodes, hint);
  }
  // Ô chèn role, kênh và bảng emoji server cho một ô nội dung.
  function insertTools(key, { roles, channels, emojis }, area) {
    const insert = (code) => insertText(area(), code);
    const tools = el("div", "an-tools");
    tools.append(
      rolePicker(key + "-role", "Role", {
        roles: roles.map((role) => ({ ...role, note: "" })),
        taken: () => false,
        onChoose: (role) => insert(`<@&${role.id}>`),
        placeholder: "Chèn role…",
        ariaLabel: "Chèn role vào nội dung",
        refocus: false,
      }),
      rolePicker(key + "-channel", "Kênh", {
        roles: channels.map((item) => ({ ...channelItem(item), note: "" })),
        taken: () => false,
        onChoose: (channel) => insert(`<#${channel.id}>`),
        placeholder: "Chèn kênh…",
        ariaLabel: "Chèn kênh vào nội dung",
        refocus: false,
      }),
    );
    // Chèn xong thì xóa chữ đã gõ trong ô tìm.
    for (const input of tools.querySelectorAll("input"))
      input.addEventListener("blur", () => (input.value = ""));
    return emojis.length
      ? [tools, emojiPanel(emojis, insert, "Chèn emoji server")]
      : [tools];
  }

  // ---- Banner --------------------------------------------------------------------
  // Ảnh tĩnh được thu nhỏ và nén ngay trên trình duyệt (cũng bỏ luôn vị trí chụp trong ảnh);
  // GIF gửi nguyên bản để giữ chuyển động.
  const BANNER_WIDTH = 1600;
  const BANNER_TARGET = 700 * 1024;
  const blobOf = (canvas, type, quality) =>
    new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  const base64Of = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("Không đọc được ảnh."));
      reader.readAsDataURL(blob);
    });
  function drawn(bitmap, width) {
    const canvas = el("canvas", "an-banner");
    canvas.width = Math.min(bitmap.width, width);
    canvas.height = Math.max(
      1,
      Math.round((bitmap.height * canvas.width) / bitmap.width),
    );
    canvas
      .getContext("2d")
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  async function readBanner(file, maxBytes) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error("Không mở được ảnh. Dùng PNG, JPG, WebP hoặc GIF.");
    }
    try {
      if (file.type === "image/gif") {
        if (file.size > maxBytes)
          throw new Error(
            `GIF tối đa ${maxBytes / 1024 / 1024} MB. Hãy dùng file nhỏ hơn.`,
          );
        return { data: await base64Of(file), view: drawn(bitmap, 800) };
      }
      let blob = null;
      for (const width of [BANNER_WIDTH, 1200, 800]) {
        const canvas = drawn(bitmap, width);
        for (const quality of [0.92, 0.8, 0.65]) {
          blob = await blobOf(canvas, "image/webp", quality);
          // Trình duyệt không tạo được WebP thì trả PNG: dùng JPG nếu PNG quá nặng.
          if (blob && blob.type !== "image/webp" && blob.size > BANNER_TARGET)
            blob = await blobOf(canvas, "image/jpeg", quality);
          if (blob && blob.size <= BANNER_TARGET)
            return { data: await base64Of(blob), view: canvas };
        }
      }
      throw new Error("Không nén được ảnh này. Hãy dùng ảnh khác.");
    } finally {
      bitmap.close();
    }
  }
  // Một ô banner. key() đổi khi ảnh đổi (để biết có sửa chưa); payload(): undefined = giữ ảnh đang có.
  function bannerInput({ maxBytes, onChange, onError }) {
    let state = { key: "", data: null, view: null };
    let count = 0;
    let reading = 0;
    const put = (next) => {
      reading = ++count;
      state = next;
    };
    async function pick(file) {
      const mine = (reading = ++count);
      try {
        const { data, view } = await readBanner(file, maxBytes());
        if (mine !== reading) return;
        put({ key: "new" + mine, data, view });
        onChange();
      } catch (error) {
        if (mine === reading) onError(error);
      }
    }
    return {
      key: () => state.key,
      payload: () => (state.key === "saved" ? undefined : state.data),
      view: () => state.view,
      clear: () => put({ key: "", data: null, view: null }),
      saved(url) {
        const view = el("img", "an-banner");
        view.alt = "Banner";
        view.src = url;
        put({ key: "saved", data: null, view });
      },
      field(disabled) {
        const input = el("input", "an-file");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp,image/gif";
        input.disabled = disabled;
        input.setAttribute("aria-label", "Chọn ảnh banner");
        input.addEventListener("change", () => {
          if (input.files[0]) pick(input.files[0]);
          input.value = "";
        });
        const choose = el("label", "an-upload" + (disabled ? " off" : ""), [
          icon("image"),
          state.key ? "Đổi ảnh" : "Chọn ảnh",
        ]);
        choose.append(input);
        const row = el("div", "an-banner-tools");
        row.append(choose);
        if (state.key) {
          const remove = el("button", "ghost small", "Gỡ ảnh");
          remove.type = "button";
          remove.disabled = disabled;
          remove.addEventListener("click", () => {
            put({ key: "", data: null, view: null });
            onChange();
          });
          row.append(remove);
        }
        return field(
          "Banner (không bắt buộc)",
          row,
          `Nên dùng ảnh ngang, rộng từ 800px. Ảnh lớn được tự nén; GIF giữ nguyên, tối đa ${maxBytes() / 1024 / 1024} MB.`,
        );
      },
    };
  }

  // ---- Xem trước ---------------------------------------------------------------
  function text({ roles, channels, emojis }) {
    const roleById = (id) => roles.find((role) => role.id === id);
    const channelById = (id) => channels.find((item) => item.id === id);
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
          const emoji = emojis.find((item) => item.name === m[4]);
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
    return { inline, rich };
  }
  return {
    insertText,
    emojiPanel,
    field,
    counted,
    radios,
    channelField,
    insertTools,
    bannerInput,
    text,
  };
};
