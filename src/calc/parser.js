"use strict";

// Đọc biểu thức theo cú pháp Wolfram (Sin[x], Integrate[x^2, {x, 0, 1}]) và cách viết thường
// (sin(x), 2x, "integrate x^2 from 0 to 1") thành cây. Chỉ tên có trong danh sách mới được nhận.
//
// Nút: {t:"num",n,d} (phân số BigInt) · {t:"var",v} · {t:"const",v:"pi"|"e"|"i"|"inf"}
//      {t:"add",a} · {t:"mul",a} · {t:"pow",b,e} · {t:"fn",f,a}
//      {t:"list",a} · {t:"rule",l,r} · {t:"eq",l,r}
class CalcError extends Error {}
const fail = (message) => new CalcError(message);

const gcd = (a, b) => {
  while (b) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
};
function num(n, d = 1n) {
  n = BigInt(n);
  d = BigInt(d);
  const g = gcd(n, d) || 1n;
  return { t: "num", n: n / g, d: d / g };
}
const variable = (v) => ({ t: "var", v });
const constant = (v) => ({ t: "const", v });
const fn = (f, ...a) => ({ t: "fn", f, a });
const add = (...a) => ({ t: "add", a });
const mul = (...a) => ({ t: "mul", a });
const pow = (b, e) => ({ t: "pow", b, e });
const inverse = (x) => pow(x, num(-1));
const negate = (x) => (x.t === "num" ? num(-x.n, x.d) : mul(num(-1), x));

// Tên người dùng gõ (chữ thường) → tên hàm nội bộ.
const FUNCTIONS = {
  sin: "sin",
  cos: "cos",
  tan: "tan",
  cot: "cot",
  sec: "sec",
  csc: "csc",
  asin: "asin",
  acos: "acos",
  atan: "atan",
  arcsin: "asin",
  arccos: "acos",
  arctan: "atan",
  sinh: "sinh",
  cosh: "cosh",
  tanh: "tanh",
  asinh: "asinh",
  acosh: "acosh",
  atanh: "atanh",
  arcsinh: "asinh",
  arccosh: "acosh",
  arctanh: "atanh",
  exp: "exp",
  ln: "log",
  log: "log",
  log10: "log10",
  lg: "log10",
  log2: "log2",
  sqrt: "sqrt",
  cbrt: "cbrt",
  cuberoot: "cbrt",
  abs: "abs",
  sign: "sign",
  floor: "floor",
  ceil: "ceil",
  ceiling: "ceil",
  round: "round",
  max: "max",
  min: "min",
  mod: "mod",
  gcd: "gcd",
  lcm: "lcm",
  factorial: "factorial",
  binomial: "binom",
  binom: "binom",
  ncr: "binom",
  gamma: "gamma",
  erf: "erf",
  re: "realpart",
  im: "imagpart",
  arg: "arg",
  conjugate: "conjugate",
  mean: "mean",
  median: "median",
  fibonacci: "fib",
  // Phép toán
  d: "diff",
  diff: "diff",
  integrate: "integrate",
  int: "integrate",
  limit: "limit",
  lim: "limit",
  sum: "sum",
  product: "product",
  solve: "solve",
  nsolve: "solve",
  reduce: "solve",
  factor: "factor",
  factorinteger: "factor",
  expand: "expand",
  simplify: "simplify",
  fullsimplify: "simplify",
  apart: "partfrac",
  n: "n",
  primeq: "primeq",
  isprime: "primeq",
};
const ARITY = {
  max: [1, 50],
  min: [1, 50],
  gcd: [1, 50],
  lcm: [1, 50],
  mean: [1, 50],
  median: [1, 50],
  mod: [2, 2],
  binom: [2, 2],
  log: [1, 2],
  diff: [1, 3],
  integrate: [1, 4],
  limit: [2, 3],
  sum: [2, 4],
  product: [2, 4],
  solve: [1, 2],
  n: [1, 2],
};
// Một chữ cái: chỉ là hàm khi viết kiểu Wolfram, còn d(x+1), n(n+1) là phép nhân.
const LETTER_FUNCTIONS = new Set(["D", "N"]);
const CONSTANTS = {
  pi: constant("pi"),
  π: constant("pi"),
  e: constant("e"),
  E: constant("e"),
  i: constant("i"),
  I: constant("i"),
  infinity: constant("inf"),
  inf: constant("inf"),
  oo: constant("inf"),
  "∞": constant("inf"),
  degree: mul(constant("pi"), num(1, 180)),
  deg: mul(constant("pi"), num(1, 180)),
  goldenratio: mul(num(1, 2), add(num(1), fn("sqrt", num(5)))),
};
const own = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;

