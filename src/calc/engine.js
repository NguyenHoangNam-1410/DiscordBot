"use strict";

// Giải và tính bằng nerdamer (chạy trong worker), rồi kiểm lại bằng numeric.js.
// Kết quả nào kiểm lại không khớp thì báo không chắc, không đưa ra số sai.
const nerdamer = require("nerdamer");
const {
  fail,
  num,
  variable,
  constant,
  fn,
  add,
  mul,
  negate,
  parse,
  children,
  map,
  variables,
  mainVariable,
  substitute,
} = require("./parser");
const { decimal, toText, degree } = require("./format");
const numeric = require("./numeric");

nerdamer.set("PRECISION", 40);
const UNSURE = "Bot chưa tính chắc được biểu thức này.";
const MAX_FRACTION = 10n ** 6n;
const MAX_EXACT = 45;
const OPERATIONS = new Set([
  "diff",
  "integrate",
  "limit",
  "sum",
  "product",
  "factor",
  "expand",
  "simplify",
  "partfrac",
]);
const UNRESOLVED = new Set(["integrate", "defint", "limit", "sum", "product"]);

// ---- Qua lại với nerdamer ------------------------------------------------------
function emit(x) {
  switch (x.t) {
    case "num":
      return x.d === 1n ? `(${x.n})` : `(${x.n}/${x.d})`;
    case "var":
      return x.v;
    case "const":
      return x.v === "inf" ? "Infinity" : x.v;
    case "add":
      return `(${x.a.map(emit).join("+")})`;
    case "mul":
      return `(${x.a.map(emit).join("*")})`;
    case "pow":
      if (x.e.t === "num" && x.e.n === -1n && x.e.d === 1n)
        return `(1/${emit(x.b)})`;
      return `(${emit(x.b)}^${emit(x.e)})`;
    case "fn":
      // Log[cơ số, x] của Wolfram ngược thứ tự với nerdamer.
      if (x.f === "log" && x.a.length === 2)
        return `log(${emit(x.a[1])},${emit(x.a[0])})`;
      return `${x.f}(${x.a.map(emit).join(",")})`;
    default:
      throw fail("Biểu thức này chưa được hỗ trợ.");
  }
}
const has = (x, test) => test(x) || children(x).some((y) => has(y, test));
function engine(text) {
  try {
    return nerdamer(text);
  } catch (error) {
    if (/division by zero|0\^0|undefined/i.test(error.message))
      throw fail("Biểu thức không xác định (chia cho 0 hoặc ngoài miền).");
    throw fail(UNSURE);
  }
}
const read = (text) => parse(text, { raw: true });
const run = (text) => read(engine(text).toString());
const exactOf = (x) => run(emit(x));
const decimalsOf = (x) => read(engine(emit(x)).evaluate().text("decimals"));

// ---- Kiểm lại ------------------------------------------------------------------
const POINTS = [0.3717, 1.7319, 2.8143, 0.7071];
function samples(...nodes) {
  const names = [...new Set(nodes.flatMap((x) => [...variables(x)]))];
  return names.length
    ? POINTS.map((p, i) =>
        Object.fromEntries(
          names.map((v, j) => [v, [p + 0.317 * j * (i + 1), 0]]),
        ),
      )
    : [{}];
}
function check(before, after, tolerance = 1e-6) {
  for (const env of samples(before, after)) {
    const a = numeric.evaluate(before, env);
    const b = numeric.evaluate(after, env);
    if (
      numeric.finite(a) &&
      numeric.finite(b) &&
      !numeric.near(a, b, tolerance)
    )
      throw fail(UNSURE);
  }
  return after;
}
const real = (value) =>
  numeric.finite(value) &&
  Math.abs(value[1]) < 1e-9 * Math.max(1, Math.abs(value[0]))
    ? value[0]
    : null;
const at = (x, v, value) => numeric.evaluate(x, { [v]: [value, 0] });
// Số thực 64 bit → nút, chỉ giữ số chữ số đáng tin.
const approximate = (value, digits = 11) => ({
  ...read(Number(value.toPrecision(digits)).toString()),
  approx: true,
});

