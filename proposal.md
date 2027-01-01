# Đề xuất bổ sung chức năng cho Trợ lý

Ngày 24/12/2026. Trạng thái: **chờ duyệt**, chưa làm mục nào. Phần đã làm nằm trong [chatbot.md](chatbot.md).

## 1. Tóm tắt

Trợ lý hiện trả lời tốt nhưng chưa biết gì về **việc học của bạn**: không đọc được mục Tài liệu, không biết từ nào đến hạn ôn, cũng không nhớ bạn hay sai lỗi gì. Dữ liệu đó phần lớn đã có sẵn trong app, chỉ chưa được đưa cho Trợ lý.

Đề xuất gồm 8 chức năng, chia 3 đợt. Nên duyệt **Đợt 1** trước:

    1. Đọc mục Tài liệu
    2. Lưu câu đã luyện vào Chép câu
3. Bố cục câu trả lời dễ đọc hơn

Đợt 1 dùng dữ liệu có sẵn, không cần sửa database, và giải quyết đúng ba điều bạn đã hỏi hoặc gặp khi dùng thử.

## 2. Hiện trạng

**Đã có:** hỏi đáp, sửa câu, đóng vai, lưu từ vào bộ từ, lưu và mở lại cuộc trò chuyện, luyện viết câu theo pattern và chủ đề.

**Còn thiếu:**

| Vấn đề | Ví dụ |
|---|---|
| Không đọc được tài liệu trong app | Nhắn "Hãy đọc Hướng phát triển ý cho IELTS…" thì AI trả lời bằng kiến thức chung |
| Luyện xong không giữ lại được | Câu viết sai hôm nay không quay lại để luyện lần sau |
| Pattern chọn ngẫu nhiên | Pattern đã viết đúng và pattern hay sai được ra như nhau |
| Không biết từ vựng của bạn | Câu luyện không dùng những từ bạn đang ôn |
| Câu trả lời dài khó lướt | Chỉ có đoạn văn, chữ đậm và gạch đầu dòng |

**Ràng buộc quan trọng nhất là số lượt miễn phí.** Groq đo được 100 lượt/ngày và 8.000 token/phút; hết thì chuyển sang Gemini (nguồn bên ngoài ghi khoảng 500 lượt/ngày, chưa kiểm chứng). Vì vậy các đề xuất dưới đây ưu tiên cách không gọi thêm AI.

## 3. Danh sách đề xuất

| # | Chức năng | Lợi ích | Công sức | Thêm lượt AI | Dán lại hàm `chat` | Chạy SQL |
|---|---|---|---|---|---|---|
| 1 | Đọc mục Tài liệu | Cao | Vừa | Không | Có | Không |
| 2 | Lưu câu đã luyện vào Chép câu | Cao | Nhỏ | Không | Không | Không |
| 3 | Bố cục trả lời dễ đọc | Vừa | Nhỏ | Không | Có | Không |
| 4 | Ôn lại pattern hay sai | Cao | Vừa | Không | Có | Có |
| 5 | Luyện câu bằng từ đang ôn | Cao | Nhỏ | Không | Có | Không |
| 6 | Luyện viết cả đoạn văn | Cao | Lớn | 2 lượt mỗi đoạn | Có | Không |
| 7 | Tổng kết buổi luyện | Vừa | Nhỏ | 1 lượt mỗi buổi | Có | Không |
| 8 | Tìm trong các cuộc trò chuyện | Vừa | Nhỏ | Không | Không | Không |

"Không" ở cột lượt AI nghĩa là không tốn thêm so với một tin nhắn bình thường.

## 4. Đợt 1: nên làm trước

### 4.1. Đọc mục Tài liệu

> **Cập nhật 01/01/2027:** "Tài liệu" trong đề xuất này là bài hướng dẫn IELTS song ngữ (`DATA/huong-dan-song-ngu.md`), không phải danh sách chủ đề và pattern ở màn Quản lý của Trợ lý. App không còn trang Tài liệu. Phần "12 hướng phát triển ý" của bài này đang nằm ở trang Luyện Task 2, nên nếu làm mục này thì dòng "Theo tài liệu" cần mở sang đó.

**Dùng thế nào**
- Hỏi "Cho mình ý về môi trường", app tự tìm mục "Môi trường" và gửi kèm cho AI.
- Muốn chắc chắn đúng mục thì bấm nút **Tài liệu** cạnh ô nhập rồi tự chọn.
- Dưới câu trả lời có dòng "Theo tài liệu: Môi trường", bấm vào để mở đúng mục đó. Không có dòng này nghĩa là AI dùng kiến thức chung.
- Khi luyện viết câu, chọn được một mục tài liệu để câu tiếng Việt bám theo ý trong đó.

**Cách làm:** tài liệu dài khoảng 157.000 ký tự nên không gửi cả bài được. App chia theo các mục có sẵn (6 câu hỏi, 12 hướng phát triển ý, 8 góc phân tích…) và chỉ gửi mục liên quan. Mục quá dài, như mỗi hướng phát triển ý khoảng 10.000 ký tự, thì chỉ gửi những phần khớp câu hỏi.

**Giới hạn:** câu hỏi kèm tài liệu nặng hơn, nên hỏi liên tục sẽ chuyển sang Gemini sớm hơn.

**Xong khi:** hỏi 10 câu có đáp án trong tài liệu thì câu trả lời bám đúng nội dung và ghi đúng mục; hỏi điều không có trong tài liệu thì AI nói là không có.

### 4.2. Lưu câu đã luyện vào Chép câu

**Dùng thế nào:** sau khi được chấm, bấm **Lưu vào Chép câu** và chọn thư mục. Câu tiếng Việt làm đề, câu "Viết hay hơn" làm đáp án, câu đã sửa làm đáp án khác, pattern làm gợi ý. Bạn xem và sửa được trước khi lưu.

