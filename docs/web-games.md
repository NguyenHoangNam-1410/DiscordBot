# Máy chủ web dùng chung cho game Discord

Một tiến trình bot, một cổng HTTP, một địa chỉ HTTPS/Tailscale. Hiện có [Cờ thú](cothu-web.md), Santorini, Cò quay Nga, Caro, [Walls / Wall Go](walls-web.md), [Battleship / Bắn tàu](battleship-web.md), [Dots & Boxes](dots-web.md), [Blokus Duo](blokus-web.md) và [Mê cung](mecung-web.md). Không cần mở thêm Funnel hay server khi đăng ký game mới.

## Giao diện điện thoại

Lệnh mỗi game web chỉ có `choi`, `phong`, `cauhinh`; không còn lệnh con `luat`. Xem luật tại nút **Luật chơi / ?** trên bàn hoặc menu `/webgame`. `/luat` chỉ liệt kê game chơi trong Discord. Tùy chọn `luat` của `/mecung choi` vẫn chọn điều kiện thắng, không phải lệnh xem luật.

`/webgame` (hoặc `!webgame` khi bật prefix) liệt kê 11 game web, lệnh mở/xem phòng và menu hướng dẫn từng trò. Danh sách dùng được cả khi web đang tắt; nút mở trang chủ chỉ xuất hiện khi đã bật cấu hình web. Sau khi thêm lệnh cần chạy `npm run register`.

Trên mọi bàn web, nút **Luật chơi** hoặc **?** ở thanh trên mở hộp thoại: chuẩn bị theo thứ tự, mỗi lượt làm gì, thắng nếu, thua nếu và hòa/đóng phòng khi có. Cấu hình bàn vẫn cập nhật trực tiếp trong hộp thoại; hướng dẫn mở phòng/kết nối được thu gọn ở cuối. Có nút Đóng/Escape; khi đang đọc, các phím chơi game không tác động tới bàn, đồng hồ vẫn chạy. Nội dung dùng chung với Discord trong `src/webGames/public/game-catalog.js`; tài nguyên giao diện là `/rules-ui.js` và `/rules-ui.css`.

Sáu game dùng chung `/mobile-ui.js` và `/mobile-ui.css`: giữ bàn cờ trong khung màn hình, thanh avatar/đồng hồ một dòng, các menu công cụ/bản đồ/thông tin/tài khoản ở dưới. Mở menu sẽ thu bàn vừa phần còn lại; trên màn hình ngang, menu nằm cạnh bàn. Chi tiết dài chỉ cuộn trong menu. Chạm avatar mở thông tin người chơi; phím Escape hoặc nút Đóng thu menu lại. Blokus có kéo thả và cụm thao tác bám cạnh khối xem trước.

Các menu di chuyển chính những nút đang có, giữ nguyên ID và sự kiện. Khi chuyển về máy tính, các phần được đưa về vị trí ban đầu. Không tạo bản sao nút hay thêm dữ liệu riêng tư vào DOM. Dots cũng dùng avatar Discord giống các game web khác; dữ liệu phòng cũ được cập nhật khi người chơi xác nhận lại tài khoản.

`npm run test:web:mobile` là kiểm tra Chrome thật tùy chọn (`CHROME_PATH` để chỉ định Chrome), gồm sáu game, màn hình 360px, xoay ngang, bàn và menu cùng hiển thị, đồng hồ/avatar gọn, hộp tài khoản và khôi phục giao diện máy tính. Dùng thư mục có sẵn trong `WEB_MOBILE_SCREENSHOT_DIR` nếu muốn lưu ảnh. Khởi động lại bot để nạp tài nguyên chung, rồi tải lại trang bàn chơi.

## Âm báo và kết nối

Sáu game dùng chung `/feedback.js` và `/feedback.css`. Góc trên phải có biểu tượng kết nối (xanh khi đã nối, vàng khi đang nối lại) và nút loa bật/tắt âm thanh. Tooltip và nhãn hỗ trợ đọc màn hình giải thích trạng thái. Lựa chọn âm thanh lưu tại trình duyệt bằng khóa `discord-games:sound-enabled`, dùng chung giữa các game và đồng bộ khi tab khác thay đổi lựa chọn.