// ---- Phép toán -----------------------------------------------------------------
function variableOf(x, body, taken = body) {
  if (!x) return mainVariable(body);
  if (x.t === "var") return x.v;
  // i và e vẫn hay được dùng làm chỉ số chạy.
  if (x.t === "const" && ["i", "e"].includes(x.v)) {
    const used = variables(taken);
    return [..."knmjpq"].find((v) => !used.has(v));
  }
  throw fail("Biến phải là một chữ cái, ví dụ `x`.");
}
const rename = (body, from, v) => {
  const swap = (x) =>
    x.t === "const" && x.v === from.v ? variable(v) : map(x, swap);
  return from?.t === "const" ? swap(body) : body;
};
// (f, x, a, b) hoặc (f, {x, a, b})
function bounds(a) {
  const [body, first, ...rest] = a;
  const list = first?.t === "list" ? first.a : [first, ...rest].filter(Boolean);
  const v = variableOf(list[0], body);
  return { body: rename(body, list[0] || {}, v), v, range: list.slice(1) };
}

const operations = {
  diff(a) {
    const { body, v, range } = bounds(a);
    const times = range[0] || num(1);
    if (times.t !== "num" || times.d !== 1n || times.n < 1n || times.n > 20n)
      throw fail("Số lần đạo hàm phải từ 1 đến 20.");
    const result = run(`diff(${emit(body)},${v},${times.n})`);
    if (times.n === 1n) slope(body, result, v);
    return result;
  },
  integrate(a) {
    const { body, v, range } = bounds(a);
    if (range.length === 1)
      throw fail(
        "Tích phân cần đủ hai cận, ví dụ `Integrate[x^2, {x, 0, 1}]`.",
      );
    let F = null;
    try {
      F = run(`integrate(${emit(body)},${v})`);
      // Nguyên hàm thực mà ra số phức: tách phân thức rồi tính lại.
      const imaginary = (x) => x.t === "const" && x.v === "i";
      if (has(F, imaginary) && !has(body, imaginary)) {
        const other = run(
          `integrate(${emit(run(`partfrac(${emit(body)},${v})`))},${v})`,
        );
        if (!has(other, imaginary)) F = other;
      }
      if (has(F, (x) => x.t === "fn" && UNRESOLVED.has(x.f))) F = null;
      else slope(F, body, v);
    } catch {
      F = null;
    }
    if (!range.length) {
      if (!F) throw fail("Bot không tìm được nguyên hàm của biểu thức này.");
      return { ...F, constant: true };
    }
    return definite(body, v, range, F);
  },
  limit(a) {
    let [body, v, to] = a;
    if (v?.t === "rule") [v, to] = [v.l, v.r];
    if (!to) throw fail("Viết giới hạn như `Limit[Sin[x]/x, x -> 0]`.");
    v = variableOf(v, body);
    return limit(body, v, to);
  },
  sum: (a) => series("sum", a),
  product: (a) => series("product", a),
  factor([x]) {
    if (x.t !== "num") return check(x, run(`factor(${emit(x)})`));
    if (x.d !== 1n || x.n < 2n)
      throw fail("Chỉ phân tích được số nguyên từ 2 trở lên hoặc đa thức.");
    return run(`factor(${x.n})`);
  },
  expand: ([x]) => check(x, run(`expand(${emit(x)})`)),
  simplify: ([x]) => check(x, run(`simplify(${emit(x)})`)),
  partfrac: ([x]) => check(x, run(`partfrac(${emit(x)},${mainVariable(x)})`)),
};

// Đạo hàm số của F phải bằng f.
function slope(F, f, v) {
  let compared = 0;
  for (const env of samples(F, f, variable(v))) {
    const h = 1e-5;
    const x = env[v][0];
    const [low, high] = [x - h, x + h].map((p) =>
      numeric.evaluate(F, { ...env, [v]: [p, 0] }),
    );
    const want = numeric.evaluate(f, env);
    if (![low, high, want].every(numeric.finite)) continue;
    const got = [(high[0] - low[0]) / (2 * h), (high[1] - low[1]) / (2 * h)];
    if (!numeric.near(got, want, 1e-4)) throw fail(UNSURE);
    compared++;
  }
  return compared;
}
function definite(body, v, [a, b], F) {
  const symbolic = [...variables(add(body, a, b))].some((name) => name !== v);
  if (symbolic) {
    if (!F || [a, b].some((x) => x.t === "const" && x.v === "inf"))
      throw fail("Bot không tính được tích phân này khi còn tham số.");
    return exactOf(add(substitute(F, v, b), negate(substitute(F, v, a))));
  }
  const [from, to] = [a, b].map((x) => numeric.evaluate(x));
  if (![from, to].every((x) => x && !Number.isNaN(x[0]) && !x[1]))
    throw fail("Cận tích phân phải là số thực.");
  const value = numeric.integrate(
    (x) => real(at(body, v, x)) ?? NaN,
    from[0],
    to[0],
  );
  if (value == null)
    throw fail("Tích phân này không hội tụ hoặc bot chưa tính chắc được.");
  if (F)
    try {
      const end = (x, edge) =>
        Number.isFinite(edge)
          ? substitute(F, v, x)
          : run(`limit(${emit(F)},${v},${emit(x)})`);
      const exact = exactOf(add(end(b, to[0]), negate(end(a, from[0]))));
      if (numeric.near(numeric.evaluate(exact) || [NaN, 0], [value, 0], 1e-7))
        return exact;
    } catch {
      // Nguyên hàm không thay cận được: dùng giá trị số.
    }
  return approximate(value, 9);
}

