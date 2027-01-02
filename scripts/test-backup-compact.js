"use strict";

// Bản backup được thu gọn khi database nhiều chỗ trống; database đang chạy giữ nguyên.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-compact-"));
process.env.DB_PATH = path.join(dir, "game-bot.sqlite");
process.env.DB_BACKUP_DIR = path.join(dir, "backups");
const { db } = require("../src/db");
const {
  runDatabaseBackup,
  cleanupStaleBackupFiles,
} = require("../src/services/databaseBackupService");

const MB = 1024 * 1024;
const size = (file) => fs.statSync(file).size;
const backups = () => fs.readdirSync(process.env.DB_BACKUP_DIR);
const schemaOf = (source) =>
  source.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY name").all();

async function main() {
  db.exec("CREATE TABLE compact_test (id INTEGER PRIMARY KEY, text TEXT)");
  const add = db.prepare("INSERT INTO compact_test(text) VALUES(?)");
  const fill = db.transaction((count) => {
    for (let i = 0; i < count; i++) add.run(`${i}:` + "x".repeat(10_000));
  });
  fill(800);

  // Không có chỗ trống đáng kể: giữ nguyên.
  let result = await runDatabaseBackup();
  assert.equal(result.savedBytes, 0);
  const full = size(result.destination);

  db.prepare("DELETE FROM compact_test WHERE id>20").run();
  db.pragma("user_version = 77");
  const pages = db.pragma("page_count", { simple: true });
  result = await runDatabaseBackup();
  assert.equal(result.verified, true);
  assert.ok(result.savedBytes > 7 * MB, String(result.savedBytes));
  assert.ok(size(result.destination) < full - 7 * MB);
  assert.equal(
    db.pragma("page_count", { simple: true }),
    pages,
    "không đụng tới database đang chạy",
  );
  const copy = new Database(result.destination, { readonly: true });
  assert.equal(copy.pragma("integrity_check", { simple: true }), "ok");
  assert.equal(copy.pragma("journal_mode", { simple: true }), "delete");
  assert.equal(copy.pragma("user_version", { simple: true }), 77);
  assert.deepEqual(schemaOf(copy), schemaOf(db));
  const rows = "SELECT * FROM compact_test ORDER BY id";
  assert.deepEqual(copy.prepare(rows).all(), db.prepare(rows).all());
  copy.close();
  assert.ok(
    backups().every((name) => name.endsWith(".sqlite")),
    "không sót file tạm",
  );

  // Thu gọn lỗi (ổ đầy…): vẫn có bản backup đầy đủ.
  const { rename } = fs.promises;
  fs.promises.rename = (from, to) =>
    from.endsWith("-compact")
      ? Promise.reject(new Error("ENOSPC"))
      : rename(from, to);
  result = await runDatabaseBackup();
  fs.promises.rename = rename;
  assert.equal(result.savedBytes, 0);
  assert.equal(result.verified, true);
  assert.ok(size(result.destination) > 7 * MB);
  assert.ok(backups().every((name) => name.endsWith(".sqlite")));

  // Bot bị tắt giữa lúc thu gọn: file dở được dọn ở lần sau.
  const stale = path.join(
    process.env.DB_BACKUP_DIR,
    path.basename(result.destination) + ".partial-compact",
  );
  fs.writeFileSync(stale, "x");
  fs.utimesSync(stale, 1, 1);
  await cleanupStaleBackupFiles();
  assert.equal(fs.existsSync(stale), false);
}

main()
  .then(() => console.log("backup compact tests passed"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
