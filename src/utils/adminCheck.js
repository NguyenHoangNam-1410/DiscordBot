// Nhóm admin = chủ bot (ADMIN_USER_ID), người có quyền Administrator hoặc có role được cấp
// quyền "admin" trên trang quản trị web. Xem src/services/permissionService.js.
const { isAdminInteraction } = require("../services/permissionService");

module.exports = { isAdminInteraction };