function limit(body, v, to) {
  let result = null;
  try {
    result = run(`limit(${emit(body)},${v},${emit(to)})`);
    if (has(result, (x) => x.t === "fn" && UNRESOLVED.has(x.f))) result = null;
  } catch {
    result = null;
  }
  const others = [...variables(add(body, to))].some((name) => name !== v);
  if (others) {
    if (result) return result;
    throw fail(UNSURE);
  }
  const target = real(numeric.evaluate(to));
  const goal = numeric.evaluate(to)?.[0];
  if (goal == null || (target == null && Number.isFinite(goal)))
    throw fail("Điểm tiến tới phải là số thực hoặc vô cực.");
  const value = (x) => real(at(body, v, x));
  const side = (sign) => {
    const list = [1e-3, 1e-4, 1e-5].map((h) =>
      Number.isFinite(goal)
        ? value(goal + sign * h)
        : value(Math.sign(goal) / h),
    );
    if (list.some((y) => y == null)) return null;
    const [p, q, r] = list.map(Math.abs);
    if (r > 100 && r > 3 * q && q > 3 * p) return Math.sign(list[2]) * Infinity;
    return list;
  };
  const sides = Number.isFinite(goal) ? [side(-1), side(1)] : [side(1)];
  const infinite = sides.map((s) => typeof s === "number");
  if (infinite.every(Boolean)) {
    if (new Set(sides).size > 1)
      throw fail(
        `Giới hạn không tồn tại: bên trái tiến tới ${sides[0] < 0 ? "-∞" : "+∞"}, bên phải tiến tới ${sides[1] < 0 ? "-∞" : "+∞"}.`,
      );
    return sides[0] < 0 ? negate(constant("inf")) : constant("inf");
  }
  if (sides.length > 1 && sides.every(Array.isArray)) {
    const [left, right] = sides.map((s) => s[2]);
    const settled = sides.every(
      (s) => Math.abs(s[2] - s[1]) < 1e-3 * Math.max(1, Math.abs(s[2])),
    );
    if (settled && Math.abs(left - right) > 0.01 * Math.max(1, Math.abs(left)))
      throw fail(
        "Giới hạn không tồn tại: hai bên tiến tới hai giá trị khác nhau.",
      );
  }
  if (!result) throw fail(UNSURE);
  const exact = numeric.evaluate(result);
  if (!numeric.finite(exact)) return result;
  for (const s of sides) {
    if (!s) continue;
    if (typeof s === "number") throw fail(UNSURE);
    const gaps = s.map((y) => Math.abs(y - exact[0]));
    const close = 0.02 * Math.max(1, Math.abs(exact[0]));
    if (gaps[2] > close && gaps[2] > 0.95 * gaps[1]) throw fail(UNSURE);
  }
  return result;
}