const REPLACE = [
  [/[×·∙⋅]/g, "*"],
  [/[÷:]/g, "/"],
  [/[−–—]/g, "-"],
  [/²/g, "^2"],
  [/³/g, "^3"],
  [/√/g, " sqrt "],
  [/∛/g, " cbrt "],
  [/\*\^/g, "e"], // 1.5*^-3 của Wolfram
  [/\*\*/g, "^"],
  [/→/g, "->"],
  [/\s+/g, " "],
];
// "500x3", "2 X (3+4)": chữ x đứng giữa hai số là dấu nhân.
const TIMES =
  /(?<=(?:[\d.)%!°π]|(?<!\p{L})(?:pi|e))\s*)x(?=\s*[\d.(π]|\s+(?:pi|sqrt|cbrt)(?!\p{L}))/giu;
// Chữ cái đứng riêng là ẩn số, trừ hằng số e, i và hàm N[…].
const VARIABLE = /(?<!\p{L})(?![ei]|N\s*[[(])\p{L}(?!\p{L})/iu;
function clean(text) {
  const plain = REPLACE.reduce(
    (s, [from, to]) => s.replace(from, to),
    String(text),
  ).trim();
  // Đề còn ẩn khác thì x cũng có thể là ẩn: giữ nguyên, ví dụ 2x(x+1), 5x(y+1).
  const product = plain.replace(TIMES, "*");
  return VARIABLE.test(product.replace(/π/g, "")) ? plain : product;
}

const TOKEN =
  /\s*(?:((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|(_n|[\p{L}∞]+\d*)|(->|==|<=|>=|!=|&&|[-+*/^!%°()[\]{},;=<>|_']))/uy;
function tokenize(text) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < text.length) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(text);
    if (!match) {
      if (!text.slice(at).trim()) break;
      throw fail(`Không hiểu ký tự \`${text.slice(at).trim()[0]}\`.`);
    }
    at = TOKEN.lastIndex;
    if (match[1]) tokens.push({ k: "num", v: match[1] });
    else if (match[2]) {
      // "x2" là x·2, còn log10, log2 là tên hàm.
      const [, letters, digits] = match[2].match(/^(.*?)(\d*)$/);
      if (digits && !own(FUNCTIONS, match[2].toLowerCase())) {
        tokens.push({ k: "id", v: letters }, { k: "num", v: digits });
      } else tokens.push({ k: "id", v: match[2] });
    } else tokens.push({ k: match[3], v: match[3] });
  }
  return tokens;
}

function numberOf(text) {
  const [, whole, dot = "", exponent = "0"] = text.match(
    /^(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/,
  );
  const power = Number(exponent) - dot.length;
  if (Math.abs(power) > 5000) throw fail("Số mũ quá lớn.");
  const digits = BigInt(whole + dot || "0");
  return power >= 0
    ? num(digits * 10n ** BigInt(power))
    : num(digits, 10n ** BigInt(-power));
}

const INEQUALITY = ["<", ">", "<=", ">=", "!=", "&&"];
// raw: đọc kết quả thư viện trả về (không báo lỗi tên biến lạ, giữ đúng thứ tự tham số).
function parse(text, { raw = false } = {}) {
  const tokens = tokenize(raw ? text : clean(text));
  let at = 0;
  let depth = 0;
  const peek = () => tokens[at]?.k;
  const take = (kind) => (peek() === kind ? tokens[at++] : null);
  function need(kind) {
    if (!take(kind))
      throw fail(
        peek()
          ? `Thiếu dấu \`${kind}\` trước \`${tokens[at].v}\`.`
          : `Thiếu dấu \`${kind}\` ở cuối.`,
      );
  }
  function args(close) {
    const list = [];
    if (take(close)) return list;
    do list.push(statement());
    while (take(","));
    need(close);
    return list;
  }

  function call(name, list) {
    if (name === "sqrt" && raw && list.length !== 1) throw fail("Sai cú pháp.");
    const [min, max] = own(ARITY, name) || [1, 1];
    if (!raw && (list.length < min || list.length > max))
      throw fail(
        `Hàm \`${name}\` cần ${min === max ? min : `${min}–${max}`} tham số.`,
      );
    if (name === "exp") return pow(constant("e"), list[0]);
    if (name === "sqrt") return pow(list[0], num(1, 2));
    if (name === "cbrt" && list[0].t === "num" && list[0].n >= 0n)
      return pow(list[0], num(1, 3));
    if (name === "log2") return fn("log", num(2), list[0]);
    if (name === "log10") return fn("log", num(10), list[0]);
    return fn(name, ...list);
  }
  // sin(x), sin[x], sin^2(x), sin^-1(x), sin 2x, log_2(8)
  function functionCall(name) {
    let power = null;
    let base = null;
    if (name === "log" && take("_")) base = atom();
    if (take("^")) power = unary();
    let list;
    if (take("(")) list = args(")");
    else if (take("[")) list = args("]");
    else {
      const parts = [unary()];
      while (startsAtom() && !isFunction()) parts.push(power_());
      list = [parts.length > 1 ? mul(...parts) : parts[0]];
    }
    if (base) list.unshift(base);
    if (power?.t === "num" && power.n === -1n && power.d === 1n) {
      const arc = { sin: "asin", cos: "acos", tan: "atan" }[name];
      if (arc) return call(arc, list);
    }
    const value = call(name, list);
    return power ? pow(value, power) : value;
  }
  function isFunction() {
    const token = tokens[at];
    if (token?.k !== "id") return false;
    const next = tokens[at + 1]?.k;
    if (token.v.length === 1)
      return LETTER_FUNCTIONS.has(token.v) && (next === "[" || next === "(");
    return Boolean(own(FUNCTIONS, token.v.toLowerCase()));
  }
  const startsAtom = () =>
    ["num", "id", "(", "{"].includes(peek()) &&
    !(
      peek() === "id" &&
      ["mod", "of"].includes(tokens[at].v.toLowerCase()) &&
      !["(", "["].includes(tokens[at + 1]?.k)
    );

  function atom() {
    if (++depth > 60) throw fail("Biểu thức lồng nhau quá sâu.");
    try {
      const token = tokens[at];
      if (!token) throw fail("Biểu thức chưa viết xong.");
      if (take("num")) return numberOf(token.v);
      if (take("(")) {
        const value = statement();
        if (peek() === "," && tokens[at - 1]?.k === "num")
          throw fail("Phần thập phân viết bằng dấu chấm, ví dụ `1.5`.");
        need(")");
        return value;
      }
      if (take("{")) return { t: "list", a: args("}") };
      if (take("|")) {
        const value = sum();
        need("|");
        return fn("abs", value);
      }
      if (token.k === "id") {
        const named = isFunction();
        at++;
        const lower = token.v.toLowerCase();
        if (named) return functionCall(FUNCTIONS[lower]);
        const known =
          own(CONSTANTS, token.v) ||
          (token.v.length > 1 && own(CONSTANTS, lower));
        if (known) return known;
        if (raw) {
          if (peek() === "(") {
            at++;
            return fn(token.v, ...args(")"));
          }
          return variable(token.v);
        }
        if (/^[a-zA-Z]$/.test(token.v)) return variable(token.v);
        if (/^[a-z]{2,3}$/.test(token.v) && !["(", "["].includes(peek()))
          return mul(
            ...[...token.v].map((c) => own(CONSTANTS, c) || variable(c)),
          );
        throw fail(`Không có hàm hay hằng số tên \`${token.v}\`.`);
      }
      if (INEQUALITY.includes(token.k))
        throw fail("Chưa hỗ trợ bất phương trình.");
      throw fail(`Không hiểu chỗ \`${token.v}\`.`);
    } finally {
      depth--;
    }
  }
  function postfix() {
    let value = atom();
    for (;;) {
      if (take("!")) value = fn("factorial", value);
      else if (take("°"))
        value = {
          ...mul(value, constant("pi"), num(1, 180)),
          unit: "°",
        };
      else if (take("%")) {
        value = { ...mul(value, num(1, 100)), unit: "%" };
        if (peek() === "num" || peek() === "(")
          throw fail(
            "Chia lấy dư viết là `17 mod 5`; phần trăm là `20% of 50`.",
          );
      } else return value;
    }
  }
  function power_() {
    const base = postfix();
    return take("^") ? pow(base, unary()) : base;
  }
  function unary() {
    let sign = 1;
    while (peek() === "-" || peek() === "+")
      if (tokens[at++].k === "-") sign = -sign;
    const value = power_();
    return sign < 0 ? negate(value) : value;
  }
  const word = (w) =>
    peek() === "id" && tokens[at].v.toLowerCase() === w && ++at;
  function product() {
    let value = unary();
    const times = (x) => {
      value =
        value.t === "mul" && value.open
          ? { ...value, a: [...value.a, x] }
          : { ...mul(value, x), open: true };
    };
    for (;;) {
      if (take("*")) times(unary());
      else if (take("/")) {
        const under = unary();
        // Kết quả thư viện: 1/2 là một số, không phải phép chia chờ tính.
        if (raw && value.t === "num" && under.t === "num" && under.n)
          value = num(value.n * under.d, value.d * under.n);
        else times(inverse(under));
      } else if (word("mod")) value = fn("mod", value, unary());
      else if (word("of")) times(unary());
      else if (startsAtom()) times(power_());
      else return value.open ? mul(...value.a) : value;
    }
  }
  function sum() {
    const parts = [product()];
    while (peek() === "+" || peek() === "-") {
      const minus = tokens[at++].k === "-";
      const value = product();
      parts.push(minus ? negate(value) : value);
    }
    return parts.length > 1 ? add(...parts) : parts[0];
  }
  function statement() {
    const left = sum();
    if (take("->")) return { t: "rule", l: left, r: sum() };
    if (take("=") || take("==")) {
      const right = sum();
      if (peek() === "=" || peek() === "==")
        throw fail("Mỗi phương trình chỉ có một dấu bằng.");
      return { t: "eq", l: left, r: right };
    }
    if (INEQUALITY.includes(peek()))
      throw fail("Chưa hỗ trợ bất phương trình.");
    return left;
  }

  if (!tokens.length) throw fail("Hãy nhập biểu thức cần tính.");
  const parts = [statement()];
  while (take(",") || take(";")) parts.push(statement());
  if (at < tokens.length) throw fail(`Không hiểu chỗ \`${tokens[at].v}\`.`);
  if (parts.length === 1) return parts[0];
  if (parts.every((part) => part.t === "eq")) return { t: "list", a: parts };
  throw fail(
    "Phần thập phân viết bằng dấu chấm (`1.5`), không tách hàng nghìn. Dấu phẩy chỉ để ngăn các phương trình của một hệ.",
  );
}

// ---- Viết bằng lời ---------------------------------------------------------------
// Lời dẫn đứng trước biểu thức, không phải lời gọi hàm bọc cả câu.
function wrapsWhole(text) {
  const open = text.search(/[[(]/);
  if (open < 0 || /\s\S/.test(text.slice(0, open).trim())) return false;
  let level = 0;
  for (let i = open; i < text.length; i++) {
    if ("([{".includes(text[i])) level++;
    if (")]}".includes(text[i]) && --level === 0) return i === text.length - 1;
  }
  return false;
}
const letter = (v) => own(CONSTANTS, v) || variable(v);
const SPOKEN = [
  [
    /^(?:solve|roots? of|giải(?: phương trình| hệ)?|tìm nghiệm)\s*(.+?)(?:\s+for\s+([a-z]))?$/i,
    ([, body, v]) => fn("solve", parse(body), ...(v ? [letter(v)] : [])),
  ],
  [
    /^(?:integrate|integral(?: of)?|int|∫|tích phân|nguyên hàm)\s*(.+?)(?:\s*d([a-z]))?(?:\s+(?:from|từ)\s+(.+?)\s+(?:to|đến)\s+(.+?))?(?:\s*d([a-z]))?$/i,
    ([, body, v1, a, b, v2]) => {
      const v = v1 || v2;
      const inner = parse(body);
      const by = v ? letter(v) : variable(mainVariable(inner));
      return a
        ? fn("integrate", inner, by, parse(a), parse(b))
        : fn("integrate", inner, by);
    },
  ],
  [
    /^d\s*\/\s*d([a-z])\s*(.+)$/i,
    ([, v, body]) => fn("diff", parse(body), letter(v)),
  ],
  [
    /^(?:derivative(?: of)?|differentiate|derive|đạo hàm)\s*(.+?)(?:\s+(?:with respect to|by|theo)\s+([a-z]))?$/i,
    ([, body, v]) => fn("diff", parse(body), ...(v ? [letter(v)] : [])),
  ],
  [
    /^(?:limit|lim|giới hạn)(?: of)?\s*(.+?)\s+(?:as|khi)\s+([a-z])\s*(?:->|→|approaches|goes to|to|tiến tới)\s*(.+)$/i,
    ([, body, v, to]) => fn("limit", parse(body), letter(v), parse(to)),
  ],
  [
    /^(?:limit|lim)[\s_({]*([a-z])\s*(?:->|→)\s*([-+]?[^\s)}]+)[)}]?\s+(.+)$/i,
    ([, v, to, body]) => fn("limit", parse(body), letter(v), parse(to)),
  ],
  [
    /^(sum|product|tổng|tích)(?: of)?\s*(.+?)\s*(?:,|\s(?:for|from|từ|với))?\s*\b([a-z])\s*=\s*(.+?)\s+(?:to|đến)\s+(.+)$/i,
    ([, op, body, v, a, b]) =>
      fn(
        /^(sum|tổng)$/i.test(op) ? "sum" : "product",
        parse(body),
        letter(v),
        parse(a),
        parse(b),
      ),
  ],
  [
    /^(factor|expand|simplify)\s+(.+)$/i,
    ([, op, body]) => fn(op.toLowerCase(), parse(body)),
  ],
];
function parseInput(input) {
  const text = clean(String(input).normalize("NFC")).replace(
    /\s*=?\s*\??$/,
    "",
  );
  if (!wrapsWhole(text))
    for (const [pattern, build] of SPOKEN) {
      const match = text.match(pattern);
      if (match) return build(match);
    }
  return parse(text);
}

// ---- Duyệt cây --------------------------------------------------------------------
const children = (x) =>
  x.a || (x.t === "pow" ? [x.b, x.e] : x.l ? [x.l, x.r] : []);
function map(x, change) {
  if (x.a) return { ...x, a: x.a.map(change) };
  if (x.t === "pow") return { ...x, b: change(x.b), e: change(x.e) };
  if (x.l) return { ...x, l: change(x.l), r: change(x.r) };
  return x;
}
function variables(x, found = new Set()) {
  if (x.t === "var") found.add(x.v);
  for (const child of children(x)) variables(child, found);
  return found;
}
function mainVariable(x) {
  const all = [...variables(x)].sort();
  return ["x", "y", "z", "t"].find((v) => all.includes(v)) || all[0] || "x";
}
const substitute = (x, v, value) =>
  x.t === "var" && x.v === v
    ? value
    : map(x, (child) => substitute(child, v, value));

module.exports = {
  CalcError,
  fail,
  num,
  variable,
  constant,
  fn,
  add,
  mul,
  pow,
  negate,
  parse,
  parseInput,
  children,
  map,
  variables,
  mainVariable,
  substitute,
};
