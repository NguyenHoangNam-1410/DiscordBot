"use strict";

// Tính số độc lập với thư viện đại số, chỉ để kiểm lại kết quả và tính gần đúng
// (tích phân, dò nghiệm). Số phức dạng [thực, ảo]; null = không tính được.
const real = (x) => [x, 0];
const plus = (a, b) => [a[0] + b[0], a[1] + b[1]];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1]];
const times = (a, b) =>
  a[1] === 0 && b[1] === 0
    ? [a[0] * b[0], 0]
    : [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const size = (a) => Math.hypot(a[0], a[1]);
function over(a, b) {
  if (b[1] === 0) return [a[0] / b[0], a[1] / b[0]];
  const s = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / s, (a[1] * b[0] - a[0] * b[1]) / s];
}
const exp = (a) => {
  const r = Math.exp(a[0]);
  return a[1] === 0 ? [r, 0] : [r * Math.cos(a[1]), r * Math.sin(a[1])];
};
const log = (a) => [Math.log(size(a)), Math.atan2(a[1], a[0])];
function power(a, b) {
  if (b[1] === 0 && a[1] === 0 && (a[0] >= 0 || Number.isInteger(b[0])))
    return [a[0] ** b[0], 0];
  if (a[0] === 0 && a[1] === 0) return b[0] > 0 ? [0, 0] : [NaN, 0];
  if (b[1] === 0 && Number.isInteger(b[0]) && Math.abs(b[0]) <= 64) {
    let value = [1, 0];
    for (let i = 0; i < Math.abs(b[0]); i++) value = times(value, a);
    return b[0] < 0 ? over([1, 0], value) : value;
  }
  return exp(times(b, log(a)));
}
const sqrt = (a) => power(a, [0.5, 0]);
const I = [0, 1];
const ONE = [1, 0];
const sin = (a) =>
  a[1] === 0
    ? [Math.sin(a[0]), 0]
    : [Math.sin(a[0]) * Math.cosh(a[1]), Math.cos(a[0]) * Math.sinh(a[1])];
const cos = (a) =>
  a[1] === 0
    ? [Math.cos(a[0]), 0]
    : [Math.cos(a[0]) * Math.cosh(a[1]), -Math.sin(a[0]) * Math.sinh(a[1])];
const sinh = (a) => over(minus(exp(a), exp([-a[0], -a[1]])), [2, 0]);
const cosh = (a) => over(plus(exp(a), exp([-a[0], -a[1]])), [2, 0]);
const asin = (a) => {
  if (a[1] === 0 && Math.abs(a[0]) <= 1) return [Math.asin(a[0]), 0];
  const w = log(plus(times(I, a), sqrt(minus(ONE, times(a, a)))));
  return [w[1], -w[0]];
};
const atan = (a) => {
  if (a[1] === 0) return [Math.atan(a[0]), 0];
  const w = minus(log(minus(ONE, times(I, a))), log(plus(ONE, times(I, a))));
  return times([0, 0.5], w);
};

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];
function gamma(x) {
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  if (Number.isInteger(x) && x < 171) {
    let value = 1;
    for (let i = 2; i < x; i++) value *= i;
    return value;
  }
  x -= 1;
  const t = x + 7.5;
  const s = LANCZOS.reduce((acc, c, i) => (i ? acc + c / (x + i) : c), 0);
  return Math.sqrt(2 * Math.PI) * t ** (x + 0.5) * Math.exp(-t) * s;
}
function erf(x) {
  if (Math.abs(x) > 6) return Math.sign(x);
  let term = x;
  let total = x;
  for (let n = 1; n < 400; n++) {
    term *= (-x * x) / n;
    total += term / (2 * n + 1);
  }
  return (2 / Math.sqrt(Math.PI)) * total;
}
const gcd = (a, b) => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};
const onReal = (f) => (a) => (Math.abs(a[1]) < 1e-12 ? real(f(a[0])) : null);
const allReal =
  (f) =>
  (...list) =>
    list.every((a) => Math.abs(a[1]) < 1e-12)
      ? real(f(...list.map((a) => a[0])))
      : null;