Mặc định bật âm thanh, bắt đầu phát sau lần chạm/bấm/phím đầu tiên trên trang theo cơ chế của trình duyệt. Có âm riêng cho đối thủ vào bàn, hai người sẵn sàng/bắt đầu, xác nhận nước đi của bản thân/đối phương, tới lượt mình, chạm/đặt tường, trúng/chìm tàu, chiếm ô Dots và kết quả thắng/thua/hòa. Khán giả nghe âm kết thúc trung lập. Quân/tường đang xem trước và thao tác mở menu không phát âm xác nhận nước đi.

Âm được tổng hợp tại máy bằng Web Audio, không tải file âm thanh từ dịch vụ khác. Cùng một phiên bản bàn chỉ xử lý một lần dù nhận qua phản hồi HTTP và SSE. Bản chụp đầu tiên, xác nhận lại tài khoản và tải lại bàn không phát lại lịch sử. Khi đang tắt âm hoặc chưa có thao tác kích hoạt, sự kiện vẫn được cập nhật nhưng không xếp hàng để phát bù. Tắt âm dừng cả các nốt đang phát; lỗi hoặc thiết bị không hỗ trợ âm thanh không chặn thao tác game.

`npm run test:web:feedback` kiểm tra sự kiện từ trạng thái thật của sáu game, chống phát lặp, cơ chế kích hoạt, lưu/tắt âm, đồng bộ bộ nhớ, kết quả và các trường hợp âm thanh không khả dụng. `npm run test:web:feedback:ui` kiểm tra Web Audio thật trên Chrome sau thao tác người dùng, đối thủ vào bàn, xác nhận nước đi qua HTTP/SSE, thắng, nút góc trên phải, đổi game và tải lại. Test trình duyệt dùng chế độ tắt đầu ra âm thanh của Chrome; có thể lưu ảnh vào thư mục sẵn có qua `WEB_FEEDBACK_SCREENSHOT_DIR`.

## Cấu hình và đường dẫn

Tất cả chín game web (Cờ thú, Caro, Walls, Battleship, Dots, Blokus, Mê cung, Cò quay và Santorini) dùng chung `/pairing-ui.js` và `/pairing-ui.css`: nút **Sao chép** nằm cạnh mã xác nhận tài khoản, cả trên máy tính và menu tài khoản điện thoại. Chỉ sao chép mã đang hiển thị, không kèm token hay đường dẫn. Nút báo thành công sau khi sao chép; nếu trình duyệt chặn cả hai cách sao chép, giao diện chọn sẵn mã và hướng dẫn sao chép thủ công. Mã mới sẽ xóa thông báo của mã trước.

| Biến mới         | Mặc định                | Biến cũ được hỗ trợ |
| ---------------- | ----------------------- | ------------------- |
| `WEB_ENABLED`    | `false`                 | `CARO_WEB_ENABLED`  |
| `WEB_PUBLIC_URL` | `http://127.0.0.1:3000` | `CARO_PUBLIC_URL`   |
| `WEB_HOST`       | `127.0.0.1`             | `CARO_WEB_HOST`     |
| `WEB_PORT`       | `3000`                  | `CARO_WEB_PORT`     |

Biến mới được ưu tiên khi tồn tại, kể cả `WEB_ENABLED=false`. URL phải là HTTPS gốc (HTTP chỉ cho localhost). Giữ cổng cũ thì không cần đổi Tailscale. Sau khi cập nhật code, khởi động lại bot. Chạy thêm `npm run register` nếu cập nhật có thêm hoặc đổi lệnh Discord; chỉ cập nhật trang web thì không cần đăng ký lại lệnh.

- `/`: danh sách game đã đăng ký.
- `/<game>/`, `/<game>/room/<mã phòng>`: trang game và phòng mới; phòng cũ tiếp tục dùng UUID.
- `/<game>/app.js`, `/<game>/style.css`: tài nguyên theo game.
- `/api/games/<game>/state?room=<UUID>` và `events?room=<UUID>`: đọc trạng thái và SSE.
- POST `/api/games/<game>/pair`, `pair/status`, `login`: mã kết nối/vé và phiên Discord dùng chung.
- POST `/api/games/<game>/<action>`: hành động do game khai báo, phải có phiên người chơi và ghế trong đúng phòng.
- `/healthz`: kiểm tra HTTP. Chỉ phục vụ game đã đăng ký; tên game không được dùng để đọc tùy ý đường dẫn trên máy.
- `/terms`, `/privacy`: Điều khoản sử dụng và Chính sách riêng tư công khai, không cần đăng nhập. Trang chủ có liên kết tới hai trang và thông tin hỗ trợ.

