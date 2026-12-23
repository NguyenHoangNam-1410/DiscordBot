"use strict";

// Viết cây biểu thức ra chữ, số theo kiểu Việt Nam: 1.234.567,89 và dấu chấm phẩy giữa các tham số.
const group = (digits) => digits.replace(/\B(?=(\d{3})+$)/g, ".");
const abs = (n) => (n < 0n ? -n : n);
const FULL_DIGITS = 60;
const PLACES = 10;

// Làm tròn n/d (đều dương) tới `places` chữ số sau dấu phẩy (có thể âm).
function rounded(n, d, places) {
  if (places >= 0) n *= 10n ** BigInt(places);
  else d *= 10n ** BigInt(-places);
  return (2n * n + d) / (2n * d);
}
const trimmed = (digits, places) => {
  const text = digits.padStart(places + 1, "0");
  const whole = group(text.slice(0, text.length - places));
  const rest = places
    ? text.slice(text.length - places).replace(/0+$/, "")
    : "";
  return rest ? `${whole},${rest}` : whole;
};
// → {text, exact}: exact = số hiện ra đúng tuyệt đối, không phải làm tròn.
// rough: n/d vốn là số gần đúng nên không viết hết các chữ số.
function decimal(n, d = 1n, { digits = PLACES, rough = false } = {}) {
  const sign = n < 0n ? "-" : "";
  n = abs(n);
  if (n === 0n) return { text: "0", exact: true };
  const length = String(n / d).length;
  if (d === 1n && length <= (rough ? 15 : FULL_DIGITS))
    return { text: sign + group(String(n)), exact: true };
  // Số mũ cơ số 10 của chữ số đầu tiên.
  let power = String(n).length - String(d).length;
  if (power >= 0 ? n < d * 10n ** BigInt(power) : n * 10n ** BigInt(-power) < d)
    power--;
  if (power >= (rough ? 15 : 21) || power < -5) {
    let places = digits - 1;
    let value = String(rounded(n, d, places - power));
    if (value.length > digits) {
      power++;
      value = value.slice(0, digits);
    }
    const unit = BigInt(value);
    const shift = BigInt(Math.abs(places - power));
    const exact =
      places - power >= 0
        ? n * 10n ** shift === unit * d
        : n === unit * d * 10n ** shift;
    return {
      text: `${sign}${trimmed(value, places)} × 10^${power < 0 ? `(${power})` : power}`,
      exact,
    };
  }
  // Phần nguyên đã chiếm bớt chữ số có nghĩa.
  const places = Math.max(0, Math.min(digits, digits + 5 - Math.max(0, power)));
  const value = rounded(n, d, places);
  return {
    text: sign + trimmed(String(value), places),
    exact: value * d === n * 10n ** BigInt(places),
  };
}

const NAMES = {
  log: "ln",
  asin: "arcsin",
  acos: "arccos",
  atan: "arctan",
  asinh: "arcsinh",
  acosh: "arccosh",
  atanh: "arctanh",
  realpart: "Re",
  imagpart: "Im",
  binom: "C",
  gamma: "Γ",
  fib: "Fibonacci",
};
const CONSTANTS = { pi: "π", e: "e", i: "i", inf: "∞" };
const isNum = (x, n, d = 1n) =>
  x.t === "num" && x.d === d && (n == null || x.n === n);

// Bậc để xếp hạng tử từ cao xuống thấp: x^2, x, sin(x), rồi hằng số.
function degree(x) {
  if (x.t === "var") return 1;
  if (x.t === "mul") return x.a.reduce((total, y) => total + degree(y), 0);
  if (x.t === "add") return Math.max(...x.a.map(degree));
  if (x.t === "pow" && x.e.t === "num")
    return degree(x.b) * (Number(x.e.n) / Number(x.e.d));
  if (x.t === "pow" || x.t === "fn")
    return [...(x.a || [x.b, x.e])].some((y) => degree(y) !== 0) ? 0.5 : 0;
  return 0;
}

