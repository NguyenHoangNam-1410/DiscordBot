"use strict";
const assert = require("node:assert/strict");
const { MessageFlags } = require("discord.js");
const { prepare, calculate, CalcError } = require("../src/calc");
const { parseInput } = require("../src/calc/parser");
const { compute } = require("../src/calc/engine");
const command = require("../src/commands/calc");

// [đề, dòng đề viết lại (null = bỏ qua), ...dòng kết quả]
const CASES = [
  ["2+3*4", "2 + 3 × 4", "= **14**"],
  ["1234567*1.5", "1.234.567 × 1,5", "= **1.851.850,5**"],
  ["0.1+0.2", "0,1 + 0,2", "= **0,3**"],
  ["1/3+1/6", "1/3 + 1/6", "= **1/2** = 0,5"],
  ["1/7", "1/7", "= **1/7** ≈ 0,1428571429"],
  ["2^100", null, "= **1.267.650.600.228.229.401.496.703.205.376**"],
  ["200!", "200!", "≈ **7,886578674 × 10^374**"],
  // Số làm tròn không được viết như số đúng.
  ["e^100", null, "= **e^100** ≈ 2,688117142 × 10^43"],
  ["-2^2", "-2^2", "= **-4**"],
  ["1/3*3", "1/3 × 3", "= **1**"],
  ["1/2x", "1/2·x", "= **x/2**"],
  // x giữa hai số là dấu nhân, còn lại là ẩn số.
  ["500x129600", "500 × 129.600", "= **64.800.000**"],
  ["2 x 3 X 4", "2 × 3 × 4", "= **24**"],
  ["(1+2)x(3+4)", "(1 + 2)·(3 + 4)", "= **21**"],
  ["1.5x2+sqrt(4)x3", null, "= **9**"],
  ["2pi x 3", "2π × 3", "= **6π** ≈ 18,8495559215"],
  ["2 x sqrt(9)", null, "= **6**"],
  ["integrate 2 x from 0 to 3", null, "= **9**"],
  ["N[5x3]", null, "= **15**"],
  ["5x=20", "5x = 20", "x = **4**"],
  ["2x(x+1)=0", null, "x = **-1**", "x = **0**"],
  ["2^3^2", null, "= **512**"],
  ["sqrt(-4)", "√(-4)", "= **2i**"],
  ["Sin[Pi/6]", "sin(π/6)", "= **1/2** = 0,5"],
  ["sin 30°", "sin(30°)", "= **1/2** = 0,5"],
  ["sin^2(x)+cos^2(x)", null, "= **1**"],
  // Log[cơ số, x] và log(x) = ln(x), như Wolfram.
  ["Log[2, 8]", "log2(8)", "= **3**"],
  ["log(100)", "ln(100)", "= **ln(100)** ≈ 4,605170186"],
  ["log10(1000)", null, "= **3**"],
  ["20% of 50", "20% × 50", "= **10**"],
  ["17 mod 5", "17 mod 5", "= **2**"],
  ["N[Pi]", "π", "≈ **3,1415926536**"],
  ["2+2=4", null, "**Đúng**"],
  ["2+2=5", null, "**Sai**"],
  [
    "(a+b)(a-b)",
    "(a + b)·(a - b)",
    "= **(a - b)·(a + b)**",
    "Khai triển: a^2 - b^2",
  ],
  // Phương trình
  ["2x^2+3x-5=0", "2x^2 + 3x - 5 = 0", "x = **-5/2** = -2,5", "x = **1**"],
  ["x^2=2", null, "x = **-√2** ≈ -1,4142135624", "x = **√2** ≈ 1,4142135624"],
  ["x^2+1=0", null, "x = **i**", "x = **-i**"],
  ["Solve[x^2==4,x]", "Giải: x^2 = 4", "x = **-2**", "x = **2**"],
  ["x^2=2^x", null, "x ≈ **-0,766664696**", "x = **2**", "x = **4**"],
  ["tan(x)=1", null, "x = **πk + π/4** (k ∈ ℤ)"],
  ["a*x+b=0", null, "x = **-b/a**"],
  ["2(x+1)=2x+3", null, "Phương trình vô nghiệm."],
  ["2(x+1)=2x+2", null, "Đúng với mọi x thuộc tập xác định."],
  ["log(x)+log(x-1)=log(6)", null, "x = **3**"],
  ["x+y=3, x-y=1", "x + y = 3; x - y = 1", "x = **2**, y = **1**"],
  ["x+y=1, x+y=2", null, "Hệ vô nghiệm."],
  // Giải tích
  ["D[x^2 Sin[x], x]", null, "= **x^2·cos(x) + 2x·sin(x)**"],
  ["Integrate[x^2,x]", "∫ x^2 dx", "= **x^3/3** + C"],
  ["Integrate[x^2,{x,0,1}]", "∫ x^2 dx từ 0 đến 1", "= **1/3** ≈ 0,3333333333"],
  ["integrate x^2 from 0 to 3", null, "= **9**"],
  ["Integrate[Exp[-x],{x,0,Infinity}]", null, "= **1**"],
  ["integrate |x| from -1 to 2", null, "≈ **2,5**"],
  ["integrate 1/(x^2-1)", null, "= **ln(x - 1)/2 - ln(x + 1)/2** + C"],
  ["Limit[Sin[x]/x, x -> 0]", "lim x → 0: sin(x)/x", "= **1**"],
  ["Sum[i^2,{i,1,100}]", "Σ i^2, i = 1 → 100", "= **338.350**"],
  ["sum 1/2^k k=0 to infinity", null, "= **2**"],
  ["Factor[x^3-6x^2+11x-6]", null, "= **(x - 3)·(x - 2)·(x - 1)**"],
  ["FactorInteger[360]", null, "= **2^3 × 3^2 × 5**"],
  ["PrimeQ[97]", null, "**Là số nguyên tố**"],
];
for (const [input, title, ...lines] of CASES) {
  if (title) assert.equal(prepare(input).title, title, input);
  assert.deepEqual(compute(parseInput(input)), lines, input);
}
// Nghiệm kép, không cắt trục: vẫn phải thấy.
assert.ok(
  compute(parseInput("3 sin x + 4 cos x = 5")).includes("x ≈ **0,6435011**"),
);

