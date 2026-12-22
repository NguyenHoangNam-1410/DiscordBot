"use strict";
// Chạy auto-deploy.sh thật trên repo tạm, với pm2/npm giả.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

if (process.platform !== "linux") {
  console.log("auto deploy tests skipped (Linux only)");
  process.exit(0);
}
const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "auto-deploy-")),
);
process.on("exit", () => fs.rmSync(base, { recursive: true, force: true }));
const dev = path.join(base, "dev");
const live = path.join(base, "live");
const bin = path.join(base, "bin");
const events = path.join(base, "events");
const status = path.join(base, "status");
const write = (dir, file, text, mode) => {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, { mode });
};
const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd, encoding: "utf8" },
  ).trim();

const record = (name) =>
  `require("node:fs").appendFileSync(process.env.EVENTS, "${name} " + (process.argv[2] || "") + "\\n");`;
write(
  dev,
  "scripts/auto-deploy.sh",
  fs.readFileSync(path.join(__dirname, "auto-deploy.sh")),
);
write(dev, "scripts/deploy-notify.js", record("notify"));
write(dev, "scripts/register-commands.js", record("register"));
write(dev, "scripts/backup-database.js", record("backup"));
write(
  dev,
  "scripts/deploy-check.js",
  `if (process.env.DB_PATH !== ":memory:") process.exit(1);
   if (require("node:fs").readFileSync("src/index.js", "utf8") === "SYNTAX") process.exit(1);`,
);
write(dev, "src/index.js", "ok 1");
write(dev, "package-lock.json", "1");
write(dev, ".gitignore", ".deploy/\nlogs/\nnode_modules/\n");
// pm2 giả: "chạy" bot nghĩa là ghi ready.json, trừ khi mã nguồn là CRASH.
write(
  bin,
  "pm2",
  `#!/usr/bin/env bash
case "$1" in
  jlist) echo ">>>> cảnh báo của pm2"
    echo "[{\\"name\\":\\"game-bot\\",\\"pm2_env\\":{\\"pm_cwd\\":\\"${live}\\",\\"pm_exec_path\\":\\"${live}/src/index.js\\",\\"status\\":\\"$(cat ${status})\\"}},{\\"name\\":\\"auto-deploy\\",\\"pm2_env\\":{\\"pm_cwd\\":\\"${live}\\",\\"pm_exec_path\\":\\"${live}/scripts/auto-deploy.sh\\",\\"status\\":\\"online\\"}}]" ;;
  stop) echo "stop $2" >>"$EVENTS"; echo stopped >${status} ;;
  start) echo "start $2 $(cat ${live}/src/index.js) $(cat ${live}/node_modules/version)" >>"$EVENTS"
    echo online >${status}
    [ "$(cat ${live}/src/index.js)" = CRASH ] || echo '{"pid":${process.pid}}' >${live}/logs/ready.json ;;
esac
`,
  0o755,
);
write(
  bin,
  "npm",
  `#!/usr/bin/env bash
echo "npm $1" >>"$EVENTS"; mkdir node_modules; cp package-lock.json node_modules/version
`,
  0o755,
);
git(dev, "init", "-q", "-b", "master");
const commit = (files, message) => {
  for (const [file, text] of Object.entries(files)) write(dev, file, text);
  git(dev, "add", "-A");
  git(dev, "commit", "-q", "-m", message);
  return git(dev, "rev-parse", "HEAD");
};
commit({}, "đầu");
git(base, "clone", "-q", dev, live);
write(live, "node_modules/version", "1");
fs.writeFileSync(status, "online\n");

function run(mode = "once") {
  fs.writeFileSync(events, "");
  const result = spawnSync("bash", ["scripts/auto-deploy.sh", mode], {
    cwd: live,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      EVENTS: events,
      DEPLOY_READY_SECONDS: "1",
      DEPLOY_STABLE_SECONDS: "0",
    },
  });
  const lines = fs.readFileSync(events, "utf8").trim().split("\n");
  return { ...result, events: lines.filter(Boolean) };
}
const head = () => git(live, "rev-parse", "HEAD");
const steps = (result) => result.events.map((line) => line.split(" ")[0]);
const version = () =>
  fs.readFileSync(path.join(live, "node_modules/version"), "utf8");

let result = run();
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.deepEqual(result.events, [], "không có bản mới thì không làm gì");

let good = commit({ "src/index.js": "ok 2" }, "bản 2");
result = run();
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.deepEqual(steps(result), [
  "backup",
  "stop",
  "start",
  "register",
  "notify",
]);
assert.match(result.events[4], /✅.*bản 2/);
assert.equal(head(), good);

good = commit(
  { "src/index.js": "ok 3", "package-lock.json": "2" },
  "đổi thư viện",
);
result = run();
assert.equal(steps(result)[0], "npm");
assert.equal(result.events[3], "start game-bot ok 3 2");
assert.equal(head(), good);

// Lỗi ở bước kiểm tra: bot không bị dừng, không thử lại mỗi phút.
commit({ "src/index.js": "SYNTAX" }, "hỏng cú pháp");
result = run();
assert.equal(result.status, 1);
assert.deepEqual(steps(result), ["notify"]);
assert.equal(head(), good);
assert.deepEqual(run().events, []);
assert.deepEqual(steps(run("now")), ["notify"], "now thì thử lại");

// Lỗi lúc khởi động: quay về cả code lẫn thư viện cũ.
commit({ "src/index.js": "CRASH", "package-lock.json": "3" }, "sập");
result = run();
assert.equal(result.status, 1);
assert.deepEqual(result.events.slice(2, -1), [
  "stop game-bot",
  "start game-bot CRASH 3",
  "stop game-bot",
  "start game-bot ok 3 2",
]);
assert.match(result.events.at(-1), /quay về bản cũ/);
assert.equal(head(), good);
assert.equal(version(), "2");

const next = commit(
  { "src/index.js": "ok 4", "package-lock.json": "2" },
  "sửa",
);
// Bot do admin dừng, hoặc có file sửa tay: không đụng vào.
fs.writeFileSync(status, "stopped\n");
assert.deepEqual(run().events, []);
fs.writeFileSync(status, "online\n");
write(live, "src/index.js", "sửa tay");
result = run();
assert.match(result.events[0], /sửa tay/);
assert.equal(
  fs.readFileSync(path.join(live, "src/index.js"), "utf8"),
  "sửa tay",
);
git(live, "checkout", "-q", "src/index.js");

// Bị ngắt sau khi dừng bot và đổi code: quay về bản cũ rồi cập nhật lại.
write(live, ".deploy/in-progress", good);
git(live, "fetch", "-q");
git(live, "merge", "-q", "--ff-only", next);
fs.writeFileSync(status, "stopped\n");
result = run("now");
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.equal(result.events[1], "start game-bot ok 3 2");
assert.equal(head(), next);
assert.equal(fs.existsSync(path.join(live, ".deploy/in-progress")), false);
console.log("auto deploy tests passed");