## Điều khoản và chính sách công khai

Hai trang dùng chung web và địa chỉ Funnel của các game. Sau khi cập nhật code và khởi động lại tiến trình bot hiện có, điền vào Discord Developer Portal:

| Trường                        | URL                                        |
| ----------------------------- | ------------------------------------------ |
| Terms of Service URL          | Giá trị `WEB_PUBLIC_URL` + `/terms`        |
| Privacy Policy URL            | Giá trị `WEB_PUBLIC_URL` + `/privacy`      |
| Interactions Endpoint URL     | Giữ trống khi bot tiếp tục dùng Gateway    |
| Linked Roles Verification URL | Giữ trống khi chưa triển khai Linked Roles |

Ví dụ với `WEB_PUBLIC_URL=https://ten-may.ten-tailnet.ts.net`, hai URL là `https://ten-may.ten-tailnet.ts.net/terms` và `https://ten-may.ten-tailnet.ts.net/privacy`. Không cần thêm Funnel, cổng, cơ sở dữ liệu hay đăng ký lại slash command cho cập nhật này. Các trang cần được truy cập công khai bằng trình duyệt ngoài tailnet, không chỉ qua Tailscale Serve riêng tư. Máy chủ phải đang chạy để phục vụ trang.

Thông tin công khai nằm trong `src/webGames/publicSite.json`: tên ứng dụng hiển thị, link server hỗ trợ, email và ngày cập nhật chính sách (`YYYY-MM-DD`). Các giá trị này xuất hiện trên website; không đặt token hay thông tin bí mật vào đây. Đổi tên hiển thị không đổi tên bot trên Discord. Nội dung hai trang nằm trong `src/webGames/publicPages.js`; kiểu trình bày dùng `src/webGames/public/site.css`.

Chính sách mô tả các dữ liệu đang được xử lý, hồ sơ/kết quả công khai, việc chuyển nội dung cho nhà cung cấp AI khi dùng chatbot, phiên web, lưu giữ và sao lưu. Kênh liên hệ dùng thông tin được chủ bot cung cấp. Yêu cầu xem/sửa/xóa được gửi tới người vận hành để xác minh và xử lý thủ công; việc xuất bản trang không tạo thêm chức năng tự động xóa dữ liệu. Khi thay đổi nội dung hoặc cách xử lý dữ liệu, cập nhật nội dung và `updatedAt` tương ứng.

Kiểm tra bằng `npm run test:web:public`. Bộ kiểm tra không dùng database hay Discord thật; kiểm tra truy cập ẩn danh, liên hệ, GET/HEAD, đường dẫn có dấu `/` cuối, header bảo vệ và tương thích trang chủ cũ. Discord yêu cầu chính sách mô tả đúng cách xử lý dữ liệu và cách yêu cầu xóa: [Discord Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service). Trang công khai không thay thế quy trình xác minh ứng dụng riêng của Discord.

## URL phòng mới

Phòng tạo mới lưu `roomCode` gồm 8 ký tự hex viết hoa trong JSON của phòng và mở bằng `/<game>/room/<mã phòng>` (ví dụ `/cothu/room/A1B2C3D4`). Mã trùng với mã hiển thị trên bàn; tra cứu chấp nhận cả chữ thường. UUID nội bộ, ghế, quyền chơi và dữ liệu ván giữ nguyên. Mã được tạo trong giao dịch mở phòng, kiểm tra trùng tiền tố qua chỉ mục khóa chính; không đổi khi khởi động lại.