// sort: xếp lại hạng tử (kết quả); không xếp khi viết lại đề bài.
function toText(root, { sort = true } = {}) {
  // Mức ưu tiên: 1 tổng · 2 tích · 3 lũy thừa · 4 nguyên khối
  const wrap = (item, level) => (item.p < level ? `(${item.s})` : item.s);
  const integer = (n) => group(String(n));
  const whole = (n) =>
    n < 0n
      ? { s: `-${integer(-n)}`, p: 1 }
      : String(n).length > FULL_DIGITS
        ? { s: decimal(n).text, p: 2 }
        : { s: integer(n), p: 4 };
  const typedDecimal = (x) => x.d !== 1n && decimal(x.n, x.d).exact;
  // Thứ tự trong tích: số, π, căn và hằng số khác, i, rồi tới biến.
  const rank = (x) =>
    x.t === "const" && x.v !== "e"
      ? x.v === "i"
        ? 3
        : 1
      : degree(x) === 0 && x.t !== "add"
        ? 2
        : 4;

  // Đề bài: viết đúng thứ tự đã gõ, 1/2·x không gộp thành x/2.
  function typed(x) {
    let s = "";
    let last = null;
    for (const [index, factor] of x.a.entries()) {
      const under =
        factor.t === "pow" && factor.e.t === "num" && factor.e.n < 0n;
      const item = under
        ? write(
            isNum(factor.e, -1n)
              ? factor.b
              : { ...factor, e: { ...factor.e, n: -factor.e.n } },
          )
        : write(factor);
      const text = wrap(item, under || item.p < 2 ? 3 : 2);
      const digit = !under && /\d[%°]?$/.test(text) && /^-?\d/.test(text);
      if (!index) {
        if (isNum(factor, -1n)) {
          s = "-";
          continue;
        }
        s = under ? `1/${text}` : factor.t === "num" ? item.s : text;
      } else if (under) s += `/${text}`;
      else if (s === "-") s += text;
      else if (/^\(?-?\d/.test(text) && factor.t !== "add") s += ` × ${text}`;
      else s += last ? text : `·${text}`;
      last = digit && factor.t === "num" && !text.includes(" ");
    }
    return { s, p: s.startsWith("-") ? 1 : 2 };
  }

  function product(x) {
    if (!sort) return typed(x);
    const factors = [];
    const flatten = (y) =>
      y.t === "mul" && !(y.unit && !sort)
        ? y.a.forEach(flatten)
        : factors.push(y);
    flatten(x);
    // -(√5 - 3) → (3 - √5)
    const minus = (y) =>
      y.t === "num"
        ? y.n < 0n
        : y.t === "mul" && y.a.filter(minus).length % 2 === 1;
    const flip = (y) =>
      y.t === "num"
        ? { ...y, n: -y.n }
        : { t: "mul", a: [{ t: "num", n: -1n, d: 1n }, y] };
    const at = factors.findIndex((y) => y.t === "add" && y.a.some(minus));
    if (at >= 0 && factors.filter(minus).length % 2) {
      factors[at] = { ...factors[at], a: factors[at].a.map(flip) };
      factors.unshift({ t: "num", n: -1n, d: 1n });
    }
    let sign = "";
    const top = [];
    const bottom = [];
    for (const [index, factor] of factors.entries()) {
      if (factor.t === "num" && (sort || !typedDecimal(factor))) {
        let { n } = factor;
        if (n < 0n && (index === 0 || sort)) {
          n = -n;
          sign = sign ? "" : "-";
        }
        if (factor.d !== 1n) bottom.push({ ...whole(factor.d), digit: true });
        if (n !== 1n || factors.length === 1)
          top.push({ ...whole(n), digit: true });
      } else if (
        factor.t === "pow" &&
        factor.e.t === "num" &&
        factor.e.n < 0n
      ) {
        const e = { ...factor.e, n: -factor.e.n };
        bottom.push(write(isNum(e, 1n) ? factor.b : { ...factor, e }));
      } else
        top.push({
          ...write(factor),
          digit: factor.t === "num" || Boolean(factor.unit && !sort),
          rank: rank(factor),
          name: factor.v || factor.b?.v || "",
        });
    }
    // Hằng số viết trước biến: 2πk, 3x.
    if (sort)
      top.sort(
        (a, b) =>
          (a.rank || 0) - (b.rank || 0) ||
          (a.name && b.name ? a.name.localeCompare(b.name) : 0),
      );
    let s = "";
    for (const [index, item] of top.entries()) {
      const text = top.length > 1 || bottom.length ? wrap(item, 2) : item.s;
      if (!index) {
        s = text;
        continue;
      }
      const before = top[index - 1];
      const numbers = /^\d/.test(text);
      s +=
        numbers && before.digit
          ? ` × ${text}`
          : !numbers && (before.digit || before.s === "π")
            ? text
            : `·${text}`;
    }
    if (!top.length) s = "1";
    if (bottom.length) {
      const under =
        bottom.length === 1
          ? wrap(bottom[0], 3)
          : `(${bottom.map((item) => wrap(item, 2)).join(bottom.every((item) => item.digit) ? " × " : "·")})`;
      s += `/${under}`;
    }
    const single = top.length === 1 && !bottom.length;
    return { s: sign + s, p: sign ? 1 : single ? Math.max(2, top[0].p) : 2 };
  }

  function write(x) {
    if (x.t === "num") {
      const s = decimalOrFraction(x);
      if (x.n < 0n) return { s, p: 1 };
      return { s, p: s.includes(" × ") || s.includes("/") ? 2 : 4 };
    }
    if (x.t === "var") return { s: x.v, p: 4 };
    if (x.t === "const") return { s: CONSTANTS[x.v], p: 4 };
    if (x.t === "mul" && x.unit && !sort)
      return { s: wrap(write(x.a[0]), 3) + x.unit, p: 3 };
    if (x.t === "mul") return product(x);
    if (x.t === "add") {
      const items = x.a.map((y) => ({ ...write(y), degree: degree(y) }));
      if (sort)
        items.sort(
          (a, b) =>
            b.degree - a.degree || a.s.startsWith("-") - b.s.startsWith("-"),
        );
      // 1 - y dễ đọc hơn -y + 1.
      if (
        sort &&
        items.length === 2 &&
        items[0].s.startsWith("-") &&
        !items[1].s.startsWith("-")
      )
        items.reverse();
      return {
        s: items
          .map(({ s, p }, index) => {
            if (p < 1) s = `(${s})`;
            if (!index) return s;
            return s.startsWith("-") ? ` - ${s.slice(1)}` : ` + ${s}`;
          })
          .join(""),
        p: 1,
      };
    }
    if (x.t === "pow") {
      if (isNum(x.e, 1n, 2n) || isNum(x.e, 1n, 3n)) {
        const inner = write(x.b);
        return { s: (x.e.d === 2n ? "√" : "∛") + wrap(inner, 4), p: 3.5 };
      }
      if (x.e.t === "num" && x.e.n < 0n) return product({ t: "mul", a: [x] });
      return { s: `${wrap(write(x.b), 4)}^${wrap(write(x.e), 4)}`, p: 3 };
    }
    if (x.t === "list")
      return { s: `{${x.a.map((y) => write(y).s).join("; ")}}`, p: 4 };
    if (x.t === "eq") return { s: `${write(x.l).s} = ${write(x.r).s}`, p: 0 };
    if (x.t === "rule") return { s: `${write(x.l).s} → ${write(x.r).s}`, p: 0 };
    return call(x);
  }
  function call(x) {
    const a = x.a.map(write);
    const text = a.map((item) => item.s);
    const list = `(${text.join("; ")})`;
    if (x.f === "factorial") return { s: `${wrap(a[0], 4)}!`, p: 3.5 };
    if (x.f === "abs" && !text[0].includes("|"))
      return { s: `|${text[0]}|`, p: 4 };
    if (x.f === "cbrt") return { s: `∛${wrap(a[0], 4)}`, p: 3.5 };
    if (x.f === "mod")
      return { s: `${wrap(a[0], 3)} mod ${wrap(a[1], 3)}`, p: 1 };
    if (x.f === "log" && a.length === 2)
      return isNum(x.a[0], 10n)
        ? { s: `log10(${text[1]})`, p: 4 }
        : isNum(x.a[0], 2n)
          ? { s: `log2(${text[1]})`, p: 4 }
          : { s: `ln(${text[1]})/ln(${text[0]})`, p: 2 };
    return { s: (NAMES[x.f] || x.f) + list, p: 4 };
  }
  // Đề bài gõ 0.5 thì hiện 0,5; kết quả thì giữ phân số.
  const decimalOrFraction = (x) => {
    if (x.d === 1n) return whole(x.n).s;
    if (!sort) {
      const { text, exact } = decimal(x.n, x.d);
      if (exact) return text;
    }
    return `${x.n < 0n ? "-" : ""}${integer(abs(x.n))}/${integer(x.d)}`;
  };
  return write(root).s;
}

module.exports = { decimal, toText, degree, group };
