# Chatbot khi bot ở nhiều server

Khóa AI trong `.env` là của chủ bot, nên mỗi server phải được cho phép mới dùng được chatbot:

| Server                        | Chatbot                                  | Model, Google Search, token         |
| ----------------------------- | ---------------------------------------- | ----------------------------------- |
| Server chính (`GUILD_ID`)     | Luôn dùng được, không có trần của server | Admin server chỉnh                  |
| Server chủ bot bật            | Có trần lượt mỗi ngày và mỗi tháng       | Theo server chính, không chỉnh được |
| Còn lại, kể cả server mới mời | Tắt                                      | –                                   |

**Bật cho server khác**: `/admin web` → Cấu hình lệnh → Chatbot AI → **Server dùng chung khóa AI của bạn**. Chỉ người có ID trong `ADMIN_USER_ID` thấy thẻ này. Mặc định 50 lượt/ngày, 1.000 lượt/tháng; ngày và tháng tính theo giờ Việt Nam. Thay đổi được ghi vào Lịch sử cấu hình của server đó.

Trần của server tính riêng với số lượt mỗi người mỗi ngày (admin server vẫn chỉnh được). Câu bị nhà cung cấp từ chối hoặc bị kiểm duyệt chặn không tính; hết giờ chờ hay câu trả lời rỗng vẫn tính vào trần vì có thể đã tốn tiền. Trần đếm số câu hỏi, không phải số tiền.

Mã: `src/services/chatbotAccessService.js`. Bảng: `chatbot_access`, `chatbot_guild_usage`. Test: `scripts/test-chatbot-access.js`.
