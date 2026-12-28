"use strict";

// Trang Phòng thoại tạm. app.js gọi window.AdminTempVoice(kit).
window.AdminTempVoice = (kit) => {
  const { $, el, api, status, compose } = kit;
  const { field, counted } = compose;
  let data = null;
  let draft = null;
  let savedJson = "";
  let busy = false;
  let bar = null;

  const dirty = () => Boolean(draft) && JSON.stringify(draft) !== savedJson;
  function button(text, cls, onClick) {
    const node = el("button", cls, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  // Một kênh tạo phòng: kênh, danh mục, tên và giới hạn riêng.
  function hubCard(hub, index) {
    const place = (id, key, options) =>
      compose.channelField(`${id}-${index}`, {
        value: hub[key],
        disabled: busy,
        onPick(value) {
          hub[key] = value;
          render();
        },
        ...options,
      });
    const chosen = data.channels.find((item) => item.id === hub.hubId);
    const title = chosen?.name || "Kênh tạo phòng mới";
    const card = el("fieldset", "bo-group tv-card");
    const head = el("div", "tv-head");
    const remove = kit.iconButton(
      "trash-2",
      "Xóa",
      () => {
        draft.hubs.splice(index, 1);
        render();
      },
      { label: `Xóa ${title}`, danger: true },
    );
    remove.disabled = busy;
    head.append(remove);
    const name = el("input", "ga-input");
    name.setAttribute("aria-label", "Tên phòng");
    const sample = el("span", "bo-hint");
    const showSample = () =>
      (sample.textContent =
        "Ví dụ: " +
        hub.name.replace(
          /\{(user|number)\}/g,
          (_, key) => ({ user: "An", number: "1" })[key],
        ));
    showSample();
    const tokens = el("div", "chips");
    for (const [token, tip] of [
      ["{user}", "Tên người tạo"],
      ["{number}", "Số thứ tự phòng"],
    ]) {
      const chip = button(token, "chip", () => compose.insertText(name, token));
      chip.title = tip;
      tokens.append(chip);
    }
    const limit = el("input", "st-select bo-number");
    [limit.min, limit.max] = data.limits.userLimit.map(String);
    limit.type = "number";
    limit.value = String(hub.userLimit);
    limit.disabled = busy;
    limit.setAttribute("aria-label", "Giới hạn số người");
    limit.addEventListener("input", () => {
      hub.userLimit = limit.value === "" ? "" : Number(limit.value);
      refresh();
    });
    const form = el("div", "tv-fields");
    form.append(
      place("tv-hub", "hubId", {
        channels: data.channels.map((item) => ({
          ...item,
          // Kênh đã dùng ở mục khác thì không hiện để chọn.
          postable: !draft.hubs.some(
            (other) => other !== hub && other.hubId === item.id,
          ),
        })),
        label: "Kênh tạo phòng",
        placeholder: "Tìm kênh thoại…",
        ariaLabel: "Chọn kênh tạo phòng",
      }),
      place("tv-category", "categoryId", {
        channels: data.categories,
        label: "Danh mục chứa phòng",
        noun: "Danh mục",
        placeholder: "Cùng danh mục với kênh",
        ariaLabel: "Chọn danh mục chứa phòng",
      }),
      field("Tên phòng", [
        counted(name, data.limits.name, {
          value: hub.name,
          disabled: busy,
          onInput(value) {
            hub.name = value;
            showSample();
            refresh();
          },
        }),
        tokens,
        sample,
      ]),
      field("Giới hạn số người", limit, "0 = không giới hạn."),
    );
    card.append(el("legend", "", title), head, form);
    return card;
  }
  function settings() {
    const group = el("div", "bo-group");
    group.append(
      el(
        "p",
        "muted",
        "Thành viên vào kênh tạo phòng, bot mở một kênh thoại riêng và chuyển họ sang. Chủ phòng khóa, ẩn, đổi tên, giới hạn, cho phép hoặc chặn người bằng nút trong khung chat của phòng. Hết người thì phòng tự xóa.",
      ),
      el(
        "p",
        "muted",
        "Ai kết nối được vào kênh tạo phòng thì tạo được phòng. Ai vào được phòng thì theo quyền của danh mục chứa phòng.",
      ),
      kit.switchRow(
        "Bật phòng thoại tạm",
        draft.enabled,
        (on) => {
          draft.enabled = on;
          if (on && !draft.hubs.length) draft.hubs.push({ ...data.blank });
          render();
        },
        busy,
      ),
    );
    if (data.open)
      group.append(el("p", "bo-hint", `Đang có ${data.open} phòng mở.`));
    return group;
  }
  function addButton() {
    const add = button("Thêm kênh tạo phòng", "ghost small bo-test", () => {
      draft.hubs.push({ ...data.blank });
      render();
      $("tv-body").querySelector("fieldset:last-of-type input")?.focus();
    });
    add.disabled = busy;
    return add;
  }
  function saveBar() {
    const box = el("div", "savebar gc-savebar");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Thay đổi chưa lưu");
    const actions = el("div", "actions");
    const undo = button("Hoàn tác", "ghost", () => {
      draft = JSON.parse(savedJson);
      render();
    });
    const submit = button("Lưu", "primary", save);
    actions.append(undo, submit);
    box.append(el("span", "gc-dirty", "Cài đặt chưa lưu"), actions);
    bar = { box, undo, submit };
    return box;
  }
  function refresh() {
    if (!bar) return;
    bar.box.hidden = !dirty();
    bar.undo.disabled = bar.submit.disabled = busy;
    bar.submit.setAttribute("aria-busy", String(busy));
  }
  async function save() {
    if (busy) return;
    busy = true;
    render();
    try {
      apply(
        await api("/temp-voice", {
          method: "POST",
          body: JSON.stringify(draft),
        }),
      );
      status("Đã lưu thành công", "ok");
    } catch (error) {
      status(error.message, "error");
    } finally {
      busy = false;
      if (data) render();
    }
  }
  function render() {
    const body = $("tv-body");
    const head = el("div", "intro");
    head.append(el("h2", "", "Phòng thoại tạm"));
    body.replaceChildren(head);
    bar = null;
    if (!data) return;
    const panel = el("div", "bo-config-panel");
    panel.append(settings(), ...draft.hubs.map(hubCard));
    if (draft.hubs.length < data.limits.hubs) panel.append(addButton());
    body.append(panel, saveBar());
    refresh();
  }
  function apply(view) {
    data = view;
    savedJson = JSON.stringify(view.config);
    draft = JSON.parse(savedJson);
    kit.setGuild?.(view.guild);
  }
  return {
    async show() {
      try {
        const view = await api("/temp-voice");
        // Đang sửa dở thì giữ bản nháp.
        const keep = dirty() ? draft : null;
        apply(view);
        if (keep) draft = keep;
        render();
      } catch (error) {
        render();
        status(error.message, "error");
      }
    },
    dirty,
    reset() {
      data = draft = null;
      $("tv-body").replaceChildren();
    },
  };
};