Phòng đã tồn tại không được bổ sung mã URL: nút Discord, liên kết đã chia sẻ và địa chỉ trình duyệt tiếp tục dùng UUID. Không có bước chuyển dữ liệu hoặc đổi URL phòng cũ. API hỗ trợ cả hai dạng tham chiếu; trình duyệt dùng UUID sau khi đọc trạng thái để xác nhận tài khoản, gửi nước đi và đăng ký SSE. Thêm game mới cần dùng `createRoomIdentity`/`resolveRoomId` từ `src/webGames/roomLinks.js` trong store và trả `roomCode` trong snapshot. Kiểm tra bằng `npm run test:web:rooms`.

## Tương thích dữ liệu và phòng cũ

Tương thích caro cũ: `/room/<UUID>` chuyển tới `/caro/room/<UUID>`; `/api/*`, `/app.js`, `/style.css` vẫn là alias của caro. Vé cũ dạng `/#ticket=...` được trang chủ chuyển vào caro. Không đổi ID phòng, không xóa dữ liệu SQLite; các phòng caro không có `rules` dùng luật mặc định cũ.

Caro hỗ trợ nhiều phòng mỗi kênh (mặc định 5, quản trị chỉnh 1–20 bằng `/caro cauhinh phongtoida`). `/caro phong` liệt kê phòng với phân trang. Migration 61 đổi chỉ mục một phòng/kênh thành chỉ mục tìm kiếm và thêm cấu hình kênh; giữ nguyên phòng, nước đi và ghế của ván hiện có. Giới hạn mỗi người một phòng caro/server vẫn được bảo vệ bởi bảng ghế. Quy tắc này thuộc module caro, không phải giới hạn của máy chủ web chung.

## Các phần chính

- `src/webGames/config.js`: đọc cấu hình triển khai.
- `src/webGames/http.js`: định tuyến, phiên trình duyệt, mã kết nối/vé, CSRF/Origin, giới hạn yêu cầu, SSE và trang chủ.
- `src/webGames/runtime.js`: vòng đời server, timeout qua store, hàng đợi cập nhật tin Discord, sửa bằng tương tác rồi dự phòng bằng bot. Token chỉ ở bộ nhớ.
- `src/webGames/index.js`: nơi đăng ký các module game thực tế.
- `src/webGames/playerIdentity.js`: lưu tên và ảnh đại diện Discord, tạo dữ liệu hiển thị theo người chơi và tên vai trò riêng cho game. Caro giữ X/O; Walls dùng Quân xanh/Quân cam; Battleship dùng Hạm đội xanh/Hạm đội cam. Khóa ghế trong bản lưu vẫn giữ nguyên để tiếp tục phòng cũ.
- `/players.js`, `/players.css`: giao diện ảnh đại diện dùng chung. Chỉ chấp nhận ảnh từ CDN Discord, không gửi mã vào bàn trong Referer; ảnh lỗi dùng chữ cái đầu của tên. Ảnh được lưu khi mở/tham gia phòng và cập nhật lại khi xác nhận tài khoản; phòng cũ chưa có ảnh dùng ảnh mặc định cho tới lần xác nhận tiếp theo. Thêm game mới cần khai báo tên vai trò phù hợp thay vì đưa khóa ghế ra UI.
- `/board-ui.js`, `/board-ui.css`: badge cấu hình bàn dùng chung, hiển thị giá trị của phòng hiện tại và không phải nút sửa luật giữa ván. Caro làm nổi ô vừa đánh, Walls làm nổi quân hoặc tường vừa đặt, Battleship làm nổi đúng ô đã bắn ở lượt gần nhất; viền vàng chuyển sang đối tượng mới khi có hành động tiếp theo. Highlight không mở thêm ô hoặc thuyền bí mật. Trên điện thoại, nút đổi biển chỉ dẫn tới bản đồ có phát bắn mới khi bản đồ đó đang ẩn.
- `src/caro/webGame.js`: adapter luật/hành động/store/Discord của caro.
- `src/walls/webGame.js`: adapter Walls; đường `/walls/room/<UUID>`, API `move`, `wall`, `leave`; dùng chung phiên tài khoản, SSE và cập nhật Discord.
- `src/battleship/webGame.js`: adapter Battleship; bố trí riêng tư, xác nhận, bắn, khán giả. Mọi HTTP/SSE dùng snapshot theo người xem để giữ kín thuyền chưa bị bắn. Hạn bố trí tách riêng đồng hồ chiến đấu.
- `src/dots/webGame.js`: adapter Dots & Boxes / Nối ô; nối cạnh, chiếm một/hai ô và giữ lượt khi ghi điểm. Dùng bảng riêng, chung phiên xác nhận, đồng hồ, SSE và cập nhật điểm/kết quả Discord. Xem [dots-web.md](dots-web.md).
- `src/blokus/webGame.js`: adapter Blokus Duo; xếp quân polyomino, tự bỏ lượt khi bị chặn và tính điểm còn lại. Dùng chung xác nhận tài khoản, đồng hồ, SSE và cập nhật Discord. Xem [blokus-web.md](blokus-web.md).
- `src/mecung/webGame.js`: adapter Mê cung; dựng kín cho đối thủ, dò đường liên tục tới khi chạm tường, luật tới đích trước hoặc ít lượt hơn có cân bằng lượt cuối. Trong lúc đấu chỉ công khai tường đã chạm và ô đã khám phá; khi ván kết thúc có người thắng thì mở toàn bộ tường hai bản đồ. Xem [mecung-web.md](mecung-web.md).
- `src/caro/config.js`, `http.js`, `runtime.js`: các lớp tương thích API nội bộ cũ, không mở thêm máy chủ.