**Vì sao nên làm:** Chép câu tự chấm trong app, nên luyện lại nhiều lần mà **không tốn lượt AI**.

**Xong khi:** câu vừa lưu hiện trong Chép câu, chấm được, và bấm lưu hai lần không tạo câu trùng.

### 4.3. Bố cục trả lời dễ đọc

- Câu trả lời dài có tiêu đề nhỏ cho từng phần; câu hỏi ngắn vẫn được trả lời ngắn.
- Dùng số thứ tự cho các bước, gạch đầu dòng cho liệt kê.
- Ví dụ nằm trong khung riêng: tiếng Anh ở trên, nghĩa tiếng Việt chữ nhạt ở dưới.

**Xong khi:** chạy lại 30 tin mẫu, kết quả sửa câu không kém trước (đang đúng 10/10).

## 5. Đợt 2: học theo lỗi của chính bạn

### 5.1. Ôn lại pattern hay sai

App ghi kết quả **Đạt / Gần đúng / Cần sửa** theo từng pattern. Khi bấm "Câu mới", pattern sai được ra lại sớm, pattern đã đạt nhiều lần thì giãn ra. Thêm một bảng nhỏ cho biết pattern nào đã vững, pattern nào còn yếu.

Cần thêm một bảng trong database để không mất dữ liệu khi xóa cuộc trò chuyện. AI cũng phải trả kết quả theo khuôn cố định để app đọc được chính xác.

### 5.2. Luyện câu bằng từ đang ôn

Thêm lựa chọn **"Dùng từ trong bộ của tôi"**: app lấy 1-2 từ đến hạn ôn, AI đặt câu tiếng Việt cần dùng đúng những từ đó. Phần chấm cho biết bạn đã dùng từ đúng chưa.

Lịch ôn của thẻ **không** tự thay đổi, để điểm do AI chấm không làm sai lịch ôn.

## 6. Đợt 3: mở rộng

### 6.1. Luyện viết cả đoạn văn

Trợ lý đưa đề Task 2 và một hướng triển ý, bạn viết đoạn 80-120 từ. AI nhận xét theo bốn mặt: ý chính rõ chưa, lập luận đủ chưa, liên kết câu, từ vựng và ngữ pháp; sau đó bạn viết lại.

Không cho điểm band, vì điểm AI đưa ra dễ sai và gây hiểu nhầm. Đây cũng là điều đã chốt trong [chatbot.md](chatbot.md).

### 6.2. Tổng kết buổi luyện

Bấm **Tổng kết** để nhận danh sách ngắn: 3 lỗi lặp lại nhiều nhất, câu viết tốt nhất và 5 từ hoặc cụm nên lưu.

### 6.3. Tìm trong các cuộc trò chuyện

Ô tìm kiếm phía trên danh sách, tìm theo tên và nội dung tin nhắn. Cần khi lịch sử nhiều lên vì tin nhắn được giữ đến khi bạn tự xóa.

## 7. Không đề xuất

| Chức năng | Lý do |
|---|---|
| Giọng nói, gửi ảnh hoặc file | Đã chốt không làm |
| Tự ghi vào sổ lỗi ngữ pháp | Đã chốt không làm; AI chấm nhầm sẽ làm bẩn sổ lỗi |
| Nút hỏi Trợ lý ở các trang khác | Đã chốt không làm |
| Tự nhắn nhắc học hằng ngày | Tốn lượt AI, và app đã có nhắc chép câu |
| Gửi toàn bộ từ vựng, bài viết cho AI | Tốn token và lộ nhiều dữ liệu hơn mức cần |

## 8. Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Hết lượt miễn phí khi luyện nhiều | Ưu tiên chức năng không gọi thêm AI; lưu câu sang Chép câu để luyện lại |
| AI chấm sai | Luôn cho sửa trước khi lưu; điểm AI không động vào lịch ôn từ vựng |
| AI nói "theo tài liệu" nhưng tự bịa | Nguồn do app ghi theo mục đã gửi, không để AI tự ghi; có bộ câu hỏi kiểm tra riêng |
| Thêm dữ liệu gửi ra ngoài | Chỉ gửi mục tài liệu hoặc vài từ cần dùng. Khi dùng Gemini, Google có thể dùng nội dung này để cải thiện sản phẩm |
| Sửa hướng dẫn cho AI làm hỏng phần đang tốt | Chạy lại bộ 30 tin mẫu và bộ thử chấm bài trước mỗi lần cập nhật |

## 9. Thứ tự làm

- [ ] Hoàn tất phần còn lại của [chatbot.md](chatbot.md): thử chấm bài với Groq, kiểm thử bước 5
- [ ] **Đợt 1:** Tài liệu, lưu vào Chép câu, bố cục. Gộp để chỉ dán lại hàm `chat` **một lần**
- [ ] Dùng thật vài ngày, ghi lại chỗ chưa ổn
- [ ] **Đợt 2:** ôn pattern hay sai, luyện bằng từ đang ôn. Cần một lần SQL và một lần dán hàm
- [ ] **Đợt 3:** chỉ làm nếu sau Đợt 2 vẫn thấy cần

## 10. Cần bạn quyết định

| Câu hỏi | Đề xuất |
|---|---|
| Duyệt đợt nào? | Đợt 1 |
| Khi app không chắc mục tài liệu nào liên quan thì làm gì? | Trả lời bằng kiến thức chung và gợi ý bạn tự chọn mục |
| Câu luyện lưu vào đâu trong Chép câu? | Thư mục riêng tên "Luyện với Trợ lý", đổi được khi lưu |
| Có gửi từ trong bộ từ của bạn cho AI không (Đợt 2)? | Có, mỗi lần tối đa 2 từ |
