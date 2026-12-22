# Thống kê chatbot

Trang **Thống kê → Chatbot** ở `/admin web`. Trong Discord, `/chatbot thongke` vẫn dùng được như cũ.

- Số liệu lấy từ `chatbot_requests` (mỗi lần gọi API: người dùng, model, token, chi phí, trạng thái, thời gian) và `chatbot_usage` (lượt hỏi trong ngày). Không lưu nội dung câu hỏi và câu trả lời.
- **Câu hỏi** khác **lần gọi API**: một câu hỏi có thể gọi nhiều lần (kiểm duyệt, model dự phòng).
- **Chi phí**: ưu tiên số API báo, không có thì ước tính theo đơn giá đặt bằng `/chatbot dongia`. Lần thành công không có cả hai được đếm là "chưa rõ giá", nên tổng có thể thấp hơn hóa đơn. Đơn giá chỉ áp dụng cho lần gọi sau khi đặt.
- **Lỗi** tính trên các lần đã có kết quả (thành công + lỗi).
- "Lượt hôm nay" không phụ thuộc bộ lọc. Ngày và giờ theo giờ Việt Nam.
- Lọc theo khoảng, model hoặc một người (bấm vào dòng trong danh sách).

Code: `src/services/chatbotReportService.js`, `src/webGames/public/admin/chatbot.js`; test `scripts/test-chatbot-stats.js`.