## Thêm một game

Tạo module riêng cho luật, store, giao diện và command. Adapter cung cấp:

```js
{
  id: "ten-game", // chữ thường a–z, số, dấu -, duy nhất
  name: "Tên hiển thị",
  publicDir, // index.html, app.js, style.css; dùng URL có tiền tố game
  errors, // code -> thông báo lỗi nghiệp vụ
  isOpen: room => /* còn đang chờ/đang chơi */,
  store: { get, seat, snapshot, sweep, events },
  actions: { /* tên hành động -> (roomId, userId, data) => room mới */ },
  discord: { payload, pending, acknowledge, discard, restore } // tùy chọn
}
```

Đăng ký adapter trong `src/webGames/index.js`. Store dùng UUID cho mã phòng, có `version`, `messageId`, `channelId` khi dùng Discord; tự lưu dữ liệu và thực thi lượt/quyền/timeout trong giao dịch. Sau khi commit, phát `events.emit(room.id, room)` và `events.emit("changed", room)`. Không dùng chung bảng caro cho game mới.

`snapshot(room, userId)` là ranh giới quyền xem: máy chủ luôn gọi nó cho đúng người trước khi gửi HTTP/SSE. Khán giả có `userId=null` hoặc không có ghế. Với Battleship, không gửi vị trí tàu đối phương/chưa lộ hoặc đáp án bí mật rồi trông chờ giao diện che lại. Bộ kiểm tra có module giả dùng cùng mã phòng để kiểm tra định tuyến, quyền xem và phiên dùng chung; module đó không xuất hiện ở bản chạy thật.

Phiên HttpOnly 12 giờ xác nhận tài khoản Discord, không tự cấp ghế trong game mới. Mã kết nối và vé ràng buộc đúng game/phòng; không đổi được bằng endpoint của game khác. SSE gọi lại `snapshot` ở mỗi sự kiện. Cookie dùng chung nên mỗi trình duyệt đại diện một tài khoản đang đăng nhập; không mở nhiều tài khoản trong cùng hồ sơ trình duyệt.

`npm run test:web:players` kiểm tra ảnh Discord, chặn nguồn ảnh không hợp lệ, ảnh dự phòng, cập nhật hồ sơ phòng cũ và tên vai trò hiển thị. Các trường ảnh/vai trò không thay thế ranh giới riêng tư của `snapshot`, đặc biệt với hạm đội bí mật trong Battleship.

Ưu tiên cookie `web_game_session` còn hiệu lực, không phụ thuộc thứ tự cookie do trình duyệt gửi. Cookie `caro_session` cũ chỉ dùng dự phòng nếu còn hợp lệ; cookie cũ hết hạn không được che khuất phiên mới sau xác nhận. Nhờ vậy người từng đăng nhập trước khi chuyển sang nền tảng chung không bị giữ ở chế độ khán giả.

