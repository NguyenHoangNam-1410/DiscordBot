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
  function placeField(id, key, options) {
    return compose.channelField(id, {
      value: draft[key],
      disabled: busy,
      onPick(value) {
        draft[key] = value;
        render();
      },
      ...options,
    });
  }
  function settings() {
    const group = el("div", "bo-group");
    group.append(
      el(
        "p",
        "muted",
        "Thành viên vào kênh tạo phòng, bot mở một kênh thoại riêng và chuyển họ sang. Chủ phòng khóa, ẩn, đổi tên, giới hạn, cho phép hoặc chặn người bằng nút trong khung chat của phòng. Hết người thì phòng tự xóa.",
      ),
      kit.switchRow(
        "Bật phòng thoại tạm",
        draft.enabled,
        (on) => {
          draft.enabled = on;
          render();
        },
        busy,
      ),
    );
    if (data.open)
      group.append(el("p", "bo-hint", `Đang có ${data.open} phòng mở.`));
    const name = el("input", "ga-input");
    name.setAttribute("aria-label", "Tên phòng");
    const limit = el("input", "st-select bo-number");
    [limit.min, limit.max] = data.limits.userLimit.map(String);
    limit.type = "number";
    limit.value = String(draft.userLimit);
    limit.disabled = busy;
    limit.setAttribute("aria-label", "Giới hạn số người");
    limit.addEventListener("input", () => {
      draft.userLimit = limit.value === "" ? "" : Number(limit.value);
      refresh();
    });
    const form = el("div", "nc-form");
    form.append(
      placeField("tv-hub", "hubId", {
        channels: data.channels,
        label: "Kênh tạo phòng",
        noun: "Kênh",
        placeholder: "Tìm kênh thoại…",
        ariaLabel: "Chọn kênh tạo phòng",
        hint: "Ai kết nối được vào kênh này thì tạo được phòng. Chỉnh bằng quyền của kênh trên Discord.",
      }),
      placeField("tv-category", "categoryId", {
        channels: data.categories,
        label: "Danh mục chứa phòng",
        noun: "Danh mục",
        placeholder: "Tìm danh mục…",
        ariaLabel: "Chọn danh mục chứa phòng",
        hint: "Phòng mới theo quyền của danh mục này: ai xem được danh mục thì thấy phòng. Để trống = cùng danh mục với kênh tạo phòng.",
      }),
      field(
        "Tên phòng",
        counted(name, data.limits.name, {
          value: draft.name,
          disabled: busy,
          onInput(value) {
            draft.name = value;
            refresh();
          },
        }),
        "{user} là tên hiển thị của người tạo.",
      ),
      field(
        "Giới hạn số người",
        limit,
        "Mức ban đầu, chủ phòng đổi được. 0 = không giới hạn.",
      ),
    );
    group.append(form);
    return group;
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
    panel.append(settings());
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