function series(op, a) {
  const { body, v, range } = bounds(a);
  if (!range.length)
    throw fail("Tổng cần cận chạy, ví dụ `Sum[k^2, {k, 1, 10}]`.");
  const [from, to] = range.length === 1 ? [num(1), range[0]] : range;
  if (from.t !== "num" || from.d !== 1n)
    throw fail("Cận dưới phải là số nguyên.");
  if (to.t === "num") {
    if (to.d !== 1n) throw fail("Cận trên phải là số nguyên.");
    if (to.n - from.n > 100_000n)
      throw fail("Tổng quá dài. Tối đa 100.000 số hạng.");
    if (to.n < from.n) return num(op === "sum" ? 0 : 1);
  }
  const direct = (last, env = {}) => {
    let total = op === "sum" ? 0 : 1;
    for (let k = Number(from.n); k <= last; k++) {
      const value = real(numeric.evaluate(body, { ...env, [v]: [k, 0] }));
      if (value == null) return null;
      total = op === "sum" ? total + value : total * value;
    }
    return total;
  };
  const result = run(`${op}(${emit(body)},${v},${emit(from)},${emit(to)})`);
  if (has(result, (x) => x.t === "fn" && UNRESOLVED.has(x.f)))
    throw fail("Bot không tính được dạng này.");
  const names = [...variables(add(body, to))].filter((name) => name !== v);
  let want;
  let got;
  if (to.t === "num" && !names.length) {
    want = direct(Number(to.n));
    got = numeric.evaluate(result);
  } else if (to.t === "const" && to.v === "inf" && !names.length) {
    want = direct(20_000);
    got = numeric.evaluate(result);
    if (
      want != null &&
      !(Math.abs(want - got?.[0]) < 1e-2 * Math.max(1, Math.abs(want)))
    )
      throw fail("Chuỗi này không hội tụ hoặc bot chưa tính chắc được.");
    return result;
  } else if (to.t === "var" && names.length === 1) {
    const last = Number(from.n) + 5;
    want = direct(last, { [to.v]: [last, 0] });
    got = numeric.evaluate(result, { [to.v]: [last, 0] });
  }
  if (want != null && numeric.finite(got) && Number.isFinite(want))
    if (!numeric.near(got, [want, 0], 1e-6)) throw fail(UNSURE);
  return result;
}

// Tính các phép toán nằm bên trong trước, từ trong ra ngoài.
function reduce(x) {
  if (x.t === "fn") {
    if (x.f === "solve" || x.f === "primeq")
      throw fail("`Solve` và `PrimeQ` chỉ dùng được một mình.");
    if (x.f === "n") return reduce(x.a[0]);
    const done = { ...x, a: x.a.map(reduce) };
    return OPERATIONS.has(x.f) ? operations[x.f](done.a) : done;
  }
  return map(x, reduce);
}

// ---- Viết kết quả ----------------------------------------------------------------
const bold = (text) => `**${text}**`;
// Giá trị phức gần đúng: tách phần thực và phần ảo của kết quả thập phân.
function parts(x) {
  const terms = x.t === "add" ? x.a : [x];
  let re = num(0);
  let im = num(0);
  const plus = (a, b) => num(a.n * b.d + b.n * a.d, a.d * b.d);
  const take = (y) => {
    if (y.t === "num") return { n: y, i: false };
    if (y.t === "const" && y.v === "i") return { n: num(1), i: true };
    if (y.t === "mul" && y.a.length === 2) {
      const [p, q] = y.a.map(take);
      if (p && q && !(p.i && q.i))
        return { n: num(p.n.n * q.n.n, p.n.d * q.n.d), i: p.i || q.i };
    }
    return null;
  };
  for (const term of terms) {
    const value = take(term);
    if (!value) return null;
    if (value.i) im = plus(im, value.n);
    else re = plus(re, value.n);
  }
  return { re, im };
}
function decimals(x) {
  let value = parts(x);
  const rough = !value;
  if (rough)
    try {
      value = parts(decimalsOf(x));
    } catch {
      value = null;
    }
  if (!value) {
    const float = numeric.evaluate(x);
    if (!numeric.finite(float)) return null;
    value = { re: approximate(float[0]), im: approximate(float[1]) };
  }
  const { re, im } = value;
  const tiny = (a, b) =>
    a.n !== 0n &&
    Math.abs(numeric.evaluate(a)[0]) <
      1e-30 * Math.max(1, Math.abs(numeric.evaluate(b)[0]));
  const a = tiny(re, im) ? num(0) : re;
  const b = tiny(im, re) ? num(0) : im;
  const shownA = decimal(a.n, a.d, { rough });
  if (b.n === 0n) return { ...shownA, exact: shownA.exact && !rough };
  const shownB = decimal(b.n < 0n ? -b.n : b.n, b.d, { rough });
  const unit = shownB.text === "1" ? "i" : `${shownB.text}i`;
  const minus = b.n < 0n;
  return {
    text:
      a.n === 0n
        ? (minus ? "-" : "") + unit
        : `${shownA.text} ${minus ? "-" : "+"} ${unit}`,
    exact: !rough && shownA.exact && shownB.exact,
  };
}
// Đề bài có số thập phân thì trả lời bằng số thập phân, không đổi ra phân số.
let decimalInput = false;
// → "**√2** ≈ 1,4142135624"; approx: chỉ cần số thập phân.
function show(x, { approx = decimalInput && x.t === "num" } = {}) {
  if (has(x, (y) => y.t === "const" && y.v === "inf")) {
    const value = numeric.evaluate(x);
    if (!value || Number.isNaN(value[0])) throw fail(UNSURE);
    return { sign: "=", text: bold(value[0] < 0 ? "-∞" : "+∞") };
  }
  if (variables(x).size) return { sign: "=", text: bold(toText(x)) };
  const shown = decimals(x);
  if (!shown) throw fail(UNSURE);
  if (x.approx) return { sign: "≈", text: bold(shown.text) };
  if (shown.exact && (x.t !== "num" || x.d === 1n))
    return { sign: "=", text: bold(shown.text) };
  const exact = toText(x);
  const long =
    exact.length > MAX_EXACT || (x.t === "num" && x.d > MAX_FRACTION);
  if (approx || long || exact === shown.text)
    return { sign: shown.exact ? "=" : "≈", text: bold(shown.text) };
  return {
    sign: "=",
    text: `${bold(exact)} ${shown.exact ? "=" : "≈"} ${shown.text}`,
  };
}
const line = (name, x, options) => {
  const { sign, text } = show(x, options);
  return `${name} ${sign} ${text}`.trim();
};