Mỗi lần lấy mã trả `pairingToken` riêng cho tab/phòng, dùng trong body của `pair/status` cùng `roomId`. Không dùng mã 8 ký tự để đổi trực tiếp phiên web. Bằng chứng kết nối được giữ trong `sessionStorage` của đúng tab/phòng trong tối đa 5 phút để khôi phục sau tải lại; không đặt trong URL hoặc log, xóa khi hoàn tất/hết hạn. Cookie cũ chỉ là đường tương thích, không quyết định mã của tab mới. Xác nhận lại cùng tài khoản và thử lại HTTP an toàn: không đổi chủ mã, không tạo thêm phiên cho mỗi lần poll, không gia hạn thời hạn mã/phiên. Giới hạn poll tách theo bằng chứng thay vì IP chung của Funnel/proxy.

Web chỉ hoàn tất khi đã nhận được trạng thái người chơi; lỗi mạng khi tải trạng thái vẫn tự thử lại tới khi mã hết hạn. Đóng luồng khán giả cũ trước khi chuyển sang luồng đã đăng nhập, bỏ qua sự kiện từ luồng cũ. Nếu trình duyệt không nhận cookie phiên, hiển thị lỗi rõ để người chơi cho phép cookie và lấy mã mới thay vì chờ vô hạn. Mã hết hạn hoặc sai phòng không được dùng để xác nhận.

Các hàm `discord.pending()` trả các mã phòng chưa gửi; `acknowledge(room)` chỉ xác nhận khi phiên bản đã gửi vẫn khớp bản lưu. `restore()` đánh dấu các tin phòng đang mở để cập nhật lại sau restart. `runtime.bindInteraction(gameId, roomId, interaction)` chỉ nhận tương tác đã được defer đúng vào tin phòng (hoặc phản hồi tạo phòng). Quyền Xem kênh của bot vẫn cần cho cập nhật dài hạn/sau restart; vòng lặp ghi log mã lỗi và thông tin phòng, không ghi token.

## Kiểm tra

`npm run test:web:pairing` kiểm tra luồng Discord → web với HTTP thật và giao diện của cả Caro/Walls: mất phản hồi, tải lại tab, nhiều tab dùng chung cookie, thử lại, hết hạn, giới hạn poll qua cùng IP proxy và sự kiện SSE cũ. `npm run test:caro` kiểm tra luật tùy chọn, dữ liệu cũ, HTTP/SSE, khán giả, phiên xuyên game và cô lập mã kết nối/cập nhật Discord giữa game. `node scripts/test-env-example.js` kiểm tra cấu hình triển khai. Không đăng ký command thật hoặc chạm dữ liệu người chơi khi chạy các kiểm tra này.

## Cò quay Nga

`/coquay choi` mở bàn đấu súng hai người tại `/coquay/room/<UUID>`, dùng chung Tailscale, xác nhận tài khoản, khán giả và SSE. HP và giới hạn đạo cụ cấu hình theo phòng. Giữ engine gốc, chuyển đạo cụ sang từng ván web và gỡ cơ chế cược/thành tựu Discord cũ; xem [coquay-web.md](coquay-web.md) cho luật hộp, bảy đạo cụ, thay đổi dữ liệu không hoàn trả và triển khai.

## Santorini

`/santorini choi` mở bàn 5×5, hai người, luật cơ bản không Thần lực. Đặt hai thợ, rồi đi và xây bằng cùng một thợ; đi từ tầng 2 lên tầng 3 thắng ngay. Dùng chung phòng, Tailscale, mã kết nối, SSE, khán giả, âm thanh và UI mobile. Không yêu cầu catalog kênh Discord cũ. Xem [santorini-web.md](santorini-web.md) cho cấu hình, nguồn luật và kiểm thử.

## Trang quản trị server (`/admin web`)

Nhóm admin (xem phần phân quyền bên dưới) dùng `/admin web` để nhận link một lần, hết hạn sau 5 phút, mở `/admin/` trên cùng địa chỉ web. Phiên quản trị kéo dài 30 phút, cookie `web_admin_session` chỉ gửi tới `/api/admin`. Mỗi request đều kiểm tra lại quyền admin trên Discord.

