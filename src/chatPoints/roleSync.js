"use strict";

// Đồng bộ role theo mốc cho mọi người đã đủ điểm: xem trước, rồi chạy nền từng người một
// để không chiếm hết lượt gọi Discord của các tính năng khác.
const { selfAssignProblem } = require("../services/roleSafety");
const { fail } = require("./store");

const CHUNK = 100; // số thành viên tối đa mỗi lần hỏi Discord
const GAP_MS = 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createRoleSync({
  db,
  store,
  rolePlan,
  syncRoles,
  retryRoles,
  logger = null,
  now = Date.now,
  wait = sleep,
}) {
  const jobs = new Map(); // guildId → tiến độ lần chạy gần nhất

  // Gọi visit(member, plan) cho từng người đã đủ mốc thấp nhất và còn trong server.
  async function eachMember(guild, visit) {
    const { rewards } = store.config(guild.id);
    if (!rewards.length) throw fail("Chưa có mốc role nào được lưu.");
    const people = store.atLeast(guild.id, rewards[0].points);
    for (let i = 0; i < people.length; i += CHUNK) {
      const part = people.slice(i, i + CHUNK);
      const members = await guild.members.fetch({
        user: part.map((row) => row.userId),
      });
      for (const { userId } of part) {
        const member = members.get(userId);
        // Đọc lại điểm: có thể vừa thay đổi trong lúc chạy.
        const { total } = store.get(guild.id, userId);
        const plan =
          member && !member.user?.bot
            ? rolePlan(guild.id, member, total)
            : null;
        if ((await visit(member, plan, total, people.length)) === false) return;
      }
    }
  }
  async function scan(guild) {
    const out = { reached: 0, left: 0, people: 0, add: 0, remove: 0 };
    const roles = new Map(
      store.config(guild.id).rewards.map(({ roleId }) => [
        roleId,
        {
          roleId,
          add: 0,
          remove: 0,
          problem: selfAssignProblem(guild, guild.roles.cache.get(roleId), db),
        },
      ]),
    );
    await eachMember(guild, (member, plan) => {
      out.reached++;
      if (!member) out.left++;
      if (!plan || !(plan.add.length + plan.remove.length)) return;
      out.people++;
      for (const action of ["add", "remove"])
        for (const roleId of plan[action]) {
          out[action]++;
          roles.get(roleId)[action]++;
        }
    });
    return { ...out, roles: [...roles.values()] };
  }
  // Trả về promise chạy xong; trang admin không chờ mà hỏi lại bằng status().
  function start(guild, adminId) {
    const config = store.config(guild.id);
    if (config.mode !== "live")
      throw fail("Chỉ phát role khi trạng thái là Mở.");
    if (!config.rewards.length) throw fail("Chưa có mốc role nào được lưu.");
    if (jobs.get(guild.id)?.running) throw fail("Đang đồng bộ role rồi.");
    const job = {
      running: true,
      stopping: false,
      done: 0,
      total: 0,
      changed: 0,
      failed: 0,
      error: null,
      startedAt: now(),
      finishedAt: null,
    };
    jobs.set(guild.id, job);
    retryRoles(guild.id);
    return (async () => {
      try {
        await eachMember(guild, async (member, plan, total, count) => {
          if (job.stopping || store.config(guild.id).mode !== "live")
            return false;
          job.total = count;
          job.done++;
          if (!plan || !(plan.add.length + plan.remove.length)) return;
          const failed = await syncRoles(guild, member.id, total, member);
          if (failed.size) job.failed++;
          else job.changed++;
          await wait(GAP_MS);
        });
      } catch (error) {
        job.error = "Mất kết nối với Discord giữa chừng, hãy chạy lại.";
        logger?.warn(
          { guildId: guild.id, err: error.message },
          "chat points role sync failed",
        );
      } finally {
        Object.assign(job, { running: false, finishedAt: now() });
        store.log(guild.id, adminId, "sync-roles", {
          note: `Cập nhật ${job.changed} người${job.failed ? `, lỗi ${job.failed}` : ""}`,
        });
      }
    })();
  }
  function stop(guildId) {
    const job = jobs.get(guildId);
    if (job?.running) job.stopping = true;
  }

  return { scan, start, stop, status: (guildId) => jobs.get(guildId) || null };
}

module.exports = { createRoleSync };