// Dạng khác của cùng biểu thức nếu viết ra ngắn hơn.
function shorter(x, op) {
  try {
    const other = check(x, run(`${op}(${emit(x)})`));
    return toText(other).length < toText(x).length ? other : x;
  } catch {
    return x;
  }
}

// ---- Phương trình ------------------------------------------------------------------
const splitTop = (text) => {
  const list = [];
  let level = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if ("([{".includes(text[i])) level++;
    else if (")]}".includes(text[i])) level--;
    else if (text[i] === "," && !level) {
      list.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...list, text.slice(from)].map((s) => s.trim()).filter(Boolean);
};
function polynomial(x, v) {
  if (x.t === "num" || x.t === "const") return true;
  if (x.t === "var") return true;
  if (x.t === "add" || x.t === "mul") return x.a.every((y) => polynomial(y, v));
  if (x.t === "pow" && x.e.t === "num" && x.e.d === 1n && x.e.n > 0n)
    return polynomial(x.b, v);
  return !variables(x).has(v) && !variables(x).size;
}
function satisfies(eq, env) {
  const l = numeric.evaluate(eq.l, env);
  const r = numeric.evaluate(eq.r, env);
  if (!l || !r) return true;
  return numeric.finite(l) && numeric.finite(r) && numeric.near(l, r, 1e-6);
}
const MAX_ROOTS = 10;

