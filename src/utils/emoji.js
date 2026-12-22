"use strict";

// Đúng 1 emoji Unicode (cờ, phím số, biến thể màu da, chuỗi ghép ZWJ).
const UNICODE_EMOJI =
  /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F?)(?:\p{Emoji_Modifier}|\uFE0F)*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u;
const CUSTOM_EMOJI = /^<a?:\w{2,32}:(\d{17,20})>$/;

// Khóa so sánh: ID với emoji server, ký tự (bỏ biến thể FE0F) với emoji thường.
// Nhận chuỗi "<:ten:ID>" / "🎮" hoặc emoji của discord.js { id, name }.
function emojiKey(emoji) {
  if (emoji && typeof emoji === "object")
    return emoji.id ? String(emoji.id) : emojiKey(emoji.name);
  const text = String(emoji ?? "");
  return CUSTOM_EMOJI.exec(text)?.[1] || text.replaceAll("\uFE0F", "");
}
// ":ten:" → "<:ten:ID>" nếu server có emoji đó; emoji đã ở dạng đầy đủ giữ nguyên.
function expandEmoji(guild, text) {
  return String(text ?? "").replace(
    /(<a?:\w{2,32}:\d+>)|:([\w~]{2,32}):/g,
    (all, full, name) =>
      full ||
      String(
        guild.emojis?.cache?.find?.(
          (emoji) => emoji.name === name && emoji.available !== false,
        ) || all,
      ),
  );
}

module.exports = { UNICODE_EMOJI, CUSTOM_EMOJI, emojiKey, expandEmoji };