const FUNCTIONS = {
  sin,
  cos,
  tan: (a) => over(sin(a), cos(a)),
  cot: (a) => over(cos(a), sin(a)),
  sec: (a) => over(ONE, cos(a)),
  csc: (a) => over(ONE, sin(a)),
  asin,
  acos: (a) => minus([Math.PI / 2, 0], asin(a)),
  atan,
  sinh,
  cosh,
  tanh: (a) => (a[1] === 0 ? real(Math.tanh(a[0])) : over(sinh(a), cosh(a))),
  asinh: (a) => log(plus(a, sqrt(plus(times(a, a), ONE)))),
  acosh: (a) => log(plus(a, times(sqrt(minus(a, ONE)), sqrt(plus(a, ONE))))),
  atanh: (a) => times([0.5, 0], minus(log(plus(ONE, a)), log(minus(ONE, a)))),
  log: (a, b) => (b ? over(log(b), log(a)) : log(a)),
  cbrt: onReal(Math.cbrt),
  abs: (a) => real(size(a)),
  sign: onReal(Math.sign),
  floor: onReal(Math.floor),
  ceil: onReal(Math.ceil),
  round: onReal(Math.round),
  max: allReal(Math.max),
  min: allReal(Math.min),
  mod: allReal((a, b) => a - b * Math.floor(a / b)),
  gcd: allReal((...list) => list.reduce(gcd)),
  lcm: allReal((...list) => list.reduce((a, b) => (a * b) / gcd(a, b))),
  factorial: onReal((x) => gamma(x + 1)),
  gamma: onReal(gamma),
  erf: onReal(erf),
  binom: allReal((n, k) => gamma(n + 1) / (gamma(k + 1) * gamma(n - k + 1))),
  realpart: (a) => real(a[0]),
  imagpart: (a) => real(a[1]),
  arg: (a) => real(Math.atan2(a[1], a[0])),
  conjugate: (a) => [a[0], -a[1]],
  mean: allReal((...list) => list.reduce((a, b) => a + b) / list.length),
};
const CONSTANTS = {
  pi: [Math.PI, 0],
  e: [Math.E, 0],
  i: I,
  inf: [Infinity, 0],
};

function ratio(n, d) {
  const value = Number(n) / Number(d);
  if (Number.isFinite(value)) return value;
  // Tử và mẫu đều quá lớn so với số thực 64 bit: bỏ bớt chữ số cuối.
  const cut = BigInt(Math.max(0, String(d).length - 300));
  return Number(n / 10n ** cut) / Number(d / 10n ** cut);
}
function evaluate(x, env = {}) {
  switch (x.t) {
    case "num":
      return real(ratio(x.n, x.d));
    case "const":
      return CONSTANTS[x.v];
    case "var":
      return env[x.v] || null;
    case "add":
    case "mul": {
      const join = x.t === "add" ? plus : times;
      let total = null;
      for (const item of x.a) {
        const value = evaluate(item, env);
        if (!value) return null;
        total = total ? join(total, value) : value;
      }
      return total;
    }
    case "pow": {
      const b = evaluate(x.b, env);
      const e = b && evaluate(x.e, env);
      return e && power(b, e);
    }
    case "fn": {
      const f = Object.prototype.hasOwnProperty.call(FUNCTIONS, x.f)
        ? FUNCTIONS[x.f]
        : null;
      const list = f && x.a.map((item) => evaluate(item, env));
      return list && list.every(Boolean) ? f(...list) : null;
    }
    default:
      return null;
  }
}
const finite = (a) =>
  Boolean(a) && Number.isFinite(a[0]) && Number.isFinite(a[1]);
const near = (a, b, tolerance = 1e-7) =>
  size(minus(a, b)) <= tolerance * Math.max(1, size(a), size(b));