function solveOne(eq, asked) {
  const names = variables(eq);
  const v = asked || mainVariable(eq);
  if (!names.size) return [satisfies(eq, {}) ? bold("Đúng") : bold("Sai")];
  if (!names.has(v)) throw fail(`Phương trình không có biến \`${v}\`.`);
  const f = add(eq.l, negate(eq.r));
  const flat = shorter(f, "expand");
  if (flat.t === "num" && flat.n !== 0n) return ["Phương trình vô nghiệm."];
  let found = [];
  let every = false;
  try {
    const text = engine(emit(f)).solveFor(v).toString().slice(1, -1);
    every = text.trim() === "all";
    if (!every) found = splitTop(text).map(read);
  } catch {
    found = [];
  }
  if (every) return [`Đúng với mọi ${v} thuộc tập xác định.`];
  if (names.size > 1) {
    if (!found.length || found.some((x) => variables(x).has(v)))
      throw fail(`Bot không rút được \`${v}\` từ phương trình này.`);
    return found.slice(0, MAX_ROOTS).map((x) => line(v, shorter(x, "expand")));
  }

  const isFamily = (x) => variables(x).has("_n");
  const member = (x, k) => numeric.evaluate(x, { _n: [k, 0] });
  const families = found.filter(isFamily);
  const roots = found.filter(
    (x) => !isFamily(x) && satisfies(eq, { [v]: numeric.evaluate(x) }),
  );
  if (polynomial(f, v)) {
    if (!roots.length) throw fail(UNSURE);
    return rootLines(v, roots);
  }

  const scanned = numeric.realRoots((x) => at(f, v, x));
  if (scanned.plateau || roots.some((x) => !numeric.evaluate(x)))
    throw fail(UNSURE);
  if (
    families.length &&
    families.every((x) =>
      [-1, 0, 1, 2].every((k) => satisfies(eq, { [v]: member(x, k) })),
    )
  ) {
    const all = families.flatMap((x) =>
      Array.from({ length: 801 }, (_, k) => real(member(x, k - 400))),
    );
    const known = [...all, ...roots.map((x) => real(numeric.evaluate(x)))];
    if (scanned.every((r) => known.some((y) => Math.abs(y - r) < 1e-6)))
      return [
        ...families.map((x) => {
          const k = substitute(x, "_n", variable("k"));
          const flat = check(k, run(`expand(${emit(k)})`));
          return `${v} = ${bold(toText(flat))} (k ∈ ℤ)`;
        }),
        ...(roots.length ? rootLines(v, roots) : []),
      ];
  }
  const missing = scanned.filter(
    (r) => !roots.some((x) => numeric.near(numeric.evaluate(x), [r, 0], 1e-6)),
  );
  const all = [
    ...roots,
    ...missing.map((r) =>
      Number.isInteger(r) && at(f, v, r)[0] === 0 ? num(r) : approximate(r),
    ),
  ];
  if (!all.length)
    return [
      `Không tìm thấy nghiệm thực trong khoảng [-${numeric.SCAN}; ${numeric.SCAN}].`,
    ];
  const lines = rootLines(v, all, missing.length > 0);
  if (missing.length || all.length > MAX_ROOTS)
    lines.push(
      `Chỉ dò nghiệm thực trong khoảng [-${numeric.SCAN}; ${numeric.SCAN}].`,
    );
  return lines;
}
function rootLines(v, roots, scanned = false) {
  const valued = roots.map((x) => ({ x, value: numeric.evaluate(x) }));
  const isReal = ({ value }) => real(value) != null;
  // Nhiều nghiệm thì ưu tiên các nghiệm gần 0.
  valued.sort((a, b) => {
    const kind = isReal(b) - isReal(a);
    return kind || Math.abs(a.value[0]) - Math.abs(b.value[0]);
  });
  const shown = valued.slice(0, MAX_ROOTS);
  shown.sort(
    (a, b) =>
      isReal(b) - isReal(a) ||
      a.value[0] - b.value[0] ||
      b.value[1] - a.value[1],
  );
  const lines = [...new Set(shown.map(({ x }) => line(v, x)))];
  if (valued.length > shown.length)
    lines.push(
      scanned
        ? "… và nhiều nghiệm khác xa 0 hơn."
        : `… và ${valued.length - shown.length} nghiệm khác.`,
    );
  return lines;
}

function solveSystem(equations, asked) {
  if (equations.length > 4) throw fail("Hệ tối đa 4 phương trình.");
  const names = [
    ...new Set(equations.flatMap((eq) => [...variables(eq)])),
  ].sort();
  const targets = asked || names;
  if (!names.length) throw fail("Hệ phương trình không có biến.");
  if (targets.length > 4) throw fail("Hệ tối đa 4 ẩn.");
  let text;
  try {
    text = nerdamer
      .solveEquations(
        equations.map((eq) => `${emit(eq.l)}=${emit(eq.r)}`),
        targets,
      )
      .toString();
  } catch {
    throw fail("Bot không giải được hệ này.");
  }
  const linear = equations.every(
    (eq) =>
      polynomial(add(eq.l, eq.r)) && degree(eq.l) <= 1 && degree(eq.r) <= 1,
  );
  const solutions = splitTop(text.trim().replace(/^\[|\]$/g, ""))
    .map((one) =>
      splitTop(one.replace(/^\{|\}$/g, "")).map((pair) => {
        const [name, value] = pair.split("=>").map((s) => s.trim());
        return { name, value: read(value) };
      }),
    )
    .filter((solution) => {
      if (solution.some(({ value }) => variables(value).size)) return true;
      const env = Object.fromEntries(
        solution.map(({ name, value }) => [name, numeric.evaluate(value)]),
      );
      return equations.every((eq) => satisfies(eq, env));
    });
  if (!solutions.length)
    return [linear ? "Hệ vô nghiệm." : "Không tìm thấy nghiệm."];
  return solutions
    .slice(0, MAX_ROOTS)
    .map((solution) =>
      solution
        .map(({ name, value }) =>
          value.t === "var" && value.v === name
            ? `${name} tùy ý`
            : line(name, value),
        )
        .join(", "),
    );
}

