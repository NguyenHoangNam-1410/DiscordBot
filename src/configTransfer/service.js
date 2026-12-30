"use strict";

// Xuất/nhập cấu hình admin. File JSON lưu kèm tên role, kênh để ghép lại ở server khác.
// Trước khi nhập, cấu hình cũ được lưu vào config_snapshots để khôi phục.
const { createHash } = require("node:crypto");
const { ChannelType } = require("discord.js");
const { diffRows } = require("../adminAudit");
const SECTIONS = require("./sections");

const FORMAT = "fairy-config";
const VERSION = 1;
const MAX_BODY = 1024 * 1024;
const KEEP = 20; // số bản sao lưu giữ lại mỗi server
const ID = /^\d{17,20}$/;
const TEXT_REFS =
  /<@&(\d{17,20})>|<#(\d{17,20})>|<(a?):(\w{2,32}):(\d{17,20})>/g;
const KINDS = ["role", "text", "voice", "category"];
const fail = (message, httpStatus = 400) =>
  Object.assign(new Error(message), { httpStatus });
const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const kindOf = (channel) =>
  channel.type === ChannelType.GuildCategory
    ? "category"
    : [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(
          channel.type,
        )
      ? "voice"
      : "text";
// Áp dụng fn cho mọi chuỗi trong cấu hình.
function mapText(value, fn) {
  if (typeof value === "string") return value.includes("<") ? fn(value) : value;
  if (Array.isArray(value)) return value.map((item) => mapText(item, fn));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapText(item, fn)]),
    );
  return value;
}
const foldName = (name) => String(name).normalize("NFC").trim().toLowerCase();

