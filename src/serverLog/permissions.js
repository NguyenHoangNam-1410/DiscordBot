"use strict";

// Quyền bot cần ở kênh nhận log: log gửi dạng embed, xóa hàng loạt kèm file .txt.
const { PermissionFlagsBits } = require("discord.js");

const REQUIRED = [
  ["ViewChannel", "Xem kênh"],
  ["SendMessages", "Gửi tin nhắn"],
  ["EmbedLinks", "Nhúng liên kết (Embed Links)"],
  ["AttachFiles", "Đính kèm tệp (Attach Files)"],
];

// Trả về tên các quyền còn thiếu; [] nếu đủ hoặc không kiểm tra được.
function missingLogPermissions(channel, me = channel?.guild?.members?.me) {
  if (!channel || !me || typeof channel.permissionsFor !== "function")
    return [];
  const permissions = channel.permissionsFor(me);
  if (!permissions) return REQUIRED.map(([, label]) => label);
  return REQUIRED.filter(
    ([flag]) => !permissions.has(PermissionFlagsBits[flag]),
  ).map(([, label]) => label);
}

module.exports = { missingLogPermissions, REQUIRED };