// ---- Điểm vào ------------------------------------------------------------------------
function solve(x, by) {
  const names =
    by &&
    (by.t === "list" ? by.a : [by]).map((v) => {
      if (v.t !== "var")
        throw fail("Ẩn cần tìm phải là một chữ cái, ví dụ `x`.");
      return v.v;
    });
  if (x.t === "list") {
    if (!x.a.length || !x.a.every((eq) => eq.t === "eq"))
      throw fail("Hệ phương trình viết như `x+y=3, x-y=1`.");
    const equations = x.a.map(reduce);
    return equations.length === 1
      ? solveOne(equations[0], names?.[0])
      : solveSystem(equations, names);
  }
  const eq = reduce(x.t === "eq" ? x : { t: "eq", l: x, r: num(0) });
  return solveOne(eq, names?.[0]);
}

function compute(root) {
  decimalInput = has(
    root,
    (x) => x.t === "num" && x.d !== 1n && decimal(x.n, x.d).exact,
  );
  const top = root.t === "fn" ? root.f : null;
  if (
    root.t === "eq" ||
    (root.t === "list" && root.a.some((x) => x.t === "eq"))
  )
    return solve(root);
  if (top === "solve") return solve(...root.a);
  if (["list", "rule"].includes(root.t))
    throw fail("Bot chưa hỗ trợ tính với danh sách.");
  if (top === "primeq") {
    const x = exactOf(reduce(root.a[0]));
    if (x.t !== "num" || x.d !== 1n) throw fail("`PrimeQ` cần một số nguyên.");
    const prime = x.n > 1n && run(`factor(${x.n})`);
    return [
      bold(
        prime?.t === "num" && prime.n === x.n
          ? "Là số nguyên tố"
          : "Không phải số nguyên tố",
      ),
    ];
  }

  const reduced = reduce(root);
  if (top === "factor" && !variables(reduced).size) {
    const base = (x) => (x.t === "pow" ? x.b.n : x.n);
    const primes = reduced.t === "mul" ? reduced.a : [reduced];
    if (primes.length === 1 && reduced.t === "num") return ["Là số nguyên tố."];
    primes.sort((a, b) => (base(a) < base(b) ? -1 : 1));
    return [`= ${bold(primes.map((x) => toText(x)).join(" × "))}`];
  }
  if (top === "factor") return [`= ${bold(toText(reduced))}`];
  const operation = OPERATIONS.has(top);
  if (has(reduced, (x) => x.t === "const" && x.v === "inf") || reduced.approx)
    return [line("", reduced)];
  const names = variables(reduced);
  if (!names.size) {
    const exact = operation ? reduced : check(reduced, exactOf(reduced));
    return [line("", exact, top === "n" ? { approx: true } : {})];
  }
  let simple = reduced;
  if (!["expand", "partfrac"].includes(top))
    try {
      simple = check(reduced, run(`simplify(${emit(reduced)})`));
      if (operation && toText(simple).length > 0.8 * toText(reduced).length)
        simple = reduced;
    } catch {
      simple = check(reduced, exactOf(reduced));
    }
  const text = toText(simple);
  const lines = [`= ${bold(text)}${reduced.constant ? " + C" : ""}`];
  // Đa thức: thêm dạng khai triển và dạng tích nếu khác.
  if (!operation && polynomial(reduced))
    for (const [label, op] of [
      ["Khai triển", "expand"],
      ["Nhân tử", "factor"],
    ])
      try {
        const other = toText(check(reduced, run(`${op}(${emit(reduced)})`)));
        if (other !== text && other !== toText(reduced))
          lines.push(`${label}: ${other}`);
      } catch {
        // Không có dạng này thì thôi.
      }
  return lines;
}

module.exports = { compute };