`/admin/` là trang **Tổng quan** (số liệu chính, việc cần chú ý, tính năng đang bật, kiểm duyệt gần đây; route `/api/admin/overview`, mã `src/webGames/adminOverview.js`). Mỗi mục có URL riêng: `/admin/channels`, `permissions`, `commands`, `moderation`, `automod`, `logs`, `announce`, `reaction-roles`, `chat-points/<overview|rules|rewards|members|tatsu>`, `giveaway[/<số>]`, `booster`, `health`, `stats/<activity|members|emoji|chatbot>`. Mọi URL trả cùng `index.html`; `app.js` đọc URL, chỉ tải tệp JS và dữ liệu của mục đang mở, và giữ bản nháp khi chuyển mục.

**Health check** (`/admin/health`, route `/api/admin/health?range=24h|7d|30d`): cùng số liệu và mức quyền với lệnh `/healthcheck`, thêm backup gần nhất và biểu đồ theo thời gian. `src/services/healthHistoryService.js` đo mỗi 5 phút, ghi vào bảng `health_samples`, tự xóa sau 30 ngày (khoảng 0,5 MB). Khoảng trống trên 10 phút giữa hai lần đo được tính là gián đoạn. Bot không tự báo được lúc máy đang sập; muốn báo ngay thì cần dịch vụ bên ngoài gọi `/healthz`.

Thêm mục mới: khai báo trong `PAGES`/`MODULES` (`public/admin/app.js`), `PAGE_PATH`/`SCRIPTS` (`src/webGames/adminConsole.js`), thêm link và `<section>` trong `index.html`.

**Font** (`public/admin/fonts/`, khai báo trong `fonts.css`): chữ dùng Be Vietnam Pro, chữ số 0–9 dùng Inter (đã cắt còn chữ số) để cột số trong bảng thẳng hàng. Cả hai theo giấy phép OFL, kèm trong thư mục. Trình duyệt giữ file font một năm, nên khi thay font phải đổi tên file.

**Thanh tab và menu**: gọi `kit.glide(thanh, key)` để nền mục `.active` trượt khi đổi mục; `key` chỉ cần khi thanh bị dựng lại mỗi lần đổi. Bộ lọc thường không dùng.

**Hỏi xác nhận**: dùng `kit.ask(câu hỏi, { note, ok, cancel, danger })` hoặc `kit.askDiscard()` trong `app.js`, trả về Promise `true`/`false`. Không dùng `confirm()` của trình duyệt.

**Kênh chặn bot.** Chỉ chặn việc thành viên gọi bot bằng chat, kiểm tra một chỗ khi nhận tin (`src/index.js`):

- Bỏ qua trong kênh bị chặn (gồm cả thread): lệnh prefix, `!steal`, tự đổi link, câu trả lời game chữ.
- Không chặn: slash command, nút bấm, lệnh chữ của nhóm admin và mọi tin bot chủ động gửi (thông báo, giveaway, thư cảm ơn boost, chúc mừng lên mốc, automod, log).

Danh sách lưu trong `game_settings` (`blocked_channels`) theo server, áp dụng ngay, không cần khởi động lại. Kiểm tra bằng `node scripts/test-admin-console.js`.

**Automod.** Từ cấm, chống spam nhiều kênh và kênh bẫy bot. Chi tiết ở [automod.md](automod.md).

**Nhật ký server.** Chọn kênh nhận cho chat, mod, role, voice và member log; kênh và role bị bỏ qua dùng chung cho mọi loại log. Chi tiết ở [server-log.md](server-log.md).

## Cấu hình lệnh

Mục **Cấu hình lệnh** có năm tab con, mỗi tab một URL (`/admin/commands/<utilities|games|economy|gacha|chatbot>`), chung một bản nháp, ô tìm (phím `/`) và thanh lưu. Giao diện: `public/admin/gameconfig.js`. Dữ liệu: `/api/admin/game-config` (`gameConfigAdmin.js`, chung dịch vụ với `/game`) và `/api/admin/commands` (tự đổi link).

