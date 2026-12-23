"use strict";

// Ảnh bảng xếp hạng cho /diemchat top.
const { fetchAvatar } = require("../services/profileCardService");
const { renderRankBoard, drawable } = require("../services/rankBoardImage");

// Tiến độ từ mốc đã đạt tới mốc kế tiếp; null = server chưa đặt mốc nào.
function progressOf(total, rewards) {
  if (!rewards.length) return null;
  const index = rewards.findIndex((row) => row.points > total);
  if (index < 0) return { ratio: 1, next: null, roleId: rewards.at(-1).roleId };
  const from = index ? rewards[index - 1].points : 0;
  const next = rewards[index];
  return {
    ratio: Math.max(0, (total - from) / (next.points - from)),
    next,
    roleId: next.roleId,
  };
}

// rows: [{ rank, total, name, username, avatarUrl, gone, mine, progress, color }]
async function renderBoard(rows) {
  const avatars = await Promise.all(
    rows.map((row) => fetchAvatar(row.avatarUrl)),
  );
  return renderRankBoard(
    rows.map((row, index) => ({
      rank: row.rank,
      name: row.gone ? "Đã rời server" : drawable(row.name, row.username),
      value: row.total,
      icon: avatars[index],
      letter: row.gone ? "–" : null,
      // Chưa đạt mốc thì luôn chừa một khoảng, tránh nhầm với đã đạt mốc cao nhất.
      ratio: row.progress
        ? row.progress.next
          ? Math.min(0.98, row.progress.ratio)
          : 1
        : 0,
      color: row.color,
      mine: row.mine,
      muted: row.gone,
    })),
  );
}

module.exports = { renderBoard, progressOf, drawable };
