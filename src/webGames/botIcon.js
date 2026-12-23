"use strict";

const REFRESH_MS = 60 * 60_000;
const IMAGE = { extension: "png", size: 128 };

// Link ảnh dùng làm icon tab trình duyệt: App Icon đặt trong Discord Developer Portal,
// không có hoặc không đọc được thì dùng avatar của bot. Hỏi lại Discord mỗi giờ một lần.
function createBotIcon(client, { now = Date.now } = {}) {
  let cached = null;
  let expires = 0;
  let pending = null;
  async function load() {
    let url = null;
    try {
      // Lúc bot kết nối, Discord chỉ gửi ID ứng dụng nên phải đọc thêm mới có icon.
      url = (await client.application?.fetch())?.iconURL(IMAGE) || null;
    } catch {}
    cached = url || client.user?.displayAvatarURL(IMAGE) || null;
    // Bot chưa sẵn sàng thì không nhớ, lần sau hỏi lại.
    expires = cached ? now() + REFRESH_MS : 0;
    return cached;
  }
  return () => {
    if (now() < expires) return Promise.resolve(cached);
    return (pending ||= load().finally(() => (pending = null)));
  };
}

module.exports = { createBotIcon };