// ---- Tích phân số (tanh-sinh) -------------------------------------------------
function piece(f, a, b) {
  const H = Math.PI / 2;
  const at = (t) => {
    const s = H * Math.sinh(t);
    const ds = H * Math.cosh(t);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const half = (b - a) / 2;
      const c = Math.cosh(s);
      // Tính từ đầu mút gần hơn để giữ độ chính xác khi hàm vô hạn ở đó.
      const gap = (half * Math.exp(-Math.abs(s))) / c;
      return [t < 0 ? a + gap : b - gap, (half * ds) / (c * c)];
    }
    if (Number.isFinite(a)) return [a + Math.exp(s), Math.exp(s) * ds];
    if (Number.isFinite(b)) return [b - Math.exp(s), Math.exp(s) * ds];
    return [Math.sinh(s), Math.cosh(s) * ds];
  };
  const LIMIT = 4;
  function total(step) {
    let sum = 0;
    const size = Math.round(LIMIT / step);
    let edge = 0;
    for (let i = -size; i <= size; i++) {
      const [x, w] = at(i * step);
      const outside = x === a || x === b || w < 1e-300 || !Number.isFinite(w);
      if (outside) continue;
      const value = f(x);
      if (!Number.isFinite(value)) {
        if (Math.abs(i * step) > 2.8) continue;
        return null;
      }
      const term = value * w;
      if (!Number.isFinite(term)) return null;
      sum += term * step;
      if (Math.abs(i * step) > 2.8) edge = Math.max(edge, Math.abs(term));
    }
    return { sum, edge };
  }
  const rough = total(1 / 32);
  const fine = rough && total(1 / 64);
  if (!fine) return null;
  const scale = Math.max(1e-9, Math.abs(fine.sum));
  // Phần rìa còn lớn nghĩa là tích phân không hội tụ.
  if (Math.abs(fine.sum - rough.sum) > 1e-8 * Math.max(1, scale)) return null;
  const last = [-LIMIT, LIMIT].map((t) => {
    const [x, w] = at(t * 0.8);
    if (x === a || x === b) return 0;
    const value = f(x) * w;
    return Number.isFinite(value) ? Math.abs(value) : 0;
  });
  if (Math.max(...last) > 1e-3 * Math.max(1, scale)) return null;
  return fine.sum;
}
// Hàm gãy khúc như |x|: chia đôi dần quanh chỗ gãy.
function halves(f, a, b, budget, depth = 0) {
  if (--budget.left < 0 || depth > 45) return null;
  const middle = (a + b) / 2;
  const whole = piece(f, a, b);
  const left = piece(f, a, middle);
  const right = piece(f, middle, b);
  if (
    whole != null &&
    left != null &&
    right != null &&
    Math.abs(left + right - whole) < 1e-11 * Math.max(1, Math.abs(whole))
  )
    return left + right;
  const low = halves(f, a, middle, budget, depth + 1);
  if (low == null) return null;
  const high = halves(f, middle, b, budget, depth + 1);
  return high == null ? null : low + high;
}
function integrate(f, a, b) {
  const value = smooth(f, a, b);
  return value == null && Number.isFinite(a) && Number.isFinite(b)
    ? halves(f, a, b, { left: 400 })
    : value;
}
function smooth(f, a, b) {
  if (a === b) return 0;
  if (a > b) {
    const value = smooth(f, b, a);
    return value == null ? null : -value;
  }
  const whole = piece(f, a, b);
  if (whole == null) return null;
  // Tính lại với khoảng bị tách ở chỗ khác: lệch nhau là có điểm gián đoạn bên trong.
  const middle = Number.isFinite(a)
    ? Number.isFinite(b)
      ? a + (b - a) * 0.41421356
      : a + 1.41421356
    : Number.isFinite(b)
      ? b - 1.41421356
      : 0.41421356;
  const left = piece(f, a, middle);
  const right = piece(f, middle, b);
  if (left == null || right == null) return null;
  return Math.abs(left + right - whole) <= 1e-7 * Math.max(1, Math.abs(whole))
    ? left + right
    : null;
}

// ---- Dò nghiệm thực ------------------------------------------------------------
const SCAN = 100;
function realRoots(f) {
  const value = (x) => {
    const y = f(x);
    return finite(y) && Math.abs(y[1]) < 1e-9 ? y[0] : NaN;
  };
  const roots = [];
  const touched = [];
  const push = (x) => {
    const y = value(x);
    if (!(Math.abs(y) < 1e-6)) return;
    if (Math.abs(x - Math.round(x)) < 1e-10) x = Math.round(x);
    // Hàm bằng 0 trên cả một đoạn (floor(x) = 2, hoặc số quá nhỏ bị làm tròn về 0).
    if (value(x - 1e-3) === 0 && value(x + 1e-3) === 0) {
      roots.plateau = true;
      return;
    }
    if (!roots.some((r) => Math.abs(r - x) < 1e-6)) roots.push(x);
  };
  const steps = 8000;
  // Nghiệm kép: đồ thị chạm trục mà không cắt. Tìm đáy của |f| giữa ba điểm liền nhau.
  const touch = (a, b) => {
    for (let k = 0; k < 90; k++) {
      const p = a + (b - a) / 3;
      const q = b - (b - a) / 3;
      if (Math.abs(value(p)) < Math.abs(value(q))) b = q;
      else a = p;
    }
    const x = (a + b) / 2;
    if (Math.abs(value(x)) < 1e-11) touched.push(Number(x.toPrecision(7)));
  };
  let before = NaN;
  let x0 = -SCAN;
  let y0 = value(x0);
  if (y0 === 0) push(x0);
  for (let i = 1; i <= steps; i++) {
    const x1 = -SCAN + (2 * SCAN * i) / steps;
    const y1 = value(x1);
    if (y1 === 0) push(x1);
    else if (y0 * y1 < 0) {
      let [a, b, ya] = [x0, x1, y0];
      for (let k = 0; k < 80; k++) {
        const m = (a + b) / 2;
        const y = value(m);
        if (y === 0 || Number.isNaN(y)) {
          a = b = m;
          break;
        }
        if (ya * y < 0) b = m;
        else [a, ya] = [m, y];
      }
      push((a + b) / 2);
    } else if (
      Math.abs(y0) <= Math.abs(before) &&
      Math.abs(y0) <= Math.abs(y1) &&
      Math.abs(y0) < 1
    )
      touch(x1 - (4 * SCAN) / steps, x1);
    before = y0;
    [x0, y0] = [x1, y1];
  }
  for (const x of touched)
    if (!roots.some((r) => Math.abs(r - x) < 1e-3)) push(x);
  roots.sort((a, b) => a - b);
  return roots;
}

module.exports = { evaluate, finite, near, size, integrate, realRoots, SCAN };