- **Trạng thái mỗi mục:** mặc định, đã tùy chỉnh, chưa lưu, không hợp lệ. **Xem thay đổi** so giá trị cũ và mới, lưu được từng tab.
- **Gacha:** hiện xác suất thật = trọng số / tổng trọng số. Mức bảo hiểm (`PITY` trong `gachaService.js`) chỉ hiển thị.
- **Kiểm tra kết nối AI:** `POST /api/admin/game-config/test-ai` gửi một câu ngắn tới từng model đã lưu (tối đa 5), cách nhau 10 giây mỗi server; không trừ lượt, không ghi thống kê, không trả nội dung lỗi của nhà cung cấp.
- **Tự đổi link (embed):** bật/tắt (dùng chung `embed_auto` với `/embed tudong`), bật/tắt từng nền tảng (Facebook, Instagram, TikTok, Douyin), phạm vi kênh: `all` = mọi kênh trừ danh sách, `only` = chỉ kênh trong danh sách. Chọn danh mục là áp dụng cho kênh bên trong và luồng. Lưu ở `game_settings` (`embed_options`). `/embed chuyendoi` không bị ảnh hưởng; giới hạn lệnh đó qua Phân quyền.

Thêm mục mới: khai báo trong `gameConfigService.js`, đưa vào `gameConfigAdmin.js`, rồi thêm vào tab tương ứng trong `gameconfig.js`.

## Phân quyền lệnh theo role

Tab **Phân quyền lệnh** trên trang quản trị. Logic nằm trong `src/services/permissionService.js`, cấu hình lưu ở `game_settings` (`command_permissions`) theo server.

Thứ tự ưu tiên:

1. **Chủ bot** (`ADMIN_USER_ID`) có mọi quyền ở mọi server, kể cả các lệnh chỉ dành cho chủ bot.
2. **Nhóm admin**: người có quyền Administrator của Discord hoặc có role được cấp quyền `admin`. Có mọi quyền bên dưới, dùng mọi lệnh quản trị của bot (`/quantri`, `/admin`, cấu hình game…) và bỏ qua kênh bot bị chặn.
3. **Người còn lại** chỉ dùng được lệnh khi có role được cấp đúng quyền (`mod.kick`, `mod.ban`, `mod.softban`, `mod.mute`, `mod.hardmute`). Quyền gốc của Discord như Ban Members không tự cấp quyền lệnh.

**Cờ "mọi role cao hơn":** mỗi quyền (kể cả `admin` và lệnh tự chọn) có công tắc riêng. Khi bật, người có role xếp từ role thấp nhất trong danh sách trở lên (theo thứ tự role của Discord) cũng có quyền; `@everyone` không tính. Lưu dạng `{ "roles": [...], "above": true }`; dạng mảng cũ vẫn đọc được.

**Lệnh tự chọn:** mục cuối tab cho chọn slash command bất kỳ của bot (khóa `cmd:<tên lệnh>`, tối đa 100 lệnh). Lệnh chưa cấp role nào thì ai cũng dùng được như cũ; đã cấp thì chỉ nhóm admin và role được cấp (hoặc cao hơn nếu bật cờ) dùng được, người khác nhận thông báo ẩn. Kiểm tra trong `handleInteraction` trước `execute`, và cả khi gõ bằng prefix (`!poker`, `!xidach`… dùng giới hạn của slash command tương ứng). Lệnh chữ không có slash được khai báo trong `TEXT_COMMANDS` (hiện có `!steal`) và tự kiểm tra bằng `denyMessageCommand`. Nút bấm trên tin nhắn đã gửi không bị chặn.

Chỉ chủ bot và người có quyền Administrator mới sửa được phân quyền. Role được cấp `admin` chỉ xem được, để không tự nâng quyền cho role khác. Không cấp được quyền cho `@everyone` hoặc role của bot/tích hợp.

**Thêm lệnh mới:** thêm một mục vào `PERMISSIONS`, rồi ở đầu lệnh gọi `if (!(await requirePermission(interaction, "mod.ban"))) return;`. Lệnh kiểm duyệt còn phải tự kiểm tra thứ bậc role: người dùng và bot phải có role cao hơn mục tiêu, không tác động lên chủ server hoặc chính mình. Bảng phân quyền chỉ trả lời câu hỏi "ai được dùng lệnh". Kiểm tra bằng `node scripts/test-permissions.js`.
