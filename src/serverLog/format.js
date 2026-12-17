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
function messageDeleted(row, at) {
  const files = row.attachments?.length
    ? row.attachments.map((name) => `📎 ${name}`).join("\n")
    : null;
  return embed({
    color: COLOR.remove,
    user: { id: row.authorId, name: row.authorName, avatar: row.authorAvatar },
    description: `**Tin nhắn của <@${row.authorId}> bị xóa ở <#${row.channelId}>**\n${quote(row.content, 3500)}`,
    fields: [{ name: "Tệp đính kèm", value: files }],
    footer: `Tác giả: ${row.authorId} · Tin: ${row.id}`,
    at,
  });
}
function messageEdited({ row, before, after, url }, at) {
  return embed({
    color: COLOR.update,
    user: { id: row.authorId, name: row.authorName, avatar: row.authorAvatar },
    description: `**<@${row.authorId}> đã sửa tin ở <#${row.channelId}>** · [Xem tin](${url})`,
    fields: [
      { name: "Trước", value: before == null ? "*(không rõ)*" : quote(before) },
      { name: "Sau", value: quote(after) },
    ],
    footer: `Tác giả: ${row.authorId} · Tin: ${row.id}`,
    at,
  });
}
function bulkDeleted({ channelId, count, rows }, at) {
  const lines = rows
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(
      (row) =>
        `[${new Date(row.createdAt).toISOString()}] ${row.authorName || row.authorId} (${row.authorId}): ${row.content}${row.attachments.length ? ` [${row.attachments.join(", ")}]` : ""}`,
    );
  return {
    embed: embed({
      color: COLOR.remove,
      description: `**${count} tin nhắn bị xóa hàng loạt ở <#${channelId}>**\nĐã lưu được nội dung của ${rows.length} tin${rows.length ? " (file đính kèm)" : ""}.`,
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
      { name: "Người thực hiện", value: mention(executor) },
      { name: "Lý do", value: reason ? cut(reason, 1000) : null },
    ],
    footer: `ID: ${target.id}`,
    at,
  });
}

// ---- Voice log ----
function voiceEvent({ kind, user, from, to }, at) {
  const [text, color] = {
    join: [`**<@${user.id}> vào kênh thoại <#${to}>**`, COLOR.create],
    leave: [`**<@${user.id}> rời kênh thoại <#${from}>**`, COLOR.remove],
    move: [
      `**<@${user.id}> chuyển kênh thoại** <#${from}> → <#${to}>`,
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
  modAction,
  roleEvent,
  memberRoles,
  voiceEvent,
  memberJoined,
  memberLeft,
  nicknameChanged,
  permissionDiff,
  roleChanges,
};
