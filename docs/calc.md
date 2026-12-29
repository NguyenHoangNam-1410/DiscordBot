# /calc

`/calc bieuthuc:<...>` tính toán và giải phương trình. Bot trả lời bằng tin nhắn thường: dòng đầu là đề bài bot hiểu được, dưới là kết quả. Lỗi chỉ người gọi thấy.

## Cú pháp

- **Wolfram:** `Integrate[x^2, {x, 0, 1}]`, `D[x^2 Sin[x], x]`, `Solve[x^2 == 4, x]`, `Limit[Sin[x]/x, x -> 0]`, `Sum[k^2, {k, 1, 10}]`, `Factor`, `Expand`, `Simplify`, `FactorInteger`, `PrimeQ`, `N`.
- **Viết thường:** `x^2 - 5x + 6 = 0`, `x+y=3, x-y=1`, `integrate x^2 from 0 to 1`, `d/dx x^3`, `limit 1/x as x->oo`, `sin 30°`, `20% of 50`, `17 mod 5`.
- Nhân viết bằng `*`, `×` hoặc `x` giữa hai số: `500x3`, `2 x (3+4)`. Đề có ẩn (`5x = 20`, `2x(x+1)`) thì `x` vẫn là ẩn số.
- Nhập số theo Wolfram: dấu chấm là phần thập phân (`1.5`), không tách hàng nghìn. Kết quả hiện kiểu Việt Nam: `1.234.567,89`, tham số ngăn bằng `;`.
- `log(x)` là logarit tự nhiên (hiện `ln`), `Log[2, 8]` là logarit cơ số 2, `log10(x)` là cơ số 10. Góc tính bằng radian; thêm `°` để dùng độ.
- `=` là kết quả đúng, `≈` là số làm tròn.

## Giới hạn

- Chưa hỗ trợ bất phương trình, ma trận, vẽ đồ thị, đổi đơn vị.
- Phương trình không phải đa thức: bot dò thêm nghiệm thực trong [-100; 100]; có thể sót hai nghiệm nằm rất sát nhau.
- Đề tối đa 300 ký tự, mỗi phép tính tối đa 5 giây, xếp hàng tối đa 5 phép.

## Cách chạy

Không gọi dịch vụ ngoài và không cần khóa API. `src/calc/parser.js` chỉ nhận hàm trong danh sách; `engine.js` tính bằng thư viện `nerdamer` rồi so lại với `numeric.js` (tính số độc lập), không khớp thì báo chưa tính chắc được. Mỗi phép chạy trong một worker riêng, xong thì tắt, nên lúc không dùng không tốn thêm RAM.
