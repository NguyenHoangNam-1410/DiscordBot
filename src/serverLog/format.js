"use strict";

// Dựng embed (JSON thuần) cho từng loại log. Không gọi API Discord ở đây.
const { PermissionsBitField } = require("discord.js");

const COLOR = {
  create: 0x57f287,
  remove: 0xed4245,
  update: 0xfaa61a,
  info: 0x5865f2,
};

const cut = (text, max) => {
  const value = String(text ?? "");
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
};
const quote = (text, max = 1000) =>
  text ? cut(text, max) : "*(không có nội dung chữ)*";
const time = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

// user: User của discord.js hoặc { id, name, avatar }.
function person(user) {
  if (!user) return null;
  const name =
    user.name ||
    user.globalName ||
    user.username ||
    user.user?.username ||
    user.displayName ||
    user.id;
  const avatar =
    user.avatar && /^https?:/.test(user.avatar)
      ? user.avatar
      : typeof user.displayAvatarURL === "function"
        ? user.displayAvatarURL({ size: 128 })
        : null;
  return { id: String(user.id), name: String(name), avatar };
}
function author(user) {
  const who = person(user);
  if (!who) return undefined;
  return who.avatar
    ? { name: cut(who.name, 256), icon_url: who.avatar }
    : { name: cut(who.name, 256) };
}
const mention = (user) =>
  user ? `<@${user.id}> · ${person(user).name}` : "Không rõ";

function embed({ color, user, description, fields, footer, thumbnail, at }) {
  const value = {
    color,
    description: cut(description, 4000),
    timestamp: new Date(at ?? Date.now()).toISOString(),
  };
  const head = author(user);
  if (head) value.author = head;
  if (fields?.length)
    value.fields = fields
      .filter((field) => field && field.value)
      .slice(0, 25)
      .map((field) => ({
        name: cut(field.name, 256),
        value: cut(field.value, 1024),
        inline: Boolean(field.inline),
      }));
  if (footer) value.footer = { text: cut(footer, 2048) };
  if (thumbnail) value.thumbnail = { url: thumbnail };
  return value;
}

// "2 năm, 8 tháng, 24 ngày" tính theo lịch.
function accountAge(createdAt, now = Date.now()) {
  const from = new Date(createdAt),
    to = new Date(now);
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  let months = to.getUTCMonth() - from.getUTCMonth();
  let days = to.getUTCDate() - from.getUTCDate();
  if (days < 0) {
    months--;
    days += new Date(
      Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 0),
    ).getUTCDate();
  }
  if (months < 0) {
    years--;
    months += 12;
  }
  const parts = [];
  if (years > 0) parts.push(`${years} năm`);
  if (months > 0) parts.push(`${months} tháng`);
  if (days > 0 || !parts.length) parts.push(`${days} ngày`);
  return parts.join(", ");
}

// ---- Chat log ----
// Ảnh: theo content type, bản cũ không có thì đoán theo đuôi file.
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)(?:$|\?)/i;
const isImage = (file) =>
  Boolean(file.url) &&
  (file.type ? file.type.startsWith("image/") : IMAGE_EXT.test(file.name));
