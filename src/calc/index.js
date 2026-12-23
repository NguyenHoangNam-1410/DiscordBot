"use strict";

// Mỗi phép tính chạy trong một worker riêng rồi tắt: biểu thức quá nặng không treo được bot,
// và không giữ thư viện đại số trong RAM lúc không dùng.
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { parseInput, fail, CalcError } = require("./parser");
const { toText } = require("./format");

const MAX_INPUT = 300;
const MAX_MESSAGE = 1900;
const TIMEOUT = 5_000;
const MAX_WAITING = 5;

let tail = Promise.resolve();
let waiting = 0;

function runWorker(input, timeout) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "worker.js"), {
      workerData: input,
      env: {},
      resourceLimits: {
        maxOldGenerationSizeMb: 48,
        maxYoungGenerationSizeMb: 8,
      },
    });
    let settled = false;
    const finish = (error, lines) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Chờ worker tắt hẳn rồi mới tới phép tính sau, để RAM không cộng dồn.
      worker.terminate().then(
        () => (error ? reject(error) : resolve(lines)),
        () => (error ? reject(error) : resolve(lines)),
      );
    };
    const heavy = fail("Phép tính này quá nặng với bot.");
    const timer = setTimeout(() => finish(heavy), timeout);
    worker.once("message", ({ error, lines }) =>
      finish(error ? fail(error) : null, lines),
    );
    worker.once("error", (error) =>
      finish(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? heavy : error),
    );
    worker.once("exit", () => finish(heavy));
  });
}

// Đọc biểu thức ngay (nhanh, lỗi cú pháp biết liền); trả về dòng đề bài viết lại.
function prepare(input) {
  const text = String(input || "").trim();
  if (text.length > MAX_INPUT)
    throw fail(`Biểu thức tối đa ${MAX_INPUT} ký tự.`);
  return { text, title: title(parseInput(text)) };
}
const LABELS = {
  integrate: "∫",
  diff: "Đạo hàm",
  limit: "lim",
  sum: "Σ",
  product: "Π",
  solve: "Giải",
  factor: "Phân tích",
  expand: "Khai triển",
  simplify: "Rút gọn",
  partfrac: "Tách phân thức",
  primeq: "Số nguyên tố?",
  n: "",
};
function title(x) {
  const write = (y) => toText(y, { sort: false });
  if (x.t === "list") return x.a.map(write).join("; ");
  if (x.t !== "fn" || LABELS[x.f] == null) return write(x);
  const [body, first, ...rest] = x.a;
  const main = body.t === "list" ? body.a.map(write).join("; ") : write(body);
  const [v, a, b] = [
    ...(first?.t === "list" ? first.a : first ? [first] : []),
    ...rest,
  ].map(write);
  const label = LABELS[x.f];
  if (x.f === "n") return title(body);
  if (x.f === "integrate") {
    const range = a && b ? ` từ ${a} đến ${b}` : "";
    return `∫ ${body.t === "add" ? `(${main})` : main} d${v || "x"}${range}`;
  }
  if (x.f === "limit") return `lim ${a ? `${v} → ${a}` : v}: ${main}`;
  if (x.f === "sum" || x.f === "product")
    return `${label} ${main}, ${v} = ${b ? a : 1} → ${b || a}`;
  if (x.f === "diff")
    return `${label}${a ? ` cấp ${a}` : ""}${v ? ` theo ${v}` : ""}: ${main}`;
  return label ? `${label}: ${main}` : main;
}

async function calculate({ text, title }, { timeout = TIMEOUT } = {}) {
  if (waiting >= MAX_WAITING)
    throw fail("Bot đang tính nhiều phép khác. Hãy thử lại sau vài giây.");
  waiting++;
  const job = tail.then(() => runWorker(text, timeout));
  tail = job.catch(() => {});
  try {
    const lines = await job;
    const message = [`\`${title}\``, ...lines].join("\n");
    if (message.length > MAX_MESSAGE)
      throw fail("Kết quả quá dài để gửi trong một tin nhắn.");
    return message;
  } finally {
    waiting--;
  }
}

module.exports = { prepare, calculate, CalcError, MAX_INPUT };
