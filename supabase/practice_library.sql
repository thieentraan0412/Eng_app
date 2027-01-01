-- Trợ lý › Luyện viết câu › Quản lý: nhớ theo TÀI KHOẢN các chủ đề và pattern đã thêm, sửa, ẩn cho phần
-- luyện viết câu của Trợ lý, để bản cài, bản dev, máy khác hay web đều thấy giống nhau.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại nhiều lần, không xóa gì.
-- Bảng settings (mỗi tài khoản 1 dòng, chỉ chủ tài khoản đọc / ghi được) đã có từ schema.sql.

-- Chỉ lưu phần khác danh sách có sẵn trong app (src/services/practiceLibrary.ts):
-- {"topics": [{id, name}], "groups": [{id, name}], "hidden": ["<id mục có sẵn đã ẩn>"],
--  "patterns": [{id, group, level, pattern, meaning, example}]}
alter table public.settings add column if not exists practice_library jsonb;

-- Nạp lại schema cache của PostgREST để app thấy cột mới ngay
notify pgrst, 'reload schema';

-- Kiểm tra: phải thấy dòng practice_library | jsonb
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'settings' and column_name = 'practice_library';