const fileName = (file) => (typeof file === "string" ? file : file.name);
// Sticker Lottie (định dạng 3) là JSON động, Discord không hiện được trong embed.
function stickerUrl(sticker) {
  if (sticker.format === 3) return null;
  return `https://media.discordapp.net/stickers/${sticker.id}.${sticker.format === 4 ? "gif" : "png"}?size=160`;
}
function messageDeleted(row, at) {
  const attachments = row.attachments || [];
  const stickers = row.stickers || [];
  const files = attachments.length
    ? attachments
        .map((file) =>
          file.url
            ? `📎 [${cut(file.name, 80)}](${file.url})`
            : `📎 ${fileName(file)}`,
        )
        .join("\n")
    : null;
  const image = attachments.find(isImage);
  const sticker = stickers.map(stickerUrl).find(Boolean);
  const text =
    row.content || attachments.length || stickers.length
      ? cut(row.content, 3500)
      : quote(row.content);
  const value = embed({
    color: COLOR.remove,
    user: { id: row.authorId, name: row.authorName, avatar: row.authorAvatar },
    description: `**Tin nhắn của <@${row.authorId}> bị xóa ở <#${row.channelId}>**${text ? `\n${text}` : ""}`,
    fields: [
      { name: "Tệp đính kèm", value: files },
      {
        name: "Sticker",
        value: stickers.length
          ? stickers.map((item) => `\`${cut(item.name, 60)}\``).join(" ")
          : null,
      },
    ],
    // Ảnh đầu tiên hiện lớn; sticker hiện lớn nếu không có ảnh, còn không thì hiện nhỏ.
    thumbnail: image && sticker ? sticker : undefined,
    footer: `Tác giả: ${row.authorId} · Tin: ${row.id}`,
    at,
  });
  const big = image?.url || sticker;
  if (big) value.image = { url: big };
  return value;
}
// ---- Diff sửa tin: gạch chân phần bị bỏ (Trước) và phần thêm vào (Sau), giống Dyno ----
// Emoji server, mention, giờ và lệnh slash: tách hay thêm \ vào giữa thì Discord hiện mã thô.
const TOKEN =
  /(<a?:\w+:\d+>|<(?:@[!&]?|#)\d+>|<t:-?\d+(?::\w)?>|<\/[^:<>\n]+:\d+>)/;
const segmenter = new Intl.Segmenter("vi", { granularity: "grapheme" });
// split với nhóm bắt: phần tử lẻ là mã Discord, giữ nguyên khối.
const graphemes = (text) =>
  text
    .split(TOKEN)
    .flatMap((part, index) =>
      index % 2
        ? [part]
        : [...segmenter.segment(part)].map((item) => item.segment),
    );
const escapeMd = (text) =>
  text
    .split(TOKEN)
    .map((part, index) =>
      index % 2 ? part : part.replace(/[\\*_~`|]/g, "\\$&"),
    )
    .join("")
    .replace(/^([#>-])/gm, "\\$1");
// Ký tự với tin ngắn; tin dài thì so theo từ để bảng LCS không quá lớn.
function tokens(before, after) {
  const a = graphemes(before),
    b = graphemes(after);
  if (a.length * b.length <= 400_000) return [a, b];
  const words = (text) => text.split(/(\s+)/).filter(Boolean);
  return [words(before), words(after)];
}
function diffMarkup(before, after) {
  // Cắt phần đầu/cuối giống nhau trước, chỉ chạy LCS trên đoạn ở giữa.
  const ga = graphemes(before),
    gb = graphemes(after);
  let start = 0;
  while (start < ga.length && start < gb.length && ga[start] === gb[start])
    start++;
  let end = 0;
  while (
    end < ga.length - start &&
    end < gb.length - start &&
    ga[ga.length - 1 - end] === gb[gb.length - 1 - end]
  )
    end++;
  const head = ga.slice(0, start).join("");
  const tail = end ? ga.slice(ga.length - end).join("") : "";
  const [a, b] = tokens(
    ga.slice(start, ga.length - end).join(""),
    gb.slice(start, gb.length - end).join(""),
  );
  if (a.length * b.length > 1_000_000) return null;
  const n = a.length,
    m = b.length,
    w = m + 1;
  const lcs = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  const left = [{ text: head, changed: false }],
    right = [{ text: head, changed: false }];
  const push = (list, text, changed) => {
    const last = list[list.length - 1];
    if (last && last.changed === changed) last.text += text;
    else list.push({ text, changed });
  };
  let i = 0,
    j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      push(left, a[i++], false);
      push(right, b[j++], false);
    } else if (j < m && (i === n || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j]))
      push(right, b[j++], true);
    else push(left, a[i++], true);
  }
  const render = (list) =>
    list
      .map(({ text, changed }) => {
        const safe = escapeMd(text);
        if (!changed || !text.trim()) return safe;
        // Giữ khoảng trắng đầu/cuối ngoài dấu __ để Discord vẫn hiểu là gạch chân.
        const [, lead, core, tail] = safe.match(/^(\s*)([\s\S]*?)(\s*)$/);
        return `${lead}__${core}__${tail}`;
      })
      .join("");
  push(left, tail, false);
  push(right, tail, false);
  return { before: render(left), after: render(right) };
}
function editFields(before, after) {
  if (before == null)
    return [
      { name: "Trước", value: "*(không rõ)*" },
      { name: "Sau", value: quote(after) },
    ];
  const marked = before && after ? diffMarkup(before, after) : null;
  // Diff quá dài sẽ bị cắt giữa dấu __, nên khi đó hiện bản thường.
  if (marked && marked.before.length <= 1024 && marked.after.length <= 1024)
    return [
      { name: "Trước", value: marked.before },
      { name: "Sau", value: marked.after },
    ];
  return [
    { name: "Trước", value: quote(before) },
    { name: "Sau", value: quote(after) },
  ];
}
function messageEdited({ row, before, after, url }, at) {
  return embed({
    color: COLOR.update,
    user: { id: row.authorId, name: row.authorName, avatar: row.authorAvatar },
    description: `**<@${row.authorId}> đã sửa tin ở <#${row.channelId}>** · [Xem tin](${url})`,
    fields: editFields(before, after),
    footer: `Tác giả: ${row.authorId} · Tin: ${row.id}`,
    at,
  });
}
function bulkDeleted({ channelId, count, rows, executor = null }, at) {
  const lines = rows
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(
      (row) =>
        `[${new Date(row.createdAt).toISOString()}] ${row.authorName || row.authorId} (${row.authorId}): ${row.content}${row.attachments.length ? ` [${row.attachments.map((file) => (file.url ? `${fileName(file)} ${file.url}` : fileName(file))).join(", ")}]` : ""}${row.stickers?.length ? ` [sticker: ${row.stickers.map((item) => item.name).join(", ")}]` : ""}`,
    );
  return {
    embed: embed({
      color: COLOR.remove,
      user: executor,
      description: `**${count} tin nhắn bị xóa hàng loạt ở <#${channelId}>**\nĐã lưu được nội dung của ${rows.length} tin${rows.length ? " (file đính kèm)" : ""}.`,
      fields: [
        {
          name: "Người thực hiện",
          value: executor ? mention(executor) : "Không rõ",
        },
      ],
      at,
    }),
    file: rows.length
      ? {
          name: `xoa-hang-loat-${channelId}.txt`,
          data: lines.join("\n"),
        }
      : null,
  };
}

// ---- Mod log ----
const MOD_LABELS = {
  ban: ["🔨 Thành viên bị ban", COLOR.remove],
  hardban: ["🔨 Thành viên bị hardban", COLOR.remove],
  softban: ["🔨 Thành viên bị softban", COLOR.remove],
  unban: ["♻️ Thành viên được gỡ ban", COLOR.create],
  kick: ["👢 Thành viên bị kick", COLOR.remove],
  mute: ["🔇 Thành viên bị mute", COLOR.update],
  hardmute: ["🔇 Thành viên bị hardmute", COLOR.update],
  unmute: ["🔊 Thành viên được gỡ mute", COLOR.create],
  timeout: ["⏳ Thành viên bị timeout", COLOR.update],
  untimeout: ["⏳ Thành viên được gỡ timeout", COLOR.create],
};
function modAction({ action, target, moderator, reason, expiresAt }, at) {
  const [title, color] = MOD_LABELS[action] || [`Xử lý: ${action}`, COLOR.info];
  return embed({
    color,
    user: target,
    description: `**${title}**`,
    fields: [
      { name: "Thành viên", value: mention(target), inline: true },
      { name: "Người thực hiện", value: mention(moderator), inline: true },
      {
        name: "Thời hạn",
        value: expiresAt
          ? `Đến ${time(expiresAt, "f")} (${time(expiresAt)})`
          : null,
      },
      { name: "Lý do", value: reason ? cut(reason, 1000) : "Không có" },
    ],
    footer: target ? `ID: ${target.id}` : undefined,
    at,
  });
}

function purged({ channelId, moderator, count }, at) {
  return embed({
    color: COLOR.remove,
    user: moderator,
    description: "**🧹 Xóa tin hàng loạt**",
    fields: [
      { name: "Người thực hiện", value: mention(moderator), inline: true },
      { name: "Kênh", value: `<#${channelId}>`, inline: true },
      { name: "Số tin", value: String(count), inline: true },
    ],
    at,
  });
}

function announcement(event, at) {
  const { guildId, channelId, messageId, sender, style, ping, title, text } =
    event;
  const body = [title, text].filter(Boolean).join("\n");
  return embed({
    color: COLOR.info,
    user: sender,
    description: "**📢 Đăng thông báo**",
    fields: [
      { name: "Người gửi", value: mention(sender), inline: true },
      { name: "Kênh", value: `<#${channelId}>`, inline: true },
      {
        name: "Kiểu",
        value: style === "dialog" ? "Khung (embed)" : "Tin thường",
        inline: true,
      },
      { name: "Ping", value: ping || "Không" },
      {
        name: "Nội dung",
        value: cut(body, 1000) || "Chỉ có ảnh",
      },
      ...(event.banner ? [{ name: "Banner", value: "Có ảnh kèm theo" }] : []),
      {
        name: "Tin",
        value: `[Mở tin](https://discord.com/channels/${guildId}/${channelId}/${messageId})`,
      },
    ],
    footer: sender ? `ID: ${sender.id}` : undefined,
    at,
  });
}

// ---- Role log ----
function permissionDiff(before, after) {
  try {
    const a = new Set(new PermissionsBitField(BigInt(before || 0)).toArray());
    const b = new Set(new PermissionsBitField(BigInt(after || 0)).toArray());
    const added = [...b].filter((flag) => !a.has(flag));
    const removed = [...a].filter((flag) => !b.has(flag));
    return [
      ...added.map((flag) => `＋ ${flag}`),
      ...removed.map((flag) => `－ ${flag}`),
    ].join("\n");
  } catch {
    return "Đã thay đổi";
  }
}
const hex = (value) =>
  value ? `#${Number(value).toString(16).padStart(6, "0")}` : "mặc định";
function roleChanges(changes = []) {
  const fields = [];
  for (const change of changes) {
    if (change.key === "name")
      fields.push({
        name: "Tên",
        value: `${change.old ?? "?"} → ${change.new ?? "?"}`,
      });
    else if (change.key === "color")
      fields.push({
        name: "Màu",
        value: `${hex(change.old)} → ${hex(change.new)}`,
      });
    else if (change.key === "permissions")
      fields.push({
        name: "Quyền",
        value: permissionDiff(change.old, change.new) || "Không đổi",
      });
    else if (change.key === "hoist")
      fields.push({ name: "Hiện riêng", value: change.new ? "Bật" : "Tắt" });
    else if (change.key === "mentionable")
      fields.push({ name: "Cho phép nhắc", value: change.new ? "Bật" : "Tắt" });
  }
  return fields;
}
function roleEvent({ kind, role, executor, changes, reason }, at) {
  const title = {
    create: ["✨ Role được tạo", COLOR.create],
    delete: ["🗑️ Role bị xóa", COLOR.remove],
    update: ["✏️ Role được sửa", COLOR.update],
  }[kind];
  const label =
    kind === "delete" ? `**${role.name}**` : `<@&${role.id}> (${role.name})`;
  return embed({
    color: title[1],
    user: executor,
    description: `**${title[0]}:** ${label}`,
    fields: [
      ...(kind === "update" ? roleChanges(changes) : []),
      { name: "Người thực hiện", value: mention(executor) },
      { name: "Lý do", value: reason ? cut(reason, 1000) : null },
    ],
    footer: `Role: ${role.id}`,
    at,
  });
}
function memberRoles({ target, executor, added, removed, reason }, at) {
  const list = (roles) => roles.map((role) => `<@&${role.id}>`).join(" ");
  return embed({
    color:
      added.length && !removed.length
        ? COLOR.create
        : removed.length && !added.length
          ? COLOR.remove
          : COLOR.update,
    user: target,
    description: `**Role của <@${target.id}> thay đổi**`,
    fields: [
      { name: "Thêm", value: added.length ? list(added) : null, inline: true },
      {
        name: "Gỡ",
        value: removed.length ? list(removed) : null,
        inline: true,
      },
      {
        name: "Người thực hiện",
        // Role chọn ở Onboarding, Kênh & Vai trò được Discord ghi là do chính người đó làm.
        value:
          mention(executor) +
          (executor?.id === target.id
            ? "\nTự chọn ở Onboarding / Kênh & Vai trò, hoặc tự gắn"
            : ""),
      },
      { name: "Lý do", value: reason ? cut(reason, 1000) : null },
    ],
    footer: `ID: ${target.id}`,
    at,
  });
}

// ---- Sự kiện kênh (đi chung mod log) ----
const CHANNEL_TYPES = {
  0: "Kênh chữ",
  2: "Kênh thoại",
  4: "Danh mục",
  5: "Thông báo",
  13: "Sân khấu",
  15: "Forum",
  16: "Media",
};
const onOff = (value) => (value ? "Bật" : "Tắt");
function channelChanges(changes = []) {
  const fields = [];
  const pair = (change, show = (v) => v ?? "*(trống)*") =>
    `${show(change.old)} → ${show(change.new)}`;
  for (const change of changes) {
    if (change.key === "name")
      fields.push({ name: "Tên", value: pair(change) });
    else if (change.key === "topic")
      fields.push({
        name: "Chủ đề",
        value: pair(change, (v) => (v ? cut(v, 450) : "*(trống)*")),
      });
    else if (change.key === "rate_limit_per_user")
      fields.push({
        name: "Slowmode",
        value: pair(change, (v) => (v ? `${v} giây` : "Tắt")),
      });
    else if (change.key === "nsfw")
      fields.push({ name: "NSFW", value: pair(change, onOff) });
    else if (change.key === "parent_id")
      fields.push({
        name: "Danh mục",
        value: pair(change, (v) => (v ? `<#${v}>` : "Không có")),
      });
    else if (change.key === "bitrate")
      fields.push({
        name: "Bitrate",
        value: pair(change, (v) => (v ? `${Math.round(v / 1000)} kbps` : "?")),
      });
    else if (change.key === "user_limit")
      fields.push({
        name: "Giới hạn người",
        value: pair(change, (v) => (v ? String(v) : "Không giới hạn")),
      });
  }
  return fields;
}
function channelEvent({ kind, channel, executor, changes, reason }, at) {
  const [title, color] = {
    create: ["📁 Kênh được tạo", COLOR.create],
    update: ["✏️ Kênh được sửa", COLOR.update],
    delete: ["🗑️ Kênh bị xóa", COLOR.remove],
  }[kind];
  const label =
    kind === "delete"
      ? `**#${channel.name}**`
      : `<#${channel.id}> (#${channel.name})`;
  return embed({
    color,
    user: executor,
    description: `**${title}:** ${label}`,
    fields: [
      kind === "update"
        ? null
        : {
            name: "Loại",
            value: CHANNEL_TYPES[channel.type] || null,
            inline: true,
          },
      ...(kind === "update" ? channelChanges(changes) : []),
      { name: "Người thực hiện", value: mention(executor) },
      { name: "Lý do", value: reason ? cut(reason, 1000) : null },
    ],
    footer: `Kênh: ${channel.id}`,
    at,
  });
}
// Quyền riêng của role/người trong một kênh (permission overwrite).
function overwriteEvent(
  { kind, channel, executor, subject, changes, reason },
  at,
) {
  const [title, color] = {
    create: ["🔐 Thêm quyền riêng cho kênh", COLOR.create],
    update: ["🔐 Sửa quyền riêng của kênh", COLOR.update],
    delete: ["🔐 Xóa quyền riêng của kênh", COLOR.remove],
  }[kind];
  const who = subject.isRole
    ? subject.id === subject.guildId
      ? "@everyone"
      : `<@&${subject.id}>`
    : `<@${subject.id}>`;
  const change = (key) => changes.find((item) => item.key === key);
  const diff = (key) => {
    const value = change(key);
    if (!value) return null;
    return (
      permissionDiff(
        kind === "create" ? "0" : value.old,
        kind === "delete" ? "0" : value.new,
      ) || null
    );
  };
  return embed({
    color,
    user: executor,
    description: `**${title}:** <#${channel.id}> · ${who}`,
    fields: [
      { name: "✅ Cho phép", value: diff("allow"), inline: true },
      { name: "⛔ Từ chối", value: diff("deny"), inline: true },
      { name: "Người thực hiện", value: mention(executor) },
      { name: "Lý do", value: reason ? cut(reason, 1000) : null },
    ],
    footer: `Kênh: ${channel.id}`,
    at,
  });
}

// ---- Automod log ----
const AUTOMOD_RULES = {
  words: "🚫 Từ cấm",
  spam: "📢 Spam nhiều kênh",
  honeypot: "🪤 Kênh bẫy",
};
const AUTOMOD_ACTIONS = {
  delete: "Xóa tin",
  warn: "Xóa tin + cảnh cáo",
  mute: "Xóa tin + mute",
  kick: "Xóa tin + kick",
  ban: "Xóa tin + ban",
};
function automodEvent(event, at) {
  const action =
    (AUTOMOD_ACTIONS[event.action] || event.action) +
    (event.duration ? ` (${event.duration})` : "");
  const result = event.result?.ok
    ? event.result.note
      ? `✅ ${event.result.note}`
      : "✅ Thành công"
    : `❌ ${event.result?.error || "Thất bại"}`;
  return embed({
    color: event.result?.ok ? COLOR.update : COLOR.remove,
    user: event.user,
    description: `**${AUTOMOD_RULES[event.rule] || event.rule}${event.ruleName ? `: ${cut(event.ruleName, 40)}` : ""}** · ${mention(event.user)} ở <#${event.channelId}>`,
    fields: [
      {
        name: "Từ khớp",
        value: event.matched ? `\`${cut(event.matched, 100)}\`` : null,
        inline: true,
      },
      {
        name: "Số kênh",
        value: event.channels ? String(event.channels) : null,
        inline: true,
      },
      { name: "Hành động", value: action, inline: true },
      {
        name: "Kết quả",
        value: `${result} · đã xóa ${event.deleted} tin`,
        inline: true,
      },
      { name: "Nội dung", value: quote(event.content, 1000) },
    ],
    footer: event.user ? `ID: ${event.user.id}` : undefined,
    at,
  });
}

// ---- Voice log ----
function voiceEvent({ kind, user, from, to, fromName, toName }, at) {
  const place = (id, name) =>
    name ? `\`${name.replaceAll("`", "'")}\`` : `<#${id}>`;
  const [source, target] = [place(from, fromName), place(to, toName)];
  const [text, color] = {
    join: [`**<@${user.id}> vào kênh thoại ${target}**`, COLOR.create],
    leave: [`**<@${user.id}> rời kênh thoại ${source}**`, COLOR.remove],
    move: [
      `**<@${user.id}> chuyển kênh thoại** ${source} → ${target}`,
      COLOR.update,
    ],
  }[kind];
  return embed({
    color,
    user,
    description: text,
    footer: `ID: ${user.id}`,
    at,
  });
}

// ---- Member log ----
function memberJoined({ user, createdAt, memberCount }, at) {
  const now = at ?? Date.now();
  const fresh = now - createdAt < 7 * 24 * 60 * 60_000;
  return embed({
    color: COLOR.create,
    user,
    description: `**Thành viên vào server**\n${mention(user)}`,
    fields: [
      {
        name: "Tuổi tài khoản",
        value: `${accountAge(createdAt, now)}${fresh ? " ⚠️ tài khoản mới" : ""}`,
      },
      {
        name: "Thành viên thứ",
        value: memberCount ? String(memberCount) : null,
      },
    ],
    thumbnail: person(user).avatar,
    footer: `ID: ${user.id}`,
    at,
  });
}
function memberLeft({ user, joinedAt, roles }, at) {
  return embed({
    color: COLOR.remove,
    user,
    description: `**Thành viên rời server**\n${mention(user)}`,
    fields: [
      {
        name: "Đã ở server",
        value: joinedAt ? accountAge(joinedAt, at ?? Date.now()) : null,
      },
      {
        name: "Role",
        value: roles?.length ? roles.map((id) => `<@&${id}>`).join(" ") : null,
      },
    ],
    thumbnail: person(user).avatar,
    footer: `ID: ${user.id}`,
    at,
  });
}
function nicknameChanged({ target, executor, before, after }, at) {
  return embed({
    color: COLOR.update,
    user: target,
    description: `**<@${target.id}> đổi biệt danh**`,
    fields: [
      { name: "Trước", value: before || "*(không có)*", inline: true },
      { name: "Sau", value: after || "*(không có)*", inline: true },
      executor && executor.id !== target.id
        ? { name: "Người thực hiện", value: mention(executor) }
        : null,
    ],
    footer: `ID: ${target.id}`,
    at,
  });
}

module.exports = {
  COLOR,
  accountAge,
  person,
  messageDeleted,
  messageEdited,
  bulkDeleted,
  purged,
  modAction,
  announcement,
  roleEvent,
  memberRoles,
  voiceEvent,
  memberJoined,
  memberLeft,
  nicknameChanged,
  permissionDiff,
  roleChanges,
  diffMarkup,
  channelChanges,
  channelEvent,
  overwriteEvent,
  automodEvent,
};