function createConfigTransfer({
  db,
  backend,
  guildOf,
  audit,
  services,
  now = Date.now,
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS config_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      labels TEXT NOT NULL,
      file TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_config_snapshots_guild
      ON config_snapshots(guild_id, id);
  `);
  const sql = {
    add: db.prepare(
      "INSERT INTO config_snapshots(guild_id,at,user_id,source,labels,file) VALUES(?,?,?,?,?,?)",
    ),
    update: db.prepare(
      "UPDATE config_snapshots SET labels=?, file=? WHERE id=?",
    ),
    remove: db.prepare("DELETE FROM config_snapshots WHERE id=?"),
    list: db.prepare(
      "SELECT id,at,user_id,source,labels FROM config_snapshots WHERE guild_id=? ORDER BY id DESC",
    ),
    get: db.prepare("SELECT * FROM config_snapshots WHERE guild_id=? AND id=?"),
    prune: db.prepare(
      `DELETE FROM config_snapshots WHERE guild_id=@guildId AND id NOT IN
      (SELECT id FROM config_snapshots WHERE guild_id=@guildId ORDER BY id DESC LIMIT ${KEEP})`,
    ),
  };
  const busy = new Set();
  const contextOf = (guildId, userId, more = {}) => ({
    guild: guildOf(guildId),
    userId: String(userId),
    backend,
    db,
    ...services,
    ...more,
  });

  // ---- Role và kênh -----------------------------------------------------------------
  function entryOf(guild, id) {
    const role = id !== guild.id && guild.roles.cache.get(id);
    if (role) return { kind: "role", name: role.name };
    const channel = guild.channels.cache.get(id);
    if (!channel) return null;
    const parent = guild.channels.cache.get(channel.parentId || "");
    return {
      kind: kindOf(channel),
      name: channel.name,
      ...(parent ? { parent: parent.name } : {}),
    };
  }
  // ID được nhắc tới trong một mục, kể cả <@&role> và <#kênh> trong nội dung chữ.
  function idsIn(section, config) {
    const ids = new Set();
    const see = (id) => {
      if (id) ids.add(String(id));
      return id;
    };
    section.map(config, see);
    mapText(config, (text) => {
      for (const [, role, channel] of text.matchAll(TEXT_REFS))
        see(role || channel);
      return text;
    });
    return ids;
  }
  function pack(guild, configs) {
    const refs = {};
    const sections = {};
    for (const section of SECTIONS) {
      const config = configs[section.key];
      if (!config) continue;
      sections[section.key] = section.map(config, (id) =>
        entryOf(guild, String(id)) ? id : null,
      );
      for (const id of idsIn(section, config)) {
        const entry = entryOf(guild, id);
        if (entry) refs[id] = entry;
      }
    }
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: new Date(now()).toISOString(),
      guild: { id: guild.id, name: guild.name },
      refs,
      sections,
    };
  }
  function optionsOf(guild) {
    const options = Object.fromEntries(KINDS.map((kind) => [kind, []]));
    for (const role of guild.roles.cache.values())
      if (role.id !== guild.id && !role.managed)
        options.role.push({
          id: role.id,
          name: role.name,
          color: role.color
            ? "#" + role.color.toString(16).padStart(6, "0")
            : null,
          position: role.position,
        });
    for (const channel of guild.channels.cache.values()) {
      if (channel.isThread?.()) continue;
      options[kindOf(channel)].push({
        id: channel.id,
        name: channel.name,
        parent: guild.channels.cache.get(channel.parentId || "")?.name || null,
        position: channel.rawPosition ?? channel.position ?? 0,
      });
    }
    options.role.sort((a, b) => b.position - a.position);
    for (const kind of KINDS.slice(1))
      options[kind].sort((a, b) => a.position - b.position);
    return options;
  }
  // status: same (đúng ID), name (khớp tên), manual (người dùng chọn), skip (bỏ qua),
  // none (không thấy), many (nhiều mục cùng tên).
  function matcher(guild, file, choices, options) {
    const done = new Map();
    return (rawId) => {
      const id = String(rawId);
      if (done.has(id)) return done.get(id);
      const saved = isObject(file.refs?.[id]) ? file.refs[id] : {};
      const here = entryOf(guild, id);
      const kind = KINDS.includes(saved.kind)
        ? saved.kind
        : here?.kind || "text";
      const base = {
        kind,
        name: String(saved.name || here?.name || `ID ${id}`).slice(0, 100),
        parent: saved.parent ? String(saved.parent).slice(0, 100) : null,
      };
      const result = (() => {
        const list = options[kind];
        if (Object.hasOwn(choices, id)) {
          if (!choices[id]) return { match: null, status: "skip" };
          if (list.some((item) => item.id === choices[id]))
            return { match: choices[id], status: "manual" };
        }
        if (here?.kind === kind) return { match: id, status: "same" };
        if (!saved.name) return { match: null, status: "none" };
        const named = (test) => {
          const found = list.filter(test);
          if (found.length < 2 || !base.parent) return found;
          const near = found.filter(
            (item) =>
              item.parent && foldName(item.parent) === foldName(base.parent),
          );
          return near.length ? near : found;
        };
        let found = named((item) => item.name === saved.name);
        if (!found.length)
          found = named((item) => foldName(item.name) === foldName(saved.name));
        if (found.length === 1) return { match: found[0].id, status: "name" };
        return { match: null, status: found.length ? "many" : "none" };
      })();
      done.set(id, { ...base, ...result });
      return done.get(id);
    };
  }
  // Nội dung chữ: đổi ID đã ghép; mục bị bỏ qua thành tên thường; emoji ghép theo tên.
  function textMapper(guild, resolve) {
    const emojis = [...(guild.emojis?.cache?.values?.() || [])].filter(
      (emoji) => emoji.available !== false,
    );
    return (text) =>
      text.replace(TEXT_REFS, (all, role, channel, animated, name, emojiId) => {
        const id = role || channel;
        if (id) {
          const { match, name: label } = resolve(id);
          const mark = role ? "@" : "#";
          return match ? `<${role ? "@&" : "#"}${match}>` : mark + label;
        }
        if (emojis.some((emoji) => emoji.id === emojiId)) return all;
        const same = emojis.find((emoji) => emoji.name === name);
        return same
          ? `<${same.animated ? "a" : ""}:${same.name}:${same.id}>`
          : `:${name}:`;
      });
  }

  // ---- Đọc file ----------------------------------------------------------------------
  function sourceOf(guild, input) {
    if (input?.snapshotId != null) {
      const row = sql.get.get(guild.id, Number(input.snapshotId) || 0);
      if (!row) throw fail("Bản sao lưu này không còn.", 404);
      return {
        file: JSON.parse(row.file),
        restoring: true,
        name: `bản sao lưu #${row.id}`,
      };
    }
    const file = input?.file;
    if (!isObject(file) || file.format !== FORMAT || !isObject(file.sections))
      throw fail("Đây không phải file cấu hình xuất từ trang này.");
    if (file.version !== VERSION)
      throw fail(
        "File này được xuất từ phiên bản bot khác nên không nhập được.",
      );
    return {
      file,
      restoring: false,
      name: String(file.guild?.name || "không rõ").slice(0, 100),
    };
  }
  async function plan(guildId, input, userId) {
    const guild = guildOf(guildId);
    const { file, restoring, name } = sourceOf(guild, input);
    const ctx = contextOf(guildId, userId, { restoring });
    const choices = isObject(input.choices) ? input.choices : {};
    const options = optionsOf(guild);
    const resolve = matcher(guild, file, choices, options);
    const toText = textMapper(guild, resolve);
    const allowed = await backend.canManagePermissions(guild.id, userId);
    const items = [];
    for (const section of SECTIONS) {
      const saved = Object.hasOwn(file.sections, section.key)
        ? file.sections[section.key]
        : null;
      if (!saved) continue;
      const item = { section, notes: [], changes: [], refs: [], error: null };
      items.push(item);
      if (section.restricted && !allowed) {
        item.error =
          "Chỉ chủ bot hoặc người có quyền Administrator mới nhập được.";
        continue;
      }
      try {
        if (!isObject(saved)) throw fail("Phần này trong file bị hỏng.");
        const current = await section.read(ctx);
        const raw = await section.shape(ctx, structuredClone(current), saved);
        item.refs = [...idsIn(section, raw)].filter((id) => ID.test(id));
        const next = mapText(
          section.map(raw, (id) => resolve(id).match),
          toText,
        );
        const note = (text) => {
          if (!item.notes.includes(text)) item.notes.push(text);
        };
        await section.settle?.(ctx, current, next, raw, note);
        item.current = current;
        item.next = next;
        item.changes =
          section.key === "rr"
            ? diffRows(
                section.rows(ctx, next, "before"),
                section.rows(ctx, next, "after"),
              )
            : diffRows(section.rows(ctx, current), section.rows(ctx, next));
        // Đổi khi cấu hình đang dùng hoặc kết quả đổi: chống áp dụng nhầm bản xem trước cũ.
        item.stamp = createHash("sha256")
          .update(JSON.stringify([current, next]))
          .digest("base64url")
          .slice(0, 22);
      } catch (error) {
        item.error = error.httpStatus
          ? error.message
          : "Phần này trong file bị hỏng.";
      }
    }
    if (!items.length) throw fail("File không có mục nào nhập được.");
    return { guild, ctx, file, name, restoring, items, options, resolve };
  }

  // ---- Các thao tác trên trang --------------------------------------------------------
  function overview(guildId) {
    const guild = guildOf(guildId);
    return {
      guild: { id: guild.id, name: guild.name },
      sections: SECTIONS.map(({ key, label }) => ({ key, label })),
      keep: KEEP,
      snapshots: sql.list.all(guild.id).map((row) => ({
        id: row.id,
        at: row.at,
        userId: row.user_id,
        source: row.source,
        labels: JSON.parse(row.labels),
      })),
    };
  }
  async function exportFile(guildId, keys, userId) {
    const ctx = contextOf(guildId, userId);
    const picked = SECTIONS.filter((section) => keys.includes(section.key));
    if (!picked.length) throw fail("Hãy chọn ít nhất một mục.");
    const configs = {};
    for (const section of picked)
      configs[section.key] = await section.read(ctx);
    const slug = ctx.guild.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 40)
      .replace(/^-+|-+$/g, "");
    const day = new Date(now() + 7 * 3_600_000).toISOString().slice(0, 10);
    return {
      name: `cau-hinh-${slug || "server"}-${day}.json`,
      data: JSON.stringify(pack(ctx.guild, configs), null, 2),
    };
  }
  async function preview(guildId, input, userId) {
    const { guild, file, name, restoring, items, options, resolve } =
      await plan(guildId, input, userId);
    const refs = {};
    for (const { refs: ids } of items)
      for (const id of ids) refs[id] = resolve(id);
    return {
      name,
      restoring,
      exportedAt: Number.isFinite(Date.parse(file.exportedAt))
        ? file.exportedAt
        : null,
      sameGuild: file.guild?.id === guild.id,
      sections: items.map((item) => ({
        key: item.section.key,
        label: item.section.label,
        careful: Boolean(item.section.careful),
        changes: item.changes,
        notes: item.notes,
        refs: item.refs,
        error: item.error,
        stamp: item.stamp || null,
      })),
      refs,
      options,
    };
  }
  async function apply(guildId, input, userId) {
    const guild = guildOf(guildId);
    if (busy.has(guild.id))
      throw fail("Đang nhập một cấu hình khác. Chờ vài giây rồi thử lại.", 409);
    busy.add(guild.id);
    try {
      const wanted = isObject(input?.sections) ? input.sections : {};
      const { ctx, name, restoring, items } = await plan(
        guildId,
        input,
        userId,
      );
      const picked = items.filter(({ section }) =>
        Object.hasOwn(wanted, section.key),
      );
      if (!picked.length) throw fail("Hãy chọn ít nhất một mục.");
      for (const item of picked) {
        if (item.error) throw fail(`${item.section.label}: ${item.error}`);
        if (item.stamp !== wanted[item.section.key])
          throw fail(
            "Cấu hình vừa có người khác đổi. Xem lại thay đổi rồi áp dụng.",
            409,
          );
      }
      const results = [];
      const jobs = picked.filter((item) => item.changes.length);
      if (!jobs.length) throw fail("Các mục đã chọn không có gì thay đổi.");
      // Lưu bản cũ trước khi ghi, nên bot tắt giữa chừng vẫn khôi phục được.
      const backup = Object.fromEntries(
        jobs.map(({ section, current }) => [
          section.key,
          section.key === "rr" ? { panels: [], remove: [] } : current,
        ]),
      );
      const stored = () => [
        JSON.stringify(
          SECTIONS.filter((section) => backup[section.key]).map(
            (section) => section.label,
          ),
        ),
        JSON.stringify(pack(guild, backup)),
      ];
      const snapshotId = Number(
        sql.add.run(
          guild.id,
          now(),
          String(userId),
          restoring ? `Khôi phục ${name}` : `Nhập từ ${name}`,
          ...stored(),
        ).lastInsertRowid,
      );
      for (const { section, current, next } of jobs) {
        const result = { key: section.key, label: section.label, warnings: [] };
        results.push(result);
        try {
          const saved = await section.write(ctx, next, current);
          if (saved?.undo) backup[section.key] = saved.undo;
          if (Array.isArray(saved?.warnings)) result.warnings = saved.warnings;
        } catch (error) {
          result.error = error.httpStatus
            ? error.message
            : "Lỗi khi lưu, chưa rõ nguyên nhân.";
          // Mục nào chưa ghi được gì thì bỏ khỏi bản sao lưu.
          const undo = error.undo;
          if (undo && (undo.panels.length || undo.remove.length))
            backup[section.key] = undo;
          else delete backup[section.key];
        }
      }
      const [labels, packed] = stored();
      const added = JSON.parse(labels);
      if (!added.length) {
        sql.remove.run(snapshotId);
        return { results, snapshotId: null };
      }
      sql.update.run(labels, packed, snapshotId);
      sql.prune.run({ guildId: guild.id });
      audit().record({
        guildId: guild.id,
        userId,
        section: "transfer",
        action: restoring ? "khôi phục cấu hình" : "nhập cấu hình",
        target: name,
        changes: [{ label: "Mục đã đổi", added, removed: [] }],
      });
      return { results, snapshotId };
    } finally {
      busy.delete(guild.id);
    }
  }
  return { overview, exportFile, preview, apply };
}

module.exports = { createConfigTransfer, FORMAT, VERSION, MAX_BODY, SECTIONS };