const rejects = (input, pattern) =>
  assert.throws(
    () => compute(parseInput(input)),
    (error) => error instanceof CalcError && pattern.test(error.message),
    input,
  );
rejects("1/0", /không xác định/);
rejects("0^0", /không xác định/);
rejects("Integrate[1/x,{x,-1,1}]", /không hội tụ/);
rejects("Integrate[1/x,{x,0,1}]", /không hội tụ/);
rejects("limit 1/x as x->0", /không tồn tại/);
rejects("limit |x|/x as x->0", /không tồn tại/);
rejects("floor(x)=2", /chưa tính chắc/);
rejects("1,5+2", /dấu chấm/);
rejects("x>2", /bất phương trình/);
rejects("(2+3", /Thiếu dấu/);
rejects("", /nhập biểu thức/);
// Chỉ nhận tên trong danh sách, không chạm tới hàm lập trình của thư viện.
for (const name of ["constructor", "while", "assume", "toString", "hello"])
  rejects(`${name}(1)`, /Không có hàm/);
assert.throws(() => prepare("1".repeat(301)), /tối đa 300/);
assert.throws(() => prepare("(".repeat(200)), CalcError);

function interaction(input) {
  const calls = [];
  const record = (name) => async (payload) => void calls.push([name, payload]);
  return {
    calls,
    options: { getString: () => input },
    reply: record("reply"),
    deferReply: record("defer"),
    editReply: record("edit"),
    deleteReply: record("delete"),
    followUp: record("followUp"),
  };
}
(async () => {
  assert.equal(command.data.toJSON().name, "calc");
  // Tin thường, không embed, không ping ai.
  let it = interaction("1234567*1.5");
  await command.execute(it);
  assert.deepEqual(it.calls, [
    ["defer", undefined],
    [
      "edit",
      {
        content: "`1.234.567 × 1,5`\n= **1.851.850,5**",
        allowedMentions: { parse: [] },
      },
    ],
  ]);
  it = interaction("2+");
  await command.execute(it);
  assert.equal(it.calls.length, 1);
  assert.equal(it.calls[0][1].flags, MessageFlags.Ephemeral);
  it = interaction("1/0");
  await command.execute(it);
  assert.deepEqual(
    it.calls.map(([name]) => name),
    ["defer", "delete", "followUp"],
  );
  assert.equal(it.calls[2][1].flags, MessageFlags.Ephemeral);

  // Biểu thức quá nặng bị cắt, phép tính sau vẫn chạy; xếp hàng tối đa 5.
  const heavy = prepare("(x+y+z+a+b+c)^60 - 1");
  const jobs = [
    calculate(heavy, { timeout: 700 }),
    ...Array.from({ length: 5 }, () => calculate(prepare("1+1"))),
  ];
  const done = await Promise.allSettled(jobs);
  assert.match(done[0].reason.message, /quá nặng/);
  assert.equal(done[1].value, "`1 + 1`\n= **2**");
  assert.match(done[5].reason.message, /nhiều phép khác/);
  assert.equal(await calculate(prepare("2*3")), "`2 × 3`\n= **6**");
  console.log("PASS: /calc cú pháp, kết quả, định dạng số, giới hạn.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
